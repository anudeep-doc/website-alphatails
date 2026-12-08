/**
 * Workers-native structured JSON logger with automatic secret redaction
 * and optional non-blocking persistence to Supabase public.app_logs.
 */

const SENSITIVE_KEY_RE = /(secret|token|password|authorization|auth_token|api_key|service_role|x-admin-key|signature|otp_hash|^otp$)/i;
const PII_KEY_RE = /(phone|phonedigits|mobile|email|address|delivery_address|shipping_address|owner_name|customer_name)/i;

function maskPiiValue(key, value) {
  const str = String(value ?? "");
  if (!str) return value;
  if (/phone|mobile/i.test(key)) {
    const digits = str.replace(/\D/g, "");
    return digits.length >= 4 ? `******${digits.slice(-4)}` : "[REDACTED_PHONE]";
  }
  if (/email/i.test(key) && str.includes("@")) {
    const [local, domain] = str.split("@");
    return `${local.slice(0, 1) || "*"}***@${domain}`;
  }
  return "[REDACTED_PII]";
}

export function redactSensitive(value, depth = 0) {
  if (depth > 4 || value === null || value === undefined) return value;
  if (typeof value === "string") {
    return value.length > 500 ? `${value.slice(0, 500)}...[truncated]` : value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactSensitive(item, depth + 1));
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else if (PII_KEY_RE.test(k)) {
        out[k] = maskPiiValue(k, v);
      } else {
        out[k] = redactSensitive(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

async function persistLogToSupabase(env, entry) {
  const supabaseUrl = typeof env?.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey =
    typeof env?.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";

  if (!supabaseUrl || !serviceKey) return;

  try {
    await fetch(`${supabaseUrl}/rest/v1/app_logs`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal"
      },
      body: JSON.stringify({
        level: entry.level,
        source: entry.source || "server",
        route: entry.route || null,
        event: entry.event || null,
        message: String(entry.message || "").slice(0, 1000),
        request_id: entry.requestId || null,
        page_url: entry.pageUrl || null,
        meta: entry.meta || {}
      })
    });
  } catch (_) {
    // Never allow log persistence failures to break application flow
  }
}

export function createLogger(context = {}, route = "unknown") {
  const env = context.env || {};
  const requestId =
    (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  function emit(level, event, message, meta = {}, options = {}) {
    const safeMeta = redactSensitive(meta);
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      requestId,
      route,
      event,
      message: String(message || ""),
      source: options.source || "server",
      pageUrl: options.pageUrl || null,
      meta: safeMeta
    };

    const line = JSON.stringify(entry);
    if (level === "error") {
      console.error(line);
    } else if (level === "warn") {
      console.warn(line);
    } else {
      console.log(line);
    }

    if (options.persist !== false && (level === "error" || level === "warn" || options.forcePersist)) {
      const promise = persistLogToSupabase(env, entry);
      if (typeof context.waitUntil === "function") {
        context.waitUntil(promise);
      }
    }

    return entry;
  }

  return {
    requestId,
    info: (event, message, meta, options) => emit("info", event, message, meta, options),
    warn: (event, message, meta, options) => emit("warn", event, message, meta, options),
    error: (event, message, meta, options) => emit("error", event, message, meta, options)
  };
}
