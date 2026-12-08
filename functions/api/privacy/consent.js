import { verifySupabaseUserRequest } from "../_whatsapp.js";
import {
  DPDP_NOTICE_VERSION,
  getSupabaseAdminConfig,
  hashIdentifier,
  jsonResponse,
  logAuditEvent
} from "../../_lib/privacy.js";

const ALLOWED_PURPOSES = new Set([
  "signup_age_18_plus",
  "order_fulfillment",
  "booking_fulfillment",
  "consultation_fulfillment",
  "contact_enquiry",
  "marketing_whatsapp",
  "marketing_email"
]);

/**
 * GET /api/privacy/consent — Fetch authenticated user's consent history & latest status per purpose.
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const authCheck = await verifySupabaseUserRequest(request, env);
  if (!authCheck.authorized) {
    return jsonResponse({ ok: false, error: authCheck.error || "UNAUTHORIZED" }, authCheck.status || 401);
  }

  const cfg = getSupabaseAdminConfig(env);
  if (!cfg.configured) {
    return jsonResponse({ ok: false, error: "SUPABASE_NOT_CONFIGURED" }, 503);
  }

  const res = await fetch(
    `${cfg.supabaseUrl}/rest/v1/consent_records?user_id=eq.${encodeURIComponent(authCheck.user.id)}&select=id,purpose,notice_version,consented,source_page,created_at&order=created_at.desc&limit=100`,
    {
      method: "GET",
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`
      }
    }
  );
  if (!res.ok) {
    return jsonResponse({ ok: false, error: "CONSENT_FETCH_FAILED" }, 502);
  }

  const records = await res.json().catch(() => []);
  const latestByPurpose = {};
  for (const r of Array.isArray(records) ? records : []) {
    if (r?.purpose && !(r.purpose in latestByPurpose)) {
      latestByPurpose[r.purpose] = r;
    }
  }

  return jsonResponse({ ok: true, latestByPurpose, records: Array.isArray(records) ? records : [] }, 200);
}

/**
 * POST /api/privacy/consent — Record DPDP Rule 3 consent / withdrawal events.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE" }, 415);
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

  // Optional auth resolution (works both for logged-in users and guest checkout/contact forms)
  let userId = null;
  const authHdr = request.headers.get("Authorization") || "";
  if (authHdr.startsWith("Bearer ")) {
    const authCheck = await verifySupabaseUserRequest(request, env);
    if (authCheck.authorized && authCheck.user?.id) {
      userId = authCheck.user.id;
    }
  }

  const rawList = Array.isArray(body?.consents)
    ? body.consents
    : body?.purpose
    ? [{ purpose: body.purpose, consented: Boolean(body.consented) }]
    : [];

  const validItems = rawList
    .filter((item) => item && ALLOWED_PURPOSES.has(String(item.purpose || "").trim()))
    .slice(0, 10);

  if (validItems.length === 0) {
    return jsonResponse({ ok: false, error: "NO_VALID_CONSENT_PURPOSES" }, 400);
  }

  const noticeVersion = String(body?.noticeVersion || DPDP_NOTICE_VERSION).trim().slice(0, 40);
  const sourcePage = String(body?.sourcePage || "").trim().slice(0, 80) || null;
  const rawIp = request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "";
  const ipHash = await hashIdentifier(rawIp.split(",")[0].trim());
  const userAgent = String(request.headers.get("User-Agent") || "").slice(0, 180) || null;

  let subjectRef = null;
  if (userId) {
    subjectRef = `uid:${userId.slice(0, 8)}`;
  } else if (body?.subjectPhone) {
    const digits = String(body.subjectPhone).replace(/\D/g, "");
    if (digits.length >= 4) subjectRef = `phone_last4:${digits.slice(-4)}`;
  } else if (body?.subjectEmail) {
    const h = await hashIdentifier(String(body.subjectEmail).toLowerCase());
    if (h) subjectRef = `email_sha:${h}`;
  }

  const rows = validItems.map((item) => ({
    ...(userId ? { user_id: userId } : {}),
    subject_ref: subjectRef,
    purpose: String(item.purpose).trim(),
    notice_version: noticeVersion,
    consented: Boolean(item.consented),
    source_page: sourcePage,
    ip_hash: ipHash,
    user_agent: userAgent
  }));

  const insRes = await fetch(`${cfg.supabaseUrl}/rest/v1/consent_records`, {
    method: "POST",
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal"
    },
    body: JSON.stringify(rows)
  });

  if (!insRes.ok) {
    return jsonResponse({ ok: false, error: "CONSENT_RECORD_FAILED" }, 502);
  }

  await logAuditEvent(env, {
    actorId: userId,
    actorRole: userId ? "customer" : "guest",
    action: "PRIVACY_CONSENT_UPDATE",
    resourceType: "consent_records",
    resourceId: subjectRef,
    meta: {
      noticeVersion,
      sourcePage,
      purposes: rows.map((r) => ({ purpose: r.purpose, consented: r.consented }))
    }
  });

  return jsonResponse({ ok: true, recorded: rows.length, noticeVersion }, 200);
}
