import { createLogger } from "../../_lib/logger.js";
import { hashOtp } from "../../_lib/otp.js";
import { logAuditEvent } from "../../_lib/privacy.js";
import { normalizeWhatsAppPhone } from "../_whatsapp.js";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Cloudflare Pages Function: POST /api/auth/verify-whatsapp-otp
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE", message: "Content-Type: application/json required." }, 415);
  }
  const log = createLogger(context, "/api/auth/verify-whatsapp-otp");

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ ok: false, error: "VALIDATION_ERROR", message: "Malformed JSON body" }, 400);
  }

  const phoneDigits = normalizeWhatsAppPhone(body?.phone);
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const fullNameInput = typeof body?.fullName === "string" ? body.fullName.trim().slice(0, 80) : "";
  const emailInput = typeof body?.email === "string" ? body.email.trim().slice(0, 120) : "";
  const mode = typeof body?.mode === "string" ? body.mode.trim().toLowerCase() : "signup";

  if (!phoneDigits) {
    return jsonResponse({ ok: false, error: "INVALID_PHONE_FORMAT", message: "Invalid mobile number." }, 400);
  }
  if (!/^\d{6}$/.test(token)) {
    return jsonResponse({ ok: false, error: "INVALID_OTP_FORMAT", message: "Enter a 6-digit OTP code." }, 400);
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
        message: !otpSecret ? "OTP_HMAC_SECRET is not configured." : "Supabase service credentials missing."
      },
      503
    );
  }

  // 1. Fetch OTP record
  const otpRes = await fetch(
    `${supabaseUrl}/rest/v1/whatsapp_otps?phone=eq.${encodeURIComponent(phoneDigits)}&limit=1`,
    {
      method: "GET",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`
      }
    }
  );

  if (!otpRes.ok) {
    return jsonResponse({ ok: false, error: "OTP_LOOKUP_FAILED", message: "Unable to verify OTP." }, 500);
  }

  const otpRows = await otpRes.json().catch(() => []);
  const otpRow = Array.isArray(otpRows) ? otpRows[0] : null;

  if (!otpRow) {
    return jsonResponse(
      { ok: false, error: "OTP_NOT_FOUND", message: "No active OTP found. Please click Get OTP." },
      400
    );
  }

  if (Number(otpRow.attempts || 0) >= 5) {
    await logAuditEvent(env, {
      actorRole: "anonymous",
      action: "OTP_MAX_ATTEMPTS",
      resourceType: "whatsapp_otp",
      resourceId: `******${phoneDigits.slice(-4)}`,
      outcome: "rate_limited"
    });
    return jsonResponse(
      { ok: false, error: "OTP_MAX_ATTEMPTS", message: "Too many failed attempts. Please request a new OTP." },
      429
    );
  }

  if (new Date(otpRow.expires_at).getTime() < Date.now()) {
    return jsonResponse(
      { ok: false, error: "OTP_EXPIRED", message: "OTP has expired. Please request a new OTP." },
      400
    );
  }

  // 2. Verify HMAC-SHA256 hash using dedicated OTP_HMAC_SECRET
  const expectedHash = await hashOtp(phoneDigits, token, otpSecret);
  if (!timingSafeEqual(expectedHash, otpRow.otp_hash)) {
    await fetch(
      `${supabaseUrl}/rest/v1/whatsapp_otps?phone=eq.${encodeURIComponent(phoneDigits)}`,
      {
        method: "PATCH",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal"
        },
        body: JSON.stringify({ attempts: Number(otpRow.attempts || 0) + 1 })
      }
    ).catch(() => {});

    return jsonResponse({ ok: false, error: "INVALID_OTP", message: "Incorrect OTP code. Please try again." }, 401);
  }

  // 3. Delete used OTP row
  await fetch(
    `${supabaseUrl}/rest/v1/whatsapp_otps?phone=eq.${encodeURIComponent(phoneDigits)}`,
    {
      method: "DELETE",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`
      }
    }
  ).catch(() => {});

  // 4. Find or create Supabase Auth user (phone-only when optionalEmail is blank; never synthesize fake emails)
  const fullName = fullNameInput || otpRow.full_name || "AlphaTails User";
  const optionalEmail = emailInput || otpRow.email || "";
  const e164Phone = `+${phoneDigits}`;
  const localPhone10 = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;

  if (mode === "reset" && (!password || password.length < 6)) {
    return jsonResponse(
      { ok: false, error: "INVALID_PASSWORD", message: "New password must be at least 6 characters." },
      400
    );
  }

  let authUser = null;
  let createUserRes = null;

  if (mode !== "reset") {
    const createPayload = {
      phone: e164Phone,
      phone_confirm: true,
      ...(optionalEmail ? { email: optionalEmail, email_confirm: true } : {}),
      ...(password ? { password } : {}),
      user_metadata: {
        full_name: fullName,
        role: "customer",
        phone: localPhone10
      }
    };

    createUserRes = await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(createPayload)
    });

    if (createUserRes.ok) {
      authUser = await createUserRes.json();
    }
  }

  if (!authUser) {
    // Look up existing Auth user by phone (used for reset, or to reject duplicate signup)
    const listRes = await fetch(
      `${supabaseUrl}/auth/v1/admin/users?page=1&per_page=1000`,
      {
        method: "GET",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`
        }
      }
    );
    if (listRes.ok) {
      const listData = await listRes.json().catch(() => ({}));
      const users = Array.isArray(listData?.users) ? listData.users : [];
      authUser = users.find(
        (u) =>
          u.phone === e164Phone ||
          u.phone === phoneDigits ||
          u.phone === localPhone10 ||
          u.user_metadata?.phone === localPhone10 ||
          (optionalEmail && u.email === optionalEmail)
      );
    }

    if (mode !== "reset" && authUser && authUser.id) {
      return jsonResponse(
        {
          ok: false,
          error: "PHONE_ALREADY_EXISTS",
          message: "An account with this WhatsApp number already exists. Please log in instead."
        },
        409
      );
    }

    if (mode === "reset" && (!authUser || !authUser.id)) {
      return jsonResponse(
        {
          ok: false,
          error: "ACCOUNT_NOT_FOUND",
          message: "No account found with this WhatsApp number. Please create an account first."
        },
        404
      );
    }

    // Password reset: update password, confirm phone, and normalize 10-digit metadata
    if (authUser && authUser.id) {
      const existingName = authUser.user_metadata?.full_name || fullName;
      const updateRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(authUser.id)}`, {
        method: "PUT",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          phone: e164Phone,
          phone_confirm: true,
          ...(password ? { password } : {}),
          user_metadata: {
            ...(authUser.user_metadata || {}),
            full_name: existingName,
            role: authUser.user_metadata?.role || "customer",
            phone: localPhone10
          }
        })
      }).catch(() => null);
      if (updateRes && updateRes.ok) {
        const updated = await updateRes.json().catch(() => null);
        if (updated?.id) authUser = updated;
      }
    }
  }

  if (!authUser || !authUser.id) {
    const errText = createUserRes ? await createUserRes.text().catch(() => "Unknown user creation failure") : "User lookup failed";
    log.error("AUTH_USER_CREATE_FAILED", errText, { phoneLast4: phoneDigits.slice(-4) });
    return jsonResponse(
      { ok: false, error: "USER_PROVISION_FAILED", message: "Unable to create user account." },
      500
    );
  }

  const resolvedFullName = authUser.user_metadata?.full_name || fullName;
  const rawAuthEmail = typeof authUser.email === "string" ? authUser.email.trim() : "";
  const finalEmail = rawAuthEmail && !/@whatsapp\.alphatails\.in$/i.test(rawAuthEmail) ? rawAuthEmail : "";

  // 5. Upsert public.customer_profiles (store 10-digit number without 91 for direct form prefill)
  await fetch(`${supabaseUrl}/rest/v1/customer_profiles?on_conflict=id`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal"
    },
    body: JSON.stringify({
      id: authUser.id,
      phone: localPhone10,
      full_name: resolvedFullName,
      ...(optionalEmail ? { email: optionalEmail } : {}),
      updated_at: new Date().toISOString()
    })
  }).catch(() => {});

  // 6a. Phone-only account (no email): sign in directly so account creation is also an instant login
  if (!finalEmail) {
    if (password) {
      const tokenApiKey = (typeof env.SUPABASE_ANON_KEY === "string" && env.SUPABASE_ANON_KEY.trim()) || serviceKey;
      const pwRes = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
        method: "POST",
        headers: {
          apikey: tokenApiKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ phone: e164Phone, password })
      }).catch(() => null);
      if (pwRes && pwRes.ok) {
        const pwData = await pwRes.json().catch(() => ({}));
        if (pwData?.access_token && pwData?.refresh_token) {
          return jsonResponse(
            {
              ok: true,
              phone: localPhone10,
              auth_phone: e164Phone,
              email: null,
              access_token: pwData.access_token,
              refresh_token: pwData.refresh_token
            },
            200
          );
        }
      }
      return jsonResponse(
        {
          ok: true,
          phone: localPhone10,
          auth_phone: e164Phone,
          email: null,
          auth_mode: "phone_password"
        },
        200
      );
    }

    return jsonResponse(
      { ok: false, error: "PASSWORD_REQUIRED", message: "Password is required for phone-only account signup." },
      400
    );
  }

  // 6b. Account with email: generate magiclink token_hash so client completes session via verifyOtp
  const linkRes = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      type: "magiclink",
      email: finalEmail
    })
  });

  if (!linkRes.ok) {
    const errText = await linkRes.text().catch(() => `HTTP ${linkRes.status}`);
    log.error("GENERATE_LINK_FAILED", errText, { userId: authUser.id });
    return jsonResponse(
      { ok: false, error: "SESSION_LINK_FAILED", message: "OTP verified, but session link generation failed." },
      500
    );
  }

  const linkData = await linkRes.json().catch(() => ({}));
  const tokenHash = linkData?.properties?.hashed_token || linkData?.hashed_token || "";

  if (!tokenHash) {
    return jsonResponse(
      { ok: false, error: "SESSION_TOKEN_MISSING", message: "Unable to generate session token." },
      500
    );
  }

  return jsonResponse(
    {
      ok: true,
      token_hash: tokenHash,
      email: finalEmail,
      phone: localPhone10,
      auth_phone: e164Phone
    },
    200
  );
}
