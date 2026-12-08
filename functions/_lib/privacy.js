/**
 * Shared DPDP Act 2023 / Rules 2025 helpers:
 * - Server-side PII masking for admin list views
 * - Non-blocking immutable audit logging (public.audit_logs)
 * - Privacy-safe SHA-256 identifier hashing for consent & security logs
 */

export const DPDP_NOTICE_VERSION = "dpdp-2026-v1";

export function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

export function getSupabaseAdminConfig(env = {}) {
  const supabaseUrl =
    typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey =
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  return { supabaseUrl, serviceKey, configured: Boolean(supabaseUrl && serviceKey) };
}

export function maskPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits || digits === "0000000000") return raw ? String(raw) : "N/A";
  const last4 = digits.slice(-4);
  return `******${last4}`;
}

export function maskEmail(raw) {
  const str = String(raw || "").trim();
  if (!str || !str.includes("@")) return str ? "***" : null;
  const [local, domain] = str.split("@");
  const prefix = local.slice(0, 1) || "*";
  return `${prefix}***@${domain}`;
}

export function maskAddress(raw, city = "Tirupati", pincode = "") {
  const str = String(raw || "").trim();
  if (!str) return city || "Tirupati";
  if (
    str.startsWith("In-Store Walk-in Counter") ||
    str === "Not Specified" ||
    str.startsWith("[Anonymized")
  ) {
    return str;
  }
  const locParts = [city, pincode].filter(Boolean).join(" ");
  return `[Address masked — click Reveal]${locParts ? ` (${locParts})` : ""}`;
}

export function maskOrderForAdmin(row) {
  if (!row || typeof row !== "object") return row;
  const safeSnap =
    row.raw_items_snapshot && typeof row.raw_items_snapshot === "object"
      ? { ...row.raw_items_snapshot, lat: null, lon: null }
      : row.raw_items_snapshot;
  return {
    ...row,
    phone: maskPhone(row.phone),
    delivery_address: maskAddress(row.delivery_address, row.city, row.pincode),
    shipping_address: maskAddress(row.shipping_address, row.city, row.pincode),
    raw_items_snapshot: safeSnap,
    pii_masked: true
  };
}

export function maskBookingForAdmin(row) {
  if (!row || typeof row !== "object") return row;
  return {
    ...row,
    phone: maskPhone(row.phone),
    email: row.email ? maskEmail(row.email) : null,
    pii_masked: true
  };
}

export function maskConsultationForAdmin(row) {
  if (!row || typeof row !== "object") return row;
  return {
    ...row,
    phone: maskPhone(row.phone),
    email: row.email ? maskEmail(row.email) : null,
    pii_masked: true
  };
}

export async function hashIdentifier(raw) {
  const input = String(raw || "").trim();
  if (!input) return null;
  try {
    const data = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 24);
  } catch (_) {
    return null;
  }
}

/**
 * Append-only non-blocking audit log writer for DPDP Rule 6/7 compliance.
 * Never throws or blocks primary request execution.
 */
export async function logAuditEvent(
  env,
  {
    actorId = null,
    actorRole = "system",
    action,
    resourceType = null,
    resourceId = null,
    reason = null,
    outcome = "success",
    meta = {}
  } = {}
) {
  try {
    const cfg = getSupabaseAdminConfig(env);
    if (!cfg.configured || !action) return false;

    const payload = {
      actor_id: actorId || null,
      actor_role: String(actorRole || "system").slice(0, 40),
      action: String(action).slice(0, 80),
      resource_type: resourceType ? String(resourceType).slice(0, 60) : null,
      resource_id: resourceId ? String(resourceId).slice(0, 120) : null,
      reason: reason ? String(reason).slice(0, 300) : null,
      outcome: String(outcome || "success").slice(0, 30),
      meta: meta && typeof meta === "object" ? meta : {}
    };

    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/audit_logs`, {
      method: "POST",
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal"
      },
      body: JSON.stringify(payload)
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}
