/**
 * Workers-native Meta WhatsApp Business Cloud API Helper.
 * Zero Node-only dependencies; uses Web Standard fetch() and context.env.
 */

/**
 * Normalize phone number to digits-only international format required by Meta Cloud API.
 * e.g., "9876543210", "09876543210", "+919876543210" -> "919876543210"
 */
export function normalizeWhatsAppPhone(rawPhone) {
  if (!rawPhone || typeof rawPhone !== "string") {
    return null;
  }

  const cleaned = rawPhone.replace(/[\s().-]/g, "");

  // International with leading + (e.g. +919876543210, +14155552671)
  if (/^\+[1-9]\d{6,14}$/.test(cleaned)) {
    return cleaned.slice(1);
  }

  // Standard 10-digit Indian mobile number starting with 6, 7, 8, or 9
  if (/^[6-9]\d{9}$/.test(cleaned)) {
    return `91${cleaned}`;
  }

  // 11-digit Indian number with leading zero (09876543210)
  if (/^0[6-9]\d{9}$/.test(cleaned)) {
    return `91${cleaned.slice(1)}`;
  }

  // 12-digit Indian number with country code without plus (919876543210)
  if (/^91[6-9]\d{9}$/.test(cleaned)) {
    return cleaned;
  }

  return null;
}

/**
 * Retrieve verified Meta WhatsApp Cloud API configuration from Cloudflare Pages env.
 */
export function getWhatsAppConfig(env = {}) {
  const stripQuotes = (v) => (typeof v === "string" ? v.trim().replace(/^["']+|["']+$/g, "").trim() : "");
  const accessToken = stripQuotes(env.WHATSAPP_ACCESS_TOKEN);
  const phoneNumberId = stripQuotes(env.WHATSAPP_PHONE_NUMBER_ID);
  const rawGraphVer = stripQuotes(env.WHATSAPP_GRAPH_VERSION);
  const graphVersion = rawGraphVer || "v22.0";

  if (!accessToken || !phoneNumberId) {
    return null;
  }

  if (
    accessToken.includes("XXXX") ||
    accessToken.includes("your_") ||
    phoneNumberId.includes("XXXX") ||
    phoneNumberId.includes("your_")
  ) {
    return null;
  }

  return {
    accessToken,
    phoneNumberId,
    graphVersion
  };
}

/**
 * Send a WhatsApp template message via Meta Graph API.
 */
export async function sendWhatsAppTemplate({
  env = {},
  to,
  templateName,
  languageCode = "en",
  components = [],
  logger = null
}) {
  const normalizedPhone = normalizeWhatsAppPhone(to);
  if (!normalizedPhone) {
    return {
      status: 400,
      body: {
        ok: false,
        error: "INVALID_PHONE_FORMAT",
        message: "Phone number must be a valid 10-digit Indian mobile or international E.164 number."
      }
    };
  }

  const config = getWhatsAppConfig(env);
  if (!config) {
    console.warn(
      "[WHATSAPP/NOTICE] WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID not configured; skipping WhatsApp dispatch."
    );
    return {
      status: 200,
      body: {
        ok: false,
        skipped: true,
        reason: "WHATSAPP_NOT_CONFIGURED",
        message: "WhatsApp credentials (WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID) are not configured on the server."
      }
    };
  }

  const endpoint = `https://graph.facebook.com/${encodeURIComponent(
    config.graphVersion
  )}/${encodeURIComponent(config.phoneNumberId)}/messages`;

  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: normalizedPhone,
    type: "template",
    template: {
      name: templateName,
      language: { code: languageCode },
      components
    }
  };

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      const errObj = data?.error || {};
      const errMsg = errObj.message || `Meta Graph API error (${res.status})`;
      if (logger) {
        logger.error("WHATSAPP_DISPATCH_FAILED", errMsg, {
          metaStatus: res.status,
          metaCode: errObj.code || null,
          metaSubcode: errObj.error_subcode || null,
          templateName
        });
      } else {
        console.error(
          `[WHATSAPP/DISPATCH_ERROR] HTTP=${res.status} code=${errObj.code || "unknown"} subcode=${errObj.error_subcode || "none"} message=${errMsg}`
        );
      }

      return {
        status: 502,
        body: {
          ok: false,
          error: "WHATSAPP_DISPATCH_FAILED",
          httpStatus: 502,
          metaStatus: res.status,
          metaCode: errObj.code || null,
          metaSubcode: errObj.error_subcode || null,
          message: errMsg
        }
      };
    }

    const messageId = data?.messages?.[0]?.id || null;
    return {
      status: 200,
      body: {
        ok: true,
        messageId,
        to: normalizedPhone
      }
    };
  } catch (err) {
    if (logger) {
      logger.error("WHATSAPP_DISPATCH_ERROR", err.message, { templateName });
    } else {
      console.error("[WHATSAPP/DISPATCH_ERROR]", err.message);
    }

    return {
      status: 502,
      body: {
        ok: false,
        error: "WHATSAPP_DISPATCH_FAILED",
        httpStatus: 502,
        metaStatus: null,
        metaCode: null,
        metaSubcode: null,
        message: err.message
      }
    };
  }
}

/**
 * Parse comma/semicolon-separated admin WhatsApp numbers from env.WHATSAPP_ADMIN_PHONES
 * (or single env.WHATSAPP_ADMIN_PHONE) and return deduplicated normalized numbers.
 */
export function getAdminWhatsAppPhones(env = {}) {
  const raw = [env?.WHATSAPP_ADMIN_PHONES, env?.WHATSAPP_ADMIN_PHONE]
    .filter((v) => typeof v === "string" && v.trim())
    .join(",");
  if (!raw) return [];

  const seen = new Set();
  const phones = [];
  for (const part of raw.split(/[,;\n]+/)) {
    const normalized = normalizeWhatsAppPhone(part.trim());
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      phones.push(normalized);
    }
  }
  return phones;
}

/**
 * Best-effort fan-out of a WhatsApp template notification to all configured Admin numbers.
 * Never throws or blocks the primary customer response.
 */
export async function notifyAdminWhatsApp({
  env = {},
  templateName,
  languageCode = "en",
  components = [],
  logger = null
}) {
  const adminPhones = getAdminWhatsAppPhones(env);
  if (adminPhones.length === 0) {
    return { sent: 0, total: 0 };
  }

  const results = await Promise.allSettled(
    adminPhones.map((adminPhone) =>
      sendWhatsAppTemplate({
        env,
        to: adminPhone,
        templateName,
        languageCode,
        components,
        logger
      })
    )
  );

  const sent = results.filter((r) => r.status === "fulfilled" && r.value?.body?.ok).length;
  return { sent, total: adminPhones.length };
}

/**
 * Verify that the caller holds a valid Supabase user JWT when Supabase is configured.
 * Allows unit tests without SUPABASE_URL to run without mocking Auth.
 */
export async function verifySupabaseUserRequest(request, env = {}) {
  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const apiKey = (env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!supabaseUrl || !apiKey) {
    return { authorized: true, skipped: true };
  }

  const authHeader = request.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return { authorized: false, status: 401, error: "UNAUTHORIZED" };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { authorized: false, status: 401, error: "UNAUTHORIZED" };
  }

  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: "GET",
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${token}`
      }
    });
    if (!res.ok) {
      return { authorized: false, status: 401, error: "INVALID_SESSION" };
    }
    const user = await res.json().catch(() => null);
    if (!user || !user.id) {
      return { authorized: false, status: 401, error: "INVALID_SESSION" };
    }
    return { authorized: true, user };
  } catch (_) {
    return { authorized: false, status: 401, error: "AUTH_CHECK_FAILED" };
  }
}
