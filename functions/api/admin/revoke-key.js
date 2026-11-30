// POST /api/admin/revoke-key — deactivate a buyer API key (owner only).
// Headers:  x-admin-secret: <ADMIN_SECRET>
// Body:     { "key": "mtk_live_..." }
// Returns:  { "revoked": true, "key": "mtk_live_..." }
// The key stops working immediately; its usage history is kept.

import { corsPreflight, getKeyMeta, jsonResponse, requireAdmin } from "../_lib.js";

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
  const key = body.key;
  if (!key || typeof key !== "string") {
    return jsonResponse(400, { error: "key is required" });
  }

  const meta = await getKeyMeta(env, key);
  if (!meta) {
    return jsonResponse(404, { error: "Key not found." });
  }

  meta.active = false;
  await env.API_KEYS.put(`meta:${key}`, JSON.stringify(meta));

  return jsonResponse(200, { revoked: true, key });
}
