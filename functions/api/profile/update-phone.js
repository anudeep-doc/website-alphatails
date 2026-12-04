import { jsonResponse } from "../payments/_shared.js";

/**
 * Cloudflare Pages Function: POST /api/profile/update-phone
 * Authenticated endpoint for updating customer_profiles.phone server-side.
 * Enforces uniqueness and prevents client-side phone tampering via RLS/triggers.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE", message: "Content-Type: application/json required." }, 415);
  }

  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  if (!supabaseUrl || !serviceKey) {
    return jsonResponse({ ok: false, error: "SUPABASE_NOT_CONFIGURED", message: "Database is not configured." }, 503);
  }

  const authHdr = request.headers.get("Authorization") || "";
  if (!authHdr.startsWith("Bearer ")) {
    return jsonResponse({ ok: false, error: "UNAUTHORIZED", message: "Authentication required." }, 401);
  }
  const token = authHdr.slice(7).trim();
  if (!token) {
    return jsonResponse({ ok: false, error: "UNAUTHORIZED", message: "Authentication required." }, 401);
  }

  let authUserId = null;
  try {
    const uRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: "GET",
      headers: { apikey: serviceKey, Authorization: `Bearer ${token}` }
    });
    if (uRes.ok) {
      const u = await uRes.json().catch(() => null);
      if (u?.id) authUserId = u.id;
    }
  } catch (_) {}

  if (!authUserId) {
    return jsonResponse({ ok: false, error: "UNAUTHORIZED", message: "Invalid or expired session." }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ ok: false, error: "INVALID_JSON", message: "Malformed JSON body." }, 400);
  }

  const cleanPhone = String(body?.phone || "").replace(/\D/g, "").slice(-10);
  if (cleanPhone.length !== 10) {
    return jsonResponse({ ok: false, error: "INVALID_PHONE", message: "Valid 10-digit mobile number is required." }, 400);
  }

  const sbHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json"
  };

  // Check if another profile already owns this phone
  const dupRes = await fetch(
    `${supabaseUrl}/rest/v1/customer_profiles?phone=eq.${encodeURIComponent(cleanPhone)}&id=neq.${encodeURIComponent(authUserId)}&select=id&limit=1`,
    { method: "GET", headers: sbHeaders }
  );
  if (dupRes.ok) {
    const dupRows = await dupRes.json().catch(() => []);
    if (Array.isArray(dupRows) && dupRows.length > 0) {
      return jsonResponse(
        { ok: false, error: "PHONE_ALREADY_IN_USE", message: "This phone number is already linked to another account." },
        409
      );
    }
  }

  const patchRes = await fetch(
    `${supabaseUrl}/rest/v1/customer_profiles?id=eq.${encodeURIComponent(authUserId)}`,
    {
      method: "PATCH",
      headers: { ...sbHeaders, Prefer: "return=representation" },
      body: JSON.stringify({ phone: cleanPhone, updated_at: new Date().toISOString() })
    }
  );

  if (!patchRes.ok) {
    if (patchRes.status === 409) {
      return jsonResponse(
        { ok: false, error: "PHONE_ALREADY_IN_USE", message: "This phone number is already linked to another account." },
        409
      );
    }
    const errText = await patchRes.text().catch(() => `HTTP ${patchRes.status}`);
    return jsonResponse({ ok: false, error: "PHONE_UPDATE_FAILED", message: errText }, 502);
  }

  return jsonResponse({ ok: true, phone: cleanPhone }, 200);
}
