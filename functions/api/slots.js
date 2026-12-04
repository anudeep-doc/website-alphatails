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

async function sbFetch(cfg, path, options = {}) {
  return fetch(`${cfg.supabaseUrl}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
}

/**
 * GET /api/slots?date=YYYY-MM-DD
 * Public read-only endpoint returning active grooming_slots, slot_blocks,
 * and non-cancelled booked slot times (no customer PII).
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const cfg = getSupabaseAdminConfig(env);
  if (!cfg.configured) {
    return jsonResponse({ ok: false, error: "SUPABASE_NOT_CONFIGURED" }, 503);
  }

  const url = new URL(request.url);
  const dateStr = (url.searchParams.get("date") || "").trim();
  const includeAllBlocks = url.searchParams.get("allBlocks") === "1";

  try {
    const blocksPath =
      dateStr && !includeAllBlocks
        ? `slot_blocks?block_date=eq.${encodeURIComponent(dateStr)}&select=id,block_date,slot_time,service_category,reason,created_at&order=created_at.desc`
        : "slot_blocks?select=id,block_date,slot_time,service_category,reason,created_at&order=block_date.asc,created_at.desc";

    const requests = [
      sbFetch(cfg, "grooming_slots?select=id,slot_time,slot_label,is_active,sort_order&order=sort_order.asc"),
      sbFetch(cfg, blocksPath)
    ];

    if (dateStr) {
      requests.push(
        sbFetch(
          cfg,
          `bookings?appointment_date=eq.${encodeURIComponent(dateStr)}&status=neq.Cancelled&select=appointment_time`
        )
      );
    }

    const [slotsRes, blocksRes, bookingsRes] = await Promise.all(requests);
    const slots = slotsRes.ok ? await slotsRes.json().catch(() => []) : [];
    const blocks = blocksRes.ok ? await blocksRes.json().catch(() => []) : [];
    const bookings = bookingsRes && bookingsRes.ok ? await bookingsRes.json().catch(() => []) : [];
    const bookedTimes = Array.isArray(bookings)
      ? bookings.map((b) => String(b.appointment_time || "").trim()).filter(Boolean)
      : [];

    return jsonResponse(
      {
        ok: true,
        slots: Array.isArray(slots) ? slots : [],
        blocks: Array.isArray(blocks) ? blocks : [],
        bookedTimes
      },
      200
    );
  } catch (err) {
    return jsonResponse({ ok: false, error: "SLOTS_FETCH_ERROR", message: err.message }, 500);
  }
}

/**
 * POST /api/slots
 * Admin-only mutations for slot_blocks (block / unblock) and grooming_slots (toggle / upsert).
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

  const action = String(body?.action || "").trim();

  if (action === "block") {
    const block_date = String(body?.block_date || "").trim();
    const slot_time = String(body?.slot_time || "ALL").trim();
    const service_category = String(body?.service_category || "ALL").trim();
    const reason = String(body?.reason || "Blocked by admin").trim().slice(0, 250);

    if (!block_date) {
      return jsonResponse({ ok: false, error: "BLOCK_DATE_REQUIRED" }, 400);
    }

    const res = await sbFetch(cfg, "slot_blocks", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ block_date, slot_time, service_category, reason })
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return jsonResponse({ ok: false, error: "BLOCK_INSERT_FAILED", message: errText }, 502);
    }
    const rows = await res.json().catch(() => []);
    return jsonResponse({ ok: true, block: Array.isArray(rows) ? rows[0] : rows }, 200);
  }

  if (action === "unblock") {
    const id = String(body?.id || "").trim();
    const block_date = String(body?.block_date || "").trim();
    const slot_time = String(body?.slot_time || "").trim();

    const filter = id && !id.startsWith("block-")
      ? `id=eq.${encodeURIComponent(id)}`
      : `block_date=eq.${encodeURIComponent(block_date)}&slot_time=eq.${encodeURIComponent(slot_time)}`;

    const res = await sbFetch(cfg, `slot_blocks?${filter}`, {
      method: "DELETE",
      headers: { Prefer: "return=minimal" }
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return jsonResponse({ ok: false, error: "UNBLOCK_FAILED", message: errText }, 502);
    }
    return jsonResponse({ ok: true }, 200);
  }

  if (action === "toggle_slot") {
    const slot_time = String(body?.slot_time || "").trim();
    const is_active = Boolean(body?.is_active);
    if (!slot_time) return jsonResponse({ ok: false, error: "SLOT_TIME_REQUIRED" }, 400);

    const res = await sbFetch(cfg, `grooming_slots?slot_time=eq.${encodeURIComponent(slot_time)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ is_active, updated_at: new Date().toISOString() })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return jsonResponse({ ok: false, error: "SLOT_UPDATE_FAILED", message: errText }, 502);
    }
    return jsonResponse({ ok: true }, 200);
  }

  if (action === "upsert_slots") {
    const slots = Array.isArray(body?.slots) ? body.slots : [];
    if (slots.length === 0 || slots.length > 50) {
      return jsonResponse({ ok: false, error: "INVALID_SLOTS_PAYLOAD" }, 400);
    }
    const normalized = slots.map((s, idx) => ({
      slot_time: String(s.slot_time || "").trim(),
      slot_label: String(s.slot_label || "").trim(),
      is_active: s.is_active !== false,
      sort_order: idx + 1,
      updated_at: new Date().toISOString()
    }));
    const res = await sbFetch(cfg, "grooming_slots?on_conflict=slot_time", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(normalized)
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return jsonResponse({ ok: false, error: "SLOTS_UPSERT_FAILED", message: errText }, 502);
    }
    return jsonResponse({ ok: true }, 200);
  }

  return jsonResponse({ ok: false, error: "UNKNOWN_ACTION" }, 400);
}
