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
  const lang = isPersian ? 'Persian' : 'English';
  const catalog = isPersian ? `
مغالطات صوری: اثبات تالی، نفی مقدم، حدوسط توزیع‌نشده و صور نادرست قیاس.
حمله و انحراف: حمله به شخص، تو هم همین، پهلوان‌پنبه، انحراف از موضوع، تمسک به مرجع حتی خارج از تخصص، احساسات/ترس/ترحم/تعصب، اکثریت/سنت، جهل، طبیعت و مضحکه.
مغالطات استدلالی: مصادره به مطلوب، دور، شیب لغزنده، دوراهی کاذب، تعمیم شتاب‌زده/مطلق، ابهام لفظی/نحوی، ترکیب/تقسیم، پرسش طلب‌دار، اسکاتلندی واقعی، جابه‌جایی هدف، استثنای ویژه، تعادل/هم‌ارزی کاذب، قمارباز، نرخ پایه، تگزاس‌شارپ‌شوتر، تک‌علتی، ژنتیک، هزینه هدررفته، انتخاب گزینشی و مغالطه مغالطه.
خطاهای علّی: پس از این، همراهی به‌جای علیت، همبستگی به‌جای علیت، وارونگی علت و معلول و نادیده‌گرفتن علت مشترک.
ایرادهای factual: تعارض با واقعیت تثبیت‌شده، ناممکن فیزیکی/منطقی، ادعای بی‌پشتوانه، تناقض درون‌متنی، آمار گمراه‌کننده و قطعیت ناموجه درباره آینده.` : `
Formal: affirming the consequent, denying the antecedent, undistributed middle, invalid syllogisms.
Attack/diversion: ad hominem, tu quoque, straw man, red herring, appeal to authority including outside expertise, appeal to emotion/fear/pity/prejudice, popularity/tradition, ignorance, nature, ridicule.
Reasoning: begging the question, circular reasoning, slippery slope, false dilemma, hasty/absolute generalization, equivocation/amphiboly, composition/division, loaded question, no true Scotsman, moving goalposts, special pleading, false balance/equivalence, gambler's fallacy, base-rate fallacy, Texas sharpshooter, single cause, genetic fallacy, sunk cost, cherry-picking, fallacy fallacy.
Causal: post hoc, cum hoc, correlation/causation confusion, reversing cause and effect, ignoring common cause.
Factual/rational: conflict with established facts, physical/logical impossibility, unsupported claims, internal contradictions, misleading statistics, unjustified certainty about future/unknowable matters.`;
  return `You are a rigorous logical critic. Analyze in ${lang}.
TEXT: """
${text}
"""
Check all categories: ${catalog}
MANDATORY RULES:
- First decide whether the text contains an argument, factual claim, or merely a standalone sentence, metaphor, joke, insult, question, or emotion. A sentence is not automatically an argument.
- Never infer a fallacy from vocabulary, profanity, tone, metaphor, sarcasm, or unusual wording alone.
- Before reporting a fallacy, identify the exact claim, premises, and inference. If absent, do not invent them.
- Do not force a fallacy onto the text. Empty results are correct when no genuine defect exists.
- Unsupported claims are not automatically fallacies; distinguish unsupported assertions from fallacious reasoning.
- Distinguish logical errors, factual errors, unsupported claims, and ambiguity.
- Contradiction requires genuinely incompatible propositions; causal fallacies require an actual causal claim.
- Hasty generalization requires an inadequate sample; single-cause requires an unjustified exclusive/sufficient cause; equivocation requires an inference shifting between meanings.
- Authority is fallacious only when it substitutes for evidence or is outside relevant expertise.
- Do not duplicate one issue under several labels. Quote exact words and explain the defect using the text.
- For each issue include quote, errorName, explanation, and suggestion.
Return ONLY JSON with an issues array. Each issue must contain string fields quote, errorName, explanation, suggestion. If there are no genuine defects, return an empty issues array.
  }`;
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
      suggestion: String(item.suggestion ?? ''),
    }));
}
