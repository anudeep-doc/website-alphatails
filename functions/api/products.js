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
  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  return { supabaseUrl, serviceKey, configured: Boolean(supabaseUrl && serviceKey) };
}

/**
 * POST /api/products — Admin-only product mutations (create, update, delete, bulk_upsert).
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
  const sbHeaders = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    "Content-Type": "application/json",
    Prefer: "return=representation"
  };

  if (action === "create") {
    const payload = body?.payload;
    if (!payload || typeof payload !== "object") {
      return jsonResponse({ ok: false, error: "INVALID_PAYLOAD" }, 400);
    }
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/products`, {
      method: "POST",
      headers: sbHeaders,
      body: JSON.stringify([payload])
    });
    const rows = await res.json().catch(() => []);
    if (!res.ok) return jsonResponse({ ok: false, error: "PRODUCT_CREATE_FAILED", message: rows?.message || `HTTP ${res.status}` }, 502);
    return jsonResponse({ ok: true, data: rows }, 201);
  }

  if (action === "update") {
    const id = String(body?.id || "").trim();
    const updatePayload = body?.payload;
    if (!id || !updatePayload || typeof updatePayload !== "object") {
      return jsonResponse({ ok: false, error: "INVALID_PAYLOAD" }, 400);
    }
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/products?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: sbHeaders,
      body: JSON.stringify(updatePayload)
    });
    const rows = await res.json().catch(() => []);
    if (!res.ok) return jsonResponse({ ok: false, error: "PRODUCT_UPDATE_FAILED", message: rows?.message || `HTTP ${res.status}` }, 502);
    return jsonResponse({ ok: true, data: rows }, 200);
  }

  if (action === "delete") {
    const id = String(body?.id || "").trim();
    if (!id) return jsonResponse({ ok: false, error: "PRODUCT_ID_REQUIRED" }, 400);
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/products?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}`, Prefer: "return=minimal" }
    });
    if (!res.ok) return jsonResponse({ ok: false, error: "PRODUCT_DELETE_FAILED" }, 502);
    return jsonResponse({ ok: true }, 200);
  }

  if (action === "bulk_upsert") {
    const payloads = Array.isArray(body?.payloads) ? body.payloads : [];
    if (payloads.length === 0 || payloads.length > 500) {
      return jsonResponse({ ok: false, error: "INVALID_BULK_PAYLOAD" }, 400);
    }
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/products?on_conflict=sku`, {
      method: "POST",
      headers: { ...sbHeaders, Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(payloads)
    });
    const rows = await res.json().catch(() => []);
    if (!res.ok) return jsonResponse({ ok: false, error: "BULK_UPSERT_FAILED", message: rows?.message || `HTTP ${res.status}` }, 502);
    return jsonResponse({ ok: true, data: rows }, 200);
  }

  if (action === "walkin_bill") {
    const items = Array.isArray(body?.items) ? body.items : [];
    if (items.length === 0) {
      return jsonResponse({ ok: false, error: "EMPTY_BILL", message: "Add at least one product to the bill." }, 400);
    }

    const updatedProducts = [];
    const billedItems = [];
    let grandTotal = 0;

    for (const raw of items) {
      const pid = String(raw?.id || "").trim();
      const qty = Math.max(1, parseInt(raw?.qty, 10) || 1);
      if (!pid) continue;

      const getRes = await fetch(
        `${cfg.supabaseUrl}/rest/v1/products?id=eq.${encodeURIComponent(pid)}&select=id,name,category,price,mrp,stock&limit=1`,
        { headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` } }
      );
      if (!getRes.ok) {
        return jsonResponse({ ok: false, error: "PRODUCT_LOOKUP_FAILED", message: "Unable to read product stock." }, 502);
      }
      const rows = await getRes.json().catch(() => []);
      const prod = Array.isArray(rows) ? rows[0] : null;
      if (!prod) {
        return jsonResponse({ ok: false, error: "PRODUCT_NOT_FOUND", message: `Product ${pid} not found.` }, 404);
      }

      const currentStock = Number(prod.stock ?? 0);
      if (currentStock < qty) {
        return jsonResponse({
          ok: false,
          error: "INSUFFICIENT_STOCK",
          message: `Insufficient stock for ${prod.name}: ${currentStock} available, requested ${qty}.`
        }, 400);
      }

      const unitPrice = Number.isFinite(Number(raw?.unit_price)) && Number(raw.unit_price) >= 0
        ? Number(raw.unit_price)
        : Number(prod.price || 0);
      const unitMrp = Number(prod.mrp || unitPrice);
      const nextStock = Math.max(0, currentStock - qty);

      const patchRes = await fetch(
        `${cfg.supabaseUrl}/rest/v1/products?id=eq.${encodeURIComponent(pid)}&stock=eq.${currentStock}`,
        {
          method: "PATCH",
          headers: sbHeaders,
          body: JSON.stringify({ stock: nextStock, stock_quantity: nextStock })
        }
      );
      if (!patchRes.ok) {
        return jsonResponse({ ok: false, error: "STOCK_UPDATE_FAILED", message: `Could not update stock for ${prod.name}.` }, 502);
      }
      const patched = await patchRes.json().catch(() => []);
      if (Array.isArray(patched) && patched[0]) updatedProducts.push(patched[0]);

      grandTotal += unitPrice * qty;
      billedItems.push({
        id: prod.id,
        name: prod.name,
        category: prod.category || "Pet Store",
        mrp: unitMrp,
        price: unitPrice,
        qty
      });
    }

    const orderRef = `POS-${crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
    const manualTxnId = String(body?.transaction_id || "").trim().slice(0, 80) || orderRef;
    const totalMrp = billedItems.reduce((sum, i) => sum + (Number(i.mrp || i.price) * i.qty), 0);
    const orderPayload = {
      order_ref: orderRef,
      customer_name: String(body?.customer_name || "Walk-in Customer").trim().slice(0, 100) || "Walk-in Customer",
      phone: String(body?.customer_phone || "0000000000").trim().slice(0, 20) || "0000000000",
      delivery_address: "In-Store Walk-in Counter (Temp Billing Center)",
      shipping_address: "In-Store Walk-in Counter (Temp Billing Center)",
      city: "Tirupati",
      pincode: "517501",
      total_amount: Math.round(grandTotal * 100) / 100,
      payment_method: String(body?.payment_method || "Walk-in Cash").trim().slice(0, 40),
      payment_status: "Paid",
      order_status: "Delivered",
      items: billedItems,
      raw_items_snapshot: {
        items: billedItems,
        total_mrp: Math.round(totalMrp * 100) / 100,
        transaction_id: manualTxnId,
        source: "admin_temp_billing_center"
      }
    };

    const ordRes = await fetch(`${cfg.supabaseUrl}/rest/v1/shop_orders`, {
      method: "POST",
      headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}`, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify(orderPayload)
    });

    return jsonResponse({
      ok: true,
      order_ref: orderRef,
      order_recorded: ordRes.ok,
      grand_total: Math.round(grandTotal * 100) / 100,
      updated_products: updatedProducts
    }, 200);
  }

  return jsonResponse({ ok: false, error: "UNSUPPORTED_ACTION" }, 400);
}
