import { createLogger } from "../_lib/logger.js";

/**
 * Create a Web Standard JSON Response.
 */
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
 * Enforce and normalize phone number into strict E.164 international format (+[1-9]\d{6,14}).
 */
export function formatE164(rawPhone) {
  if (!rawPhone || typeof rawPhone !== "string") {
    return null;
  }

  const cleaned = rawPhone.replace(/[\s().-]/g, "");

  // Standard E.164 international format (+ followed by 7 to 15 digits)
  if (/^\+[1-9]\d{6,14}$/.test(cleaned)) {
    return cleaned;
  }

  // Standard 10-digit Indian mobile number starting with 6, 7, 8, or 9
  if (/^[6-9]\d{9}$/.test(cleaned)) {
    return `+91${cleaned}`;
  }

  // 11-digit Indian number with leading zero (09876543210)
  if (/^0[6-9]\d{9}$/.test(cleaned)) {
    return `+91${cleaned.slice(1)}`;
  }

  // 12-digit Indian number with country code without plus (919876543210)
  if (/^91[6-9]\d{9}$/.test(cleaned)) {
    return `+${cleaned}`;
  }

  return null;
}

/**
 * Retrieve verified Twilio configuration from Cloudflare Pages env.
 */
export function getTwilioConfig(env = {}) {
  const accountSid = typeof env.TWILIO_ACCOUNT_SID === "string" ? env.TWILIO_ACCOUNT_SID.trim() : "";
  const authToken = typeof env.TWILIO_AUTH_TOKEN === "string" ? env.TWILIO_AUTH_TOKEN.trim() : "";
  const rawFrom =
    typeof env.TWILIO_PHONE_NUMBER === "string" && env.TWILIO_PHONE_NUMBER.trim()
      ? env.TWILIO_PHONE_NUMBER
      : env.TWILIO_FROM_NUMBER;
  const fromNumber = typeof rawFrom === "string" ? rawFrom.trim() : "";
  const messagingServiceSid =
    typeof env.TWILIO_MESSAGING_SERVICE_SID === "string"
      ? env.TWILIO_MESSAGING_SERVICE_SID.trim()
      : "";

  if (!accountSid || !authToken) {
    return null;
  }

  if (
    accountSid.includes("XXXX") ||
    accountSid.includes("your_") ||
    authToken.includes("XXXX") ||
    authToken.includes("your_")
  ) {
    return null;
  }

  const sender = messagingServiceSid || fromNumber;
  if (!sender || sender.includes("XXXX") || sender.includes("your_")) {
    return null;
  }

  return {
    accountSid,
    authToken,
    fromNumber,
    messagingServiceSid
  };
}

/**
 * Validate booking SMS JSON payload.
 */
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

/**
 * Generate a 6-digit booking reference using Web Crypto API.
 */
function generateBookingRef() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  const num = 100000 + (arr[0] % 900000);
  return `AT-${num}`;
}

/**
 * Cloudflare Pages Function: POST /api/send-booking-sms
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const log = createLogger(context, "/api/send-booking-sms");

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

  // 1. Enforce E.164 phone format
  const formattedPhone = formatE164(phone);
  if (!formattedPhone) {
    return jsonResponse(
      {
        ok: false,
        error: "INVALID_PHONE_FORMAT",
        message: "Phone number must be a valid E.164 format (e.g. +91XXXXXXXXXX or 10-digit Indian mobile)."
      },
      400
    );
  }

  // 2. Check Twilio configuration (never fake success)
  const twilioConfig = getTwilioConfig(env);
  if (!twilioConfig) {
    console.warn(
      "[TWILIO/NOTICE] Twilio credentials or sender not configured; skipping SMS dispatch gracefully."
    );
    return jsonResponse(
      {
        ok: false,
        skipped: true,
        reason: "TWILIO_NOT_CONFIGURED"
      },
      200
    );
  }

  const authoritativeBookingId =
    bookingId && /^AT-\d{6}$/.test(bookingId) ? bookingId : generateBookingRef();

  const cleanName = customerName.replace(/[<>]/g, "").trim().slice(0, 50);
  const cleanService = service.replace(/[<>]/g, "").trim().slice(0, 70);
  const cleanTime = bookingTime.replace(/[<>]/g, "").trim();

  const messageBody =
    `Hello ${cleanName}, your appointment with AlphaTails is confirmed!\n\n` +
    `Service: ${cleanService}\n` +
    `Date: ${bookingDate}\n` +
    `Time: ${cleanTime}\n` +
    `Booking ID: ${authoritativeBookingId}\n\n` +
    `Thank you for choosing AlphaTails!`;

  // 3. Dispatch SMS via Twilio REST API using Web Standard fetch()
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
      log.error("TWILIO_DISPATCH_FAILED", data.message || `HTTP ${twilioRes.status}`, {
        twilioStatus: twilioRes.status,
        twilioCode: data.code || null
      });
      return jsonResponse(
        {
          ok: false,
          error: "TWILIO_DISPATCH_FAILED",
          twilioStatus: twilioRes.status,
          twilioCode: data.code || null,
          message: data.message || `Twilio API error (${twilioRes.status})`
        },
        502
      );
    }

    return jsonResponse(
      {
        ok: true,
        sid: data.sid,
        messageSid: data.sid,
        status: data.status,
        bookingId: authoritativeBookingId
      },
      200
    );
  } catch (err) {
    console.error("[TWILIO/DISPATCH_ERROR]", err.message);
    return jsonResponse(
      {
        ok: false,
        error: "TWILIO_DISPATCH_FAILED",
        message: err.message
      },
      502
    );
  }
}
