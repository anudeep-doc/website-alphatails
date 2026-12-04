import { createLogger } from "../../_lib/logger.js";
import { getCashfreeConfig, jsonResponse, sendOrderSmsOnceForPaidOrder, updateSupabaseOrderStatus } from "./_shared.js";

/**
 * Constant-time string comparison to prevent timing side-channels.
 */
function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Compute Base64 HMAC-SHA256 using Web Crypto (crypto.subtle).
 */
export async function computeCashfreeSignature(secretKey, timestamp, rawBody) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signatureBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${timestamp}${rawBody}`)
  );

  const bytes = new Uint8Array(signatureBuffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

const seenIdempotencyKeys = new Set();

function trackIdempotencyKey(key) {
  if (!key) return false;
  if (seenIdempotencyKeys.has(key)) return true;
  if (seenIdempotencyKeys.size >= 500) {
    const first = seenIdempotencyKeys.values().next().value;
    if (first !== undefined) seenIdempotencyKeys.delete(first);
  }
  seenIdempotencyKeys.add(key);
  return false;
}

/**
 * Durable cross-isolate idempotency via Supabase public.webhook_events.
 * Falls back to L1 seenIdempotencyKeys if Supabase is unconfigured or table not yet migrated.
 */
async function claimWebhookIdempotency(env, key, eventType, orderId) {
  if (!key) return false;
  if (trackIdempotencyKey(key)) return true;

  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  if (!supabaseUrl || !serviceKey) return false;

  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/webhook_events?on_conflict=idempotency_key`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=ignore-duplicates,return=representation"
      },
      body: JSON.stringify({
        idempotency_key: key,
        event_type: eventType || null,
        order_id: orderId || null
      })
    });
    if (res.status === 409) return true;
    if (res.ok) {
      const rows = await res.json().catch(() => null);
      if (Array.isArray(rows) && rows.length === 0) return true;
    }
  } catch (_) {}
  return false;
}

/**
 * GET / HEAD /api/payments/webhook — Reachability check for Cashfree Dashboard test pings.
 */
export async function onRequestGet() {
  return jsonResponse({ ok: true, status: "ready", endpoint: "/api/payments/webhook" }, 200);
}

export async function onRequestHead() {
  return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
}

async function syncRefundWebhookStatus(env, refundData) {
  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  const refundId = refundData?.refund_id || "";
  const cfRefundId = refundData?.cf_refund_id ? String(refundData.cf_refund_id) : "";
  const refundStatus = String(refundData?.refund_status || "").toUpperCase();
  if (!supabaseUrl || !serviceKey || (!refundId && !cfRefundId)) return false;

  const mappedStatus = refundStatus === "SUCCESS" ? "Completed" : (refundStatus === "FAILED" || refundStatus === "CANCELLED" ? "Failed" : "Initialized");
  const filter = refundId
    ? `refund_ref=eq.${encodeURIComponent(refundId)}`
    : `gateway_refund_id=eq.${encodeURIComponent(cfRefundId)}`;
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/refunds?${filter}`, {
      method: "PATCH",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal"
      },
      body: JSON.stringify({
        gateway_status: refundStatus || "UPDATED",
        status: mappedStatus
      })
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

/**
 * Cloudflare Pages Function: POST /api/payments/webhook
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const log = createLogger(
    { env, waitUntil: typeof context.waitUntil === "function" ? context.waitUntil.bind(context) : undefined },
    "/api/payments/webhook"
  );

  let rawBody = "";
  try {
    rawBody = await request.text();
  } catch (_) {
    return jsonResponse(
      {
        ok: false,
        success: false,
        error: "INVALID_BODY",
        message: "Unable to read raw webhook payload."
      },
      400
    );
  }

  const signature = request.headers.get("x-webhook-signature") || "";
  const timestamp = request.headers.get("x-webhook-timestamp") || "";

  // Allow unsigned empty/explicit dashboard reachability test pings without touching DB
  if (!signature && !timestamp) {
    const trimmed = rawBody.trim();
    let parsedTest = null;
    if (trimmed) {
      try { parsedTest = JSON.parse(trimmed); } catch (_) {}
    }
    const isDashboardTestPing =
      !trimmed ||
      trimmed === "{}" ||
      (parsedTest && typeof parsedTest === "object" && !parsedTest.data && (parsedTest.type === "WEBHOOK_TEST" || parsedTest.test === true));
    if (isDashboardTestPing) {
      return jsonResponse({ ok: true, success: true, test: true, message: "Webhook endpoint reachable." }, 200);
    }
  }

  const config = getCashfreeConfig(env);
  if (!config.configured) {
    console.error("[CASHFREE/WEBHOOK] CASHFREE_SECRET_KEY is not configured.");
    return jsonResponse(
      {
        ok: false,
        success: false,
        error: "CASHFREE_NOT_CONFIGURED",
        message: "Cashfree webhook secret is not configured."
      },
      503
    );
  }

  if (!signature || !timestamp) {
    console.warn("[CASHFREE_WEBHOOK] Missing x-webhook-signature or x-webhook-timestamp header.");
    return jsonResponse(
      {
        ok: false,
        success: false,
        error: "MISSING_WEBHOOK_SIGNATURE",
        message: "Missing required webhook signature headers."
      },
      401
    );
  }

  try {
    const computedSignature = await computeCashfreeSignature(
      config.secretKey,
      timestamp,
      rawBody
    );

    if (!timingSafeEqual(computedSignature, signature.trim())) {
      console.warn("[CASHFREE_WEBHOOK] Invalid signature detected. Rejected.");
      return jsonResponse(
        {
          ok: false,
          success: false,
          error: "INVALID_WEBHOOK_SIGNATURE",
          message: "Invalid webhook signature."
        },
        401
      );
    }

    // Cashfree sends x-webhook-timestamp in epoch milliseconds (signed as `${timestamp}${rawBody}`).
    // Reject timestamps outside a ±5-minute (300,000 ms) window to prevent replay attacks.
    const tsMs = Number(timestamp.trim());
    if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
      console.warn("[CASHFREE_WEBHOOK] Stale or invalid x-webhook-timestamp rejected.");
      return jsonResponse(
        {
          ok: false,
          success: false,
          error: "STALE_WEBHOOK_TIMESTAMP",
          message: "Webhook timestamp is outside the allowed 5-minute window."
        },
        401
      );
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch (_) {
      return jsonResponse(
        {
          ok: false,
          success: false,
          error: "INVALID_JSON",
          message: "Webhook body is not valid JSON."
        },
        400
      );
    }

    const eventType = String(payload.type || payload.event || "");
    const orderData = payload.data?.order || payload.order || {};
    const paymentData = payload.data?.payment || payload.payment || {};
    const refundData = payload.data?.refund || payload.refund || null;
    const orderId = orderData.order_id || paymentData.order_id || payload.order_id;
    const paymentStatus = String(paymentData.payment_status || orderData.order_status || "");

    console.log(
      `[CASHFREE_WEBHOOK] Verified event=${eventType} order=${orderId} status=${paymentStatus}`
    );

    const idempotencyKey = (request.headers.get("x-idempotency-header") || "").trim();
    const dedupKey = idempotencyKey || (orderId ? `${eventType}:${orderId}:${paymentStatus}` : "");
    if (dedupKey && (await claimWebhookIdempotency(env, dedupKey, eventType, orderId))) {
      return jsonResponse(
        {
          ok: true,
          success: true,
          duplicate: true,
          processed: true,
          event: eventType,
          order_id: orderId || null,
          synced: false
        },
        200
      );
    }

    const processEvent = async () => {
      if (
        orderId &&
        (paymentStatus === "SUCCESS" ||
          paymentStatus === "PAID" ||
          eventType.includes("SUCCESS") ||
          eventType.includes("PAID"))
      ) {
        const syncRes = await updateSupabaseOrderStatus(env, orderId, "Paid", "Processing");
        await sendOrderSmsOnceForPaidOrder(env, orderId).catch(() => {});
        return syncRes.ok;
      }
      if (orderId && (eventType.includes("FAILED") || paymentStatus === "FAILED")) {
        const syncRes = await updateSupabaseOrderStatus(env, orderId, "Failed", "Payment Failed");
        return syncRes.ok;
      }
      if (orderId && (eventType.includes("DROPPED") || paymentStatus === "USER_DROPPED")) {
        const syncRes = await updateSupabaseOrderStatus(env, orderId, "Dropped", "Payment Dropped");
        return syncRes.ok;
      }
      if (refundData && eventType.includes("REFUND")) {
        return syncRefundWebhookStatus(env, refundData);
      }
      return false;
    };

    let synced = false;
    if (typeof context.waitUntil === "function") {
      context.waitUntil(processEvent().catch((e) => log.error("WEBHOOK_ASYNC_ERROR", e.message)));
    } else {
      synced = await processEvent();
    }

    return jsonResponse(
      {
        ok: true,
        success: true,
        processed: true,
        event: eventType,
        order_id: orderId || null,
        synced
      },
      200
    );
  } catch (err) {
    log.error("WEBHOOK_PROCESSING_ERROR", err.message);
    return jsonResponse(
      {
        ok: false,
        success: false,
        error: "WEBHOOK_PROCESSING_ERROR",
        message: err.message
      },
      500
    );
  }
}
