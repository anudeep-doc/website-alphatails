import { verifySupabaseUserRequest } from "../_whatsapp.js";
import { getSupabaseAdminConfig, jsonResponse, logAuditEvent } from "../../_lib/privacy.js";

/**
 * POST /api/privacy/erase — DPDP Rule 8 & Rule 14 Data Principal Right to Erasure.
 * - Requires explicit confirmation text ("DELETE")
 * - Blocks if user has active/in-transit paid orders or upcoming paid bookings
 * - Scrubs PII via anonymize_customer_account() while preserving GST/tax totals & refs
 * - Deletes Supabase Auth user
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

  if (String(body?.confirmText || "").trim() !== "DELETE") {
    return jsonResponse(
      {
        ok: false,
        error: "CONFIRMATION_REQUIRED",
        message: 'Please type "DELETE" to confirm permanent account erasure.'
      },
      400
    );
  }

  const userId = userCheck.user.id;
  const sbHeaders = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    "Content-Type": "application/json"
  };

  // Guardrail #3: Prevent accidental erasure if active/in-transit paid order or upcoming paid booking exists
  const [ordersRes, bookingsRes] = await Promise.all([
    fetch(
      `${cfg.supabaseUrl}/rest/v1/shop_orders?user_id=eq.${encodeURIComponent(userId)}&payment_status=eq.Paid&order_status=in.(Processing,Confirmed,Dispatched)&select=order_ref,order_status&limit=5`,
      { method: "GET", headers: sbHeaders }
    ),
    fetch(
      `${cfg.supabaseUrl}/rest/v1/bookings?user_id=eq.${encodeURIComponent(userId)}&appointment_date=gte.${new Date().toISOString().slice(0, 10)}&status=in.(Pending,Confirmed)&select=booking_ref,status,payment_status,amount_paid&limit=10`,
      { method: "GET", headers: sbHeaders }
    )
  ]);

  const activeOrders = ordersRes.ok ? await ordersRes.json().catch(() => []) : [];
  const upcomingBookingsRaw = bookingsRes.ok ? await bookingsRes.json().catch(() => []) : [];
  const activePaidBookings = (Array.isArray(upcomingBookingsRaw) ? upcomingBookingsRaw : []).filter(
    (b) => String(b.payment_status || "").toLowerCase() === "paid" || Number(b.amount_paid || 0) > 0
  );

  if ((Array.isArray(activeOrders) && activeOrders.length > 0) || activePaidBookings.length > 0) {
    await logAuditEvent(env, {
      actorId: userId,
      actorRole: "customer",
      action: "PRIVACY_ERASURE_BLOCKED",
      resourceType: "customer_account",
      resourceId: userId,
      outcome: "blocked",
      reason: "ACTIVE_FULFILLMENT_EXISTS",
      meta: {
        activeOrdersCount: Array.isArray(activeOrders) ? activeOrders.length : 0,
        activePaidBookingsCount: activePaidBookings.length
      }
    });
    return jsonResponse(
      {
        ok: false,
        error: "ACTIVE_FULFILLMENT_EXISTS",
        message:
          "Your account has an active paid order in transit or an upcoming paid appointment. Please wait until fulfillment completes or submit an Erasure Support request to our Grievance Officer (alphatails.clinic@gmail.com)."
      },
      409
    );
  }

  // 1. Anonymize PII in Postgres while preserving anonymized GST/financial totals & refs
  const rpcRes = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/anonymize_customer_account`, {
    method: "POST",
    headers: sbHeaders,
    body: JSON.stringify({ target_user_id: userId })
  });

  if (!rpcRes.ok) {
    const errText = await rpcRes.text().catch(() => `HTTP ${rpcRes.status}`);
    return jsonResponse({ ok: false, error: "ERASURE_RPC_FAILED", message: errText }, 502);
  }

  const scrubResult = await rpcRes.json().catch(() => ({}));

  // 2. Log immutable erasure audit event BEFORE deleting auth user
  await logAuditEvent(env, {
    actorId: userId,
    actorRole: "customer",
    action: "PRIVACY_ERASURE",
    resourceType: "customer_account",
    resourceId: userId,
    reason: "Data Principal self-service erasure request",
    meta: scrubResult
  });

  // 3. Delete Supabase Auth identity
  const delUserRes = await fetch(`${cfg.supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: "DELETE",
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`
    }
  });

  if (!delUserRes.ok && delUserRes.status !== 404) {
    return jsonResponse(
      {
        ok: false,
        error: "AUTH_DELETE_FAILED",
        message: "Personal records were anonymized, but login identity removal failed. Please contact alphatails.clinic@gmail.com."
      },
      502
    );
  }

  return jsonResponse(
    {
      ok: true,
      erased: true,
      message: "Your personal data has been erased/anonymized and your account has been deleted.",
      details: scrubResult
    },
    200
  );
}
