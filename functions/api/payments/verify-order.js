import { getCashfreeConfig, jsonResponse, sendOrderSmsOnceForPaidOrder, updateSupabaseOrderStatus } from "./_shared.js";

async function verifyOrder(orderId, env) {
  if (!orderId || orderId.length < 3 || orderId.length > 64) {
    return jsonResponse(
      {
        ok: false,
        success: false,
        error: "VALIDATION_ERROR",
        message: "Valid order_id (3-64 characters) is required."
      },
      400
    );
  }

  const config = getCashfreeConfig(env);
  if (!config.configured) {
    console.error("[CASHFREE/CONFIG] CASHFREE_APP_ID or CASHFREE_SECRET_KEY is not configured.");
    return jsonResponse(
      {
        ok: false,
        success: false,
        error: "CASHFREE_NOT_CONFIGURED",
        message: "Cashfree payment gateway credentials are not configured."
      },
      503
    );
  }

  try {
    const cfRes = await fetch(`${config.baseUrl}/orders/${encodeURIComponent(orderId)}`, {
      method: "GET",
      headers: {
        "x-client-id": config.appId,
        "x-client-secret": config.secretKey,
        "x-api-version": config.apiVersion
      }
    });

    const cfData = await cfRes.json().catch(() => ({}));
    if (!cfRes.ok) {
      return jsonResponse(
        {
          ok: false,
          success: false,
          error: "CASHFREE_VERIFY_REJECTED",
          message: cfData.message || "Unable to fetch Cashfree order status.",
          details: cfData
        },
        cfRes.status >= 400 ? cfRes.status : 502
      );
    }

    const isPaid = cfData.order_status === "PAID";
    if (isPaid) {
      await updateSupabaseOrderStatus(env, orderId, "Paid", "Processing", cfData.order_amount);
      await sendOrderSmsOnceForPaidOrder(env, orderId).catch(() => {});
    }

    return jsonResponse(
      {
        ok: true,
        success: true,
        order_id: cfData.order_id,
        cf_order_id: cfData.cf_order_id,
        order_status: cfData.order_status,
        payment_status: isPaid ? "Paid" : "Pending",
        is_paid: isPaid,
        amount: cfData.order_amount,
        currency: cfData.order_currency
      },
      200
    );
  } catch (err) {
    console.error("[CASHFREE_VERIFY_EXCEPTION]", err.message);
    return jsonResponse(
      {
        ok: false,
        success: false,
        error: "CASHFREE_VERIFY_ERROR",
        message: "Failed to query Cashfree verification service."
      },
      502
    );
  }
}

/**
 * Cloudflare Pages Function: POST /api/payments/verify-order
 */
export async function onRequestPost(context) {
  let body;
  try {
    body = await context.request.json();
  } catch (_) {
    return jsonResponse(
      {
        ok: false,
        success: false,
        error: "VALIDATION_ERROR",
        message: "Malformed JSON request body."
      },
      400
    );
  }

  const orderId = typeof body?.order_id === "string" ? body.order_id.trim() : "";
  return verifyOrder(orderId, context.env);
}

/**
 * Cloudflare Pages Function: GET /api/payments/verify-order?order_id=...
 */
export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const orderId = (url.searchParams.get("order_id") || "").trim();
  return verifyOrder(orderId, context.env);
}
