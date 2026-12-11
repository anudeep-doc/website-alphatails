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

function validateBookingPayload(body) {
  if (!body || typeof body !== "object") {
    return { valid: false, details: [{ field: "body", message: "JSON body required" }] };
  }

  const details = [];
  const customerName = typeof body.customerName === "string" ? body.customerName.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const service = typeof body.service === "string" ? body.service.trim() : "";
  const bookingDate = typeof body.bookingDate === "string" ? body.bookingDate.trim() : "";
  const bookingTime = typeof body.bookingTime === "string" ? body.bookingTime.trim() : "";
  const bookingId = typeof body.bookingId === "string" ? body.bookingId.trim() : undefined;

  if (customerName.length < 2 || customerName.length > 60) {
    details.push({ field: "customerName", message: "Name must be between 2 and 60 characters" });
  }
  if (phone.length < 7 || phone.length > 25) {
    details.push({ field: "phone", message: "Phone number must be between 7 and 25 characters" });
  }
  if (service.length < 2 || service.length > 100) {
    details.push({ field: "service", message: "Service must be between 2 and 100 characters" });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bookingDate)) {
    details.push({ field: "bookingDate", message: "Date must be YYYY-MM-DD format" });
  }
  if (bookingTime.length < 3 || bookingTime.length > 30) {
    details.push({ field: "bookingTime", message: "Booking time must be between 3 and 30 characters" });
  }

  if (details.length > 0) {
    return { valid: false, details };
  }

  return {
    valid: true,
    data: { customerName, phone, service, bookingDate, bookingTime, bookingId }
  };
}

function generateBookingRef() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return `AT-${100000 + (arr[0] % 900000)}`;
}

/**
 * Cloudflare Pages Function: POST /api/send-booking-sms (and /api/send-booking-whatsapp)
 * Dispatches booking confirmation via Meta WhatsApp Business Cloud API template.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE", message: "Content-Type: application/json required." }, 415);
  }
  const log = createLogger(context, "/api/send-booking-sms");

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

  const validation = validateBookingPayload(body);
  if (!validation.valid) {
    return jsonResponse(
      {
        ok: false,
        error: "VALIDATION_ERROR",
        message: "Invalid booking information provided",
        details: validation.details
      },
      400
    );
  }

  const { customerName, phone, service, bookingDate, bookingTime, bookingId } = validation.data;
  const authoritativeBookingId =
    bookingId && /^AT-\d{6}$/.test(bookingId) ? bookingId : generateBookingRef();

  const cleanName = customerName.replace(/[<>]/g, "").trim().slice(0, 50);
  const cleanService = service.replace(/[<>]/g, "").trim().slice(0, 70);
  const cleanTime = bookingTime.replace(/[<>]/g, "").trim();

  const templateName =
    typeof env.WHATSAPP_BOOKING_TEMPLATE === "string" && env.WHATSAPP_BOOKING_TEMPLATE.trim()
      ? env.WHATSAPP_BOOKING_TEMPLATE.trim()
      : "alphatails_booking_confirmation";

  const result = await sendWhatsAppTemplate({
    env,
    to: phone,
    templateName,
    languageCode: "en",
    components: [
      {
        type: "body",
        parameters: [
          { type: "text", text: cleanName },
          { type: "text", text: cleanService },
          { type: "text", text: bookingDate },
          { type: "text", text: cleanTime }
        ]
      }
    ],
    logger: log
  });

  if (result.body?.ok) {
    const adminTemplateName =
      typeof env.WHATSAPP_ADMIN_BOOKING_TEMPLATE === "string" && env.WHATSAPP_ADMIN_BOOKING_TEMPLATE.trim()
        ? env.WHATSAPP_ADMIN_BOOKING_TEMPLATE.trim()
        : "alphatails_admin_booking_alert";

    const adminNotify = await notifyAdminWhatsApp({
      env,
      templateName: adminTemplateName,
      languageCode: "en",
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: `${cleanName} (${phone})`.slice(0, 60) },
            { type: "text", text: cleanService },
            { type: "text", text: bookingDate },
            { type: "text", text: cleanTime }
          ]
        }
      ],
      logger: log
    });

    return jsonResponse(
      {
        ok: true,
        messageId: result.body.messageId,
        sid: result.body.messageId,
        bookingId: authoritativeBookingId,
        adminNotified: adminNotify.sent
      },
      200
    );
  }

  return jsonResponse(result.body, result.status);
}
