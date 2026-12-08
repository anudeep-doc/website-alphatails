import { verifyAdminAuth } from "./upload-image.js";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function getSupabaseAdminConfig(env = {}) {
  const supabaseUrl =
    typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey =
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  return { supabaseUrl, serviceKey, configured: Boolean(supabaseUrl && serviceKey) };
}

async function deactivateServiceById(cfg, serviceId) {
  const id = String(serviceId || "").trim();
  if (!id) {
    return jsonResponse({ ok: false, error: "SERVICE_ID_REQUIRED" }, 400);
  }

  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/services?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=representation"
    },
    body: JSON.stringify({ is_active: false })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    return jsonResponse({ ok: false, error: "SERVICE_DELETE_FAILED", message: errText }, 502);
  }

  const rows = await res.json().catch(() => []);
  return jsonResponse({ ok: true, deleted: true, id, service: Array.isArray(rows) ? rows[0] || null : null }, 200);
}

/**
 * DELETE /api/services?id=...
 * Admin-only endpoint to deactivate/delete a service row in Supabase.
 */
export async function onRequestDelete(context) {
  const { request, env } = context;
  const authCheck = await verifyAdminAuth(request, env);
  if (!authCheck.authorized) {
    return jsonResponse({ ok: false, error: authCheck.error || "UNAUTHORIZED" }, authCheck.status || 401);
  }

  const cfg = getSupabaseAdminConfig(env);
  if (!cfg.configured) {
    return jsonResponse({ ok: false, error: "SUPABASE_NOT_CONFIGURED" }, 503);
  }

  const url = new URL(request.url);
  let bodyId = "";
  try {
    if ((request.headers.get("Content-Type") || "").toLowerCase().includes("application/json")) {
      const body = await request.json();
      bodyId = String(body?.id || "").trim();
    }
  } catch (_) {}

  const id = bodyId || String(url.searchParams.get("id") || "").trim();
  return deactivateServiceById(cfg, id);
}

/**
 * POST /api/services
 * Admin-only endpoint to update or delete clinic/grooming/boarding services in Supabase.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE", message: "Content-Type: application/json required." }, 415);
  }

  const authCheck = await verifyAdminAuth(request, env);
  if (!authCheck.authorized) {
    return jsonResponse({ ok: false, error: authCheck.error || "UNAUTHORIZED" }, authCheck.status || 401);
  }

  const cfg = getSupabaseAdminConfig(env);
  if (!cfg.configured) {
    return jsonResponse({ ok: false, error: "SUPABASE_NOT_CONFIGURED" }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ ok: false, error: "INVALID_JSON" }, 400);
  }

  if (String(body?.action || "").trim().toLowerCase() === "delete") {
    return deactivateServiceById(cfg, body?.id);
  }

  // Batch update support: { updates: [{ id, name?, price }, ...] }
  if (Array.isArray(body?.updates)) {
    const updates = body.updates;
    if (updates.length === 0 || updates.length > 250) {
      return jsonResponse({ ok: false, error: "INVALID_BATCH_PAYLOAD", message: "updates must contain 1 to 250 items." }, 400);
    }

    const normalized = [];
    for (const item of updates) {
      const itemId = String(item?.id || "").trim();
      const itemPrice = Number(item?.price);
      const hasNameProp = Object.prototype.hasOwnProperty.call(item || {}, "name");
      const itemName = typeof item?.name === "string" ? item.name.trim().slice(0, 200) : "";
      // Ignore items with blank/empty-space names during batch save
      if (hasNameProp && !itemName) {
        continue;
      }
      if (!itemId || !Number.isFinite(itemPrice) || itemPrice < 0) {
        return jsonResponse({ ok: false, error: "INVALID_BATCH_ITEM", message: "Each item requires valid id and non-negative price." }, 400);
      }
      const patch = {
        price: Number(itemPrice.toFixed(2)),
        base_price: Number(itemPrice.toFixed(2))
      };
      if (itemName) patch.name = itemName;
      normalized.push({ id: itemId, patch });
    }

    if (normalized.length === 0) {
      return jsonResponse({ ok: true, updatedCount: 0, services: [], ignoredBlankCount: updates.length }, 200);
    }

    const results = await Promise.all(
      normalized.map(async ({ id: itemId, patch }) => {
        const r = await fetch(`${cfg.supabaseUrl}/rest/v1/services?id=eq.${encodeURIComponent(itemId)}`, {
          method: "PATCH",
          headers: {
            apikey: cfg.serviceKey,
            Authorization: `Bearer ${cfg.serviceKey}`,
            "Content-Type": "application/json",
            Prefer: "return=representation"
          },
          body: JSON.stringify(patch)
        });
        if (!r.ok) {
          const errText = await r.text().catch(() => `HTTP ${r.status}`);
          throw new Error(`Service ${itemId}: ${errText}`);
        }
        const rows = await r.json().catch(() => []);
        return Array.isArray(rows) ? rows[0] : null;
      })
    ).catch((err) => ({ __batchError: err.message }));

    if (results && results.__batchError) {
      return jsonResponse({ ok: false, error: "BATCH_SERVICE_UPDATE_FAILED", message: results.__batchError }, 502);
    }

    return jsonResponse({ ok: true, updatedCount: results.length, services: results }, 200);
  }

  const id = String(body?.id || "").trim();
  const price = Number(body?.price);
  const hasNameProp = Object.prototype.hasOwnProperty.call(body || {}, "name");
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 200) : "";

  if (!id) {
    return jsonResponse({ ok: false, error: "SERVICE_ID_REQUIRED" }, 400);
  }
  if (hasNameProp && !name) {
    return jsonResponse({ ok: true, ignored: true, message: "Blank service name ignored." }, 200);
  }
  if (!Number.isFinite(price) || price < 0) {
    return jsonResponse({ ok: false, error: "INVALID_PRICE" }, 400);
  }

  const updatePayload = {
    price: Number(price.toFixed(2)),
    base_price: Number(price.toFixed(2))
  };
  if (name) {
    updatePayload.name = name;
  }

  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/services?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=representation"
    },
    body: JSON.stringify(updatePayload)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    return jsonResponse({ ok: false, error: "SERVICE_UPDATE_FAILED", message: errText }, 502);
  }

  const rows = await res.json().catch(() => []);
  return jsonResponse({ ok: true, service: Array.isArray(rows) ? rows[0] : null }, 200);
}
