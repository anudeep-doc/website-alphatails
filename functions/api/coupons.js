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

function getSupabaseAdminConfig(env = {}) {
  const supabaseUrl =
    typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey =
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  return { supabaseUrl, serviceKey, configured: Boolean(supabaseUrl && serviceKey) };
}

async function fetchStoredCoupons(cfg) {
  if (!cfg.configured) return [];
  try {
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/clinic_settings?setting_key=eq.shop_coupons&select=setting_value&limit=1`,
      {
        headers: {
          apikey: cfg.serviceKey,
          Authorization: `Bearer ${cfg.serviceKey}`
        }
      }
    );
    if (!res.ok) return [];
    const rows = await res.json().catch(() => []);
    const val = Array.isArray(rows) ? rows[0]?.setting_value : null;
    return Array.isArray(val?.coupons) ? val.coupons : [];
  } catch (_) {
    return [];
  }
}

async function saveStoredCoupons(cfg, coupons, updatedBy = null) {
  const res = await fetch(
    `${cfg.supabaseUrl}/rest/v1/clinic_settings?on_conflict=setting_key`,
    {
      method: "POST",
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=representation"
      },
      body: JSON.stringify({
        setting_key: "shop_coupons",
        setting_value: { coupons },
        updated_at: new Date().toISOString()
      })
    }
  );
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`Failed to persist coupons (${res.status}): ${txt}`);
  }
}

export function evaluateCoupon(coupon, subtotal, itemCount) {
  if (!coupon || coupon.is_active === false) {
    return { valid: false, message: "Invalid or inactive coupon code." };
  }

  const sub = Math.max(0, Number(subtotal) || 0);
  const qty = Math.max(0, Number(itemCount) || 0);
  const condType = String(coupon.condition_type || "none").toLowerCase();
  const minPrice = Math.max(0, Number(coupon.min_order_amount) || 0);
  const minItems = Math.max(0, Number(coupon.min_item_count) || 0);

  if ((condType === "price" || condType === "both") && minPrice > 0 && sub < minPrice) {
    return {
      valid: false,
      message: `Minimum order of ₹${minPrice.toLocaleString("en-IN")} required for ${coupon.code}.`
    };
  }
  if ((condType === "items" || condType === "both") && minItems > 0 && qty < minItems) {
    return {
      valid: false,
      message: `Minimum ${minItems} item${minItems > 1 ? "s" : ""} required in cart for ${coupon.code}.`
    };
  }

  const type = String(coupon.discount_type || "percent").toLowerCase();
  const val = Math.max(0, Number(coupon.discount_value) || 0);
  let discountAmount = 0;
  let freeSampleName = "";

  if (type === "percent") {
    const pct = Math.min(100, val);
    discountAmount = Math.min(sub, Math.round((sub * pct) / 100));
  } else if (type === "flat") {
    discountAmount = Math.min(sub, Math.round(val));
  } else if (type === "free_sample") {
    discountAmount = 0;
    freeSampleName = String(coupon.free_sample_name || "Free Pet Sample").trim();
  }

  return {
    valid: true,
    coupon,
    discount_amount: discountAmount,
    free_sample_name: freeSampleName
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const cfg = getSupabaseAdminConfig(env);
  const url = new URL(request.url);
  const coupons = await fetchStoredCoupons(cfg);

  if (url.searchParams.get("all") === "1") {
    const authCheck = await verifyAdminAuth(request, env);
    if (!authCheck.authorized) {
      return jsonResponse({ ok: false, error: "UNAUTHORIZED", message: authCheck.message || "Admin auth required." }, authCheck.status || 401);
    }
    return jsonResponse({ ok: true, coupons }, 200);
  }

  if (url.searchParams.get("validate") === "1") {
    const code = String(url.searchParams.get("code") || "").trim().toUpperCase();
    const subtotal = Number(url.searchParams.get("subtotal")) || 0;
    const itemCount = Number(url.searchParams.get("item_count")) || 0;

    if (!code) {
      return jsonResponse({ ok: false, message: "Please enter a coupon code." }, 400);
    }
    const found = coupons.find((c) => String(c.code || "").trim().toUpperCase() === code);
    const result = evaluateCoupon(found, subtotal, itemCount);
    if (!result.valid) {
      return jsonResponse({ ok: false, message: result.message }, 400);
    }
    return jsonResponse({
      ok: true,
      coupon: result.coupon,
      discount_amount: result.discount_amount,
      free_sample_name: result.free_sample_name
    }, 200);
  }

  const active = coupons.filter((c) => c.is_active !== false);
  return jsonResponse({ ok: true, coupons: active }, 200);
}

async function deleteStoredCoupon(cfg, targetId, targetCode, actorEmail = null) {
  if (!targetId && !targetCode) {
    return { ok: false, status: 400, error: "COUPON_ID_REQUIRED", message: "Coupon id or code is required." };
  }
  const coupons = await fetchStoredCoupons(cfg);
  const next = coupons.filter((c) => {
    const cId = String(c?.id || "").trim();
    const cCode = String(c?.code || "").trim().toUpperCase();
    if (targetId && cId === targetId) return false;
    if (targetCode && cCode === targetCode) return false;
    return true;
  });
  await saveStoredCoupons(cfg, next, actorEmail);
  return { ok: true, coupons: next, deleted: next.length < coupons.length };
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  const authCheck = await verifyAdminAuth(request, env);
  if (!authCheck.authorized) {
    return jsonResponse({ ok: false, error: "UNAUTHORIZED", message: authCheck.message || "Admin access required." }, authCheck.status || 401);
  }
  const cfg = getSupabaseAdminConfig(env);
  if (!cfg.configured) {
    return jsonResponse({ ok: false, error: "SERVER_UNCONFIGURED", message: "Supabase service credentials missing." }, 503);
  }

  const url = new URL(request.url);
  let body = {};
  try {
    if ((request.headers.get("Content-Type") || "").toLowerCase().includes("application/json")) {
      body = await request.json();
    }
  } catch (_) {}

  const targetId = String(body?.id || url.searchParams.get("id") || "").trim();
  const targetCode = String(body?.code || url.searchParams.get("code") || "").trim().toUpperCase();
  const result = await deleteStoredCoupon(cfg, targetId, targetCode, authCheck.user?.email || null);
  if (!result.ok) {
    return jsonResponse({ ok: false, error: result.error, message: result.message }, result.status || 400);
  }
  return jsonResponse({ ok: true, deleted: result.deleted, coupons: result.coupons }, 200);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE", message: "Content-Type: application/json required." }, 415);
  }

  const authCheck = await verifyAdminAuth(request, env);
  if (!authCheck.authorized) {
    return jsonResponse({ ok: false, error: "UNAUTHORIZED", message: authCheck.message || "Admin access required." }, authCheck.status || 401);
  }

  const cfg = getSupabaseAdminConfig(env);
  if (!cfg.configured) {
    return jsonResponse({ ok: false, error: "SERVER_UNCONFIGURED", message: "Supabase service credentials missing." }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ ok: false, error: "INVALID_JSON", message: "Invalid JSON payload." }, 400);
  }

  const action = String(body.action || "upsert").trim().toLowerCase();

  if (action === "delete") {
    const targetId = String(body.id || "").trim();
    const targetCode = String(body.code || "").trim().toUpperCase();
    const result = await deleteStoredCoupon(cfg, targetId, targetCode, authCheck.user?.email || null);
    if (!result.ok) {
      return jsonResponse({ ok: false, error: result.error, message: result.message }, result.status || 400);
    }
    return jsonResponse({ ok: true, deleted: result.deleted, coupons: result.coupons }, 200);
  }

  const coupons = await fetchStoredCoupons(cfg);

  if (action === "toggle") {
    const targetId = String(body.id || "").trim();
    const next = coupons.map((c) =>
      String(c.id) === targetId ? { ...c, is_active: c.is_active === false } : c
    );
    await saveStoredCoupons(cfg, next, authCheck.user?.email || null);
    return jsonResponse({ ok: true, coupons: next }, 200);
  }

  // Upsert coupon
  const rawCode = String(body.code || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  if (rawCode.length < 2 || rawCode.length > 24) {
    return jsonResponse({ ok: false, message: "Coupon code must be 2–24 alphanumeric characters." }, 400);
  }

  const discountType = ["percent", "flat", "free_sample"].includes(String(body.discount_type))
    ? String(body.discount_type)
    : "percent";

  let discountValue = Math.max(0, Number(body.discount_value) || 0);
  if (discountType === "percent") {
    discountValue = Math.min(100, discountValue);
    if (discountValue <= 0) {
      return jsonResponse({ ok: false, message: "Percentage discount must be between 1% and 100%." }, 400);
    }
  } else if (discountType === "flat" && discountValue <= 0) {
    return jsonResponse({ ok: false, message: "Flat discount amount must be greater than ₹0." }, 400);
  }

  const freeSampleName = discountType === "free_sample"
    ? String(body.free_sample_name || "Free Pet Sample").trim().slice(0, 120)
    : "";

  const conditionType = ["none", "price", "items", "both"].includes(String(body.condition_type))
    ? String(body.condition_type)
    : "none";
  const minOrderAmount = Math.max(0, Number(body.min_order_amount) || 0);
  const minItemCount = Math.max(0, parseInt(body.min_item_count, 10) || 0);

  const id = String(body.id || `cpn-${Date.now()}`).trim();
  const entry = {
    id,
    code: rawCode,
    discount_type: discountType,
    discount_value: discountType === "free_sample" ? 0 : discountValue,
    free_sample_name: freeSampleName,
    condition_type: conditionType,
    min_order_amount: conditionType === "price" || conditionType === "both" ? minOrderAmount : 0,
    min_item_count: conditionType === "items" || conditionType === "both" ? minItemCount : 0,
    is_active: body.is_active !== false,
    updated_at: new Date().toISOString()
  };

  const existingIdx = coupons.findIndex(
    (c) => String(c.id) === id || String(c.code || "").toUpperCase() === rawCode
  );
  const next = [...coupons];
  if (existingIdx >= 0) {
    next[existingIdx] = { ...next[existingIdx], ...entry, id: next[existingIdx].id };
  } else {
    next.unshift({ ...entry, created_at: new Date().toISOString() });
  }

  await saveStoredCoupons(cfg, next, authCheck.user?.email || null);
  return jsonResponse({ ok: true, coupon: entry, coupons: next }, 200);
}
