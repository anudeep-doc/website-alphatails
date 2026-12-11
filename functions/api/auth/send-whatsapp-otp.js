import { createLogger } from "../../_lib/logger.js";
import { hashOtp } from "../../_lib/otp.js";
import { normalizeWhatsAppPhone, sendWhatsAppTemplate } from "../_whatsapp.js";

export { hashOtp };

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function generateSixDigitOtp() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

async function findExistingUserByPhone(supabaseUrl, serviceKey, phoneDigits) {
  const e164Phone = `+${phoneDigits}`;
  const localPhone10 = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;
  const sbHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`
  };

  try {
    const profileRes = await fetch(
      `${supabaseUrl}/rest/v1/customer_profiles?or=(phone.eq.${encodeURIComponent(localPhone10)},phone.eq.${encodeURIComponent(e164Phone)},phone.eq.${encodeURIComponent(phoneDigits)})&select=id&limit=1`,
      { method: "GET", headers: sbHeaders }
    );
    if (profileRes.ok) {
      const rows = await profileRes.json().catch(() => []);
      if (Array.isArray(rows) && rows.length > 0) return true;
    }
  } catch (_) {}

  try {
    const listRes = await fetch(`${supabaseUrl}/auth/v1/admin/users?page=1&per_page=1000`, {
      method: "GET",
      headers: sbHeaders
    });
    if (listRes.ok) {
      const listData = await listRes.json().catch(() => ({}));
      const users = Array.isArray(listData?.users) ? listData.users : [];
      return users.some(
        (u) =>
          u.phone === e164Phone ||
          u.phone === phoneDigits ||
          u.phone === localPhone10 ||
          u.user_metadata?.phone === localPhone10
      );
    }
  } catch (_) {}

  return false;
}

/**
 * Cloudflare Pages Function: POST /api/auth/send-whatsapp-otp
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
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
    if (!otpSecret) {
      log.error("OTP_SECRET_NOT_CONFIGURED", "OTP_HMAC_SECRET is missing; failing closed.");
    }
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
  const mode = typeof body?.mode === "string" ? body.mode.trim().toLowerCase() : "signup";

  if (mode === "signup" || mode === "resend" || mode === "reset") {
    const exists = await findExistingUserByPhone(supabaseUrl, serviceKey, phoneDigits);
    if ((mode === "signup" || mode === "resend") && exists) {
      return jsonResponse(
        {
          ok: false,
          error: "PHONE_ALREADY_EXISTS",
          message: "An account with this WhatsApp number already exists. Please log in instead."
        },
        409
      );
    }
    if (mode === "reset" && !exists) {
      return jsonResponse(
        {
          ok: false,
          error: "ACCOUNT_NOT_FOUND",
          message: "No account found with this WhatsApp number. Please create an account first."
        },
        404
      );
    }
  }

  // Enforce 60-second per-phone cooldown & per-phone daily cap (5 OTPs/day)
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
    log.error("WHATSAPP_OTP_STORE_FAILED", errText, { phoneLast4: phoneDigits.slice(-4) });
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
