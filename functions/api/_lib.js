// Shared helpers for the Mantech sellable API (Cloudflare Pages Functions).
// Files starting with "_" under functions/ are NOT routed — they are modules.
// Prompt ported from src/geminiAnalyzer.ts so the API analyzes exactly
// like the Mantech app itself (model gemini-2.5-flash, temperature 0).

export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, X-API-Key, X-Admin-Secret",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

// Plans — monthly analysis quota per API key. Prices are only a suggestion;
// set your own prices (see README-API-fa.md).
export const PLANS = {
  free: { monthly_quota: 100, label: "Free" },
  starter: { monthly_quota: 1000, label: "Starter" },
  pro: { monthly_quota: 10000, label: "Pro" },
};

export const MODEL_ID = "gemini-2.5-flash";
export const MAX_TEXT_LENGTH = 8000;

export function jsonResponse(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS, ...extraHeaders },
  });
}

export function corsPreflight() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export function currentPeriod() {
  return new Date().toISOString().slice(0, 7); // "YYYY-MM"
}

export function newApiKey() {
  const hex = crypto.randomUUID().replace(/-/g, "");
  return `mtk_live_${hex}`;
}

export function requireAdmin(request, env) {
  const secret = request.headers.get("x-admin-secret");
  return !!env.ADMIN_SECRET && !!secret && secret === env.ADMIN_SECRET;
}

// --- KV storage (binding name: API_KEYS) ---
//   meta:<apiKey>            -> {"name","plan","monthly_quota","active","created_at"}
//   usage:<apiKey>:<YYYY-MM> -> number of analyses used that month

export async function getKeyMeta(env, apiKey) {
  if (!env.API_KEYS) return null;
  const raw = await env.API_KEYS.get(`meta:${apiKey}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function getUsage(env, apiKey, period) {
  if (!env.API_KEYS) return 0;
  const raw = await env.API_KEYS.get(`usage:${apiKey}:${period}`);
  return raw ? parseInt(raw, 10) || 0 : 0;
}

export async function recordUsage(env, apiKey, period) {
  if (!env.API_KEYS) return 0;
  const used = (await getUsage(env, apiKey, period)) + 1;
  await env.API_KEYS.put(`usage:${apiKey}:${period}`, String(used));
  return used;
}

// --- Gemini analysis (prompt from src/geminiAnalyzer.ts) ---

export function buildPrompt(text, isPersian) {
  return `You are an exceptionally rigorous, strict, academic-grade pure logic analyzer and logical fallacy expert ("منطق‌سنج"). You must be demanding and precise — do not let weak or borderline reasoning slide.

Perform a dual-layered evaluation of the user's text:

LAYER 1 — PURE RATIONALITY & SYSTEMATIC ERRORS: category mistakes, logical absurdities/contradictions, invalid syllogisms, non-sequiturs, unjustified leaps in reasoning.

LAYER 2 — FORMAL & INFORMAL FALLACIES: strawman, ad hominem, circular reasoning / begging the question, hasty generalization, false dilemma, appeal to popularity, false cause / post hoc, slippery slope, appeal to emotion, appeal to false or irrelevant authority, equivocation, poisoning the well, tu quoque, red herring, and any other standard fallacy that genuinely applies.

RULES:
- Be strict and thorough: actively look for subtle, implicit fallacies, not just the obvious ones. Do not under-report.
- Be fair: do not flag genuine artistic language, metaphor, humor, or plainly-labeled opinion as a logical error unless it's presented as a literal logical claim.
- Find EVERY distinct issue you can — do not stop after the first one found.
- If, after rigorous scrutiny, there are truly no errors, return an empty "issues" array. Do not invent issues that aren't there.
- Respond with a single JSON object of exactly this shape, and nothing else — no markdown fences, no commentary:
{"issues": [{"quote": "<exact flawed segment from the text, in the original language>", "errorName": "<name of the fallacy/error, in ${isPersian ? "Persian" : "English"}>", "explanation": "<clear, rigorous, educational explanation of exactly why it's flawed, in ${isPersian ? "Persian" : "English"}>"}]}

TEXT TO EVALUATE:

"""
${text}
"""`;
}

const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    issues: {
      type: "array",
      items: {
        type: "object",
        properties: {
          quote: { type: "string" },
          errorName: { type: "string" },
          explanation: { type: "string" },
        },
        required: ["quote", "errorName", "explanation"],
      },
    },
  },
  required: ["issues"],
};

function extractIssues(raw) {
  let s = String(raw || "").trim();
  s = s.replace(/^```(json)?/i, "").replace(/```$/, "").trim();

  const tryParse = (str) => {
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

  const objStart = s.indexOf("{");
  const objEnd = s.lastIndexOf("}");
  if (objStart !== -1 && objEnd > objStart) {
    result = tryParse(s.slice(objStart, objEnd + 1));
    if (result) return result;
  }

  throw new Error("Gemini did not return valid, parseable JSON");
}

export async function runGeminiAnalysis(env, text, isPersian) {
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("NO_GEMINI_KEY");

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_ID}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: buildPrompt(text, isPersian) }] }],
      generationConfig: {
        temperature: 0,
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    if (res.status === 429) throw new Error("RATE_LIMITED");
    throw new Error(`Gemini request failed (${res.status}): ${body.slice(0, 300)}`);
  }

  const data = await res.json();
  const content = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{"issues":[]}';
  const parsed = extractIssues(content);

  return parsed
    .filter((item) => item && (item.quote || item.errorName))
    .map((item) => ({
      quote: String(item.quote ?? ""),
      errorName: String(item.errorName ?? ""),
      explanation: String(item.explanation ?? ""),
    }));
}
