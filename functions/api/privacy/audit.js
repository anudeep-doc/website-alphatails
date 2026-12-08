import { verifyAdminAuth } from "../upload-image.js";
import { getSupabaseAdminConfig, jsonResponse, logAuditEvent } from "../../_lib/privacy.js";

const ALLOWED_CLIENT_AUDIT_ACTIONS = new Set([
  "ADMIN_EXPORT_CSV",
  "ADMIN_VIEW_LOGS"
]);

/**
 * GET /api/privacy/audit — Admin-only viewer for recent immutable audit_logs.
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
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 50;

  const res = await fetch(
    `${cfg.supabaseUrl}/rest/v1/audit_logs?select=*&order=created_at.desc&limit=${limit}`,
    {
      method: "GET",
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`
      }
    }
  );
  if (!res.ok) {
    return jsonResponse({ ok: false, error: "AUDIT_FETCH_FAILED" }, 502);
  }

  const logs = await res.json().catch(() => []);
  return jsonResponse({ ok: true, logs: Array.isArray(logs) ? logs : [] }, 200);
}

/**
 * POST /api/privacy/audit — Non-blocking admin client audit event logger (e.g., CSV export).
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE" }, 415);
  }

  const authCheck = await verifyAdminAuth(request, env);
  if (!authCheck.authorized) {
    return jsonResponse({ ok: false, error: authCheck.error || "UNAUTHORIZED" }, authCheck.status || 401);
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ ok: false, error: "INVALID_JSON" }, 400);
  }

  const action = String(body?.action || "").trim();
  if (!ALLOWED_CLIENT_AUDIT_ACTIONS.has(action)) {
    return jsonResponse({ ok: false, error: "INVALID_AUDIT_ACTION" }, 400);
  }

  const logged = await logAuditEvent(env, {
    actorId: authCheck.user?.id || null,
    actorRole: authCheck.user?.role || "admin",
    action,
    resourceType: body?.resourceType ? String(body.resourceType).slice(0, 60) : null,
    resourceId: body?.resourceId ? String(body.resourceId).slice(0, 120) : null,
    reason: body?.reason ? String(body.reason).slice(0, 200) : null,
    meta: body?.meta && typeof body.meta === "object" ? body.meta : {}
  });

  return jsonResponse({ ok: true, logged }, 200);
}
