// NexGain E-commerce: one short answer from the AI the app already uses
// (Groq, openai/gpt-oss-120b, with the smaller model when the main one is
// busy). Used for drafts the owner always reviews before anything is sent or
// saved: customer replies, review replies, product descriptions, captions.
// Secret: GROQ_API_KEY (the same one the AI Assistant uses).
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL = 'openai/gpt-oss-120b';
const BACKUP_MODEL = 'openai/gpt-oss-20b';

export class AiNotSetUp extends Error {}

export async function aiText(system: string, user: string, maxTokens = 900): Promise<string> {
  const key = Deno.env.get('GROQ_API_KEY')?.trim();
  if (!key) throw new AiNotSetUp('The AI isn’t set up yet (GROQ_API_KEY).');
  let model = MODEL;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature: 0.4,
        max_completion_tokens: maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) return String(json?.choices?.[0]?.message?.content ?? '').trim();
    if ((res.status === 429 || res.status === 413) && model !== BACKUP_MODEL) {
      model = BACKUP_MODEL;
      continue;
    }
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }
    throw new Error(json?.error?.message ?? `AI error ${res.status}`);
  }
  throw new Error('The AI is busy. Please try again in a minute.');
}
