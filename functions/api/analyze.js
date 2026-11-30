// POST /api/analyze — the sellable Mantech analysis endpoint.
// Headers:  x-api-key: <buyer's key>
// Body:     { "text": "...", "lang": "fa" | "en" }
// Returns:  { "issues": [{ "quote", "errorName", "explanation" }],
//             "usage": { "used", "quota", "remaining", "period" } }

import {
  CORS_HEADERS,
  MAX_TEXT_LENGTH,
  currentPeriod,
  corsPreflight,
  getKeyMeta,
  getUsage,
  jsonResponse,
  recordUsage,
  runGeminiAnalysis,
} from "./_lib.js";

export async function onRequestOptions() {
  return corsPreflight();
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    if (!env.API_KEYS) {
      return jsonResponse(500, {
        error: "Server misconfigured: KV binding API_KEYS is missing.",
      });
    }

    // 1. Buyer API key
    const apiKey = request.headers.get("x-api-key");
    if (!apiKey) {
      return jsonResponse(401, { error: "Missing x-api-key header." });
    }
    const meta = await getKeyMeta(env, apiKey);
    if (!meta || meta.active === false) {
      return jsonResponse(401, { error: "Invalid or revoked API key." });
    }

    // 2. Monthly quota (resets automatically — usage is stored per YYYY-MM)
    const period = currentPeriod();
    const used = await getUsage(env, apiKey, period);
    const quota = meta.monthly_quota;
    if (used >= quota) {
      return jsonResponse(429, {
        error: "Monthly quota exceeded.",
        quota,
        used,
        remaining: 0,
        period,
      });
    }

    // 3. Input
    const body = await request.json().catch(() => ({}));
    const text = body.text;
    const lang = body.lang === "en" ? "en" : "fa";

    if (!text || typeof text !== "string" || !text.trim()) {
      return jsonResponse(400, { error: "text is required" });
    }
    if (text.length > MAX_TEXT_LENGTH) {
      return jsonResponse(400, {
        error: `text is too long (max ${MAX_TEXT_LENGTH} characters)`,
      });
    }

    // 4. Analyze (Gemini, server key — the buyer never sees it)
    let issues;
    try {
      issues = await runGeminiAnalysis(env, text, lang === "fa");
    } catch (e) {
      if (e.message === "NO_GEMINI_KEY") {
        return jsonResponse(500, { error: "Server missing GEMINI_API_KEY." });
      }
      if (e.message === "RATE_LIMITED") {
        return jsonResponse(502, {
          error: "Gemini is rate limited, try again shortly.",
        });
      }
      return jsonResponse(502, { error: e.message });
    }

    // 5. Count the analysis against the buyer's quota (only on success)
    const usedAfter = await recordUsage(env, apiKey, period);

    return jsonResponse(200, {
      issues,
      usage: {
        used: usedAfter,
        quota,
        remaining: Math.max(0, quota - usedAfter),
        period,
      },
    });
  } catch (err) {
    return jsonResponse(500, { error: err.message || "An error occurred" });
  }
}
