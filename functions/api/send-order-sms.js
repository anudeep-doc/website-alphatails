import { formatE164, getTwilioConfig } from "./send-booking-sms.js";

export { formatE164, getTwilioConfig };

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

/**
 * Format timestamp in Asia/Kolkata (IST), e.g., "02 Dec 2026, 01:15 AM IST".
 */
export function formatOrderTimeIST(isoOrDate) {
  const date = isoOrDate ? new Date(isoOrDate) : new Date();
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;

  const formatted = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true
  }).format(safeDate);

  return `${formatted.replace(/\s+(am|pm)/i, (m) => ` ${m.trim().toUpperCase()}`)} IST`;
}

/**
 * Format concise product summary capped so the SMS stays clean.
 */
export function formatOrderItemsSummary(items, maxLen = 120) {
  if (!Array.isArray(items) || items.length === 0) {
    return "AlphaTails Pet Care Items";
  }

  const parts = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i] || {};
    const name = String(item.name || item.title || "Item")
      .replace(/[<>]/g, "")
      .trim()
      .slice(0, 40);
    const qty = Number(item.qty || item.quantity || 1);
    const entry = `${name} x${Number.isFinite(qty) && qty > 0 ? qty : 1}`;

    const candidate = parts.length > 0 ? `${parts.join(", ")}, ${entry}` : entry;
    const remaining = items.length - (i + 1);
    if (candidate.length > maxLen && parts.length > 0) {
      parts.push(`+${remaining + 1} more`);
      break;
    }
    parts.push(entry);
  }

  return parts.join(", ");
}

/**
 * Format clean Order Confirmation SMS body.
 */
export function formatOrderSmsBody({
  customerName = "Customer",
  orderId,
  orderTime,
  totalAmount,
  items = [],
  paymentMethod = "COD"
}) {
  const cleanName = String(customerName || "Customer")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, 50);
  const cleanOrderId = String(orderId || "").replace(/^#/, "").trim();
  const istTime = formatOrderTimeIST(orderTime);
  const numericTotal = Number(totalAmount);
  const formattedPrice = Number.isFinite(numericTotal)
    ? `Rs. ${Math.round(numericTotal).toLocaleString("en-IN")}`
    : "Rs. 0";
  const productSummary = formatOrderItemsSummary(items);
  const methodLabel = String(paymentMethod || "COD").toUpperCase() === "ONLINE" ? "Paid Online" : "Cash on Delivery";

  return (
    `Hello ${cleanName}, your AlphaTails order is confirmed!\n\n` +
    `Order ID: #${cleanOrderId}\n` +
    `Time: ${istTime}\n` +
    `Total: ${formattedPrice} (${methodLabel})\n` +
    `Items: ${productSummary}\n\n` +
    `Thank you for shopping with AlphaTails!`
  );
}

/**
 * Core Workers-native Twilio order SMS dispatcher.
 */
export async function sendOrderSms(env, order) {
  const formattedPhone = formatE164(order?.phone);
  if (!formattedPhone) {
    return {
      status: 400,
      body: {
        ok: false,
        error: "INVALID_PHONE_FORMAT",
        message: "Phone number must be a valid E.164 format (e.g. +91XXXXXXXXXX or 10-digit Indian mobile)."
      }
    };
  }

  const twilioConfig = getTwilioConfig(env);
  if (!twilioConfig) {
    console.warn(
      "[TWILIO/ORDER_NOTICE] Twilio credentials or sender not configured; skipping order SMS gracefully."
    );
    return {
      status: 200,
      body: {
        ok: false,
        skipped: true,
        reason: "TWILIO_NOT_CONFIGURED"
      }
    };
  }

  const messageBody = formatOrderSmsBody(order);

  try {
    const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
      twilioConfig.accountSid
    )}/Messages.json`;

    const params = new URLSearchParams();
    params.set("To", formattedPhone);
    params.set("Body", messageBody);
    if (twilioConfig.messagingServiceSid) {
      params.set("MessagingServiceSid", twilioConfig.messagingServiceSid);
    } else {
      params.set("From", twilioConfig.fromNumber);
    }

    const authTokenHeader = `Basic ${btoa(`${twilioConfig.accountSid}:${twilioConfig.authToken}`)}`;

    const twilioRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: authTokenHeader,
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: params.toString()
    });

    const data = await twilioRes.json().catch(() => ({}));

    if (!twilioRes.ok) {
      console.error(
        `[TWILIO/ORDER_DISPATCH_ERROR] HTTP=${twilioRes.status} code=${data.code || "unknown"} message=${data.message || "unknown"}`
      );
      return {
        status: 502,
        body: {
          ok: false,
          error: "TWILIO_DISPATCH_FAILED",
          httpStatus: 502,
          twilioStatus: twilioRes.status,
          twilioCode: data.code || null,
          message: data.message || `Twilio API error (${twilioRes.status})`
        }
      };
    }

    return {
      status: 200,
      body: {
        ok: true,
        sid: data.sid,
        status: data.status,
        orderId: order.orderId
      }
    };
  } catch (err) {
    console.error("[TWILIO/ORDER_DISPATCH_ERROR]", err.message);
    return {
      status: 502,
      body: {
        ok: false,
        error: "TWILIO_DISPATCH_FAILED",
        httpStatus: 502,
        twilioStatus: null,
        twilioCode: null,
        message: err.message
      }
    };
  }
}

/**
 * Cloudflare Pages Function: POST /api/send-order-sms
 */
export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse(
      {
        ok: false,
        error: "VALIDATION_ERROR",
        message: "Malformed JSON request body"
      },
      400
    );
  }

  const orderId = typeof body?.orderId === "string" ? body.orderId.trim() : "";
  const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
  const customerName = typeof body?.customerName === "string" ? body.customerName.trim() : "Customer";
  const totalAmount = Number(body?.totalAmount);
  const items = Array.isArray(body?.items) ? body.items : [];
  const orderTime = typeof body?.orderTime === "string" ? body.orderTime.trim() : undefined;
  const paymentMethod = typeof body?.paymentMethod === "string" ? body.paymentMethod.trim() : "COD";

  if (!orderId || orderId.length < 3 || !phone || !Number.isFinite(totalAmount) || totalAmount < 0) {
    return jsonResponse(
      {
        ok: false,
        error: "VALIDATION_ERROR",
        message: "orderId, phone, and valid totalAmount are required."
      },
      400
    );
  }

  const result = await sendOrderSms(env, {
    orderId,
    phone,
    customerName,
    totalAmount,
    items,
    orderTime,
    paymentMethod
  });

  return jsonResponse(result.body, result.status);
}
