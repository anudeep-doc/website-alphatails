import { jsonResponse } from "./payments/_shared.js";
import { verifyAdminAuth } from "./upload-image.js";
import { getSupabaseAdminConfig, logAuditEvent, maskConsultationForAdmin } from "../_lib/privacy.js";

/**
 * GET /api/consultations — Admin-only masked list of doctor_consultations.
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
  const limitRaw = parseInt(url.searchParams.get("limit") || "100", 10);
  const offsetRaw = parseInt(url.searchParams.get("offset") || "0", 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 100;
  const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;

  const res = await fetch(
    `${cfg.supabaseUrl}/rest/v1/doctor_consultations?select=*&order=created_at.desc&limit=${limit}&offset=${offset}`,
    {
      method: "GET",
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`
      }
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    return jsonResponse({ ok: false, error: "CONSULTATIONS_FETCH_FAILED", message: errText }, 502);
  }

  const rows = await res.json().catch(() => []);
  const consultations = (Array.isArray(rows) ? rows : []).map(maskConsultationForAdmin);

  await logAuditEvent(env, {
    actorId: authCheck.user?.id || null,
    actorRole: authCheck.user?.role || "admin",
    action: "ADMIN_LIST_CONSULTATIONS",
    resourceType: "doctor_consultations",
    meta: { limit, offset, count: consultations.length }
  });

  return jsonResponse({ ok: true, consultations }, 200);
}

/**
 * Cloudflare Pages Function: POST /api/consultations
 * Server-side doctor consultation booking endpoint (replaces direct client Supabase inserts).
 * Validates inputs, checks slot_blocks, generates consultation_ref, and inserts via service_role.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE", message: "Content-Type: application/json required." }, 415);
  }

  let rawText;
  try {
    rawText = await request.text();
  } catch (_) {
    return jsonResponse({ ok: false, error: "INVALID_BODY", message: "Unable to read request body." }, 400);
  }
  if (rawText.length > 8192) {
    return jsonResponse({ ok: false, error: "PAYLOAD_TOO_LARGE", message: "Request payload exceeds 8KB limit." }, 413);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch (_) {
    return jsonResponse({ ok: false, error: "INVALID_JSON", message: "Malformed JSON request body." }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonResponse({ ok: false, error: "VALIDATION_ERROR", message: "JSON object body required." }, 400);
  }

  const ALLOWED_KEYS = new Set([
    "owner_name",
    "phone",
    "pet_name",
    "pet_type",
    "doctor_name",
    "service",
    "consultation_mode",
    "preferred_date",
    "preferred_time",
    "symptoms"
  ]);
  const sanitized = {};
  for (const key of Object.keys(body)) {
    if (ALLOWED_KEYS.has(key)) sanitized[key] = body[key];
  }

  const ownerName = String(sanitized.owner_name || "").trim().slice(0, 100);
  const cleanPhone = String(sanitized.phone || "").replace(/\D/g, "").slice(-10);
  const petName = String(sanitized.pet_name || "Pet").trim().slice(0, 80) || "Pet";
  const petType = String(sanitized.pet_type || "Dog").trim().slice(0, 30) || "Dog";
  const doctorName = String(sanitized.doctor_name || sanitized.service || "").trim().slice(0, 120);
  const rawMode = String(sanitized.consultation_mode || "Clinic Visit").trim().slice(0, 40);
  const consultationMode = ["Clinic Visit", "Video Call", "Home Visit"].includes(rawMode) ? rawMode : "Clinic Visit";
  const preferredDate = String(sanitized.preferred_date || "").trim().slice(0, 20);
  const preferredTime = String(sanitized.preferred_time || "10:00 AM").trim().slice(0, 40) || "10:00 AM";
  const symptoms = String(sanitized.symptoms || doctorName || "General Consultation").trim().slice(0, 500);

  if (!ownerName) {
    return jsonResponse({ ok: false, error: "VALIDATION_ERROR", message: "owner_name is required." }, 400);
  }
  if (cleanPhone.length < 10) {
    return jsonResponse({ ok: false, error: "VALIDATION_ERROR", message: "Valid 10-digit phone is required." }, 400);
  }
  if (!doctorName) {
    return jsonResponse({ ok: false, error: "VALIDATION_ERROR", message: "doctor_name / service is required." }, 400);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(preferredDate)) {
    return jsonResponse({ ok: false, error: "VALIDATION_ERROR", message: "Valid preferred_date (YYYY-MM-DD) is required." }, 400);
  }

  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  if (!supabaseUrl || !serviceKey) {
    return jsonResponse({ ok: false, error: "SUPABASE_NOT_CONFIGURED", message: "Database is not configured." }, 503);
  }

  const sbHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json"
  };

  // Resolve authenticated user_id if Bearer token is provided
  let authUserId = null;
  const authHdr = request.headers.get("Authorization") || "";
  if (authHdr.startsWith("Bearer ")) {
    const tok = authHdr.slice(7).trim();
    if (tok) {
      try {
        const uRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
          method: "GET",
          headers: { apikey: serviceKey, Authorization: `Bearer ${tok}` }
        });
        if (uRes.ok) {
          const u = await uRes.json().catch(() => null);
          if (u?.id) authUserId = u.id;
        }
      } catch (_) {}
    }
  }

  // Check slot_blocks for consultation date
  try {
    const blocksRes = await fetch(
      `${supabaseUrl}/rest/v1/slot_blocks?block_date=eq.${encodeURIComponent(preferredDate)}&select=slot_time,service_category,reason`,
      { method: "GET", headers: sbHeaders }
    );
    if (blocksRes.ok) {
      const blocks = await blocksRes.json().catch(() => []);
      const blocked = (Array.isArray(blocks) ? blocks : []).find((b) => {
        const cat = String(b.service_category || "ALL").trim().toUpperCase();
        const st = String(b.slot_time || "ALL").trim().toUpperCase();
        return (cat === "ALL" || cat === "CONSULTATION") && (st === "ALL" || st === preferredTime.toUpperCase());
      });
      if (blocked) {
        return jsonResponse(
          { ok: false, error: "SLOT_BLOCKED", message: blocked.reason || "Consultations are unavailable on this date." },
          409
        );
      }
    }
  } catch (_) {}

  // Server-assigned fee (never trust client-supplied fee or status)
  const serverFee = 499.0;
  const consultationRef = `DOC-${crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;

  const insertPayload = {
    user_id: authUserId,
    consultation_ref: consultationRef,
    owner_name: ownerName,
    phone: cleanPhone,
    pet_name: petName,
    pet_type: petType,
    doctor_name: doctorName,
    consultation_mode: consultationMode,
    preferred_date: preferredDate,
    preferred_time: preferredTime,
    symptoms,
    fee: serverFee,
    status: "Confirmed"
  };

  const insRes = await fetch(`${supabaseUrl}/rest/v1/doctor_consultations`, {
    method: "POST",
    headers: { ...sbHeaders, Prefer: "return=representation" },
    body: JSON.stringify(insertPayload)
  });

  if (!insRes.ok) {
    const errText = await insRes.text().catch(() => `HTTP ${insRes.status}`);
    return jsonResponse({ ok: false, error: "CONSULTATION_PERSIST_FAILED", message: errText }, 502);
  }

  const rows = await insRes.json().catch(() => [insertPayload]);
  const saved = Array.isArray(rows) ? rows[0] : insertPayload;
  return jsonResponse({ ok: true, consultation: saved }, 201);
}
