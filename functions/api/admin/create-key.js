// POST /api/admin/create-key — issue a new buyer API key (owner only).
// Headers:  x-admin-secret: <ADMIN_SECRET>
// Body:     { "name": "Acme News", "plan": "starter" | "pro" | "free",
//             "monthly_quota": 5000 }   (monthly_quota is optional;
//                                        it overrides the plan's quota)
// Returns:  { "api_key": "mtk_live_...", "name", "plan",
//             "monthly_quota", "active", "created_at" }
//
// Keep the returned api_key secret and send it to the buyer yourself.
// Plans and their default quotas live in ../_lib.js (PLANS).

import {
  PLANS,
  corsPreflight,
  jsonResponse,
  newApiKey,
  requireAdmin,
} from "../_lib.js";

export async function onRequestOptions() {
  return corsPreflight();
}

export async function onRequestPost(context) {
  const { request, env } = context;

  if (!requireAdmin(request, env)) {
    return jsonResponse(401, {
      error: "Unauthorized: bad or missing x-admin-secret.",
    });
  }
  if (!env.API_KEYS) {
    return jsonResponse(500, { error: "KV binding API_KEYS is missing." });
  }

  const body = await request.json().catch(() => ({}));
  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim()
      : "Unnamed key";
  const plan = typeof body.plan === "string" ? body.plan : "starter";
  const planDef = PLANS[plan];
  const monthly_quota =
    Number.isInteger(body.monthly_quota) && body.monthly_quota > 0
      ? body.monthly_quota
      : planDef
        ? planDef.monthly_quota
        : 1000;

  const key = newApiKey();
  const meta = {
    name,
    plan: planDef ? plan : "custom",
    monthly_quota,
    active: true,
    created_at: new Date().toISOString(),
  };

  await env.API_KEYS.put(`meta:${key}`, JSON.stringify(meta));

  return jsonResponse(201, { api_key: key, ...meta });
}
