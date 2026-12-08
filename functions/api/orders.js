import { verifyAdminAuth } from "./upload-image.js";
import { logAuditEvent, maskOrderForAdmin } from "../_lib/privacy.js";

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

const ALLOWED_ORDER_STATUSES = new Set(["Processing", "Confirmed", "Dispatched", "Delivered", "Cancelled"]);

/**
 * GET /api/orders — Admin-only list of all shop_orders.
 */
export async function onRequestGet(context) {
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
  const limitRaw = parseInt(url.searchParams.get("limit") || "50", 10);
  const offsetRaw = parseInt(url.searchParams.get("offset") || "0", 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 50;
  const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;

  const res = await fetch(
    `${cfg.supabaseUrl}/rest/v1/shop_orders?select=*&order=created_at.desc&limit=${limit + 1}&offset=${offset}`,
    {
      method: "GET",
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        Prefer: "count=exact"
      }
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    return jsonResponse({ ok: false, error: "ORDERS_FETCH_FAILED", message: errText }, 502);
  }

  const contentRange = res.headers.get("Content-Range") || "";
  const totalCountMatch = contentRange.match(/\/(\d+)$/);
  const rows = await res.json().catch(() => []);
  const list = Array.isArray(rows) ? rows : [];
  const hasMore = list.length > limit;
  const sliced = hasMore ? list.slice(0, limit) : list;
  const orders = sliced.map(maskOrderForAdmin);
  const totalCount = totalCountMatch ? Number(totalCountMatch[1]) : offset + orders.length;

  await logAuditEvent(env, {
    actorId: authCheck.user?.id || null,
    actorRole: authCheck.user?.role || "admin",
    action: "ADMIN_LIST_ORDERS",
    resourceType: "shop_orders",
    meta: { limit, offset, count: orders.length }
  });

  return jsonResponse({ ok: true, orders, limit, offset, hasMore, totalCount }, 200);
}

/**
 * POST /api/orders — Admin-only order_status update.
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

  const id = String(body?.id || "").trim();
  const orderStatus = String(body?.order_status || "").trim();
  if (!id || !ALLOWED_ORDER_STATUSES.has(orderStatus)) {
    return jsonResponse({ ok: false, error: "INVALID_ORDER_UPDATE" }, 400);
  }

  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/shop_orders?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=representation"
    },
    body: JSON.stringify({ order_status: orderStatus, updated_at: new Date().toISOString() })
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    return jsonResponse({ ok: false, error: "ORDER_UPDATE_FAILED", message: errText }, 502);
  }

  const rows = await res.json().catch(() => []);
  return jsonResponse({ ok: true, order: Array.isArray(rows) ? rows[0] : null }, 200);
}
