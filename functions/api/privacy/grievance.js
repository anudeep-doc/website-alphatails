import { verifySupabaseUserRequest } from "../_whatsapp.js";
import { verifyAdminAuth } from "../upload-image.js";
import { getSupabaseAdminConfig, jsonResponse, logAuditEvent } from "../../_lib/privacy.js";

const VALID_CATEGORIES = new Set([
  "grievance",
  "correction",
  "nomination",
  "erasure_support",
  "consent_withdrawal"
]);

/**
 * GET /api/privacy/grievance — List own grievance/nomination requests (or all for admin).
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const cfg = getSupabaseAdminConfig(env);
  if (!cfg.configured) {
    return jsonResponse({ ok: false, error: "SUPABASE_NOT_CONFIGURED" }, 503);
  }

  const adminCheck = await verifyAdminAuth(request, env);
  if (adminCheck.authorized) {
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/grievance_requests?select=*&order=created_at.desc&limit=100`,
      {
        method: "GET",
        headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
      }
    );
    if (!res.ok) return jsonResponse({ ok: false, error: "GRIEVANCE_FETCH_FAILED" }, 502);
    const requests = await res.json().catch(() => []);
    return jsonResponse({ ok: true, requests: Array.isArray(requests) ? requests : [] }, 200);
  }

  const userCheck = await verifySupabaseUserRequest(request, env);
  if (!userCheck.authorized) {
    return jsonResponse({ ok: false, error: userCheck.error || "UNAUTHORIZED" }, userCheck.status || 401);
  }

  const res = await fetch(
    `${cfg.supabaseUrl}/rest/v1/grievance_requests?user_id=eq.${encodeURIComponent(userCheck.user.id)}&select=*&order=created_at.desc&limit=50`,
    {
      method: "GET",
      headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
    }
  );
  if (!res.ok) return jsonResponse({ ok: false, error: "GRIEVANCE_FETCH_FAILED" }, 502);
  const requests = await res.json().catch(() => []);
  return jsonResponse({ ok: true, requests: Array.isArray(requests) ? requests : [] }, 200);
}

/**
 * POST /api/privacy/grievance — Submit a DPDP Rule 14 grievance, correction, or nomination request.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE" }, 415);
  }

  const userCheck = await verifySupabaseUserRequest(request, env);
  if (!userCheck.authorized) {
    return jsonResponse({ ok: false, error: userCheck.error || "UNAUTHORIZED" }, userCheck.status || 401);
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

  const category = String(body?.category || "grievance").trim().toLowerCase();
  const subject = String(body?.subject || "").trim().slice(0, 140);
  const description = String(body?.description || "").trim().slice(0, 1500);
  const nomineeName = String(body?.nomineeName || "").trim().slice(0, 100) || null;
  const nomineeRelation = String(body?.nomineeRelation || "").trim().slice(0, 80) || null;

  if (!VALID_CATEGORIES.has(category)) {
    return jsonResponse({ ok: false, error: "INVALID_CATEGORY" }, 400);
  }
  if (!subject || !description) {
    return jsonResponse({ ok: false, error: "VALIDATION_ERROR", message: "Subject and description are required." }, 400);
  }
  if (category === "nomination" && !nomineeName) {
    return jsonResponse({ ok: false, error: "VALIDATION_ERROR", message: "Nominee name is required for nomination requests." }, 400);
  }

  const ticketRef = `GRV-${crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
  const payload = {
    user_id: userCheck.user.id,
    ticket_ref: ticketRef,
    category,
    subject,
    description,
    nominee_name: nomineeName,
    nominee_relation: nomineeRelation,
    status: "Open"
  };

  const insRes = await fetch(`${cfg.supabaseUrl}/rest/v1/grievance_requests`, {
    method: "POST",
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=representation"
    },
    body: JSON.stringify(payload)
  });

  if (!insRes.ok) {
    return jsonResponse({ ok: false, error: "GRIEVANCE_SUBMIT_FAILED" }, 502);
  }

  const rows = await insRes.json().catch(() => [payload]);
  await logAuditEvent(env, {
    actorId: userCheck.user.id,
    actorRole: "customer",
    action: "PRIVACY_GRIEVANCE",
    resourceType: "grievance_requests",
    resourceId: ticketRef,
    meta: { category }
  });

  return jsonResponse({ ok: true, ticketRef, request: Array.isArray(rows) ? rows[0] : payload }, 201);
}
