import { verifyAdminAuth } from "./upload-image.js";

const DEFAULT_DELIVERY_CONFIG = {
  ratePerKm: 15,
  baseFee: 40,
  freeThreshold: 0,
  storeLat: 13.6288,
  storeLon: 79.4192,
  storeAddress: "Air Bypass Road, Near New Balaji Colony, Tirupati, Andhra Pradesh 517502",
  storeName: "AlphaTails Pet Clinic & Store (Tirupati)",
  maxRadiusKm: 50
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function getSupabaseAdminConfig(env = {}) {
  const supabaseUrl =
    typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey =
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  return { supabaseUrl, serviceKey, configured: Boolean(supabaseUrl && serviceKey) };
}

function parseNonNegativeNumber(val, fallback) {
  if (val === "" || val === null || val === undefined) return fallback;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * GET /api/delivery-config — Public endpoint returning live delivery & KM pricing config.
 */
export async function onRequestGet(context) {
  const { env } = context;
  const cfg = getSupabaseAdminConfig(env);
  if (!cfg.configured) {
    return jsonResponse({ ok: true, config: DEFAULT_DELIVERY_CONFIG, source: "default" }, 200);
  }

  try {
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/clinic_settings?setting_key=eq.delivery_config&select=setting_value,updated_at&limit=1`,
      {
        headers: {
          apikey: cfg.serviceKey,
          Authorization: `Bearer ${cfg.serviceKey}`
        }
      }
    );
    if (!res.ok) {
      return jsonResponse({ ok: true, config: DEFAULT_DELIVERY_CONFIG, source: "default" }, 200);
    }
    const rows = await res.json().catch(() => []);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (row && row.setting_value && typeof row.setting_value === "object") {
      return jsonResponse(
        {
          ok: true,
          config: { ...DEFAULT_DELIVERY_CONFIG, ...row.setting_value },
          source: "supabase"
        },
        200
      );
    }
    return jsonResponse({ ok: true, config: DEFAULT_DELIVERY_CONFIG, source: "default" }, 200);
  } catch (_) {
    return jsonResponse({ ok: true, config: DEFAULT_DELIVERY_CONFIG, source: "default" }, 200);
  }
}

/**
 * POST /api/delivery-config — Admin-only endpoint to persist delivery & KM pricing config.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE", message: "Content-Type: application/json required." }, 415);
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

  if (body?.action === "save_dispatch_locations") {
    const locations = Array.isArray(body?.locations) ? body.locations : [];
    if (locations.length === 0 || locations.length > 50) {
      return jsonResponse({ ok: false, error: "INVALID_LOCATIONS" }, 400);
    }
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/clinic_settings?on_conflict=setting_key`, {
      method: "POST",
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=representation"
      },
      body: JSON.stringify({
        setting_key: "dispatch_locations",
        setting_value: locations,
        updated_at: new Date().toISOString()
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return jsonResponse({ ok: false, error: "DISPATCH_SAVE_FAILED", message: errText }, 502);
    }
    return jsonResponse({ ok: true, locations }, 200);
  }

  const normalized = {
    ratePerKm: parseNonNegativeNumber(body?.ratePerKm, DEFAULT_DELIVERY_CONFIG.ratePerKm),
    baseFee: parseNonNegativeNumber(body?.baseFee, DEFAULT_DELIVERY_CONFIG.baseFee),
    freeThreshold: parseNonNegativeNumber(body?.freeThreshold, 0),
    storeName: String(body?.storeName || DEFAULT_DELIVERY_CONFIG.storeName).trim().slice(0, 120),
    storeAddress: String(body?.storeAddress || DEFAULT_DELIVERY_CONFIG.storeAddress).trim().slice(0, 300),
    storeLat: Number.isFinite(Number(body?.storeLat)) ? Number(body.storeLat) : DEFAULT_DELIVERY_CONFIG.storeLat,
    storeLon: Number.isFinite(Number(body?.storeLon)) ? Number(body.storeLon) : DEFAULT_DELIVERY_CONFIG.storeLon,
    maxRadiusKm: parseNonNegativeNumber(body?.maxRadiusKm, DEFAULT_DELIVERY_CONFIG.maxRadiusKm),
    updatedAt: new Date().toISOString()
  };

  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/clinic_settings?on_conflict=setting_key`, {
    method: "POST",
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=representation"
    },
    body: JSON.stringify({
      setting_key: "delivery_config",
      setting_value: normalized,
      updated_at: normalized.updatedAt
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    return jsonResponse({ ok: false, error: "DELIVERY_CONFIG_SAVE_FAILED", message: errText }, 502);
  }

  return jsonResponse({ ok: true, config: normalized }, 200);
}
