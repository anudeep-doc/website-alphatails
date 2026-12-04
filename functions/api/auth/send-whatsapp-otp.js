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

export async function hashOtp(phoneDigits, otp, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${phoneDigits}:${otp}`));
  return Array.from(new Uint8Array(sig))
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
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (!ct.includes("application/json")) {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE", message: "Content-Type: application/json required." }, 415);
  }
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
  const otpSecret = typeof env.OTP_HMAC_SECRET === "string" ? env.OTP_HMAC_SECRET.trim() : "";

  if (!supabaseUrl || !serviceKey || !otpSecret) {
    return jsonResponse(
      {
        ok: false,
        error: !otpSecret ? "OTP_SECRET_NOT_CONFIGURED" : "SUPABASE_NOT_CONFIGURED",
        message: !otpSecret
          ? "OTP_HMAC_SECRET is not configured on the server."
          : "Supabase service credentials are not configured on the server."
      },
      503
    );
  }

  const fullName = typeof body?.fullName === "string" ? body.fullName.trim().slice(0, 80) : "";
  const email = typeof body?.email === "string" ? body.email.trim().slice(0, 120) : "";

  // Enforce 60-second per-phone cooldown & per-phone daily cap (5 OTPs/day)
  // Note: We intentionally do NOT return 409 PHONE_ALREADY_EXISTS to prevent phone enumeration.
  const todayStr = new Date().toISOString().slice(0, 10);
  let nextDailyCount = 1;
  try {
    const cooldownRes = await fetch(
      `${supabaseUrl}/rest/v1/whatsapp_otps?phone=eq.${encodeURIComponent(phoneDigits)}&select=expires_at,daily_count,daily_date&limit=1`,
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
      const existing = Array.isArray(existingOtps) ? existingOtps[0] : null;
      if (existing) {
        if (existing.daily_date === todayStr) {
          const prevCount = Number(existing.daily_count || 0);
          if (prevCount >= 5) {
            return jsonResponse(
              {
                ok: false,
                error: "OTP_DAILY_LIMIT",
                message: "Daily OTP limit reached for this number. Please try again tomorrow."
              },
              429
            );
          }
          nextDailyCount = prevCount + 1;
        }
        if (existing.expires_at) {
          const issuedAtMs = new Date(existing.expires_at).getTime() - 10 * 60 * 1000;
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
    }
  } catch (_) {}

  const otp = generateSixDigitOtp();
  const otpHash = await hashOtp(phoneDigits, otp, otpSecret);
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
      attempts: 0,
      daily_count: nextDailyCount,
      daily_date: todayStr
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
