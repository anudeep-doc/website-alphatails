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
          Prefer: paymentStatus === "Paid" ? "return=representation" : "return=minimal"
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

    if (paymentStatus === "Paid") {
      const updatedRows = await patchRes.json().catch(() => []);
      if (Array.isArray(updatedRows) && updatedRows.length > 0) {
        await decrementProductStockForOrder(supabaseUrl, serviceKey, updatedRows[0]).catch((err) => {
          console.error(`[STOCK_SYNC_ERROR] Order ${orderRef}:`, err?.message || err);
        });
      }
    }

    return { ok: true };
  } catch (err) {
    console.error(`[SUPABASE_SYNC_ERROR] Could not sync order ${orderRef}:`, err.message);
    return { ok: false, reason: err.message };
  }
}

export async function decrementProductStockForOrder(supabaseUrl, serviceKey, orderRow) {
  const rawItems = Array.isArray(orderRow?.items)
    ? orderRow.items
    : (Array.isArray(orderRow?.raw_items_snapshot?.items) ? orderRow.raw_items_snapshot.items : []);

  if (rawItems.length === 0) return;

  const qtyById = new Map();
  for (const item of rawItems) {
    const id = String(item?.id || "").trim();
    const qty = Math.max(0, parseInt(item?.qty, 10) || 1);
    if (!id || qty <= 0) continue;
    qtyById.set(id, (qtyById.get(id) || 0) + qty);
  }

  for (const [productId, qty] of qtyById.entries()) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const getRes = await fetch(
        `${supabaseUrl}/rest/v1/products?id=eq.${encodeURIComponent(productId)}&select=id,stock&limit=1`,
        {
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`
          }
        }
      );
      if (!getRes.ok) break;
      const rows = await getRes.json().catch(() => []);
      const prod = Array.isArray(rows) ? rows[0] : null;
      if (!prod || prod.stock === null || prod.stock === undefined) break;

      const currentStock = Number(prod.stock);
      if (!Number.isFinite(currentStock)) break;
      const nextStock = Math.max(0, currentStock - qty);

      const updRes = await fetch(
        `${supabaseUrl}/rest/v1/products?id=eq.${encodeURIComponent(productId)}&stock=eq.${currentStock}`,
        {
          method: "PATCH",
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            "Content-Type": "application/json",
            Prefer: "return=representation"
          },
          body: JSON.stringify({ stock: nextStock, stock_quantity: nextStock })
        }
      );
      if (!updRes.ok) break;
      const patched = await updRes.json().catch(() => []);
      if (Array.isArray(patched) && patched.length > 0) break;
    }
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

/**
 * Confirm a Pending Payment booking row from webhook/verify-order.
 * On a slot capacity conflict (idx_bookings_slot_capacity_unique), flags the row
 * 'Refund Required' and triggers a best-effort Cashfree PG auto-refund.
 */
export async function confirmBookingFromPayment(env, bookingRef, paidAmount) {
  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  if (!supabaseUrl || !serviceKey || !bookingRef) {
    return { ok: false, found: false, reason: "SUPABASE_OR_REF_MISSING" };
  }

  const sbHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json"
  };

  const lookupRes = await fetch(
    `${supabaseUrl}/rest/v1/bookings?booking_ref=eq.${encodeURIComponent(bookingRef)}&limit=1`,
    { method: "GET", headers: sbHeaders }
  );
  if (!lookupRes.ok) {
    return { ok: false, found: false, reason: `HTTP_${lookupRes.status}` };
  }
  const rows = await lookupRes.json().catch(() => []);
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) {
    return { ok: false, found: false, reason: "BOOKING_NOT_FOUND" };
  }
  if (row.status === "Confirmed") {
    return { ok: true, found: true, alreadyConfirmed: true };
  }
  if (row.status === "Refunded" || row.status === "Auto-Refund Initiated") {
    return { ok: true, found: true, alreadyRefunded: true };
  }

  const fullPrice = Number(row.service_price) || 0;
  const expectedPayable =
    row.payment_mode === "clinic_advance"
      ? (fullPrice > 0 ? Math.min(100, fullPrice) : 100)
      : fullPrice;
  const actualPaid = Number(paidAmount) || 0;
  if (expectedPayable > 0 && actualPaid + 0.01 < expectedPayable) {
    return { ok: false, found: true, reason: "AMOUNT_MISMATCH" };
  }

  const triggerSlotConflictAutoRefund = async (reasonLabel) => {
    const deterministicRefundId = `RFD-SLOT-${bookingRef}`;
    let refundOk = false;
    let refundStatus = "REFUND_REQUIRED";
    const cfCfg = getCashfreeConfig(env);
    if (cfCfg.configured && actualPaid > 0) {
      try {
        const rfdRes = await fetch(`${cfCfg.baseUrl}/orders/${encodeURIComponent(bookingRef)}/refunds`, {
          method: "POST",
          headers: {
            "x-client-id": cfCfg.appId,
            "x-client-secret": cfCfg.secretKey,
            "x-api-version": cfCfg.apiVersion,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            refund_amount: actualPaid,
            refund_id: deterministicRefundId,
            refund_note: `Auto-refund: ${reasonLabel} before payment confirmation`
          })
        });
        if (rfdRes.ok) {
          refundOk = true;
          refundStatus = "AUTO_REFUND_INITIATED";
        }
      } catch (_) {}
    }

    await fetch(`${supabaseUrl}/rest/v1/bookings?booking_ref=eq.${encodeURIComponent(bookingRef)}`, {
      method: "PATCH",
      headers: sbHeaders,
      body: JSON.stringify({
        status: refundOk ? "Auto-Refund Initiated" : "Refund Required",
        amount_paid: actualPaid,
        notes: `${row.notes ? row.notes + " | " : ""}[${refundStatus}: ${reasonLabel}]`
      })
    }).catch(() => {});

    if (!refundOk && cfCfg.configured && actualPaid > 0) {
      return { ok: false, found: true, slotConflictRefund: true, refundStatus, reason: "AUTO_REFUND_FAILED" };
    }
    return { ok: true, found: true, slotConflictRefund: true, refundStatus };
  };

  if (row.status === "Refund Required") {
    return await triggerSlotConflictAutoRefund("slot conflict retry");
  }

  const patchRes = await fetch(
    `${supabaseUrl}/rest/v1/bookings?booking_ref=eq.${encodeURIComponent(bookingRef)}&status=neq.Confirmed`,
    {
      method: "PATCH",
      headers: { ...sbHeaders, Prefer: "return=representation" },
      body: JSON.stringify({ status: "Confirmed", amount_paid: actualPaid })
    }
  );

  if (patchRes.ok) {
    return { ok: true, found: true, confirmed: true };
  }

  const errText = await patchRes.text().catch(() => "");
  const isSlotConflict = patchRes.status === 409 && errText.includes("idx_bookings_slot_capacity_unique");
  const isBoardingCap = errText.includes("boarding_capacity_reached");
  if (isSlotConflict || isBoardingCap) {
    return await triggerSlotConflictAutoRefund(isBoardingCap ? "boarding capacity reached" : "slot conflict after payment");
  }

  return { ok: false, found: true, reason: `HTTP_${patchRes.status}` };
}
