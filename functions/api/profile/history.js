import { jsonResponse } from "../payments/_shared.js";

function collectPhoneVariants(rawValues) {
  const variants = new Set();
  for (const raw of rawValues) {
    const digits = String(raw || "").replace(/\D/g, "");
    if (!digits) continue;
    const local10 = digits.length >= 10 ? digits.slice(-10) : digits;
    if (local10.length === 10) {
      variants.add(local10);
      variants.add(`+91${local10}`);
      variants.add(`91${local10}`);
    } else {
      variants.add(String(raw).trim());
    }
  }
  return Array.from(variants);
}

async function fetchUserHistoryTable(supabaseUrl, sbHeaders, tableName, userId, phoneVariants) {
  const filters = [`user_id.eq.${userId}`];
  if (phoneVariants.length > 0) {
    const escaped = phoneVariants.map((p) => `"${String(p).replace(/"/g, "")}"`).join(",");
    filters.push(`phone.in.(${escaped})`);
  }
  const url = `${supabaseUrl}/rest/v1/${tableName}?or=(${filters.join(",")})&select=*&order=created_at.desc&limit=100`;
  const res = await fetch(url, { method: "GET", headers: sbHeaders }).catch(() => null);
  if (!res || !res.ok) return [];
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) ? rows : [];
}

/**
 * Cloudflare Pages Function: GET /api/profile/history
 * Returns the authenticated customer's bookings, consultations, and shop orders
 * matched by either user_id or verified phone number variants.
 */
export async function onRequestGet(context) {
  const { request, env } = context;

  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  if (!supabaseUrl || !serviceKey) {
    return jsonResponse({ ok: false, error: "SUPABASE_NOT_CONFIGURED", message: "Database is not configured." }, 503);
  }

  const authHdr = request.headers.get("Authorization") || "";
  if (!authHdr.startsWith("Bearer ")) {
    return jsonResponse({ ok: false, error: "UNAUTHORIZED", message: "Authentication required." }, 401);
  }
  const token = authHdr.slice(7).trim();
  if (!token) {
    return jsonResponse({ ok: false, error: "UNAUTHORIZED", message: "Authentication required." }, 401);
  }

  let authUser = null;
  try {
    const uRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: "GET",
      headers: { apikey: serviceKey, Authorization: `Bearer ${token}` }
    });
    if (uRes.ok) {
      authUser = await uRes.json().catch(() => null);
    }
  } catch (_) {}

  if (!authUser || !authUser.id) {
    return jsonResponse({ ok: false, error: "UNAUTHORIZED", message: "Invalid or expired session." }, 401);
  }

  const sbHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`
  };

  let profilePhone = "";
  try {
    const pRes = await fetch(
      `${supabaseUrl}/rest/v1/customer_profiles?id=eq.${encodeURIComponent(authUser.id)}&select=phone&limit=1`,
      { method: "GET", headers: sbHeaders }
    );
    if (pRes.ok) {
      const pRows = await pRes.json().catch(() => []);
      if (Array.isArray(pRows) && pRows[0]?.phone) profilePhone = pRows[0].phone;
    }
  } catch (_) {}

  const phoneVariants = collectPhoneVariants([
    authUser.phone,
    authUser.user_metadata?.phone,
    profilePhone
  ]);

  const [bookings, consultations, orders] = await Promise.all([
    fetchUserHistoryTable(supabaseUrl, sbHeaders, "bookings", authUser.id, phoneVariants),
    fetchUserHistoryTable(supabaseUrl, sbHeaders, "doctor_consultations", authUser.id, phoneVariants),
    fetchUserHistoryTable(supabaseUrl, sbHeaders, "shop_orders", authUser.id, phoneVariants)
  ]);

  return jsonResponse({
    ok: true,
    bookings,
    consultations,
    orders
  });
}
