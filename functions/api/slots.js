import { verifyAdminAuth } from "./upload-image.js";

const DEFAULT_VACCINATION_SLOTS = [
  { from_time: "10:00", to_time: "12:00", slot_time: "10:00-12:00", slot_label: "10:00 AM - 12:00 PM", is_active: true, sort_order: 1 },
  { from_time: "16:00", to_time: "18:00", slot_time: "16:00-18:00", slot_label: "04:00 PM - 06:00 PM", is_active: true, sort_order: 2 }
];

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
      sbFetch(cfg, blocksPath),
      sbFetch(cfg, "clinic_settings?setting_key=eq.vaccination_slots&select=setting_value&limit=1"),
      sbFetch(cfg, "clinic_settings?setting_key=eq.home_visit_advance&select=setting_value&limit=1")
    ];

    if (dateStr) {
      requests.push(
        sbFetch(
          cfg,
          `bookings?appointment_date=eq.${encodeURIComponent(dateStr)}&status=neq.Cancelled&select=appointment_time,service_category,service_type`
        )
      );
    }

    const [slotsRes, blocksRes, vaccCfgRes, homeAdvRes, bookingsRes] = await Promise.all(requests);
    const slots = slotsRes.ok ? await slotsRes.json().catch(() => []) : [];
    const blocks = blocksRes.ok ? await blocksRes.json().catch(() => []) : [];
    const vaccCfgRows = vaccCfgRes && vaccCfgRes.ok ? await vaccCfgRes.json().catch(() => []) : [];
    const rawVaccSlots = Array.isArray(vaccCfgRows) && Array.isArray(vaccCfgRows[0]?.setting_value)
      ? vaccCfgRows[0].setting_value
      : DEFAULT_VACCINATION_SLOTS;
    const homeAdvRows = homeAdvRes && homeAdvRes.ok ? await homeAdvRes.json().catch(() => []) : [];
    const parsedHomeAdv = Number(homeAdvRows?.[0]?.setting_value?.amount);
    const homeVisitAdvance = Number.isFinite(parsedHomeAdv) && parsedHomeAdv >= 0 ? parsedHomeAdv : 100;
    const bookings = bookingsRes && bookingsRes.ok ? await bookingsRes.json().catch(() => []) : [];
    const bookingRows = Array.isArray(bookings) ? bookings : [];
    const bookedTimes = bookingRows
      .map((b) => String(b.appointment_time || "").trim())
      .filter(Boolean);
    const bookedGroomingTimes = bookingRows
      .filter((b) => {
        const cat = String(b.service_category || "").toLowerCase();
        const svc = String(b.service_type || "").toLowerCase();
        return cat === "grooming" || (!cat && svc.includes("grooming"));
      })
      .map((b) => String(b.appointment_time || "").trim())
      .filter(Boolean);
    const bookedVaccinationTimes = bookingRows
      .filter((b) => {
        const cat = String(b.service_category || "").toLowerCase();
        const svc = String(b.service_type || "").toLowerCase();
        return cat === "vaccination" || cat === "deworming" || svc.includes("vaccination") || svc.includes("deworming");
      })
      .map((b) => String(b.appointment_time || "").trim())
      .filter(Boolean);

    return jsonResponse(
      {
        ok: true,
        slots: Array.isArray(slots) ? slots : [],
        vaccinationSlots: rawVaccSlots,
        homeVisitAdvance,
        blocks: Array.isArray(blocks) ? blocks : [],
        bookedTimes,
        bookedGroomingTimes,
        bookedVaccinationTimes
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
    })).filter((s) => s.slot_time);

    if (normalized.length === 0) {
      return jsonResponse({ ok: false, error: "INVALID_SLOTS_PAYLOAD" }, 400);
    }

    // Remove stale grooming slots whose time was changed or deleted by admin
    const keepList = normalized.map((s) => `"${s.slot_time.replace(/"/g, "")}"`).join(",");
    const delRes = await sbFetch(cfg, `grooming_slots?slot_time=not.in.(${encodeURIComponent(keepList)})`, {
      method: "DELETE",
      headers: { Prefer: "return=minimal" }
    });
    if (!delRes.ok) {
      const errText = await delRes.text().catch(() => `HTTP ${delRes.status}`);
      return jsonResponse({ ok: false, error: "SLOTS_PRUNE_FAILED", message: errText }, 502);
    }

    const res = await sbFetch(cfg, "grooming_slots?on_conflict=slot_time", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(normalized)
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return jsonResponse({ ok: false, error: "SLOTS_UPSERT_FAILED", message: errText }, 502);
    }
    return jsonResponse({ ok: true, slots: normalized }, 200);
  }

  if (action === "upsert_vaccination_slots") {
    const slots = Array.isArray(body?.slots) ? body.slots : [];
    if (slots.length === 0 || slots.length > 50) {
      return jsonResponse({ ok: false, error: "INVALID_SLOTS_PAYLOAD" }, 400);
    }
    const normalized = slots.map((s, idx) => {
      const fromTime = String(s.from_time || "").trim();
      const toTime = String(s.to_time || "").trim();
      const slotTime = String(s.slot_time || (fromTime && toTime ? `${fromTime}-${toTime}` : "")).trim();
      return {
        from_time: fromTime,
        to_time: toTime,
        slot_time: slotTime,
        slot_label: String(s.slot_label || slotTime).trim(),
        is_active: s.is_active !== false,
        sort_order: idx + 1
      };
    }).filter((s) => s.slot_time);

    if (normalized.length === 0) {
      return jsonResponse({ ok: false, error: "INVALID_SLOTS_PAYLOAD" }, 400);
    }

    const res = await sbFetch(cfg, "clinic_settings?on_conflict=setting_key", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify({
        setting_key: "vaccination_slots",
        setting_value: normalized,
        updated_at: new Date().toISOString()
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return jsonResponse({ ok: false, error: "VACCINATION_SLOTS_UPSERT_FAILED", message: errText }, 502);
    }

    let savedHomeVisitAdvance = null;
    if (body?.homeVisitAdvance !== undefined) {
      const advAmt = Number(body.homeVisitAdvance);
      if (Number.isFinite(advAmt) && advAmt >= 0) {
        const advRes = await sbFetch(cfg, "clinic_settings?on_conflict=setting_key", {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify({
            setting_key: "home_visit_advance",
            setting_value: { amount: Number(advAmt.toFixed(2)) },
            updated_at: new Date().toISOString()
          })
        });
        if (advRes.ok) savedHomeVisitAdvance = Number(advAmt.toFixed(2));
      }
    }

    return jsonResponse({ ok: true, vaccinationSlots: normalized, homeVisitAdvance: savedHomeVisitAdvance }, 200);
  }

  if (action === "upsert_home_visit_advance") {
    const advAmt = Number(body?.amount);
    if (!Number.isFinite(advAmt) || advAmt < 0) {
      return jsonResponse({ ok: false, error: "INVALID_ADVANCE_AMOUNT" }, 400);
    }
    const advRes = await sbFetch(cfg, "clinic_settings?on_conflict=setting_key", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        setting_key: "home_visit_advance",
        setting_value: { amount: Number(advAmt.toFixed(2)) },
        updated_at: new Date().toISOString()
      })
    });
    if (!advRes.ok) {
      const errText = await advRes.text().catch(() => `HTTP ${advRes.status}`);
      return jsonResponse({ ok: false, error: "ADVANCE_SAVE_FAILED", message: errText }, 502);
    }
    return jsonResponse({ ok: true, homeVisitAdvance: Number(advAmt.toFixed(2)) }, 200);
  }

  return jsonResponse({ ok: false, error: "UNKNOWN_ACTION" }, 400);
}
