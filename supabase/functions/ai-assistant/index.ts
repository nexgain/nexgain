// Supabase Edge Function: the AI Assistant chat (the harder questions the free
// on-phone answers don't understand). The app never talks to the AI provider
// directly; the API key stays here on the server.
//
// AI provider: Groq (console.groq.com), which has a free plan. It uses the
// OpenAI-style "chat completions" format.
//
// POST { history: Message[], message: string }
//   history = everything this function returned as `newMessages` earlier in the
//             same chat, sent back unchanged so follow-up questions work.
//   -> 200 { reply, cards, newMessages }
//   -> 401 { error: "not_owner" }        only business owners can use it
//   -> 503 { error: "not_configured" }   GROQ_API_KEY isn't set yet
//   -> 4xx/5xx { error, message }
//
// Setup: deploy as "ai-assistant" with "Verify JWT" ON, and set the secret
// GROQ_API_KEY (your key from console.groq.com, starts with gsk_).
import { createClient } from 'npm:@supabase/supabase-js@2';

import { CORS, env, reply } from '../_shared/connections.ts';
import { todayKey } from '../_shared/ai/dates.ts';
import { HOSPITALITY_PROMPT, HOSPITALITY_TOOL_DEFINITIONS, hospitalityHealthCheck, runHospitalityTool } from '../_shared/ai/hospitality.ts';
import { runHealthCheck } from '../_shared/ai/insights.ts';
import { loadHospitalityData } from '../_shared/ai/hospitality-data.ts';
import { LEISURE_PROMPT, LEISURE_TOOL_DEFINITIONS, leisureHealthCheck, NOT_FOR_LEISURE, runLeisureTool } from '../_shared/ai/leisure.ts';
import { loadLeisureData } from '../_shared/ai/leisure-data.ts';
import { NOT_FOR_REAL_ESTATE, realEstateHealthCheck, realEstatePrompt, realEstateTools, runRealEstateTool } from '../_shared/ai/realestate.ts';
import { loadRealEstateData } from '../_shared/ai/realestate-data.ts';
import { ECOMMERCE_PROMPT, ECOMMERCE_TOOL_DEFINITIONS, ecommerceHealthCheck, NOT_FOR_ECOMMERCE, runEcommerceTool } from '../_shared/ai/ecommerce.ts';
import { loadEcommerceData } from '../_shared/ai/ecommerce-data.ts';
import { DELIVERY_PROMPT, DELIVERY_TOOL_DEFINITIONS, deliveryHealthCheck, NOT_FOR_DELIVERY, runDeliveryTool } from '../_shared/ai/delivery.ts';
import { loadDeliveryData } from '../_shared/ai/delivery-data.ts';
import { SYSTEM_PROMPT, withToday } from '../_shared/ai/prompt.ts';
import { loadRetailData } from '../_shared/ai/retail-data.ts';
import { RETAIL_PROMPT, RETAIL_TOOL_DEFINITIONS, runRetailTool } from '../_shared/ai/retail-insights.ts';
import { loadSnapshot } from '../_shared/ai/snapshot.ts';
import { runTool, TOOL_DEFINITIONS } from '../_shared/ai/tools.ts';
import { BOOKING_PROMPT, BOOKING_TOOL_DEFINITIONS, runBookingTool } from '../_shared/ai/booking.ts';
import { loadBookingData } from '../_shared/ai/booking-data.ts';
import { bookingInsights } from '../_shared/ai/booking-insights.ts';
import { runWebSearch, WEB_SEARCH_TOOL } from '../_shared/ai/web-search.ts';
import type { ActionCard, Insight, ResultCard } from '../_shared/ai/types.ts';

/** A health check in the same shape get_business_insights gives the AI. */
function healthCheckResult(insights: Insight[], transactionsConnected: boolean) {
  return {
    count: insights.length,
    transactions_connected: transactionsConnected,
    insights: insights.map((i) => ({
      id: i.key,
      severity: i.severity,
      area: i.area,
      title: i.title,
      summary: i.summary,
      suggestion: i.suggestion,
      estimated_saving: i.estimatedSaving,
      related: i.related,
    })),
  };
}

/** The booking checks from the daily health check, on the last 60 days of appointments. */
function bookingChecks(d: NonNullable<Awaited<ReturnType<typeof loadBookingData>>>, now: Date) {
  const from = now.getTime() - 60 * 86_400_000;
  const rows = d.bookings
    .filter((b) => Date.parse(b.startsAt) >= from && Date.parse(b.startsAt) <= now.getTime())
    .map((b) => ({ status: b.status, price: b.price, starts_at: b.startsAt, ends_at: b.endsAt, cancelled_by: b.cancelledBy as 'customer' | 'business' | null, service_name: b.service }));
  return bookingInsights(rows, { timeZone: d.timeZone, currency: d.currency, now });
}

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
/** Groq model. Supports looking things up (tool calling). */
const MODEL = 'openai/gpt-oss-120b';
/** The smaller model (its own per-minute allowance on Groq), used when the main one is over its limit. */
const BACKUP_MODEL = 'openai/gpt-oss-20b';
/** Tool rounds per question (each round can look several things up at once). */
const MAX_ROUNDS = 6;
/** A very long chat: ask the owner to start a new one. */
const MAX_HISTORY_CHARS = 200_000;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Lookups a retail shop doesn't have (no jobs, quotes, customer invoices or clients; its revenue is its sales). */
const NOT_FOR_RETAIL = new Set(['search_jobs', 'search_invoices', 'search_clients', 'get_revenue_and_profit']);
/** Lookups a cafe or restaurant doesn't use (no jobs; its revenue is its sales: hospitality_money instead). */
const NOT_FOR_HOSPITALITY = new Set(['search_jobs', 'get_revenue_and_profit']);
/** Booking businesses: revenue comes from appointments (booking_money instead). */
const NOT_FOR_BOOKINGS = new Set(['get_revenue_and_profit']);

type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

type ToolDefinition = { name: string; description: string; input_schema: unknown };

/** Our tool list is written in Anthropic's format; Groq wants the OpenAI one. */
const toGroqTools = (defs: readonly ToolDefinition[]) =>
  defs.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));

/** Keeps only well-formed chat messages from the app (drops anything else, e.g. old formats). */
function cleanHistory(raw: unknown): Message[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((m): m is Message => {
    if (!m || typeof m !== 'object') return false;
    const role = (m as { role?: unknown }).role;
    const content = (m as { content?: unknown }).content;
    if (role === 'user') return typeof content === 'string';
    if (role === 'assistant') return typeof content === 'string' || content === null;
    if (role === 'tool') return typeof content === 'string' && typeof (m as { tool_call_id?: unknown }).tool_call_id === 'string';
    return false;
  });
}

class GroqError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** How long one question may spend waiting out Groq's per-minute limit (free plan). */
const MAX_WAIT_MS = 45_000;
/** A single wait longer than this isn't worth it: tell the owner to try again instead. */
const MAX_SINGLE_WAIT_MS = 30_000;

/** Seconds Groq asks us to wait: the retry-after header, or "try again in 12.5s" in its message. */
function retryAfterMs(res: Response, message: string) {
  const header = Number(res.headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) return header * 1000;
  const match = /try again in (?:(\d+)m)?([\d.]+)s/i.exec(message);
  if (!match) return null;
  return (Number(match[1] ?? 0) * 60 + Number(match[2])) * 1000;
}

/**
 * One request to Groq. On the free plan a question can go over the tokens-per-minute
 * limit halfway through; Groq then says how long to wait, so we wait and try again
 * (within the question's waiting budget) instead of failing.
 */
async function askGroq(apiKey: string, body: Record<string, unknown>, budget: { waitedMs: number }) {
  for (;;) {
    const res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      return json as {
        choices: { finish_reason: string; message: { content: string | null; tool_calls?: ToolCall[] } }[];
      };
    }
    const message: string = json?.error?.message ?? `Groq error ${res.status}`;
    // Over the main model's per-minute limit (free plan): the smaller model has its own
    // allowance, so answer this step with it straight away instead of waiting.
    if ((res.status === 429 || res.status === 413) && body.model !== BACKUP_MODEL) {
      console.warn('Groq limit reached on the main model, using the smaller model for this step:', message);
      body = { ...body, model: BACKUP_MODEL };
      continue;
    }
    const waitMs = res.status === 429 || res.status === 413 ? retryAfterMs(res, message) : null;
    if (waitMs !== null && waitMs <= MAX_SINGLE_WAIT_MS && budget.waitedMs + waitMs <= MAX_WAIT_MS) {
      console.warn(`Groq limit reached, waiting ${Math.ceil(waitMs / 1000)}s:`, message);
      await new Promise((resolve) => setTimeout(resolve, waitMs + 250));
      budget.waitedMs += waitMs;
      continue;
    }
    throw new GroqError(res.status, message);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });

  const apiKey = Deno.env.get('GROQ_API_KEY')?.trim();
  if (!apiKey) {
    return reply(503, { error: 'not_configured', message: "The AI Assistant isn't set up yet (no AI key on the server)." });
  }

  // The owner's own login, so database security (RLS) applies to every lookup.
  const authorization = req.headers.get('Authorization') ?? '';
  const jwt = authorization.replace(/^Bearer\s+/i, '');
  if (!jwt) return reply(401, { error: 'not_owner', message: 'Please log in again.' });
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    auth: { persistSession: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data: auth } = await db.auth.getUser(jwt);
  if (!auth.user) return reply(401, { error: 'not_owner', message: 'Please log in again.' });
  const { data: business } = await db.from('businesses').select('id').eq('owner_id', auth.user.id).limit(1).maybeSingle();
  if (!business?.id) return reply(401, { error: 'not_owner', message: 'Only business owners can use the AI Assistant.' });

  const body = await req.json().catch(() => ({}));
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 4000) : '';
  if (!message) return reply(400, { error: 'bad_request', message: 'Type a question first.' });
  const history = cleanHistory(body.history);
  if (JSON.stringify(history).length > MAX_HISTORY_CHARS) {
    return reply(413, { error: 'too_long', message: 'This chat is getting long. Tap "New chat" to start a fresh one.' });
  }

  const snapshot = await loadSnapshot(db, business.id as string);
  if (!snapshot) return reply(500, { error: 'no_data', message: "Couldn't load your business data. Please try again." });
  // NexGain Retail shops: their stock and sales, and the retail lookups (null for anyone else).
  const retail = await loadRetailData(db, business.id as string);
  // NexGain Hospitality cafes and restaurants: sales, menu, expenses and suppliers, and their lookups (null for anyone else).
  const hospitality = retail ? null : await loadHospitalityData(db, business.id as string, snapshot);
  // NexGain Entertainment & Leisure venues: sales by sales type, guests, outgoings, and their lookups (null for anyone else).
  const leisure = retail || hospitality ? null : await loadLeisureData(db, business.id as string, snapshot);
  // NexGain Bookings (barbers, salons...): appointments, services, commission and chair rent (null for anyone else).
  const booking = retail || hospitality || leisure ? null : await loadBookingData(db, business.id as string);
  // NexGain Real Estate: listings, fees, leads, schedule, rentals, agents and commission (null for anyone else).
  const realEstate = retail || hospitality || leisure || booking ? null : await loadRealEstateData(db, business.id as string);
  // NexGain Delivery & Logistics: drivers, shifts, parcels, clients, fuel, tolls and fines (null for anyone else).
  const delivery = retail || hospitality || leisure || booking || realEstate ? null : await loadDeliveryData(db, business.id as string);
  // NexGain E-commerce: orders from every channel, products, stock, customers, ads, suppliers (null for anyone else).
  const ecommerce = retail || hospitality || leisure || booking || realEstate || delivery ? null : await loadEcommerceData(db, business.id as string);
  const toolDefs = [
    ...((ecommerce
      ? [...TOOL_DEFINITIONS.filter((t) => !NOT_FOR_ECOMMERCE.has(t.name)), ...ECOMMERCE_TOOL_DEFINITIONS]
      : delivery
      ? [...TOOL_DEFINITIONS.filter((t) => !NOT_FOR_DELIVERY.has(t.name)), ...DELIVERY_TOOL_DEFINITIONS]
      : realEstate
      ? [...TOOL_DEFINITIONS.filter((t) => !NOT_FOR_REAL_ESTATE.has(t.name)), ...realEstateTools(realEstate.mode)]
      : retail
      ? [...TOOL_DEFINITIONS.filter((t) => !NOT_FOR_RETAIL.has(t.name)), ...RETAIL_TOOL_DEFINITIONS]
      : hospitality
        ? [...TOOL_DEFINITIONS.filter((t) => !NOT_FOR_HOSPITALITY.has(t.name)), ...HOSPITALITY_TOOL_DEFINITIONS]
        : leisure
          ? [...TOOL_DEFINITIONS.filter((t) => !NOT_FOR_LEISURE.has(t.name)), ...LEISURE_TOOL_DEFINITIONS]
          : booking
            ? [...TOOL_DEFINITIONS.filter((t) => !NOT_FOR_BOOKINGS.has(t.name)), ...BOOKING_TOOL_DEFINITIONS]
            : TOOL_DEFINITIONS) as readonly ToolDefinition[]),
    // Every system: questions outside the app (live web search).
    WEB_SEARCH_TOOL as ToolDefinition,
  ];
  const tools = toGroqTools(toolDefs);
  const system = ecommerce
    ? `${SYSTEM_PROMPT}

${ECOMMERCE_PROMPT}`
    : delivery
    ? `${SYSTEM_PROMPT}

${DELIVERY_PROMPT}`
    : realEstate
    ? `${SYSTEM_PROMPT}\n\n${realEstatePrompt(realEstate)}`
    : retail
    ? `${SYSTEM_PROMPT}\n\n${RETAIL_PROMPT}`
    : hospitality
      ? `${SYSTEM_PROMPT}\n\n${HOSPITALITY_PROMPT}`
      : leisure
        ? `${SYSTEM_PROMPT}\n\n${LEISURE_PROMPT}`
        : booking
          ? `${SYSTEM_PROMPT}\n\n${BOOKING_PROMPT}`
          : SYSTEM_PROMPT;

  const now = new Date();
  const question: Message = {
    role: 'user',
    content: withToday(message, todayKey(now), WEEKDAYS[new Date(now.getTime() + 10 * 3600_000).getUTCDay()]),
  };
  // The chat as saved in the app (no system message; that's added fresh each time).
  const chat: Message[] = [...history, question];
  const cards: ResultCard[] = [];
  const actions: ActionCard[] = [];
  let text = '';

  const waiting = { waitedMs: 0 };

  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const response = await askGroq(apiKey, {
        model: MODEL,
        messages: [{ role: 'system', content: system }, ...chat],
        tools,
        tool_choice: 'auto',
        reasoning_effort: 'low',
        max_completion_tokens: 4000,
      }, waiting);
      const choice = response.choices?.[0];
      // No answer at all: don't save an empty message (it would break the next question).
      if (!choice?.message) throw new GroqError(502, 'Groq returned no answer.');
      const toolCalls = choice?.message?.tool_calls ?? [];
      // Only the parts needed to continue the chat are kept.
      chat.push({
        role: 'assistant',
        content: choice?.message?.content ?? null,
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      });

      if (toolCalls.length === 0) {
        text = (choice?.message?.content ?? '').trim();
        if (choice?.finish_reason === 'length' && !text) text = 'Sorry, that answer got cut off. Please ask again a bit more specifically.';
        break;
      }

      // Run every lookup the AI asked for, then send all the results back together.
      for (const call of toolCalls) {
        const name = call.function?.name ?? '';
        let input: Record<string, unknown> = {};
        try {
          input = JSON.parse(call.function?.arguments || '{}');
        } catch {
          input = {};
        }
        let result: unknown;
        // Questions outside the app: a live web search (only the search words are sent).
        if (name === 'search_the_web') {
          result = (await runWebSearch(apiKey, typeof input.query === 'string' ? input.query : '')).result;
          chat.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
          continue;
        }
        try {
          const outcome: { result: unknown; cards?: ResultCard[]; actions?: ActionCard[] } =
            ecommerce && name.startsWith('ecommerce_')
              ? runEcommerceTool(ecommerce, name, input, now)
              : ecommerce && name === 'get_revenue_and_profit'
                ? // Online stores: revenue is ORDERS from every channel, never only paid invoices.
                  runEcommerceTool(ecommerce, 'ecommerce_money', { period: input.period }, now)
              : ecommerce && name === 'get_business_insights'
                ? { result: healthCheckResult(ecommerceHealthCheck(runHealthCheck(snapshot, now), ecommerce, now), snapshot.transactionsConnected) }
              : delivery && name.startsWith('delivery_')
              ? runDeliveryTool(delivery, name, input, now)
              : delivery && name === 'get_revenue_and_profit'
                ? runDeliveryTool(delivery, 'delivery_money', { period: input.period }, now)
              : delivery && name === 'get_business_insights'
                ? { result: healthCheckResult(deliveryHealthCheck(runHealthCheck(snapshot, now), delivery, now), snapshot.transactionsConnected) }
              : realEstate && name.startsWith('realestate_')
              ? runRealEstateTool(realEstate, snapshot, name, input, now)
              : realEstate && name === 'get_revenue_and_profit'
                ? // Real estate: income is the FEES on settled sales, never only paid invoices.
                  runRealEstateTool(realEstate, snapshot, 'realestate_money', { period: input.period }, now)
              : realEstate && name === 'get_business_insights'
                ? // Only the general checks that fit, plus leads, listings, arrears and commission.
                  { result: healthCheckResult(realEstateHealthCheck(runHealthCheck(snapshot, now), realEstate, now, snapshot), snapshot.transactionsConnected) }
              : booking && name.startsWith('booking_')
              ? runBookingTool(booking, snapshot, name, input, now)
              : booking && name === 'get_revenue_and_profit'
                ? // Booking businesses: revenue is their APPOINTMENTS, never only paid invoices.
                  runBookingTool(booking, snapshot, 'booking_money', { period: input.period }, now)
              : booking && name === 'get_business_insights'
                ? // The usual checks plus the booking checks (no-shows, cancellations, quiet days...).
                  { result: healthCheckResult([...runHealthCheck(snapshot, now), ...bookingChecks(booking, now)], snapshot.transactionsConnected) }
              : retail && name.startsWith('retail_')
              ? runRetailTool(retail, name, input, now)
              : leisure && name.startsWith('leisure_')
                ? runLeisureTool(leisure, snapshot, name, input, now)
              : leisure && name === 'get_revenue_and_profit'
                ? // Venues: income is their SALES, never only paid invoices.
                  runLeisureTool(leisure, snapshot, 'leisure_money', { period: input.period }, now)
              : leisure && name === 'get_business_insights'
                ? // Venues: only the checks that fit a venue, plus the venue's own.
                  { result: healthCheckResult(leisureHealthCheck(runHealthCheck(snapshot, now), leisure, snapshot, now), snapshot.transactionsConnected) }
              : hospitality && name.startsWith('hospitality_')
                ? runHospitalityTool(hospitality, snapshot, name, input, now)
                : hospitality && name === 'get_revenue_and_profit'
                  ? // Cafes: revenue is their SALES (app, card machine, online), never only paid invoices.
                    runHospitalityTool(hospitality, snapshot, 'hospitality_money', { period: input.period }, now)
                  : hospitality && name === 'get_business_insights'
                    ? // Cafes: only the checks that fit a cafe, plus the cafe's own (sales, margins, suppliers).
                      { result: healthCheckResult(hospitalityHealthCheck(runHealthCheck(snapshot, now), hospitality, snapshot, now), snapshot.transactionsConnected) }
                    : runTool(snapshot, name, input, now);
          if ('cards' in outcome && outcome.cards) cards.push(...outcome.cards);
          // Changes waiting for the owner's Yes / No (nothing is saved here).
          if ('actions' in outcome && outcome.actions) actions.push(...outcome.actions);
          result = outcome.result;
        } catch (e) {
          result = { error: `Lookup failed: ${e instanceof Error ? e.message : 'unknown error'}` };
        }
        chat.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
      }
    }
    // Ran out of lookups before answering.
    if (!text && chat[chat.length - 1].role === 'tool') {
      text = 'That needed a lot of looking up and I ran out of steps. Could you ask about one thing at a time?';
      chat.push({ role: 'assistant', content: text });
    }
  } catch (error) {
    if (error instanceof GroqError) {
      console.warn(`Groq error ${error.status}:`, error.message);
      if (error.status === 401 || error.status === 403) {
        return reply(503, { error: 'not_configured', message: 'The AI key on the server is not valid. Check GROQ_API_KEY.' });
      }
      // 413 on Groq's free plan usually means "too much this minute", not a broken chat.
      if (error.status === 429 || error.status === 413) {
        return reply(429, { error: 'busy', message: 'The AI is busy right now. Please try again in a minute.' });
      }
      if (error.status === 400) {
        return reply(400, { error: 'bad_request', message: 'Something went wrong with this chat. Tap "New chat" and try again.' });
      }
      return reply(502, { error: 'ai_error', message: "The AI couldn't answer right now. Please try again." });
    }
    console.warn('AI Assistant failed:', error instanceof Error ? error.message : error);
    return reply(500, { error: 'failed', message: "The AI couldn't answer right now. Please try again." });
  }

  // Unique cards, in the order they were shown.
  const seen = new Set<string>();
  const uniqueCards = cards.filter((c) => {
    const k = `${c.type}:${c.id}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  return reply(200, {
    reply: text || "I couldn't find an answer to that. Could you ask it another way?",
    cards: uniqueCards,
    // Changes the owner confirms (Yes / No) on the phone: the app saves them, not this function.
    actions,
    newMessages: chat.slice(history.length),
  });
});
