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
  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  return { supabaseUrl, serviceKey, configured: Boolean(supabaseUrl && serviceKey) };
}

/**
 * POST /api/products — Admin-only product mutations (create, update, delete, bulk_upsert).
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

  const action = String(body?.action || "").trim();
  const sbHeaders = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    "Content-Type": "application/json",
    Prefer: "return=representation"
  };

  if (action === "create") {
    const payload = body?.payload;
    if (!payload || typeof payload !== "object") {
      return jsonResponse({ ok: false, error: "INVALID_PAYLOAD" }, 400);
    }
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/products`, {
      method: "POST",
      headers: sbHeaders,
      body: JSON.stringify([payload])
    });
    const rows = await res.json().catch(() => []);
    if (!res.ok) return jsonResponse({ ok: false, error: "PRODUCT_CREATE_FAILED", message: rows?.message || `HTTP ${res.status}` }, 502);
    return jsonResponse({ ok: true, data: rows }, 201);
  }

  if (action === "update") {
    const id = String(body?.id || "").trim();
    const updatePayload = body?.payload;
    if (!id || !updatePayload || typeof updatePayload !== "object") {
      return jsonResponse({ ok: false, error: "INVALID_PAYLOAD" }, 400);
    }
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/products?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: sbHeaders,
      body: JSON.stringify(updatePayload)
    });
    const rows = await res.json().catch(() => []);
    if (!res.ok) return jsonResponse({ ok: false, error: "PRODUCT_UPDATE_FAILED", message: rows?.message || `HTTP ${res.status}` }, 502);
    return jsonResponse({ ok: true, data: rows }, 200);
  }

  if (action === "delete") {
    const id = String(body?.id || "").trim();
    if (!id) return jsonResponse({ ok: false, error: "PRODUCT_ID_REQUIRED" }, 400);
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/products?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}`, Prefer: "return=minimal" }
    });
    if (!res.ok) return jsonResponse({ ok: false, error: "PRODUCT_DELETE_FAILED" }, 502);
    return jsonResponse({ ok: true }, 200);
  }

  if (action === "bulk_upsert") {
    const payloads = Array.isArray(body?.payloads) ? body.payloads : [];
    if (payloads.length === 0 || payloads.length > 500) {
      return jsonResponse({ ok: false, error: "INVALID_BULK_PAYLOAD" }, 400);
    }
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/products?on_conflict=sku`, {
      method: "POST",
      headers: { ...sbHeaders, Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(payloads)
    });
    const rows = await res.json().catch(() => []);
    if (!res.ok) return jsonResponse({ ok: false, error: "BULK_UPSERT_FAILED", message: rows?.message || `HTTP ${res.status}` }, 502);
    return jsonResponse({ ok: true, data: rows }, 200);
  }

  return jsonResponse({ ok: false, error: "UNSUPPORTED_ACTION" }, 400);
}
