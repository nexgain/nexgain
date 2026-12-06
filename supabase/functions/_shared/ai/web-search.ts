// The AI Assistant's web search, for questions outside the app ("find me a
// chemical supplier on the Gold Coast", "what's the award rate for a casual
// hairdresser", "is there a public holiday next Monday").
//
// It's a separate request to Groq using its built-in "browser_search" tool
// (https://console.groq.com/docs/browser-search: supported by
// openai/gpt-oss-120b, the model the assistant already uses; same GROQ_API_KEY,
// nothing else to set up). Only the search words are sent: never any of the
// business's own data.
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const SEARCH_MODEL = 'openai/gpt-oss-120b';
/** Also supports browser_search (tried if the main model's search fails). */
const BACKUP_MODEL = 'openai/gpt-oss-20b';

export const WEB_SEARCH_TOOL = {
  name: 'search_the_web',
  description:
    'Search the internet for anything outside the business\'s own data that needs current, local or specific facts: suppliers or businesses in a place, prices, rules and rates (award wages, tax, GST, licences), public holidays, news, how-to. Returns what was found with the web addresses it came from. Write the query in plain words and include the place if it matters (e.g. "pool chemical suppliers Gold Coast QLD"). NEVER put the owner\'s private business data (clients, staff, money) in the query.',
  input_schema: {
    type: 'object',
    properties: { query: { type: 'string', description: 'What to search for.' } },
    required: ['query'],
    additionalProperties: false,
  },
} as const;

const SEARCH_INSTRUCTIONS = `You search the web for a small Australian business owner and report what you find.
- Search, then answer in plain English in a few short points.
- Only give business names, addresses, phone numbers, prices and facts that appear in the search results. Never make any up. If the results don't show something, say so.
- For each business or fact, give the website address (URL) it came from.
- Prefer Australian sources and results near the place asked about.`;

export async function runWebSearch(apiKey: string, query: string): Promise<{ result: unknown }> {
  const q = query.trim().slice(0, 300);
  if (!q) return { result: { error: 'No search words.' } };
  // Groq's search sometimes fails on their side ("500 Internal Server Error", or
  // "output_parse_failed" when the big model fumbles a search step). The smaller
  // model goes first: it has its own per-minute allowance on Groq's free plan, so
  // searches don't use up the main assistant's. Then the other ways, before giving up.
  const attempts: { model: string; toolChoice: 'required' | 'auto'; system: boolean }[] = [
    { model: BACKUP_MODEL, toolChoice: 'required', system: true },
    { model: BACKUP_MODEL, toolChoice: 'auto', system: false },
    { model: SEARCH_MODEL, toolChoice: 'auto', system: false },
  ];
  let lastStatus = 0;
  for (const [i, a] of attempts.entries()) {
    try {
      const res = await fetch(GROQ_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: a.model,
          // Some set-ups don't like a separate instructions message with search: put them in the question instead.
          messages: a.system
            ? [
                { role: 'system', content: SEARCH_INSTRUCTIONS },
                { role: 'user', content: q },
              ]
            : [{ role: 'user', content: `${SEARCH_INSTRUCTIONS}\n\nSearch the web for: ${q}` }],
          tools: [{ type: 'browser_search' }],
          tool_choice: a.toolChoice,
          reasoning_effort: 'low',
          max_completion_tokens: 4000,
        }),
      });
      const json = await res.json().catch(() => ({}));
      lastStatus = res.status;
      if (!res.ok) {
        // Groq's own words (no business data is ever in a search).
        console.warn(`Web search attempt ${i + 1} (${a.model}, ${a.toolChoice}) failed (${res.status}):`, JSON.stringify(json?.error ?? json).slice(0, 500));
        // Bad key: trying again won't help. Busy (429): only a different model can help.
        if (res.status === 401 || res.status === 403) break;
        if (res.status === 429 && attempts[i + 1]?.model === a.model) {
          const other = attempts.findIndex((x, j) => j > i && x.model !== a.model);
          if (other < 0) break;
          attempts.splice(i + 1, other - i - 1);
        }
        continue;
      }
      const answer = (json?.choices?.[0]?.message?.content ?? '').trim();
      if (!answer) {
        console.warn(`Web search attempt ${i + 1} (${a.model}) gave an empty answer.`);
        continue;
      }
      return { result: { query: q, found: answer, note: 'From a live web search. Only repeat names, numbers and links that are in "found", and include the links.' } };
    } catch (e) {
      console.warn(`Web search attempt ${i + 1} failed:`, e instanceof Error ? e.message : e);
    }
  }
  return {
    result: {
      error: lastStatus === 429 ? 'The web search is busy right now.' : 'The web search is not available right now.',
      instructions:
        "Tell the owner you couldn't search the web just now (they can try again in a minute). Give general guidance only, with NO business names, phone numbers or prices, and suggest where they could look (e.g. Google Maps, Yellow Pages, the supplier's industry association).",
    },
  };
}
