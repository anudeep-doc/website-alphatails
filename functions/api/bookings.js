import { verifyAdminAuth } from "./upload-image.js";
import { verifySupabaseUserRequest } from "./_whatsapp.js";
import { getCashfreeConfig } from "./payments/_shared.js";
import { logAuditEvent, maskBookingForAdmin } from "../_lib/privacy.js";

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
 * GET /api/bookings — Admin-only paginated list of bookings (optional ?date=YYYY-MM-DD&limit=50&offset=0).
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
  const limitRaw = parseInt(url.searchParams.get("limit") || "50", 10);
  const offsetRaw = parseInt(url.searchParams.get("offset") || "0", 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 50;
  const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;

  let query = `${cfg.supabaseUrl}/rest/v1/bookings?select=*&order=created_at.desc&limit=${limit + 1}&offset=${offset}`;
  if (dateFilter && /^\d{4}-\d{2}-\d{2}$/.test(dateFilter)) {
    query = `${cfg.supabaseUrl}/rest/v1/bookings?appointment_date=eq.${encodeURIComponent(dateFilter)}&status=neq.Cancelled&select=*&order=created_at.desc&limit=${limit + 1}&offset=${offset}`;
  }

  const res = await fetch(query, {
    method: "GET",
    headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}`, Prefer: "count=exact" }
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    return jsonResponse({ ok: false, error: "BOOKINGS_FETCH_FAILED", message: errText }, 502);
  }

  const contentRange = res.headers.get("Content-Range") || "";
  const totalCountMatch = contentRange.match(/\/(\d+)$/);
  const rows = await res.json().catch(() => []);
  const list = Array.isArray(rows) ? rows : [];
  const hasMore = list.length > limit;
  const sliced = hasMore ? list.slice(0, limit) : list;
  const bookings = sliced.map(maskBookingForAdmin);
  const totalCount = totalCountMatch ? Number(totalCountMatch[1]) : offset + bookings.length;

  await logAuditEvent(env, {
    actorId: authCheck.user?.id || null,
    actorRole: authCheck.user?.role || "admin",
    action: "ADMIN_LIST_BOOKINGS",
    resourceType: "bookings",
    meta: { limit, offset, dateFilter: dateFilter || null, count: bookings.length }
  });

  return jsonResponse({ ok: true, bookings, limit, offset, hasMore, totalCount }, 200);
}

/**
 * POST /api/bookings — Bind and confirm a server-created Pending booking row after verifying
 * Cashfree PAID status and exact server-computed payable amount.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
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

  const userAuth = await verifySupabaseUserRequest(request, env);
  if (!userAuth.authorized) {
    return jsonResponse({ ok: false, error: userAuth.error || "UNAUTHORIZED" }, userAuth.status || 401);
  }

  if (body?.action === "mark_sms_sent") {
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

  const bookingRef = String(body?.booking_ref || "").trim();
  if (!bookingRef || !/^[A-Za-z0-9_-]{3,64}$/.test(bookingRef)) {
    return jsonResponse({ ok: false, error: "INVALID_BOOKING_REF", message: "Valid booking_ref is required." }, 400);
  }

  // 1. Fetch the server-created Pending Payment booking row
  const lookupRes = await fetch(
    `${cfg.supabaseUrl}/rest/v1/bookings?booking_ref=eq.${encodeURIComponent(bookingRef)}&limit=1`,
    { method: "GET", headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` } }
  );
  if (!lookupRes.ok) {
    return jsonResponse({ ok: false, error: "BOOKING_LOOKUP_FAILED" }, 502);
  }
  const existingRows = await lookupRes.json().catch(() => []);
  const existing = Array.isArray(existingRows) ? existingRows[0] : null;

  if (!existing) {
    return jsonResponse({ ok: false, error: "BOOKING_NOT_FOUND", message: "Pending booking record not found." }, 404);
  }
  if (existing.user_id && userAuth.user?.id && existing.user_id !== userAuth.user.id) {
    return jsonResponse({ ok: false, error: "FORBIDDEN", message: "Booking belongs to another user." }, 403);
  }
  if (existing.status === "Confirmed") {
    return jsonResponse({ ok: false, error: "ORDER_ALREADY_USED", message: "This payment order has already been confirmed." }, 409);
  }

  // 2. Verify Cashfree payment status & exact paid amount
  let verifiedPaidAmount = Number(existing.service_price) || 0;
  const cfCfg = getCashfreeConfig(env);
  if (cfCfg.configured) {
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
      return jsonResponse({ ok: false, error: "PAYMENT_NOT_VERIFIED", message: "Booking payment is not PAID." }, 402);
    }

    const fullPrice = Number(existing.service_price) || 0;
    const expectedPayable =
      existing.payment_mode === "clinic_advance"
        ? (fullPrice > 0 ? Math.min(100, fullPrice) : 100)
        : fullPrice;
    verifiedPaidAmount = Number(cfData.order_amount) || 0;

    if (expectedPayable > 0 && verifiedPaidAmount + 0.01 < expectedPayable) {
      return jsonResponse(
        {
          ok: false,
          error: "AMOUNT_MISMATCH",
          message: `Paid amount ₹${verifiedPaidAmount} is less than required ₹${expectedPayable}.`
        },
        409
      );
    }
  }

  // 3. Atomically transition Pending Payment -> Confirmed (enforcing unique slot capacity)
  const patchRes = await fetch(
    `${cfg.supabaseUrl}/rest/v1/bookings?booking_ref=eq.${encodeURIComponent(bookingRef)}&status=neq.Confirmed`,
    {
      method: "PATCH",
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        status: "Confirmed",
        amount_paid: verifiedPaidAmount,
        notes: String(body?.notes || existing.notes || "").trim().slice(0, 600)
      })
    }
  );

  const errText = !patchRes.ok ? await patchRes.text().catch(() => `HTTP ${patchRes.status}`) : "";
  if (patchRes.status === 409) {
    if (errText.includes("idx_bookings_slot_capacity_unique")) {
      return jsonResponse({ ok: false, code: "23505", error: "SLOT_ALREADY_BOOKED", message: "This time slot was just reserved." }, 409);
    }
    return jsonResponse({ ok: false, error: "BOOKING_CONFLICT", message: errText || "Booking conflict." }, 409);
  }
  if (!patchRes.ok) {
    if (errText.includes("idx_bookings_slot_capacity_unique")) {
      return jsonResponse({ ok: false, code: "23505", error: "SLOT_ALREADY_BOOKED", message: "This time slot was just reserved." }, 409);
    }
    return jsonResponse({ ok: false, error: "BOOKING_CONFIRM_FAILED", message: errText }, 502);
  }

  const updatedRows = await patchRes.json().catch(() => []);
  if (Array.isArray(updatedRows) && updatedRows.length === 0) {
    return jsonResponse({ ok: false, error: "ORDER_ALREADY_USED", message: "Booking already confirmed." }, 409);
  }
  return jsonResponse({ ok: true, booking: updatedRows[0] || null }, 200);
}
