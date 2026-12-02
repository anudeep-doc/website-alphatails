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

/**
 * Cloudflare Pages Function: POST /api/payments/webhook
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const log = createLogger(context, "/api/payments/webhook");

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

  const signature = request.headers.get("x-webhook-signature") || "";
  const timestamp = request.headers.get("x-webhook-timestamp") || "";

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
    const orderId = orderData.order_id || paymentData.order_id || payload.order_id;
    const paymentStatus = String(paymentData.payment_status || orderData.order_status || "");

    console.log(
      `[CASHFREE_WEBHOOK] Verified event=${eventType} order=${orderId} status=${paymentStatus}`
    );

    let synced = false;
    if (
      orderId &&
      (paymentStatus === "SUCCESS" ||
        paymentStatus === "PAID" ||
        eventType.includes("SUCCESS") ||
        eventType.includes("PAID"))
    ) {
      const syncRes = await updateSupabaseOrderStatus(env, orderId, "Paid", "Processing");
      synced = syncRes.ok;
      await sendOrderSmsOnceForPaidOrder(env, orderId).catch(() => {});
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
