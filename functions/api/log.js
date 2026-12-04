import { createLogger, redactSensitive } from "../_lib/logger.js";
import { verifyAdminAuth } from "./upload-image.js";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

const ALLOWED_LEVELS = new Set(["info", "warn", "error"]);

/**
 * POST /api/log — Receive client-side error/event reports and persist warnings/errors.
 */
export async function onRequestPost(context) {
  const { request, env } = context;

  // Reject cross-origin log ingestion when Origin header is present
  const originHeader = request.headers.get("Origin");
  if (originHeader) {
    try {
      const expectedOrigin = new URL(request.url).origin;
      if (originHeader !== expectedOrigin) {
        return jsonResponse({ ok: false, error: "FORBIDDEN_ORIGIN" }, 403);
      }
    } catch (_) {}
  }

  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE" }, 415);
  }

  const contentLen = Number(request.headers.get("Content-Length") || 0);
  if (Number.isFinite(contentLen) && contentLen > 8192) {
    return jsonResponse({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
  }

  let body;
  try {
    const buf = await request.arrayBuffer();
    if (!buf || buf.byteLength === 0) {
      return jsonResponse({ ok: false, error: "INVALID_LOG_PAYLOAD" }, 400);
    }
    if (buf.byteLength > 8192) {
      return jsonResponse({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
    }
    const raw = new TextDecoder().decode(buf);
    body = JSON.parse(raw);
  } catch (_) {
    return jsonResponse({ ok: false, error: "MALFORMED_JSON" }, 400);
  }

  const level = ALLOWED_LEVELS.has(body?.level) ? body.level : "error";
  const event = typeof body?.event === "string" ? body.event.trim().slice(0, 80) : "CLIENT_ERROR";
  const message = typeof body?.message === "string" ? body.message.trim().slice(0, 500) : "";
  const pageUrl = typeof body?.pageUrl === "string" ? body.pageUrl.trim().slice(0, 300) : null;
  const meta = body?.meta && typeof body.meta === "object" ? redactSensitive(body.meta) : {};

  if (!message) {
    return jsonResponse({ ok: false, error: "MESSAGE_REQUIRED" }, 400);
  }

  const logger = createLogger(
    { env, waitUntil: typeof context.waitUntil === "function" ? context.waitUntil.bind(context) : undefined },
    "/api/log"
  );
  const entry =
    level === "error"
      ? logger.error(event, message, meta, { source: "client", pageUrl })
      : level === "warn"
      ? logger.warn(event, message, meta, { source: "client", pageUrl })
      : logger.info(event, message, meta, { source: "client", pageUrl });

  return jsonResponse({ ok: true, requestId: entry.requestId }, 200);
}

/**
 * GET /api/log — Admin-only endpoint to inspect recent logs from Supabase public.app_logs.
 */
export async function onRequestGet(context) {
  const { request, env } = context;

  const authCheck = await verifyAdminAuth(request, env);
  if (!authCheck.authorized) {
    return jsonResponse(
      {
        ok: false,
        error: "UNAUTHORIZED_ADMIN_REQUIRED",
        reason: authCheck.reason
      },
      authCheck.status || 401
    );
  }

  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";

  if (!supabaseUrl || !serviceKey) {
    return jsonResponse({ ok: false, error: "SUPABASE_NOT_CONFIGURED" }, 503);
  }

  const url = new URL(request.url);
  const levelFilter = url.searchParams.get("level");
  if (levelFilter !== null && levelFilter !== "" && !ALLOWED_LEVELS.has(levelFilter)) {
    return jsonResponse({ ok: false, error: "INVALID_LEVEL_FILTER" }, 400);
  }
  const limitParam = url.searchParams.get("limit");
  if (limitParam !== null && (!/^\d+$/.test(limitParam) || Number(limitParam) < 1)) {
    return jsonResponse({ ok: false, error: "INVALID_LIMIT_PARAM" }, 400);
  }
  const limitRaw = parseInt(limitParam || "50", 10);
  const limit = Math.min(Math.max(limitRaw, 1), 200);

  let queryUrl = `${supabaseUrl}/rest/v1/app_logs?select=*&order=created_at.desc&limit=${limit}`;
  if (levelFilter && ALLOWED_LEVELS.has(levelFilter)) {
    queryUrl += `&level=eq.${encodeURIComponent(levelFilter)}`;
  }

  try {
    const res = await fetch(queryUrl, {
      method: "GET",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`
      }
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return jsonResponse({ ok: false, error: "LOG_FETCH_FAILED", message: errText }, 502);
    }

    const logs = await res.json().catch(() => []);
    return jsonResponse({ ok: true, count: logs.length, logs }, 200);
  } catch (err) {
    return jsonResponse({ ok: false, error: "LOG_FETCH_ERROR", message: err.message }, 500);
  }
}
