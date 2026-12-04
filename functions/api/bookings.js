import { verifyAdminAuth } from "./upload-image.js";
import { verifySupabaseUserRequest } from "./_whatsapp.js";
import { getCashfreeConfig } from "./payments/_shared.js";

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
 * GET /api/bookings — Admin-only list of bookings (optional ?date=YYYY-MM-DD).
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
  const dateFilter = (url.searchParams.get("date") || "").trim();
  let query = `${cfg.supabaseUrl}/rest/v1/bookings?select=*&order=created_at.desc&limit=250`;
  if (dateFilter && /^\d{4}-\d{2}-\d{2}$/.test(dateFilter)) {
    query = `${cfg.supabaseUrl}/rest/v1/bookings?appointment_date=eq.${encodeURIComponent(dateFilter)}&status=neq.Cancelled&select=*&order=created_at.desc`;
  }

  const res = await fetch(query, {
    method: "GET",
    headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    return jsonResponse({ ok: false, error: "BOOKINGS_FETCH_FAILED", message: errText }, 502);
  }

  const bookings = await res.json().catch(() => []);
  return jsonResponse({ ok: true, bookings: Array.isArray(bookings) ? bookings : [] }, 200);
}

/**
 * POST /api/bookings — Server-side booking creation (authenticated customer with verified Cashfree order)
 * or admin status/sms update.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (!ct.includes("application/json")) {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE", message: "Content-Type: application/json required." }, 415);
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

  if (body?.action === "mark_sms_sent") {
    const userAuth = await verifySupabaseUserRequest(request, env);
    if (!userAuth.authorized) {
      return jsonResponse({ ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const ref = String(body?.booking_ref || "").trim();
    if (!ref || !/^[A-Za-z0-9_-]{3,64}$/.test(ref)) {
      return jsonResponse({ ok: false, error: "INVALID_BOOKING_REF" }, 400);
    }
    const patchRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/bookings?booking_ref=eq.${encodeURIComponent(ref)}&user_id=eq.${encodeURIComponent(userAuth.user.id)}`,
      {
        method: "PATCH",
        headers: {
          apikey: cfg.serviceKey,
          Authorization: `Bearer ${cfg.serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal"
        },
        body: JSON.stringify({ sms_sent: true })
      }
    );
    return jsonResponse({ ok: patchRes.ok }, patchRes.ok ? 200 : 502);
  }

  const userAuth = await verifySupabaseUserRequest(request, env);
  if (!userAuth.authorized) {
    return jsonResponse({ ok: false, error: userAuth.error || "UNAUTHORIZED" }, userAuth.status || 401);
  }

  const bookingRef = String(body?.booking_ref || "").trim();
  const ownerName = String(body?.owner_name || "").trim().slice(0, 100);
  const phone = String(body?.phone || "").trim().slice(0, 20);
  const email = body?.email ? String(body.email).trim().slice(0, 120) : null;
  const petName = String(body?.pet_name || "Pet").trim().slice(0, 100);
  const serviceType = String(body?.service_type || "").trim().slice(0, 120);
  const appointmentDate = String(body?.appointment_date || "").trim().slice(0, 20);
  const appointmentTime = String(body?.appointment_time || "").trim().slice(0, 60);
  const notes = String(body?.notes || "").trim().slice(0, 600);

  if (!bookingRef || !/^[A-Za-z0-9_-]{3,64}$/.test(bookingRef) || !ownerName || !phone || !serviceType || !appointmentDate || !appointmentTime) {
    return jsonResponse({ ok: false, error: "VALIDATION_ERROR", message: "Missing required booking fields." }, 400);
  }

  // Verify Cashfree payment is PAID before persisting booking when Cashfree is configured
  const cfCfg = getCashfreeConfig(env);
  if (cfCfg.configured) {
    try {
      const cfRes = await fetch(`${cfCfg.baseUrl}/orders/${encodeURIComponent(bookingRef)}`, {
        method: "GET",
        headers: {
          "x-client-id": cfCfg.appId,
          "x-client-secret": cfCfg.secretKey,
          "x-api-version": cfCfg.apiVersion
        }
      });
      const cfData = await cfRes.json().catch(() => ({}));
      if (!cfRes.ok || cfData.order_status !== "PAID") {
        return jsonResponse(
          { ok: false, error: "PAYMENT_NOT_VERIFIED", message: "Booking payment has not been verified." },
          402
        );
      }
    } catch (_) {
      return jsonResponse({ ok: false, error: "PAYMENT_VERIFY_FAILED" }, 502);
    }
  }

  const insertRes = await fetch(`${cfg.supabaseUrl}/rest/v1/bookings`, {
    method: "POST",
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=representation"
    },
    body: JSON.stringify({
      user_id: userAuth.user.id,
      booking_ref: bookingRef,
      owner_name: ownerName,
      phone,
      email,
      pet_name: petName || "Pet",
      service_type: serviceType,
      appointment_date: appointmentDate,
      appointment_time: appointmentTime,
      notes,
      status: "Confirmed"
    })
  });

  if (insertRes.status === 409) {
    return jsonResponse({ ok: false, code: "23505", error: "SLOT_ALREADY_BOOKED", message: "This time slot was just reserved." }, 409);
  }
  if (!insertRes.ok) {
    const errText = await insertRes.text().catch(() => `HTTP ${insertRes.status}`);
    if (errText.includes("23505")) {
      return jsonResponse({ ok: false, code: "23505", error: "SLOT_ALREADY_BOOKED", message: "This time slot was just reserved." }, 409);
    }
    return jsonResponse({ ok: false, error: "BOOKING_INSERT_FAILED", message: errText }, 502);
  }

  const rows = await insertRes.json().catch(() => []);
  return jsonResponse({ ok: true, booking: Array.isArray(rows) ? rows[0] : null }, 201);
}
