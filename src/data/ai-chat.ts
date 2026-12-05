// The AI Assistant chats. Every question goes to the AI on the server (Groq,
// see supabase/functions/ai-assistant), which looks up the owner's own data.
// The only thing answered on the phone is "Roster staff" on a job card: it
// shows a pick-list of the team (no AI) and saves the roster once confirmed.
//
// There's one open chat at a time. "New chat" files it under Previous chats,
// "Clear" deletes it. Previous chats are saved on this phone (for the
// signed-in owner only), so they're still there after the app is closed.
import { rosterOnJob } from '@/data/ai-roster';
import { appSnapshot } from '@/data/ai-snapshot';
import { functionError } from '@/data/connected-accounts';
import { createStore } from '@/data/store';
import { newId } from '@/lib/ids';
import { sessionStorage as phoneStorage } from '@/lib/session-storage';
import { supabase } from '@/lib/supabase';

import { rosterReply, type RosterProposal } from '../../supabase/functions/_shared/ai/roster';
import type { ActionCard, ResultCard } from '../../supabase/functions/_shared/ai/types';

export type { ActionCard };

/** How many previous chats are kept on the phone (oldest are dropped). */
const MAX_SAVED_CHATS = 30;

export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  cards: ResultCard[];
  /** The answer couldn't be fetched (shown in a warning colour, with Try again). */
  failed?: boolean;
  /** "Who do you want to roster?": the people to pick from (see confirmRoster). */
  roster?: RosterProposal;
  /** The roster was confirmed (or cancelled), so the pick-list is done. */
  rosterDone?: boolean;
  /** NexGain Hospitality: changes waiting for the owner's Yes / No (nothing is saved until Yes). */
  actions?: ActionCard[];
  /** Which of those were answered: Yes (saved) or No. */
  actionsDone?: Record<string, 'yes' | 'no'>;
};

export type Chat = {
  id: string;
  /** The first question, shortened. */
  title: string;
  messages: ChatMessage[];
  /**
   * The conversation exactly as the server returned it,
   * sent back unchanged with each question (the AI needs it to only ever grow).
   */
  history: unknown[];
  /** ISO timestamp of the last message. */
  updatedAt: string;
};

type ChatState = {
  current: Chat;
  saved: Chat[];
  sending: boolean;
};

const emptyChat = (): Chat => ({ id: newId(), title: '', messages: [], history: [], updatedAt: new Date().toISOString() });

export const aiChatStore = createStore<ChatState>({ current: emptyChat(), saved: [], sending: false });

export function useAiChat() {
  return aiChatStore.use();
}

// ---------------------------------------------------------------------------
// Saving on the phone
// ---------------------------------------------------------------------------

let storageKey: string | null = null;

/** Saves the previous chats (and the open one, filed under them) for this owner. */
function persist() {
  if (!storageKey) return;
  const { current, saved } = aiChatStore.get();
  const keep = [current, ...saved].filter((c) => c.messages.length > 0).slice(0, MAX_SAVED_CHATS);
  phoneStorage.setItem(storageKey, JSON.stringify(keep)).catch(() => {});
}

/** Loads this owner's previous chats (called after logging in). */
export async function loadSavedChats(userId: string) {
  storageKey = `nexgain-ai-chats:${userId}`;
  try {
    const raw = await phoneStorage.getItem(storageKey);
    const saved = raw ? (JSON.parse(raw) as Chat[]) : [];
    aiChatStore.set({ current: emptyChat(), saved: Array.isArray(saved) ? saved : [], sending: false });
  } catch {
    aiChatStore.set({ current: emptyChat(), saved: [], sending: false });
  }
}

/** Logging out: clear the screen (the saved chats stay on the phone for when they log back in). */
export function resetChats() {
  storageKey = null;
  aiChatStore.set({ current: emptyChat(), saved: [], sending: false });
}

// ---------------------------------------------------------------------------
// The open chat
// ---------------------------------------------------------------------------

const titleOf = (question: string) => (question.length > 60 ? `${question.slice(0, 57).trimEnd()}…` : question);

function addAnswer(answer: ChatMessage, history?: unknown[]) {
  aiChatStore.set((s) => ({
    ...s,
    sending: false,
    current: {
      ...s.current,
      messages: [...s.current.messages, answer],
      history: history ?? s.current.history,
      updatedAt: new Date().toISOString(),
    },
  }));
  persist();
}

type AssistantReply = { reply: string; cards: ResultCard[]; actions?: ActionCard[]; newMessages: unknown[] };

/** Adds the owner's message to the open chat and shows "Looking into it…". False if busy. */
function addQuestion(text: string) {
  const state = aiChatStore.get();
  if (!text || state.sending) return false;
  aiChatStore.set({
    ...state,
    sending: true,
    current: {
      ...state.current,
      title: state.current.title || titleOf(text),
      messages: [...state.current.messages, { id: newId(), role: 'user', text, cards: [] }],
    },
  });
  return true;
}

/** Asks the AI (Groq, on the server) a question, with the chat so far. */
export async function askAssistant(question: string) {
  const text = question.trim();
  const history = aiChatStore.get().current.history;
  if (!addQuestion(text)) return;

  const { data, error } = await supabase.functions.invoke<AssistantReply>('ai-assistant', {
    body: { history, message: text },
  });
  if (error || !data) {
    const { code, message } = await functionError(error, "I couldn't answer that right now. Please try again.");
    addAnswer({
      id: newId(),
      role: 'assistant',
      text:
        code === 'not_configured'
          ? "I'm not switched on yet. The business owner needs to add an AI key to the server (see the setup steps), then I'll be ready to help."
          : message,
      cards: [],
      failed: true,
    });
    return;
  }
  addAnswer(
    { id: newId(), role: 'assistant', text: data.reply, cards: data.cards ?? [], ...(data.actions?.length ? { actions: data.actions } : {}) },
    [...history, ...(data.newMessages ?? [])],
  );
}

/** "Roster staff" on a job card: shows who can be rostered on that job (no AI involved). */
export async function rosterStaffOn(jobId: string, jobLabel: string) {
  if (!addQuestion(`Roster staff on ${jobLabel}`)) return;
  try {
    const reply = rosterReply(await appSnapshot(), jobId, new Date());
    addAnswer({ id: newId(), role: 'assistant', text: reply.text, cards: [], roster: reply.roster });
  } catch (e) {
    console.warn('Roster list failed:', e instanceof Error ? e.message : e);
    addAnswer({ id: newId(), role: 'assistant', text: "I couldn't load your team just now. Please try again.", cards: [], failed: true });
  }
}

/** The owner ticked people and tapped Roster (or Cancel, with no one). */
export function confirmRoster(messageId: string, employeeIds: string[] | null) {
  const message = aiChatStore.get().current.messages.find((m) => m.id === messageId);
  const proposal = message?.roster;
  if (!proposal || message.rosterDone) return;
  aiChatStore.set((s) => ({
    ...s,
    current: { ...s.current, messages: s.current.messages.map((m) => (m.id === messageId ? { ...m, rosterDone: true } : m)) },
  }));

  if (employeeIds === null) {
    addAnswer({ id: newId(), role: 'assistant', text: 'No problem, nobody was rostered.', cards: [] });
    return;
  }
  const result = rosterOnJob(proposal.jobId, employeeIds);
  if (!result.ok) {
    addAnswer({ id: newId(), role: 'assistant', text: result.message, cards: [], failed: false });
    return;
  }
  const who = result.names.length === 1 ? result.names[0] : `${result.names.slice(0, -1).join(', ')} and ${result.names[result.names.length - 1]}`;
  addAnswer({
    id: newId(),
    role: 'assistant',
    text: `Done! ${who} ${result.names.length === 1 ? 'is' : 'are'} now rostered on ${proposal.jobLabel}, ${proposal.when}. ${result.names.length === 1 ? 'They' : 'Each of them'} will get a "New shift assigned" notification, and the job now shows as Assigned.`,
    cards: [],
  });
}

/**
 * The owner answered a change card (Yes = saved by the app, No = nothing
 * saved): the card is marked done and the result is added to the chat.
 */
export function answerAction(messageId: string, actionId: string, answer: 'yes' | 'no', resultText: string) {
  const message = aiChatStore.get().current.messages.find((m) => m.id === messageId);
  if (!message || message.actionsDone?.[actionId]) return;
  aiChatStore.set((s) => ({
    ...s,
    current: {
      ...s.current,
      messages: s.current.messages.map((m) => (m.id === messageId ? { ...m, actionsDone: { ...(m.actionsDone ?? {}), [actionId]: answer } } : m)),
    },
  }));
  addAnswer({ id: newId(), role: 'assistant', text: resultText, cards: [] });
}

/** Asks the last question again after it failed. */
export function retryLast() {
  const { messages } = aiChatStore.get().current;
  const lastQuestion = [...messages].reverse().find((m) => m.role === 'user');
  if (!lastQuestion) return;
  // Drop the failed question and its error, then ask again.
  aiChatStore.set((s) => ({
    ...s,
    current: { ...s.current, messages: s.current.messages.slice(0, s.current.messages.lastIndexOf(lastQuestion)) },
  }));
  askAssistant(lastQuestion.text);
}

/** Files the open chat under Previous chats (if it has anything in it) and starts a fresh one. */
export function newChat() {
  aiChatStore.set((s) => {
    const keep = s.current.messages.length > 0;
    return { ...s, current: emptyChat(), saved: keep ? [s.current, ...s.saved].slice(0, MAX_SAVED_CHATS) : s.saved };
  });
  persist();
}

/** Deletes the open chat (it isn't kept under Previous chats). */
export function clearChat() {
  aiChatStore.set((s) => ({ ...s, current: emptyChat() }));
  persist();
}

/** Reopens a previous chat to carry on with it. The open chat is filed away first. */
export function openChat(id: string) {
  const { saved } = aiChatStore.get();
  const chosen = saved.find((c) => c.id === id);
  if (!chosen) return;
  aiChatStore.set((s) => {
    const rest = s.saved.filter((c) => c.id !== id);
    const keep = s.current.messages.length > 0;
    return { ...s, current: chosen, saved: keep ? [s.current, ...rest] : rest };
  });
  persist();
}

export function deleteSavedChat(id: string) {
  aiChatStore.set((s) => ({ ...s, saved: s.saved.filter((c) => c.id !== id) }));
  persist();
}

export function deleteAllSavedChats() {
  aiChatStore.set((s) => ({ ...s, saved: [] }));
  persist();
}
