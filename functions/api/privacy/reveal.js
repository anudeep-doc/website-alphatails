import { verifyAdminAuth } from "../upload-image.js";
import { getSupabaseAdminConfig, jsonResponse, logAuditEvent } from "../../_lib/privacy.js";

const RESOURCE_TABLE_MAP = {
  order: {
    table: "shop_orders",
    select: "id,order_ref,customer_name,phone,delivery_address,shipping_address,city,pincode,raw_items_snapshot"
  },
  booking: {
    table: "bookings",
    select: "id,booking_ref,owner_name,phone,email,notes"
  },
  consultation: {
    table: "doctor_consultations",
    select: "id,consultation_ref,owner_name,phone,email,symptoms"
  }
};

/**
 * POST /api/privacy/reveal — Admin-only audited reveal of unmasked contact/address for fulfillment.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE" }, 415);
  }

  const authCheck = await verifyAdminAuth(request, env);
  if (!authCheck.authorized) {
    return jsonResponse({ ok: false, error: authCheck.error || "UNAUTHORIZED" }, authCheck.status || 401);
  }

  const cfg = getSupabaseAdminConfig(env);
  if (!cfg.configured) {
    return jsonResponse({ ok: false, error: "SUPABASE_NOT_CONFIGURED" }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ ok: false, error: "INVALID_JSON" }, 400);
  }

  const resourceType = String(body?.resourceType || "").trim().toLowerCase();
  const resourceId = String(body?.resourceId || "").trim();
  const reason = String(body?.reason || "Order/Appointment fulfillment").trim().slice(0, 200);

  const spec = RESOURCE_TABLE_MAP[resourceType];
  if (!spec || !resourceId || !/^[A-Za-z0-9_-]{3,80}$/.test(resourceId)) {
    return jsonResponse({ ok: false, error: "INVALID_REVEAL_TARGET" }, 400);
  }

  const res = await fetch(
    `${cfg.supabaseUrl}/rest/v1/${spec.table}?id=eq.${encodeURIComponent(resourceId)}&select=${spec.select}&limit=1`,
    {
      method: "GET",
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`
      }
    }
  );
  if (!res.ok) {
    return jsonResponse({ ok: false, error: "REVEAL_FETCH_FAILED" }, 502);
  }

  const rows = await res.json().catch(() => []);
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) {
    return jsonResponse({ ok: false, error: "RECORD_NOT_FOUND" }, 404);
  }

  await logAuditEvent(env, {
    actorId: authCheck.user?.id || null,
    actorRole: authCheck.user?.role || "admin",
    action: "ADMIN_REVEAL_PII",
    resourceType,
    resourceId,
    reason,
    meta: {
      ref: row.order_ref || row.booking_ref || row.consultation_ref || resourceId
    }
  });

  const revealed = {
    id: row.id,
    resourceType,
    phone: row.phone || "N/A",
    email: row.email || null,
    delivery_address: row.delivery_address || row.shipping_address || null,
    city: row.city || null,
    pincode: row.pincode || null,
    lat: row.raw_items_snapshot?.lat ?? null,
    lon: row.raw_items_snapshot?.lon ?? null
  };

  return jsonResponse({ ok: true, revealed }, 200);
}
