import { verifySupabaseUserRequest } from "../_whatsapp.js";
import { getSupabaseAdminConfig, jsonResponse, logAuditEvent } from "../../_lib/privacy.js";

async function fetchOwnRows(cfg, table, filterCol, userId, orderCol = "created_at") {
  try {
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/${table}?${filterCol}=eq.${encodeURIComponent(userId)}&select=*&order=${orderCol}.desc&limit=200`,
      {
        method: "GET",
        headers: {
          apikey: cfg.serviceKey,
          Authorization: `Bearer ${cfg.serviceKey}`
        }
      }
    );
    if (!res.ok) return [];
    const data = await res.json().catch(() => []);
    return Array.isArray(data) ? data : [];
  } catch (_) {
    return [];
  }
}

/**
 * GET /api/privacy/export — DPDP Rule 14 Data Principal Right to Access / Portability.
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const authCheck = await verifySupabaseUserRequest(request, env);
  if (!authCheck.authorized) {
    return jsonResponse({ ok: false, error: authCheck.error || "UNAUTHORIZED" }, authCheck.status || 401);
  }

  const cfg = getSupabaseAdminConfig(env);
  if (!cfg.configured) {
    return jsonResponse({ ok: false, error: "SUPABASE_NOT_CONFIGURED" }, 503);
  }

  const userId = authCheck.user.id;
  const [profiles, pets, bookings, consultations, orders, consents, grievances] = await Promise.all([
    fetchOwnRows(cfg, "customer_profiles", "id", userId, "updated_at"),
    fetchOwnRows(cfg, "pets", "user_id", userId, "created_at"),
    fetchOwnRows(cfg, "bookings", "user_id", userId, "created_at"),
    fetchOwnRows(cfg, "doctor_consultations", "user_id", userId, "created_at"),
    fetchOwnRows(cfg, "shop_orders", "user_id", userId, "created_at"),
    fetchOwnRows(cfg, "consent_records", "user_id", userId, "created_at"),
    fetchOwnRows(cfg, "grievance_requests", "user_id", userId, "created_at")
  ]);

  await logAuditEvent(env, {
    actorId: userId,
    actorRole: "customer",
    action: "PRIVACY_EXPORT",
    resourceType: "data_principal_bundle",
    resourceId: userId,
    meta: {
      bookingsCount: bookings.length,
      consultationsCount: consultations.length,
      ordersCount: orders.length
    }
  });

  const exportPayload = {
    exported_at: new Date().toISOString(),
    data_fiduciary: "AlphaTails Pet Clinic & Store",
    grievance_contact: "alphatails.clinic@gmail.com",
    data_principal: {
      auth_id: userId,
      email: authCheck.user.email || null,
      phone: authCheck.user.phone || null
    },
    profile: profiles[0] || null,
    pets,
    bookings,
    doctor_consultations: consultations,
    shop_orders: orders,
    consent_records: consents,
    grievance_requests: grievances
  };

  const url = new URL(request.url);
  if (url.searchParams.get("download") === "1") {
    return new Response(JSON.stringify(exportPayload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="alphatails-personal-data-${new Date().toISOString().slice(0, 10)}.json"`,
        "Cache-Control": "no-store"
      }
    });
  }

  return jsonResponse({ ok: true, data: exportPayload }, 200);
}
