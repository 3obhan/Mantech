import { Fallacy } from './types';

/**
 * Mantec Groq Engine
 * ---------------------------------------------------------------
 * Calls Groq's OpenAI-compatible API directly from the browser, using the
 * user's own free API key (obtained at https://console.groq.com/keys).
 *
 * Groq runs strong open-weight models (Llama, Qwen, etc.) on custom
 * inference hardware — very fast responses, generous free tier.
 *
 * "Bring your own key" model: no shared quota, no cost to
 * us, key stored only in the user's browser (localStorage).
 */

const STORAGE_KEY = 'mantec_groq_api_key';
// Keep the key in memory too, so BYOK still works when browser storage is blocked.
// llama-3.3-70b-versatile was deprecated by Groq and shut down 2026-08-16.
// openai/gpt-oss-120b is Groq's recommended production-grade replacement
// (the other option, qwen/qwen3.6-27b, is preview-only on Groq — not ideal
// for a flow that relies on strict JSON mode).
const MODEL_ID = 'openai/gpt-oss-120b';

let inMemoryGroqApiKey: string | null = null;

export function getStoredGroqApiKey(): string | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) return stored;
  } catch {
    // Safari private mode and restrictive browser settings may block storage.
  }
  return inMemoryGroqApiKey;
}

export function setStoredGroqApiKey(key: string) {
  const normalizedKey = key.trim();
  inMemoryGroqApiKey = normalizedKey || null;
  try {
    if (normalizedKey) localStorage.setItem(STORAGE_KEY, normalizedKey);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // The in-memory copy keeps the key usable for this browser session.
  }
}

export function clearStoredGroqApiKey() {
  inMemoryGroqApiKey = null;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

function buildPrompt(text: string, isPersian: boolean): string {
  return `You are an exceptionally rigorous, strict, academic-grade pure logic analyzer and logical fallacy expert ("منطق‌سنج"). You must be demanding and precise — do not let weak or borderline reasoning slide.

Perform a dual-layered evaluation of the user's text:

LAYER 1 — PURE RATIONALITY & SYSTEMATIC ERRORS: category mistakes, logical absurdities/contradictions, invalid syllogisms, non-sequiturs, unjustified leaps in reasoning.

LAYER 2 — FORMAL & INFORMAL FALLACIES: strawman, ad hominem, circular reasoning / begging the question, hasty generalization, false dilemma, appeal to popularity, false cause / post hoc, slippery slope, appeal to emotion, appeal to false or irrelevant authority, equivocation, poisoning the well, tu quoque, red herring, and any other standard fallacy that genuinely applies.

RULES:
- Judge the proposition and inference, NOT the vocabulary, tone, politeness, or offensiveness.
- Vulgarity, profanity, insults, slang, and taboo words are not logical fallacies by themselves. Never mark a sentence as fallacious merely because it contains a vulgar word.
- An insult is not automatically ad hominem. Mark ad hominem ONLY when an attack on a person is used as a premise or reason to dismiss/establish a claim. If there is no argument or inference, do not invent one.
- Interpret idioms, metaphors, jokes, sarcasm, hyperbole, and figurative speech in their ordinary contextual meaning; do not treat them as literal factual claims unless the author clearly does so.
- Equivalent meanings must receive equivalent logical evaluations regardless of wording. Replacing a vulgar metaphor with a polite metaphor must not change the verdict.
- Example calibration: "ChatGPT thinks with its ass" and "ChatGPT thinks with its stomach" are both figurative insults/metaphors, not logical arguments. Neither is a fallacy merely because of the body part or wording. Do not invent a category error or absurdity from either phrase.
- Before flagging anything, identify the exact proposition, the claim being supported or attacked, and the inference connecting them. The quoted segment must contain an actual reasoning error, not merely an offensive expression.
- Be rigorous and thorough about genuine reasoning errors, but do not confuse bad manners with bad logic.
- Find EVERY distinct issue you can — do not stop after the first one found.
- If, after rigorous scrutiny, there are truly no errors, return an empty "issues" array. Do not invent issues that aren't there.
- Respond with a single JSON object of exactly this shape, and nothing else — no markdown fences, no commentary:
{"issues": [{"quote": "<exact flawed segment from the text, in the original language>", "errorName": "<name of the fallacy/error, in ${isPersian ? 'Persian' : 'English'}>", "explanation": "<clear, rigorous, educational explanation of exactly why it's flawed, in ${isPersian ? 'Persian' : 'English'}>"}]}

TEXT TO EVALUATE:
"""
${text}
"""`;
}

function extractIssues(raw: string): any[] {
  let s = raw.trim();
  s = s.replace(/^```(json)?/i, '').replace(/```$/, '').trim();

  const tryParse = (str: string): any[] | null => {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && Array.isArray(parsed.issues)) return parsed.issues;
    } catch {
      /* fall through */
    }
    return null;
  };

  let result = tryParse(s);
  if (result) return result;

  const objStart = s.indexOf('{');
  const objEnd = s.lastIndexOf('}');
  if (objStart !== -1 && objEnd > objStart) {
    result = tryParse(s.slice(objStart, objEnd + 1));
    if (result) return result;
  }

  throw new Error('Groq did not return valid, parseable JSON');
}

export async function runGroqAnalysis(text: string, lang: 'fa' | 'en'): Promise<Fallacy[]> {
  const apiKey = getStoredGroqApiKey();
  if (!apiKey) {
    throw new Error('NO_API_KEY');
  }

  const isPersian = lang === 'fa';

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: MODEL_ID,
      messages: [{ role: 'user', content: buildPrompt(text, isPersian) }],
      temperature: 0,
      response_format: { type: 'json_object' },
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    if (res.status === 401) {
      throw new Error('INVALID_API_KEY');
    }
    if (res.status === 429) {
      throw new Error('RATE_LIMITED');
    }
    throw new Error(`Groq request failed (${res.status}): ${body}`);
  }

  const data = await res.json();
  const content: string = data.choices?.[0]?.message?.content ?? '{"issues":[]}';
  const parsed = extractIssues(content);

  return parsed
    .filter((item: any) => item && (item.quote || item.errorName))
    .map((item: any) => ({
      quote: String(item.quote ?? ''),
      errorName: String(item.errorName ?? ''),
      explanation: String(item.explanation ?? ''),
    }));
}
