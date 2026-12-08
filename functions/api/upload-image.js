import { createLogger } from "../_lib/logger.js";
import { logAuditEvent } from "../_lib/privacy.js";

const ALLOWED_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif"
]);

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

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
 * Inspect magic bytes on a Uint8Array for PNG, JPEG, WEBP, and AVIF.
 */
export function detectMagicBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 12) {
    return null;
  }

  // 1. PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { format: "png", mime: "image/png" };
  }

  // 2. JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { format: "jpg", mime: "image/jpeg" };
  }

  const decoder = new TextDecoder("ascii");

  // 3. WEBP: 'RIFF' .... 'WEBP'
  if (
    decoder.decode(bytes.subarray(0, 4)) === "RIFF" &&
    decoder.decode(bytes.subarray(8, 12)) === "WEBP"
  ) {
    return { format: "webp", mime: "image/webp" };
  }

  // 4. AVIF: ISOBMFF ftyp box with 'avif' or 'avis'
  if (decoder.decode(bytes.subarray(4, 8)) === "ftyp") {
    const majorBrand = decoder.decode(bytes.subarray(8, 12));
    if (majorBrand === "avif" || majorBrand === "avis") {
      return { format: "avif", mime: "image/avif" };
    }
    const maxScan = Math.min(bytes.byteLength, 36);
    for (let offset = 12; offset + 4 <= maxScan; offset += 4) {
      const compBrand = decoder.decode(bytes.subarray(offset, offset + 4));
      if (compBrand === "avif" || compBrand === "avis") {
        return { format: "avif", mime: "image/avif" };
      }
    }
  }

  return null;
}

/**
 * Decode a base64 string into a Uint8Array using Web Standard atob().
 */
function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Authenticate caller as a verified administrator using Workers-native fetch().
 */
export async function verifyAdminAuth(request, env) {
  const authHeader =
    request.headers.get("authorization") ||
    request.headers.get("x-admin-key") ||
    "";

  let token = "";
  if (authHeader.startsWith("Bearer ")) {
    token = authHeader.slice(7).trim();
  } else if (authHeader) {
    token = authHeader.trim();
  }

  if (!token) {
    return { authorized: false, status: 401, reason: "MISSING_AUTHORIZATION_HEADER" };
  }

  if (env.ADMIN_API_KEY && token === env.ADMIN_API_KEY) {
    return { authorized: true, user: { role: "admin", type: "api_key" } };
  }

  if (env.SUPABASE_SERVICE_ROLE_KEY && token === env.SUPABASE_SERVICE_ROLE_KEY) {
    return { authorized: true, user: { role: "admin", type: "service_role" } };
  }

  const supabaseUrl = env.SUPABASE_URL ? env.SUPABASE_URL.replace(/\/+$/, "") : "";
  const serviceOrAnonKey = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !serviceOrAnonKey) {
    return { authorized: false, status: 401, reason: "AUTH_PROVIDER_UNCONFIGURED" };
  }

  try {
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: "GET",
      headers: {
        apikey: serviceOrAnonKey,
        Authorization: `Bearer ${token}`
      }
    });

    if (!userRes.ok) {
      await logAuditEvent(env, {
        actorRole: "anonymous",
        action: "ADMIN_AUTH_FAILURE",
        resourceType: "admin_auth",
        outcome: "denied",
        reason: "INVALID_SUPABASE_TOKEN",
        meta: { path: new URL(request.url).pathname }
      });
      return { authorized: false, status: 401, reason: "INVALID_SUPABASE_TOKEN" };
    }

    const user = await userRes.json();
    if (!user || !user.id) {
      return { authorized: false, status: 401, reason: "INVALID_SUPABASE_TOKEN" };
    }

    // Only trust server-controlled app_metadata (never user-writable user_metadata)
    if (user.app_metadata?.role === "admin") {
      return { authorized: true, user };
    }

    const profileRes = await fetch(
      `${supabaseUrl}/rest/v1/customer_profiles?select=role&id=eq.${encodeURIComponent(user.id)}&limit=1`,
      {
        method: "GET",
        headers: {
          apikey: serviceOrAnonKey,
          Authorization: `Bearer ${serviceOrAnonKey}`
        }
      }
    );

    if (profileRes.ok) {
      const profiles = await profileRes.json();
      if (Array.isArray(profiles) && profiles[0]?.role === "admin") {
        return { authorized: true, user: { ...user, role: "admin" } };
      }
    }

    await logAuditEvent(env, {
      actorId: user.id,
      actorRole: "customer",
      action: "ADMIN_AUTH_FAILURE",
      resourceType: "admin_auth",
      outcome: "forbidden",
      reason: "FORBIDDEN_NOT_ADMIN",
      meta: { path: new URL(request.url).pathname }
    });
    return { authorized: false, status: 403, reason: "FORBIDDEN_NOT_ADMIN" };
  } catch (err) {
    console.error("[AUTH/ADMIN_VERIFY_ERROR]", err.message);
    return { authorized: false, status: 401, reason: "AUTH_VERIFICATION_ERROR" };
  }
}

/**
 * Extract uploaded file bytes and metadata from multipart/form-data or JSON dataUrl.
 */
async function parseUploadPayload(request) {
  const contentType = (request.headers.get("content-type") || "").toLowerCase();

  if (contentType.includes("multipart/form-data")) {
    const formData = await request.formData();
    const file = formData.get("file");

    if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
      return { bytes: null, declaredMime: "", meta: {} };
    }

    const arrayBuffer = await file.arrayBuffer();
    return {
      bytes: new Uint8Array(arrayBuffer),
      declaredMime: (file.type || "").toLowerCase(),
      meta: {
        folder: formData.get("folder"),
        table: formData.get("table"),
        recordId: formData.get("recordId"),
        column: formData.get("column")
      }
    };
  }

  if (contentType.includes("application/json")) {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return { bytes: null, declaredMime: "", meta: {} };
    }

    let bytes = null;
    let declaredMime = "";

    if (typeof body.dataUrl === "string") {
      const matches = body.dataUrl.match(/^data:([A-Za-z0-9.+\/-]+);base64,(.+)$/);
      if (matches) {
        declaredMime = matches[1].toLowerCase();
        bytes = base64ToUint8Array(matches[2]);
      }
    } else if (typeof body.imageBase64 === "string") {
      bytes = base64ToUint8Array(body.imageBase64);
    }

    return {
      bytes,
      declaredMime,
      meta: {
        folder: body.folder,
        table: body.table || body.entity?.table,
        recordId: body.recordId || body.entity?.recordId,
        column: body.column || body.entity?.column
      }
    };
  }

  // Raw binary image body fallback
  const arrayBuffer = await request.arrayBuffer();
  return {
    bytes: new Uint8Array(arrayBuffer),
    declaredMime: contentType.split(";")[0].trim(),
    meta: {
      folder: request.headers.get("x-upload-folder"),
      table: request.headers.get("x-target-table"),
      recordId: request.headers.get("x-target-record-id"),
      column: request.headers.get("x-target-column")
    }
  };
}

/**
 * Cloudflare Pages Function: POST /api/upload-image
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const log = createLogger(context, "/api/upload-image");

  // 1. Authenticate caller as verified admin
  const authCheck = await verifyAdminAuth(request, env);
  if (!authCheck.authorized) {
    return jsonResponse(
      {
        ok: false,
        error: "UNAUTHORIZED_ADMIN_REQUIRED",
        message: "Administrator authorization required to upload images.",
        reason: authCheck.reason
      },
      authCheck.status || 401
    );
  }

  // 2. Verify native R2 binding and public base URL
  const publicBaseRaw = typeof env.R2_PUBLIC_BASE_URL === "string" ? env.R2_PUBLIC_BASE_URL.trim() : "";
  if (
    !env.R2_BUCKET ||
    typeof env.R2_BUCKET.put !== "function" ||
    !publicBaseRaw ||
    publicBaseRaw.includes("your_")
  ) {
    console.error("[R2/CONFIG] R2_BUCKET binding or R2_PUBLIC_BASE_URL is not configured.");
    return jsonResponse(
      {
        ok: false,
        error: "R2_NOT_CONFIGURED",
        message: "Cloudflare R2 bucket binding or public base URL is not configured."
      },
      503
    );
  }

  try {
    // 3. Parse upload payload
    const { bytes, declaredMime, meta } = await parseUploadPayload(request);

    if (!bytes || bytes.byteLength === 0) {
      return jsonResponse(
        {
          ok: false,
          error: "EMPTY_PAYLOAD",
          message: "No image file data received or invalid payload format."
        },
        400
      );
    }

    // 4. Enforce 5 MB max size
    if (bytes.byteLength > MAX_FILE_SIZE) {
      return jsonResponse(
        {
          ok: false,
          error: "FILE_TOO_LARGE",
          message: "File exceeds maximum permitted size of 5MB."
        },
        413
      );
    }

    // 5. Validate declared MIME type if supplied
    if (declaredMime && !ALLOWED_MIMES.has(declaredMime) && declaredMime !== "application/octet-stream") {
      return jsonResponse(
        {
          ok: false,
          error: "INVALID_MIME_TYPE",
          message: "Unsupported MIME type. Permitted: image/jpeg, image/png, image/webp, image/avif."
        },
        400
      );
    }

    // 6. Inspect magic bytes
    const verified = detectMagicBytes(bytes);
    if (!verified) {
      return jsonResponse(
        {
          ok: false,
          error: "INVALID_FILE_SIGNATURE",
          message: "File rejected: signature does not match JPEG, PNG, WEBP, or AVIF."
        },
        400
      );
    }

    // 7. Sanitize folder and generate collision-proof object key
    let safeFolder = "uploads";
    if (typeof meta.folder === "string" && meta.folder.trim()) {
      const cleanedFolder = meta.folder
        .trim()
        .replace(/\.\./g, "")
        .replace(/[^a-zA-Z0-9_-]/g, "");
      if (cleanedFolder) {
        safeFolder = cleanedFolder;
      }
    }

    const randomId = crypto.randomUUID();
    const objectKey = `${safeFolder}/${randomId}.${verified.format}`;
    const publicBase = publicBaseRaw.replace(/\/+$/, "");
    const publicUrl = `${publicBase}/${objectKey}`;

    // 8. Upload to Cloudflare R2 via native binding
    const bodyBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    await env.R2_BUCKET.put(objectKey, bodyBuffer, {
      httpMetadata: {
        contentType: verified.mime
      }
    });

    // 9. Auto-sync Supabase if target entity metadata is provided
    const targetTable = typeof meta.table === "string" ? meta.table.trim() : "";
    const targetRecordId = meta.recordId !== undefined && meta.recordId !== null ? String(meta.recordId).trim() : "";
    const targetColumn = typeof meta.column === "string" && meta.column.trim() ? meta.column.trim() : "image_url";

    if (targetTable && targetRecordId) {
      if (!/^[a-zA-Z0-9_]+$/.test(targetTable) || !/^[a-zA-Z0-9_]+$/.test(targetColumn)) {
        await env.R2_BUCKET.delete(objectKey).catch(() => {});
        return jsonResponse(
          {
            ok: false,
            error: "INVALID_ENTITY_IDENTIFIER",
            message: "Target table or column contains invalid characters."
          },
          400
        );
      }

      const supabaseUrl = env.SUPABASE_URL ? env.SUPABASE_URL.replace(/\/+$/, "") : "";
      const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || "";

      if (!supabaseUrl || !serviceKey) {
        await env.R2_BUCKET.delete(objectKey).catch(() => {});
        return jsonResponse(
          {
            ok: false,
            error: "SUPABASE_SYNC_FAILED",
            message: "Supabase service role credentials missing; rolled back R2 upload."
          },
          500
        );
      }

      const patchRes = await fetch(
        `${supabaseUrl}/rest/v1/${targetTable}?id=eq.${encodeURIComponent(targetRecordId)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            Prefer: "return=minimal"
          },
          body: JSON.stringify({ [targetColumn]: publicUrl })
        }
      );

      if (!patchRes.ok) {
        const errText = await patchRes.text().catch(() => `HTTP ${patchRes.status}`);
        log.error("SUPABASE_SYNC_FAILED", errText, { table: targetTable, recordId: targetRecordId, objectKey });
        await env.R2_BUCKET.delete(objectKey).catch(() => {});
        return jsonResponse(
          {
            ok: false,
            error: "SUPABASE_SYNC_FAILED",
            message: `Database sync failed (${errText}); rolled back R2 object.`
          },
          500
        );
      }
    }

    return jsonResponse(
      {
        ok: true,
        success: true,
        url: publicUrl,
        publicUrl,
        key: objectKey,
        filename: `prod_${randomId}.${verified.format}`,
        verifiedMime: verified.mime,
        sizeBytes: bytes.byteLength,
        synced: Boolean(targetTable && targetRecordId)
      },
      200
    );
  } catch (err) {
    console.error("[UPLOAD/FATAL_ERROR]", err.message);
    return jsonResponse(
      {
        ok: false,
        error: "UPLOAD_PROCESSING_ERROR",
        message: err.message
      },
      502
    );
  }
}
