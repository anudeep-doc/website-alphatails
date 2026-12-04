import { createLogger } from "../../_lib/logger.js";
import { verifyAdminAuth } from "../upload-image.js";
import { getCashfreeConfig, jsonResponse } from "./_shared.js";

const VALID_SOURCE_TYPES = new Set(["shopping", "grooming", "consultation"]);
const UPI_REGEX = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$/;

function getSupabaseAdminConfig(env = {}) {
  const supabaseUrl =
    typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey =
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  return { supabaseUrl, serviceKey, configured: Boolean(supabaseUrl && serviceKey) };
}

async function supabaseFetch(cfg, path, options = {}) {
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

async function lookupSourceRecord(cfg, sourceType, rawId) {
  const cleanId = String(rawId || "").trim();
  if (!cleanId) return null;

  if (sourceType === "shopping") {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId);
    const filter = isUuid
      ? `or=(id.eq.${encodeURIComponent(cleanId)},order_ref.eq.${encodeURIComponent(cleanId)})`
      : `order_ref=eq.${encodeURIComponent(cleanId)}`;
    const res = await supabaseFetch(
      cfg,
      `shop_orders?${filter}&select=id,order_ref,customer_name,phone,total_amount,payment_method,payment_status,order_status,created_at&limit=1`
    );
    if (!res.ok) return null;
    const rows = await res.json().catch(() => []);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return null;
    return {
      sourceType: "shopping",
      recordId: row.id,
      sourceId: row.order_ref || row.id,
      customerName: row.customer_name || "",
      customerPhone: row.phone || "",
      amount: Number(row.total_amount) || 0,
      paymentMethod: row.payment_method || "ONLINE",
      paymentStatus: row.payment_status || "Pending",
      status: row.order_status || "Processing",
      createdAt: row.created_at
    };
  }

  if (sourceType === "grooming") {
    const res = await supabaseFetch(
      cfg,
      `bookings?id=eq.${encodeURIComponent(cleanId)}&select=id,customer_name,phone,service,price,status,booking_date,created_at&limit=1`
    );
    if (!res.ok) return null;
    const rows = await res.json().catch(() => []);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return null;
    return {
      sourceType: "grooming",
      recordId: row.id,
      sourceId: String(row.id),
      customerName: row.customer_name || "",
      customerPhone: row.phone || "",
      amount: Number(row.price) || 0,
      paymentMethod: "UPI",
      paymentStatus: row.status || "Confirmed",
      status: row.status || "Confirmed",
      service: row.service || "",
      createdAt: row.created_at
    };
  }

  if (sourceType === "consultation") {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId);
    const filter = isUuid
      ? `or=(id.eq.${encodeURIComponent(cleanId)},consultation_ref.eq.${encodeURIComponent(cleanId)})`
      : `consultation_ref=eq.${encodeURIComponent(cleanId)}`;
    const res = await supabaseFetch(
      cfg,
      `doctor_consultations?${filter}&select=id,consultation_ref,owner_name,phone,doctor_name,fee,status,preferred_date,created_at&limit=1`
    );
    if (!res.ok) return null;
    const rows = await res.json().catch(() => []);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return null;
    return {
      sourceType: "consultation",
      recordId: row.id,
      sourceId: row.consultation_ref || String(row.id),
      customerName: row.owner_name || "",
      customerPhone: row.phone || "",
      amount: Number(row.fee) || 0,
      paymentMethod: "UPI",
      paymentStatus: row.status || "Confirmed",
      status: row.status || "Confirmed",
      service: row.doctor_name || "Vet Consultation",
      createdAt: row.created_at
    };
  }

  return null;
}

async function markSourceRefunded(cfg, sourceType, recordId, sourceId, refundStatusText) {
  try {
    if (sourceType === "shopping") {
      await supabaseFetch(cfg, `shop_orders?id=eq.${encodeURIComponent(recordId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          payment_status: refundStatusText,
          order_status: "Refunded",
          updated_at: new Date().toISOString()
        })
      });
    } else if (sourceType === "grooming") {
      await supabaseFetch(cfg, `bookings?id=eq.${encodeURIComponent(recordId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ status: "Refunded" })
      });
    } else if (sourceType === "consultation") {
      const filter = recordId
        ? `id=eq.${encodeURIComponent(recordId)}`
        : `consultation_ref=eq.${encodeURIComponent(sourceId)}`;
      await supabaseFetch(cfg, `doctor_consultations?${filter}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ status: "Refunded" })
      });
    }
  } catch (err) {
    console.warn("[REFUND/SOURCE_UPDATE_WARN]", err.message);
  }
}

/**
 * GET /api/payments/refund
 * - ?lookup=<id>&type=<shopping|grooming|consultation>: Look up record details for refund form
 * - Default: Return recent refunds list from public.refunds
 */
export async function onRequestGet(context) {
  const { request, env } = context;

  const authCheck = await verifyAdminAuth(request, env);
  if (!authCheck.authorized) {
    return jsonResponse({ ok: false, error: authCheck.error || "UNAUTHORIZED" }, authCheck.status || 401);
  }

  const sbCfg = getSupabaseAdminConfig(env);
  if (!sbCfg.configured) {
    return jsonResponse({ ok: false, error: "SUPABASE_NOT_CONFIGURED" }, 503);
  }

  const url = new URL(request.url);
  const lookupId = url.searchParams.get("lookup");
  const lookupType = (url.searchParams.get("type") || "shopping").toLowerCase();

  if (lookupId) {
    if (!VALID_SOURCE_TYPES.has(lookupType)) {
      return jsonResponse({ ok: false, error: "INVALID_SOURCE_TYPE" }, 400);
    }
    const record = await lookupSourceRecord(sbCfg, lookupType, lookupId);
    if (!record) {
      return jsonResponse({ ok: true, found: false, record: null }, 200);
    }
    return jsonResponse({ ok: true, found: true, record }, 200);
  }

  const res = await supabaseFetch(
    sbCfg,
    "refunds?select=*&order=created_at.desc&limit=100"
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    return jsonResponse({ ok: false, error: "REFUNDS_FETCH_FAILED", message: errText }, 502);
  }

  const refunds = await res.json().catch(() => []);
  return jsonResponse({ ok: true, refunds: Array.isArray(refunds) ? refunds : [] }, 200);
}

/**
 * POST /api/payments/refund
 * Admin-only endpoint to initialize a refund (Cashfree PG automatic refund or UPI account refund).
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE", message: "Content-Type: application/json required." }, 415);
  }
  const logger = createLogger(
    { env, waitUntil: typeof context.waitUntil === "function" ? context.waitUntil.bind(context) : undefined },
    "/api/payments/refund"
  );

  const authCheck = await verifyAdminAuth(request, env);
  if (!authCheck.authorized) {
    return jsonResponse({ ok: false, error: authCheck.error || "UNAUTHORIZED" }, authCheck.status || 401);
  }

  const sbCfg = getSupabaseAdminConfig(env);
  if (!sbCfg.configured) {
    return jsonResponse({ ok: false, error: "SUPABASE_NOT_CONFIGURED" }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ ok: false, error: "INVALID_JSON" }, 400);
  }

  if (body?.confirmed !== true) {
    return jsonResponse(
      { ok: false, error: "CONFIRMATION_REQUIRED", message: "Explicit admin confirmation is required before initializing a refund." },
      400
    );
  }

  const sourceType = String(body?.sourceType || "").trim().toLowerCase();
  const sourceId = String(body?.sourceId || "").trim();
  const refundAmount = Number(body?.refundAmount);
  const reason = String(body?.reason || "").trim();
  const upiId = String(body?.upiId || "").trim();
  const transactionRef = String(body?.transactionRef || "").trim();
  const refundChannel = String(body?.refundChannel || "auto").trim().toLowerCase(); // 'auto' | 'cashfree' | 'upi'
  const customerNameInput = String(body?.customerName || "").trim();
  const customerPhoneInput = String(body?.customerPhone || "").trim();

  if (!VALID_SOURCE_TYPES.has(sourceType)) {
    return jsonResponse({ ok: false, error: "INVALID_SOURCE_TYPE", message: "Select shopping, grooming, or consultation." }, 400);
  }
  if (!sourceId) {
    return jsonResponse({ ok: false, error: "SOURCE_ID_REQUIRED", message: "Order / Booking / Consultation ID is required." }, 400);
  }
  if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
    return jsonResponse({ ok: false, error: "INVALID_REFUND_AMOUNT", message: "Refund amount must be greater than ₹0." }, 400);
  }
  if (!reason) {
    return jsonResponse({ ok: false, error: "REASON_REQUIRED", message: "Refund reason is required." }, 400);
  }

  const existingRecord = await lookupSourceRecord(sbCfg, sourceType, sourceId);
  const resolvedSourceId = existingRecord?.sourceId || sourceId;
  const resolvedRecordId = existingRecord?.recordId || null;
  const customerName = customerNameInput || existingRecord?.customerName || "Customer";
  const customerPhone = customerPhoneInput || existingRecord?.customerPhone || "";
  const paymentMethod = existingRecord?.paymentMethod || (upiId ? "UPI" : "ONLINE");

  const cf = getCashfreeConfig(env);
  const shouldUseCashfree =
    sourceType === "shopping" &&
    cf.configured &&
    (refundChannel === "cashfree" ||
      (refundChannel === "auto" && String(paymentMethod).toUpperCase() === "ONLINE" && !upiId));

  // Query existing refunds for this source record to support idempotent retries & partial refunds
  const existingListRes = await supabaseFetch(
    sbCfg,
    `refunds?source_type=eq.${encodeURIComponent(sourceType)}&source_id=eq.${encodeURIComponent(resolvedSourceId)}&select=*&order=created_at.asc`
  );
  const existingRows = existingListRes.ok ? (await existingListRes.json().catch(() => [])) : [];
  const priorList = Array.isArray(existingRows) ? existingRows : [];
  const nonFailedRows = priorList.filter((r) => r.status !== "Failed");
  const alreadyRefundedTotal = nonFailedRows.reduce((sum, r) => sum + (Number(r.refund_amount) || 0), 0);
  const orderAmount = Number(existingRecord?.amount) || 0;

  if (orderAmount > 0 && alreadyRefundedTotal >= orderAmount - 0.01) {
    return jsonResponse({ ok: true, duplicate: true, refund: nonFailedRows[nonFailedRows.length - 1] }, 200);
  }
  if (orderAmount > 0 && alreadyRefundedTotal + refundAmount > orderAmount + 0.01) {
    return jsonResponse(
      {
        ok: false,
        error: "REFUND_EXCEEDS_ORDER_AMOUNT",
        message: `Refund amount (₹${refundAmount}) exceeds remaining refundable balance (₹${Math.max(0, orderAmount - alreadyRefundedTotal).toFixed(2)}).`
      },
      400
    );
  }

  // Reuse failed attempt's refund_ref if retrying same amount; otherwise increment sequence -<n>
  const failedRetry = priorList.find((r) => r.status === "Failed" && Math.abs((Number(r.refund_amount) || 0) - refundAmount) < 0.01);
  const seq = nonFailedRows.length + 1;
  const typeCode = sourceType.toUpperCase().slice(0, 4);
  const suffix = `-${seq}`;
  const maxSourceLen = Math.max(1, 40 - (`RFD-${typeCode}-`.length + suffix.length));
  const cleanRefSource = (String(resolvedSourceId).replace(/[^A-Za-z0-9_-]/g, "") || "ORDER").slice(0, maxSourceLen);
  const refundRef = failedRetry?.refund_ref || `RFD-${typeCode}-${cleanRefSource}${suffix}`;
  const isFullRefundAfterThis = orderAmount <= 0 || alreadyRefundedTotal + refundAmount >= orderAmount - 0.01;

  let gateway = "manual_upi";
  let gatewayRefundId = null;
  let gatewayStatus = "INITIALIZED";
  let status = "Initialized";

  if (shouldUseCashfree) {
    gateway = "cashfree";
    try {
      const cfRes = await fetch(`${cf.baseUrl}/orders/${encodeURIComponent(resolvedSourceId)}/refunds`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-id": cf.appId,
          "x-client-secret": cf.secretKey,
          "x-api-version": cf.apiVersion
        },
        body: JSON.stringify({
          refund_amount: Number(refundAmount.toFixed(2)),
          refund_id: refundRef,
          refund_note: reason.slice(0, 250),
          refund_speed: "STANDARD"
        })
      });

      const cfData = await cfRes.json().catch(() => ({}));
      if (!cfRes.ok) {
        logger.error("CASHFREE_REFUND_FAILED", cfData.message || `HTTP ${cfRes.status}`, {
          sourceType,
          sourceId: resolvedSourceId,
          refundAmount,
          cfStatus: cfRes.status
        });
        return jsonResponse(
          {
            ok: false,
            error: "CASHFREE_REFUND_FAILED",
            message: cfData.message || "Cashfree rejected the refund request."
          },
          502
        );
      }

      gatewayRefundId = cfData.cf_refund_id ? String(cfData.cf_refund_id) : refundRef;
      gatewayStatus = String(cfData.refund_status || "PENDING").toUpperCase();
      status = gatewayStatus === "SUCCESS" ? "Completed" : "Initialized";
    } catch (err) {
      logger.error("CASHFREE_REFUND_NETWORK_ERROR", err.message, { sourceType, sourceId: resolvedSourceId });
      return jsonResponse({ ok: false, error: "CASHFREE_UNREACHABLE", message: err.message }, 502);
    }
  } else {
    if (!upiId || !UPI_REGEX.test(upiId)) {
      return jsonResponse(
        {
          ok: false,
          error: "INVALID_UPI_ID",
          message: "Please enter a valid customer UPI ID (e.g. name@okaxis) to initialize the UPI refund."
        },
        400
      );
    }
    gateway = "manual_upi";
    gatewayRefundId = transactionRef || refundRef;
    gatewayStatus = "UPI_REFUND_INITIALIZED";
    status = "Initialized";
  }

  const insertPayload = {
    refund_ref: refundRef,
    source_type: sourceType,
    source_id: resolvedSourceId,
    customer_name: customerName,
    customer_phone: customerPhone,
    payment_method: paymentMethod,
    upi_id: upiId || null,
    transaction_ref: transactionRef || null,
    refund_amount: Number(refundAmount.toFixed(2)),
    reason,
    gateway,
    gateway_refund_id: gatewayRefundId,
    gateway_status: gatewayStatus,
    status,
    initiated_by: authCheck.email || authCheck.method || "admin"
  };

  const insertRes = await supabaseFetch(sbCfg, "refunds", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(insertPayload)
  });

  if (!insertRes.ok) {
    const errText = await insertRes.text().catch(() => `HTTP ${insertRes.status}`);
    logger.error("REFUND_DB_SAVE_FAILED", errText, { refundRef, sourceType, sourceId: resolvedSourceId });
    return jsonResponse(
      { ok: false, error: "REFUND_DB_SAVE_FAILED", message: "Refund could not be recorded in Supabase." },
      502
    );
  }

  const savedRows = await insertRes.json().catch(() => [insertPayload]);
  const savedRefund = Array.isArray(savedRows) ? savedRows[0] : insertPayload;

  if (resolvedRecordId || resolvedSourceId) {
    const sourceStatusText = isFullRefundAfterThis
      ? (status === "Completed" ? "Refunded" : "Refund Initiated")
      : "Partially Refunded";
    await markSourceRefunded(
      sbCfg,
      sourceType,
      resolvedRecordId,
      resolvedSourceId,
      sourceStatusText
    );
  }

  logger.info(
    "REFUND_INITIALIZED",
    `Refund ${refundRef} initialized for ${sourceType} ${resolvedSourceId}`,
    {
      refundRef,
      sourceType,
      sourceId: resolvedSourceId,
      refundAmount,
      gateway,
      gatewayStatus
    },
    { forcePersist: true }
  );

  return jsonResponse({ ok: true, refund: savedRefund }, 200);
}
