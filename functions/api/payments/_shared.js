import { sendOrderSms } from "../send-order-sms.js";

/**
 * Shared Workers-native utilities for Cashfree Payment Gateway Pages Functions.
 * Zero Node-only dependencies; uses Web Standard fetch(), crypto.subtle, and env bindings.
 */

export function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

export function getCashfreeConfig(env = {}) {
  const appId = typeof env.CASHFREE_APP_ID === "string" ? env.CASHFREE_APP_ID.trim() : "";
  const secretKey = typeof env.CASHFREE_SECRET_KEY === "string" ? env.CASHFREE_SECRET_KEY.trim() : "";
  const cfEnvRaw = typeof env.CASHFREE_ENV === "string" ? env.CASHFREE_ENV.trim().toLowerCase() : "sandbox";
  const cfEnv = cfEnvRaw === "production" ? "production" : "sandbox";
  const apiVersion =
    typeof env.CASHFREE_API_VERSION === "string" && env.CASHFREE_API_VERSION.trim()
      ? env.CASHFREE_API_VERSION.trim()
      : "2023-08-01";

  const configured = Boolean(
    appId &&
      secretKey &&
      !appId.includes("your_") &&
      !appId.includes("XXXX") &&
      !secretKey.includes("your_") &&
      !secretKey.includes("XXXX")
  );

  const baseUrl =
    cfEnv === "production"
      ? "https://api.cashfree.com/pg"
      : "https://sandbox.cashfree.com/pg";

  return {
    configured,
    appId,
    secretKey,
    env: cfEnv,
    apiVersion,
    baseUrl
  };
}

export async function updateSupabaseOrderStatus(env, orderRef, paymentStatus = "Paid", orderStatus = "Processing", paidAmount = null) {
  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";

  if (!supabaseUrl || !serviceKey) {
    console.error("[SUPABASE_SYNC] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
    return { ok: false, reason: "SUPABASE_NOT_CONFIGURED" };
  }

  try {
    // Atomic idempotency + amount guard via PostgREST filter:
    // never overwrite Paid/Shipped/Delivered/Refunded orders, and require total_amount <= paidAmount + 0.01 when paidAmount is provided
    const amountFilter =
      paymentStatus === "Paid" && paidAmount !== null && Number.isFinite(Number(paidAmount)) && Number(paidAmount) > 0
        ? `&total_amount=lte.${Number(paidAmount) + 0.01}`
        : "";
    const guardFilter =
      paymentStatus === "Paid" && orderStatus === "Processing"
        ? `&payment_status=neq.Paid&order_status=not.in.(Shipped,Delivered,Refunded)${amountFilter}`
        : "";

    const patchRes = await fetch(
      `${supabaseUrl}/rest/v1/shop_orders?order_ref=eq.${encodeURIComponent(orderRef)}${guardFilter}`,
      {
        method: "PATCH",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal"
        },
        body: JSON.stringify({
          payment_status: paymentStatus,
          order_status: orderStatus,
          updated_at: new Date().toISOString()
        })
      }
    );

    if (!patchRes.ok) {
      const errText = await patchRes.text().catch(() => `HTTP ${patchRes.status}`);
      console.error(`[SUPABASE_SYNC] Failed updating order ${orderRef} (${patchRes.status}): ${errText}`);
      return { ok: false, reason: `HTTP_${patchRes.status}` };
    }

    return { ok: true };
  } catch (err) {
    console.error(`[SUPABASE_SYNC_ERROR] Could not sync order ${orderRef}:`, err.message);
    return { ok: false, reason: err.message };
  }
}

/**
 * Idempotently dispatch an Order Placed SMS for a confirmed online payment order.
 * Checks raw_items_snapshot.order_sms_sent in Supabase so verify-order + webhook never duplicate SMS.
 */
export async function sendOrderSmsOnceForPaidOrder(env, orderRef) {
  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";

  if (!supabaseUrl || !serviceKey || !orderRef) {
    return { ok: false, skipped: true, reason: "SUPABASE_OR_ORDER_MISSING" };
  }

  try {
    // Atomic conditional claim on order_sms_sent column so verify-order + webhook never double-send
    let row = null;
    const claimRes = await fetch(
      `${supabaseUrl}/rest/v1/shop_orders?order_ref=eq.${encodeURIComponent(orderRef)}&order_sms_sent=eq.false`,
      {
        method: "PATCH",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=representation"
        },
        body: JSON.stringify({ order_sms_sent: true })
      }
    );

    if (claimRes && claimRes.ok) {
      const claimedRows = await claimRes.json().catch(() => null);
      if (Array.isArray(claimedRows)) {
        if (claimedRows.length === 0) {
          return { ok: true, skipped: true, reason: "ALREADY_SENT" };
        }
        row = claimedRows[0];
      }
    }

    if (!row) {
      const fetchRes = await fetch(
        `${supabaseUrl}/rest/v1/shop_orders?order_ref=eq.${encodeURIComponent(orderRef)}&select=order_ref,customer_name,phone,total_amount,items,raw_items_snapshot,created_at&limit=1`,
        {
          method: "GET",
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`
          }
        }
      );

      if (!fetchRes || !fetchRes.ok) {
        return { ok: false, skipped: true, reason: "ORDER_LOOKUP_FAILED" };
      }

      const rows = await fetchRes.json().catch(() => []);
      row = Array.isArray(rows) ? rows[0] : null;
    }

    if (!row || !row.phone) {
      return { ok: false, skipped: true, reason: "ORDER_OR_PHONE_NOT_FOUND" };
    }

    const snapshot = row.raw_items_snapshot && typeof row.raw_items_snapshot === "object"
      ? row.raw_items_snapshot
      : {};
    if (snapshot.order_sms_sent === true) {
      return { ok: true, skipped: true, reason: "ALREADY_SENT" };
    }

    const smsResult = await sendOrderSms(env, {
      orderId: row.order_ref,
      customerName: row.customer_name || "Customer",
      phone: row.phone,
      totalAmount: row.total_amount,
      items: Array.isArray(row.items) && row.items.length > 0 ? row.items : snapshot.items || [],
      orderTime: row.created_at,
      paymentMethod: "ONLINE"
    });

    if (smsResult.body?.ok) {
      await fetch(
        `${supabaseUrl}/rest/v1/shop_orders?order_ref=eq.${encodeURIComponent(orderRef)}`,
        {
          method: "PATCH",
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            "Content-Type": "application/json",
            Prefer: "return=minimal"
          },
          body: JSON.stringify({
            raw_items_snapshot: {
              ...snapshot,
              order_sms_sent: true,
              order_sms_sid: smsResult.body.sid || null,
              order_sms_at: new Date().toISOString()
            }
          })
        }
      ).catch(() => {});
    }

    return smsResult.body;
  } catch (err) {
    console.warn("[ORDER_SMS/IDEMPOTENT_NOTICE]", err.message);
    return { ok: false, error: err.message };
  }
}
