import { getCashfreeConfig, jsonResponse } from "./_shared.js";

function validateCreateOrderPayload(body) {
  if (!body || typeof body !== "object") {
    return { valid: false, details: [{ field: "body", message: "JSON body required" }] };
  }

  const details = [];
  const orderId = typeof body.order_id === "string" ? body.order_id.trim() : "";
  const orderAmount = Number(body.order_amount);
  const customerName = typeof body.customer_name === "string" ? body.customer_name.trim() : "";
  const customerPhone = typeof body.customer_phone === "string" ? body.customer_phone.trim() : "";
  const customerEmail =
    typeof body.customer_email === "string" && body.customer_email.trim()
      ? body.customer_email.trim()
      : "orders@alphatails.in";
  const orderNote = typeof body.order_note === "string" ? body.order_note.trim().slice(0, 200) : "";
  const returnUrl = typeof body.return_url === "string" ? body.return_url.trim() : "";

  if (orderId.length < 3 || orderId.length > 64) {
    details.push({ field: "order_id", message: "Order ID must be between 3 and 64 characters" });
  }
  const hasServerPricedPayload =
    (Array.isArray(body.items) && body.items.length > 0) ||
    (body.booking && typeof body.booking === "object");
  if (!hasServerPricedPayload && (!Number.isFinite(orderAmount) || orderAmount <= 0)) {
    details.push({ field: "order_amount", message: "Order amount must be greater than 0" });
  }
  if (!customerName || customerName.length > 100) {
    details.push({ field: "customer_name", message: "Customer name is required (max 100 chars)" });
  }
  const cleanPhone = customerPhone.replace(/\D/g, "").slice(-10);
  if (cleanPhone.length < 10) {
    details.push({ field: "customer_phone", message: "Valid 10-digit phone number is required" });
  }
  if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
    details.push({ field: "customer_email", message: "Invalid email format" });
  }
  if (returnUrl) {
    try {
      new URL(returnUrl);
    } catch (_) {
      details.push({ field: "return_url", message: "Invalid return_url" });
    }
  }

  if (details.length > 0) {
    return { valid: false, details };
  }

  return {
    valid: true,
    data: {
      order_id: orderId,
      order_amount: Number.isFinite(orderAmount) && orderAmount > 0 ? Math.round(orderAmount * 100) / 100 : 0,
      customer_name: customerName,
      clean_phone: cleanPhone,
      customer_email: customerEmail,
      order_note: orderNote || "AlphaTails Pet Care Order",
      return_url: returnUrl
    }
  };
}

/**
 * Compute authoritative order_amount server-side from Supabase products/services/clinic_settings.
 * Ignores any client-supplied order_amount whenever Supabase is configured.
 */
async function computeAuthoritativeOrderAmount(body, env, authUserId = null) {
  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  const isProd = String(env.CASHFREE_ENV || "").trim().toLowerCase() === "production";
  if (!supabaseUrl || !serviceKey) {
    if (isProd) {
      return {
        ok: false,
        status: 503,
        error: "PRICING_SERVICE_UNAVAILABLE",
        message: "Server-side pricing database is not configured in production."
      };
    }
    return { ok: true, usedServerPricing: false, amount: null };
  }

  const sbHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`
  };

  // 1. Cart items pricing
  if (Array.isArray(body.items) && body.items.length > 0) {
    if (body.items.length > 50) {
      return {
        ok: false,
        status: 400,
        error: "TOO_MANY_ITEMS",
        message: "Cart cannot contain more than 50 line items."
      };
    }
    const qtyById = new Map();
    for (const raw of body.items) {
      const id = String(raw?.id || "").trim();
      const qty = Number(raw?.qty);
      if (!id || !Number.isInteger(qty) || qty < 1 || qty > 99) {
        return {
          ok: false,
          status: 400,
          error: "INVALID_CART_ITEMS",
          message: "Each cart item must have a valid id and integer quantity between 1 and 99."
        };
      }
      const combined = (qtyById.get(id) || 0) + qty;
      if (combined > 99) {
        return {
          ok: false,
          status: 400,
          error: "INVALID_CART_ITEMS",
          message: `Combined quantity for product ${id} exceeds maximum (99).`
        };
      }
      qtyById.set(id, combined);
    }

    const uniqueIds = [...qtyById.keys()];
    const inFilter = uniqueIds.map((id) => `"${id.replace(/"/g, "")}"`).join(",");
    const prodRes = await fetch(
      `${supabaseUrl}/rest/v1/products?id=in.(${encodeURIComponent(inFilter)})&select=id,name,price,is_active`,
      { method: "GET", headers: sbHeaders }
    );
    if (!prodRes.ok) {
      return { ok: false, status: 502, error: "PRICING_LOOKUP_FAILED", message: "Unable to verify product prices." };
    }
    const products = await prodRes.json().catch(() => []);
    const productMap = new Map(
      (Array.isArray(products) ? products : [])
        .filter((p) => p.is_active !== false)
        .map((p) => [String(p.id), { id: String(p.id), name: p.name || String(p.id), price: Number(p.price) }])
    );

    let subtotal = 0;
    const resolvedItems = [];
    for (const [id, qty] of qtyById.entries()) {
      const prod = productMap.get(id);
      if (!prod || !Number.isFinite(prod.price) || prod.price < 0) {
        return { ok: false, status: 400, error: "INVALID_CART_ITEM", message: `Product ${id} is unavailable or inactive.` };
      }
      subtotal += prod.price * qty;
      resolvedItems.push({ id: prod.id, name: prod.name, price: prod.price, qty });
    }

    // Delivery config from clinic_settings
    let deliveryCfg = { baseFee: 40, ratePerKm: 15, freeThreshold: 0 };
    try {
      const cfgRes = await fetch(
        `${supabaseUrl}/rest/v1/clinic_settings?setting_key=eq.delivery_config&select=setting_value&limit=1`,
        { method: "GET", headers: sbHeaders }
      );
      if (cfgRes.ok) {
        const cfgRows = await cfgRes.json().catch(() => []);
        if (Array.isArray(cfgRows) && cfgRows[0]?.setting_value) {
          deliveryCfg = { ...deliveryCfg, ...cfgRows[0].setting_value };
        }
      }
    } catch (_) {}

    const cleanPin = String(body.pincode || "517501").replace(/\s+/g, "").slice(0, 12);
    const distKm = Math.max(0, Number(body.distanceKm) || 0);
    let deliveryFee = 0;
    if (cleanPin === "517501") {
      if (Number(deliveryCfg.freeThreshold) > 0 && subtotal >= Number(deliveryCfg.freeThreshold)) {
        deliveryFee = 0;
      } else {
        const kmFee = Math.round(distKm * (Number(deliveryCfg.ratePerKm) || 0));
        deliveryFee = Math.max(Number(deliveryCfg.baseFee) || 0, kmFee);
      }
    }

    const total = Math.round((subtotal + deliveryFee) * 100) / 100;
    if (total <= 0) {
      return { ok: false, status: 400, error: "INVALID_ORDER_TOTAL", message: "Computed order total must be > 0." };
    }
    return {
      ok: true,
      usedServerPricing: true,
      amount: total,
      serverCart: { resolvedItems, subtotal, deliveryFee, distKm, cleanPin, total }
    };
  }

  // 2. Booking service pricing
  if (body.booking && typeof body.booking === "object") {
    const svcName = String(body.booking.serviceName || "").trim().toLowerCase();
    const paymentMode = String(body.booking.paymentMode || "full_online").trim();
    const days = Math.max(1, Math.min(90, parseInt(body.booking.days, 10) || 1));

    const svcRes = await fetch(
      `${supabaseUrl}/rest/v1/services?select=id,name,category,price,base_price&is_active=eq.true`,
      { method: "GET", headers: sbHeaders }
    );
    if (!svcRes.ok) {
      return { ok: false, status: 502, error: "SERVICE_LOOKUP_FAILED", message: "Unable to verify service prices." };
    }
    const services = await svcRes.json().catch(() => []);
    const list = Array.isArray(services) ? services : [];
    const matched =
      list.find((s) => svcName && String(s.name || "").toLowerCase() === svcName) ||
      list.find((s) => {
        const n = String(s.name || "").toLowerCase();
        if (svcName.includes("deworming")) {
          return String(s.category || "").toLowerCase() === "deworming" &&
            (svcName.includes("adult") ? n.includes("adult") : (n.includes("puppy") || n.includes("kitten")));
        }
        if (svcName.includes("boarding")) {
          return String(s.category || "").toLowerCase() === "boarding" &&
            (svcName.includes("large") ? n.includes("large") : n.includes("small"));
        }
        return svcName && (svcName.includes(n) || n.includes(svcName));
      });

    if (!matched) {
      return { ok: false, status: 400, error: "SERVICE_NOT_FOUND", message: "Selected service not found in catalog." };
    }
    const unitPrice = Number(matched.price ?? matched.base_price) || 0;
    const isBoarding = svcName.includes("boarding") || String(matched.category || "").toLowerCase() === "boarding";
    const fullPrice = Math.round(unitPrice * (isBoarding ? days : 1) * 100) / 100;
    const payable = paymentMode === "clinic_advance" ? (fullPrice > 0 ? Math.min(100, fullPrice) : 100) : fullPrice;

    if (payable <= 0) {
      return { ok: false, status: 400, error: "INVALID_BOOKING_AMOUNT", message: "Computed booking amount must be > 0." };
    }

    // Per-user daily cap on Pay-at-Clinic (₹100 advance) bookings: max 3 per UTC day keyed on user_id
    if (paymentMode === "clinic_advance") {
      if (!authUserId) {
        return {
          ok: false,
          status: 401,
          error: "LOGIN_REQUIRED",
          message: "Please sign in to book with Pay-at-Clinic advance."
        };
      }
      const dayStart = new Date().toISOString().slice(0, 10) + "T00:00:00.000Z";
      try {
        const capRes = await fetch(
          `${supabaseUrl}/rest/v1/bookings?user_id=eq.${encodeURIComponent(authUserId)}&payment_mode=eq.clinic_advance&created_at=gte.${encodeURIComponent(dayStart)}&select=id`,
          { method: "GET", headers: sbHeaders }
        );
        if (capRes.ok) {
          const capRows = await capRes.json().catch(() => []);
          if (Array.isArray(capRows) && capRows.length >= 3) {
            return {
              ok: false,
              status: 429,
              error: "CLINIC_ADVANCE_DAILY_LIMIT",
              message: "Daily limit of 3 Pay-at-Clinic advance bookings reached."
            };
          }
        }
      } catch (_) {}
    }

    return {
      ok: true,
      usedServerPricing: true,
      amount: payable,
      serverBooking: {
        serviceType: String(body.booking.serviceName || matched.name).trim().slice(0, 120),
        paymentMode,
        fullPrice,
        payable,
        appointmentDate: String(body.booking.appointment_date || "").trim().slice(0, 20),
        appointmentTime: String(body.booking.appointment_time || "").trim().slice(0, 60),
        petName: String(body.booking.pet_name || "Pet").trim().slice(0, 100),
        notes: String(body.booking.notes || "").trim().slice(0, 600)
      }
    };
  }

  return {
    ok: false,
    status: 400,
    error: "ITEMS_OR_BOOKING_REQUIRED",
    message: "Server-side price calculation requires cart items or booking details."
  };
}

/**
 * Cloudflare Pages Function: POST /api/payments/create-order
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.split(";")[0].trim() !== "application/json") {
    return jsonResponse({ ok: false, error: "UNSUPPORTED_MEDIA_TYPE", message: "Content-Type: application/json required." }, 415);
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse(
      {
        ok: false,
        success: false,
        error: "VALIDATION_ERROR",
        message: "Malformed JSON request body."
      },
      400
    );
  }

  const validation = validateCreateOrderPayload(body);
  if (!validation.valid) {
    return jsonResponse(
      {
        ok: false,
        success: false,
        error: "VALIDATION_ERROR",
        message: "Invalid payment order request parameters.",
        errors: validation.details
      },
      400
    );
  }

  const config = getCashfreeConfig(env);
  if (!config.configured) {
    console.error("[CASHFREE/CONFIG] CASHFREE_APP_ID or CASHFREE_SECRET_KEY is not configured.");
    return jsonResponse(
      {
        ok: false,
        success: false,
        error: "CASHFREE_NOT_CONFIGURED",
        message: "Cashfree payment gateway credentials are not configured."
      },
      503
    );
  }

  let { order_id, order_amount, customer_name, clean_phone, customer_email, order_note, return_url } =
    validation.data;

  let authUserId = null;
  const sbUrlPre = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const sbKeyPre = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  const authHdrPre = request.headers.get("Authorization") || "";
  if (sbUrlPre && sbKeyPre && authHdrPre.startsWith("Bearer ")) {
    const tok = authHdrPre.slice(7).trim();
    if (tok) {
      try {
        const uRes = await fetch(`${sbUrlPre}/auth/v1/user`, {
          method: "GET",
          headers: { apikey: sbKeyPre, Authorization: `Bearer ${tok}` }
        });
        if (uRes.ok) {
          const u = await uRes.json().catch(() => null);
          if (u?.id) authUserId = u.id;
        }
      } catch (_) {}
    }
  }

  const pricing = await computeAuthoritativeOrderAmount(body, env, authUserId);
  if (!pricing.ok) {
    return jsonResponse(
      { ok: false, success: false, error: pricing.error, message: pricing.message },
      pricing.status || 400
    );
  }
  if (pricing.usedServerPricing) {
    order_amount = pricing.amount;
    const prefix = body.booking ? "AT-" : "ORD-";
    order_id = `${prefix}${crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
  }

  const customerId = `cust_${clean_phone}`;
  const origin = new URL(request.url).origin;
  const fallbackReturnUrl = `${origin}/checkout.html?order_id=${encodeURIComponent(
    order_id
  )}&payment_status=completed`;
  const notifyUrl = `${origin}/api/payments/webhook`;

  const cfPayload = {
    order_id,
    order_amount,
    order_currency: "INR",
    customer_details: {
      customer_id: customerId,
      customer_name,
      customer_phone: clean_phone,
      customer_email
    },
    order_meta: {
      return_url: return_url || fallbackReturnUrl,
      notify_url: notifyUrl
    },
    order_note
  };

  try {
    const cfRes = await fetch(`${config.baseUrl}/orders`, {
      method: "POST",
      headers: {
        "x-client-id": config.appId,
        "x-client-secret": config.secretKey,
        "x-api-version": config.apiVersion,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(cfPayload)
    });

    const cfData = await cfRes.json().catch(() => ({}));
    if (!cfRes.ok) {
      console.error("[CASHFREE_ERROR] Order creation rejected:", cfData);
      return jsonResponse(
        {
          ok: false,
          success: false,
          error: "CASHFREE_ORDER_REJECTED",
          message: cfData.message || "Cashfree payment gateway order creation failed.",
          details: cfData
        },
        cfRes.status >= 400 ? cfRes.status : 502
      );
    }

    if (pricing.usedServerPricing && pricing.serverCart) {
      const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
      const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
      if (supabaseUrl && serviceKey) {
        let authUserId = null;
        const authHdr = request.headers.get("Authorization") || "";
        if (authHdr.startsWith("Bearer ")) {
          const tok = authHdr.slice(7).trim();
          if (tok) {
            try {
              const uRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
                method: "GET",
                headers: { apikey: serviceKey, Authorization: `Bearer ${tok}` }
              });
              if (uRes.ok) {
                const u = await uRes.json().catch(() => null);
                if (u?.id) authUserId = u.id;
              }
            } catch (_) {}
          }
        }

        const deliveryAddress = String(body.delivery_address || "").trim().slice(0, 400);
        const city = String(body.city || "Tirupati").trim().slice(0, 80);
        const deliveryNotes = pricing.serverCart.cleanPin !== "517501"
          ? "Pincode beyond 517501 - representative will contact for delivery charges"
          : null;

        const orderRow = {
          order_ref: order_id,
          ...(authUserId ? { user_id: authUserId } : {}),
          customer_name,
          phone: clean_phone,
          delivery_address: deliveryAddress || "Not Specified",
          shipping_address: deliveryAddress || "Not Specified",
          city,
          pincode: pricing.serverCart.cleanPin,
          total_amount: order_amount,
          payment_method: "ONLINE",
          payment_status: "Pending",
          order_status: "Pending Payment",
          cashfree_order_id: cfData.cf_order_id ? String(cfData.cf_order_id) : null,
          order_sms_sent: false,
          items: pricing.serverCart.resolvedItems,
          raw_items_snapshot: {
            items: pricing.serverCart.resolvedItems,
            items_subtotal: pricing.serverCart.subtotal,
            delivery_distance_km: pricing.serverCart.distKm,
            delivery_fee: pricing.serverCart.deliveryFee,
            delivery_notes: deliveryNotes,
            dispatch_store: String(body.dispatch_store || "AlphaTails Main Clinic").slice(0, 120),
            dispatch_store_id: String(body.dispatch_store_id || "hub-1").slice(0, 60),
            lat: Number.isFinite(Number(body.lat)) ? Number(body.lat) : null,
            lon: Number.isFinite(Number(body.lon)) ? Number(body.lon) : null,
            cashfree_order_id: cfData.cf_order_id || null,
            payment_session_id: cfData.payment_session_id || null,
            payment_gateway: "Cashfree"
          }
        };

        const sbOrderRes = await fetch(`${supabaseUrl}/rest/v1/shop_orders?on_conflict=order_ref`, {
          method: "POST",
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            "Content-Type": "application/json",
            Prefer: "resolution=merge-duplicates,return=minimal"
          },
          body: JSON.stringify(orderRow)
        });
        if (!sbOrderRes.ok) {
          const errText = await sbOrderRes.text().catch(() => `HTTP ${sbOrderRes.status}`);
          console.error("[CREATE_ORDER/SUPABASE_ERR]", errText);
          return jsonResponse(
            { ok: false, success: false, error: "ORDER_PERSIST_FAILED", message: "Unable to record order in database." },
            502
          );
        }
      }
    }

    if (pricing.usedServerPricing && pricing.serverBooking) {
      const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
      const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
      if (supabaseUrl && serviceKey) {
        let authUserId = null;
        const authHdr = request.headers.get("Authorization") || "";
        if (authHdr.startsWith("Bearer ")) {
          const tok = authHdr.slice(7).trim();
          if (tok) {
            try {
              const uRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
                method: "GET",
                headers: { apikey: serviceKey, Authorization: `Bearer ${tok}` }
              });
              if (uRes.ok) {
                const u = await uRes.json().catch(() => null);
                if (u?.id) authUserId = u.id;
              }
            } catch (_) {}
          }
        }

        const bookingRow = {
          booking_ref: order_id,
          ...(authUserId ? { user_id: authUserId } : {}),
          owner_name: customer_name,
          phone: clean_phone,
          email: customer_email || null,
          pet_name: pricing.serverBooking.petName || "Pet",
          service_type: pricing.serverBooking.serviceType,
          appointment_date: pricing.serverBooking.appointmentDate || new Date().toISOString().slice(0, 10),
          appointment_time: pricing.serverBooking.appointmentTime || "Pending",
          notes: pricing.serverBooking.notes || "",
          payment_mode: pricing.serverBooking.paymentMode,
          service_price: pricing.serverBooking.fullPrice,
          amount_paid: 0,
          cashfree_order_id: cfData.cf_order_id ? String(cfData.cf_order_id) : null,
          status: "Pending Payment"
        };

        const sbBkRes = await fetch(`${supabaseUrl}/rest/v1/bookings`, {
          method: "POST",
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            "Content-Type": "application/json",
            Prefer: "return=minimal"
          },
          body: JSON.stringify(bookingRow)
        });
        if (!sbBkRes.ok) {
          const errText = await sbBkRes.text().catch(() => `HTTP ${sbBkRes.status}`);
          console.error("[CREATE_ORDER/BOOKING_SUPABASE_ERR]", errText);
          return jsonResponse(
            { ok: false, success: false, error: "BOOKING_PERSIST_FAILED", message: "Unable to record pending booking." },
            502
          );
        }
      }
    }

    return jsonResponse(
      {
        ok: true,
        success: true,
        payment_session_id: cfData.payment_session_id,
        cf_order_id: cfData.cf_order_id,
        order_id: cfData.order_id,
        order_amount,
        order_status: cfData.order_status,
        env: config.env
      },
      200
    );
  } catch (err) {
    console.error("[CASHFREE_EXCEPTION]", err.message);
    return jsonResponse(
      {
        ok: false,
        success: false,
        error: "CASHFREE_GATEWAY_ERROR",
        message: "Failed to communicate with Cashfree payment gateway."
      },
      502
    );
  }
}
