import { createLogger } from "../_lib/logger.js";
import { getWhatsAppConfig, normalizeWhatsAppPhone, notifyAdminWhatsApp, sendWhatsAppTemplate, verifySupabaseUserRequest } from "./_whatsapp.js";

export { getWhatsAppConfig, normalizeWhatsAppPhone };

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
 * Format concise product summary capped so the WhatsApp template variable stays clean.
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
 * Build the 5 WhatsApp template parameters for order confirmation:
 * [customerName, orderId, orderTimeIST, totalPriceFormatted, itemsSummary]
 */
export function buildOrderTemplateParams({
  customerName = "Customer",
  orderId,
  orderTime,
  totalAmount,
  items = []
}) {
  const cleanName = String(customerName || "Customer")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, 50);
  const cleanOrderId = `#${String(orderId || "").replace(/^#/, "").trim()}`;
  const istTime = formatOrderTimeIST(orderTime);
  const numericTotal = Number(totalAmount);
  const formattedPrice = Number.isFinite(numericTotal)
    ? `Rs. ${Math.round(numericTotal).toLocaleString("en-IN")}`
    : "Rs. 0";
  const productSummary = formatOrderItemsSummary(items);

  return [cleanName, cleanOrderId, istTime, formattedPrice, productSummary];
}

/**
 * Core Workers-native Meta WhatsApp Order Confirmation dispatcher.
 */
export async function sendOrderSms(env, order, logger = null) {
  const templateName =
    typeof env?.WHATSAPP_ORDER_TEMPLATE === "string" && env.WHATSAPP_ORDER_TEMPLATE.trim()
      ? env.WHATSAPP_ORDER_TEMPLATE.trim()
      : "alphatails_order_confirmation";

  const params = buildOrderTemplateParams(order);

  const result = await sendWhatsAppTemplate({
    env,
    to: order?.phone,
    templateName,
    languageCode: "en",
    components: [
      {
        type: "body",
        parameters: params.map((text) => ({ type: "text", text }))
      }
    ],
    logger
  });

  if (result.body?.ok) {
    const adminTemplateName =
      typeof env?.WHATSAPP_ADMIN_ORDER_TEMPLATE === "string" && env.WHATSAPP_ADMIN_ORDER_TEMPLATE.trim()
        ? env.WHATSAPP_ADMIN_ORDER_TEMPLATE.trim()
        : "alphatails_admin_order_alert";

    const adminCustomerLabel = `${params[0]} (${String(order?.phone || "").trim()})`.slice(0, 60);
    const adminNotify = await notifyAdminWhatsApp({
      env,
      templateName: adminTemplateName,
      languageCode: "en",
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: adminCustomerLabel },
            { type: "text", text: params[1] },
            { type: "text", text: params[2] },
            { type: "text", text: params[3] },
            { type: "text", text: params[4] }
          ]
        }
      ],
      logger
    });

    return {
      status: 200,
      body: {
        ok: true,
        messageId: result.body.messageId,
        sid: result.body.messageId,
        orderId: order.orderId,
        adminNotified: adminNotify.sent
      }
    };
  }

  return result;
}

/**
 * Cloudflare Pages Function: POST /api/send-order-sms (and /api/send-order-whatsapp)
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE", message: "Content-Type: application/json required." }, 415);
  }
  const log = createLogger(context, "/api/send-order-sms");

  const authCheck = await verifySupabaseUserRequest(request, env);
  if (!authCheck.authorized) {
    return jsonResponse({ ok: false, error: authCheck.error || "UNAUTHORIZED", message: "Login required." }, authCheck.status || 401);
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse(
      { ok: false, error: "VALIDATION_ERROR", message: "Malformed JSON request body" },
      400
    );
  }

  const orderId = typeof body?.orderId === "string" ? body.orderId.trim() : "";
  const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
  const customerName = typeof body?.customerName === "string" ? body.customerName.trim() : "Customer";
  const totalAmount = Number(body?.totalAmount);
  const items = Array.isArray(body?.items) ? body.items : [];
  const orderTime = typeof body?.orderTime === "string" ? body.orderTime.trim() : undefined;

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

  const result = await sendOrderSms(
    env,
    { orderId, phone, customerName, totalAmount, items, orderTime },
    log
  );

  return jsonResponse(result.body, result.status);
}
