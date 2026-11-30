// GET /api/admin/usage?key=mtk_live_... — check a key's usage (owner or owner of the key).
// Auth (either one):
//   x-admin-secret: <ADMIN_SECRET>   (owner — can check any key), or
//   x-api-key: <the same key>        (buyer — can only check their own key)
// Returns:  { "key", "name", "plan", "monthly_quota", "active",
//             "period": "YYYY-MM", "used", "remaining" }

import {
  currentPeriod,
  corsPreflight,
  getKeyMeta,
  getUsage,
  jsonResponse,
  requireAdmin,
} from "../_lib.js";

export async function onRequestOptions() {
  return corsPreflight();
}

export async function onRequestGet(context) {
  const { request, env } = context;

  if (!env.API_KEYS) {
    return jsonResponse(500, { error: "KV binding API_KEYS is missing." });
  }

  const url = new URL(request.url);
  const key = url.searchParams.get("key");
  if (!key) {
    return jsonResponse(400, { error: "key query parameter is required" });
  }

  const isAdmin = requireAdmin(request, env);
  const isOwner = request.headers.get("x-api-key") === key;
  if (!isAdmin && !isOwner) {
    return jsonResponse(401, {
      error: "Unauthorized: send x-admin-secret or the key itself as x-api-key.",
    });
  }

  const meta = await getKeyMeta(env, key);
  if (!meta) {
    return jsonResponse(404, { error: "Key not found." });
  }

  const period = currentPeriod();
  const used = await getUsage(env, key, period);
  const quota = meta.monthly_quota;

  return jsonResponse(200, {
    key,
    name: meta.name,
    plan: meta.plan,
    monthly_quota: quota,
    active: meta.active !== false,
    period,
    used,
    remaining: Math.max(0, quota - used),
  });
}
