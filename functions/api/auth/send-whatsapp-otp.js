import { createLogger } from "../../_lib/logger.js";
import { normalizeWhatsAppPhone, sendWhatsAppTemplate } from "../_whatsapp.js";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

export async function hashOtp(phoneDigits, otp, salt) {
  const data = new TextEncoder().encode(`${phoneDigits}:${otp}:${salt}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function generateSixDigitOtp() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

/**
 * Cloudflare Pages Function: POST /api/auth/send-whatsapp-otp
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const log = createLogger(context, "/api/auth/send-whatsapp-otp");

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ ok: false, error: "VALIDATION_ERROR", message: "Malformed JSON body" }, 400);
  }

  const phoneDigits = normalizeWhatsAppPhone(body?.phone);
  if (!phoneDigits) {
    return jsonResponse(
      {
        ok: false,
        error: "INVALID_PHONE_FORMAT",
        message: "Please enter a valid 10-digit Indian mobile number."
      },
      400
    );
  }

  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey =
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";

  if (!supabaseUrl || !serviceKey) {
    return jsonResponse(
      {
        ok: false,
        error: "SUPABASE_NOT_CONFIGURED",
        message: "Supabase service credentials are not configured on the server."
      },
      503
    );
  }

  const fullName = typeof body?.fullName === "string" ? body.fullName.trim().slice(0, 80) : "";
  const email = typeof body?.email === "string" ? body.email.trim().slice(0, 120) : "";
  const mode = typeof body?.mode === "string" ? body.mode.trim().toLowerCase() : "signup";

  // Check if mobile number is already registered on signup
  if (mode === "signup") {
    try {
      const plusPhone = `+${phoneDigits}`;
      const checkRes = await fetch(
        `${supabaseUrl}/rest/v1/customer_profiles?or=(phone.eq.${encodeURIComponent(
          plusPhone
        )},phone.eq.${encodeURIComponent(phoneDigits)})&select=id&limit=1`,
        {
          method: "GET",
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`
          }
        }
      );

      if (checkRes.ok) {
        const existing = await checkRes.json().catch(() => []);
        if (Array.isArray(existing) && existing.length > 0) {
          return jsonResponse(
            {
              ok: false,
              error: "PHONE_ALREADY_EXISTS",
              message: "Mobile number already exists. Please login."
            },
            409
          );
        }
      }
    } catch (err) {
      log.warn("OTP_DUPLICATE_CHECK_NOTICE", err.message);
    }
  }

  // Enforce 60-second per-phone cooldown to prevent WhatsApp OTP bombing
  try {
    const cooldownRes = await fetch(
      `${supabaseUrl}/rest/v1/whatsapp_otps?phone=eq.${encodeURIComponent(phoneDigits)}&select=expires_at&limit=1`,
      {
        method: "GET",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`
        }
      }
    );
    if (cooldownRes.ok) {
      const existingOtps = await cooldownRes.json().catch(() => []);
      const existingExp = Array.isArray(existingOtps) ? existingOtps[0]?.expires_at : null;
      if (existingExp) {
        const issuedAtMs = new Date(existingExp).getTime() - 10 * 60 * 1000;
        const elapsedMs = Date.now() - issuedAtMs;
        if (Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs < 60 * 1000) {
          const waitSec = Math.ceil((60 * 1000 - elapsedMs) / 1000);
          return jsonResponse(
            {
              ok: false,
              error: "OTP_COOLDOWN",
              message: `Please wait ${waitSec}s before requesting another OTP.`
            },
            429
          );
        }
      }
    }
  } catch (_) {}

  const otp = generateSixDigitOtp();
  const otpHash = await hashOtp(phoneDigits, otp, serviceKey);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  // Store hashed OTP in public.whatsapp_otps
  const upsertRes = await fetch(`${supabaseUrl}/rest/v1/whatsapp_otps?on_conflict=phone`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal"
    },
    body: JSON.stringify({
      phone: phoneDigits,
      otp_hash: otpHash,
      full_name: fullName || null,
      email: email || null,
      expires_at: expiresAt,
      attempts: 0
    })
  });

  if (!upsertRes.ok) {
    const errText = await upsertRes.text().catch(() => `HTTP ${upsertRes.status}`);
    log.error("WHATSAPP_OTP_STORE_FAILED", errText, { phoneDigits });
    return jsonResponse(
      {
        ok: false,
        error: "OTP_STORE_FAILED",
        message: "Unable to store OTP verification record. Ensure whatsapp_otps migration is applied."
      },
      500
    );
  }

  const templateName =
    typeof env.WHATSAPP_OTP_TEMPLATE === "string" && env.WHATSAPP_OTP_TEMPLATE.trim()
      ? env.WHATSAPP_OTP_TEMPLATE.trim()
      : "alphatails_auth_otp";

  const waRes = await sendWhatsAppTemplate({
    env,
    to: phoneDigits,
    templateName,
    languageCode: "en",
    components: [
      {
        type: "body",
        parameters: [{ type: "text", text: otp }]
      },
      {
        type: "button",
        sub_type: "url",
        index: "0",
        parameters: [{ type: "text", text: otp }]
      }
    ],
    logger: log
  });

  if (!waRes.body?.ok) {
    return jsonResponse(waRes.body, waRes.status === 200 ? 503 : waRes.status);
  }

  return jsonResponse(
    {
      ok: true,
      messageId: waRes.body.messageId,
      expiresInSeconds: 600
    },
    200
  );
}
