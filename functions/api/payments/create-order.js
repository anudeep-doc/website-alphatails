import { getCashfreeConfig, jsonResponse } from "./_shared.js";
import { evaluateCoupon } from "../coupons.js";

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
      `${supabaseUrl}/rest/v1/products?id=in.(${encodeURIComponent(inFilter)})&select=id,name,category,price,mrp,stock,is_active`,
      { method: "GET", headers: sbHeaders }
    );
    if (!prodRes.ok) {
      return {
        ok: false,
        status: prodRes.status === 400 ? 400 : 502,
        error: "PRICING_LOOKUP_FAILED",
        message: "One or more items in your cart could not be verified. Please refresh the shop and re-add them."
      };
    }
    const products = await prodRes.json().catch(() => []);
    const productMap = new Map(
      (Array.isArray(products) ? products : [])
        .filter((p) => p.is_active !== false)
        .map((p) => [
          String(p.id),
          {
            id: String(p.id),
            name: p.name || String(p.id),
            category: p.category || "Pet Store",
            mrp: Number(p.mrp || p.price),
            price: Number(p.price),
            stock: p.stock !== undefined && p.stock !== null ? Number(p.stock) : null
          }
        ])
    );

    let subtotal = 0;
    const resolvedItems = [];
    for (const [id, qty] of qtyById.entries()) {
      const prod = productMap.get(id);
      if (!prod || !Number.isFinite(prod.price) || prod.price < 0) {
        return { ok: false, status: 400, error: "INVALID_CART_ITEM", message: `Product ${id} is unavailable or inactive.` };
      }
      if (prod.stock !== null && Number.isFinite(prod.stock) && prod.stock < qty) {
        return {
          ok: false,
          status: 400,
          error: "INSUFFICIENT_STOCK",
          message: prod.stock <= 0
            ? `${prod.name} is currently out of stock.`
            : `Only ${prod.stock} unit(s) of ${prod.name} available in stock.`
        };
      }
      subtotal += prod.price * qty;
      resolvedItems.push({ id: prod.id, name: prod.name, category: prod.category, mrp: prod.mrp, price: prod.price, qty });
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

    let couponCode = typeof body.coupon_code === "string" ? body.coupon_code.trim().toUpperCase() : "";
    let couponDiscount = 0;
    let freeSampleName = "";
    if (couponCode) {
      try {
        const cpnRes = await fetch(
          `${supabaseUrl}/rest/v1/clinic_settings?setting_key=eq.shop_coupons&select=setting_value&limit=1`,
          { method: "GET", headers: sbHeaders }
        );
        const cpnRows = cpnRes.ok ? await cpnRes.json().catch(() => []) : [];
        const couponsList = Array.isArray(cpnRows) && Array.isArray(cpnRows[0]?.setting_value?.coupons)
          ? cpnRows[0].setting_value.coupons
          : [];
        const matched = couponsList.find((c) => String(c.code || "").trim().toUpperCase() === couponCode);
        const totalItemCount = resolvedItems.reduce((sum, item) => sum + (Number(item.qty) || 1), 0);
        const evalRes = evaluateCoupon(matched, subtotal, totalItemCount);
        if (!evalRes.valid) {
          return { ok: false, status: 400, error: "COUPON_INVALID", message: evalRes.message || "Invalid coupon code." };
        }
        couponDiscount = evalRes.discount_amount || 0;
        freeSampleName = evalRes.free_sample_name || "";
      } catch (cpnErr) {
        return { ok: false, status: 400, error: "COUPON_CHECK_FAILED", message: "Unable to verify coupon code." };
      }
    }

    const discountedSubtotal = Math.max(0, subtotal - couponDiscount);
    const total = Math.round((discountedSubtotal + deliveryFee) * 100) / 100;
    if (total <= 0) {
      return { ok: false, status: 400, error: "INVALID_ORDER_TOTAL", message: "Computed order total must be > 0." };
    }
    return {
      ok: true,
      usedServerPricing: true,
      amount: total,
      serverCart: {
        resolvedItems,
        subtotal,
        couponCode: couponCode || null,
        couponDiscount,
        freeSampleName: freeSampleName || null,
        deliveryFee,
        distKm,
        cleanPin,
        total
      }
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
    const normSvc = (str) => String(str || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const svcNorm = normSvc(svcName);
    const findCatalogMatch = (catalog) => (
      catalog.find((s) => svcName && String(s.name || "").toLowerCase() === svcName) ||
      catalog.find((s) => {
        const nNorm = normSvc(s.name);
        const catNorm = normSvc(s.category);
        return svcNorm && (
          svcNorm === nNorm ||
          svcNorm === `${catNorm} ${nNorm}`.trim()
        );
      }) ||
      catalog.find((s) => {
        const n = String(s.name || "").toLowerCase();
        const cat = String(s.category || "").toLowerCase();
        if (svcName.includes("deworming")) {
          return cat === "deworming" &&
            (svcName.includes("adult") ? n.includes("adult") : (n.includes("puppy") || n.includes("kitten")));
        }
        if (svcName.includes("boarding")) {
          if (cat !== "boarding") return false;
          if (svcName.includes("cat")) return n.includes("cat");
          return svcName.includes("large") ? n.includes("large") : (n.includes("small") && !n.includes("cat"));
        }
        return svcName && (svcName.includes(n) || n.includes(svcName));
      })
    );

    const OFFICIAL_CATALOG_SERVICES = [
      { category: "Diagnostics", name: "CBC", price: 350 },
      { category: "Diagnostics", name: "LFT", price: 500 },
      { category: "Diagnostics", name: "KFT", price: 500 },
      { category: "Diagnostics", name: "LP", price: 500 },
      { category: "Diagnostics", name: "TOTAL PROFILE", price: 1500 },
      { category: "Diagnostics", name: "ULTRA SONOGRAPHY", price: 1200 },
      { category: "Diagnostics", name: "X-RAY", price: 800 },
      { category: "Diagnostics", name: "VIRAL MARKER PANEL", price: 1200 },
      { category: "Diagnostics", name: "TICK FEVER PANEL", price: 1200 },
      { category: "Deworming", name: "Dog Deworming - Puppy Deworming", price: 149 },
      { category: "Deworming", name: "Dog Deworming - Adult Dog Deworming", price: 199 },
      { category: "Deworming", name: "Cat Deworming - Kitten Deworming", price: 149 },
      { category: "Deworming", name: "Cat Deworming - Adult Cat Deworming", price: 199 },
      { category: "Vaccination", name: "Dog Vaccination - Anti-Rabies (ARV)", price: 499 },
      { category: "Vaccination", name: "Dog Vaccination - 7-in-1 (Dog Essential)", price: 1299 },
      { category: "Vaccination", name: "Dog Vaccination - 9-in-1 (Advanced Dog)", price: 1499 },
      { category: "Vaccination", name: "Dog Vaccination - DHPPI+RL(Combined Vaccine)", price: 1499 },
      { category: "Vaccination", name: "Dog Vaccination - Kennel Cough Vaccine", price: 899 },
      { category: "Vaccination", name: "Cat Vaccination - Anti-Rabies (ARV)", price: 499 },
      { category: "Vaccination", name: "Cat Vaccination - Tricat / FVRCP (Cat)", price: 1199 },
      { category: "Grooming", name: "Small Breed - Zero cut + bathing", price: 2000 },
      { category: "Grooming", name: "Small Breed - Only haircut", price: 1500 },
      { category: "Grooming", name: "Small Breed - Premium cut & Bathing", price: 2500 },
      { category: "Grooming", name: "Small Breed - Puppy haircut (4MM) + Bathing", price: 1500 },
      { category: "Grooming", name: "Small Breed - Summer haircut + Bathing", price: 2000 },
      { category: "Grooming", name: "Small Breed - Teddy Bear haircut + Bathing", price: 2500 },
      { category: "Grooming", name: "Medium Breed - Zero cut + bathing", price: 2200 },
      { category: "Grooming", name: "Medium Breed - Only haircut", price: 1700 },
      { category: "Grooming", name: "Medium Breed - Premium cut & Bathing", price: 2700 },
      { category: "Grooming", name: "Medium Breed - Puppy haircut (4MM) + Bathing", price: 1700 },
      { category: "Grooming", name: "Medium Breed - Summer haircut + Bathing", price: 2200 },
      { category: "Grooming", name: "Medium Breed - Teddy Bear haircut + Bathing", price: 2700 },
      { category: "Grooming", name: "Large Breed - Zero cut + bathing", price: 2300 },
      { category: "Grooming", name: "Large Breed - Only haircut", price: 1800 },
      { category: "Grooming", name: "Large Breed - Premium cut & Bathing", price: 2800 },
      { category: "Grooming", name: "Large Breed - Puppy haircut (4MM) + Bathing", price: 1800 },
      { category: "Grooming", name: "Large Breed - Summer haircut + Bathing", price: 2300 },
      { category: "Grooming", name: "Large Breed - Teddy Bear haircut + Bathing", price: 2800 },
      { category: "Bathing & Drying", name: "Small (>10 kg)", price: 499 },
      { category: "Bathing & Drying", name: "Medium (10-20 kg)", price: 599 },
      { category: "Bathing & Drying", name: "Large (20-40 kg)", price: 699 },
      { category: "Bathing & Drying", name: "Xtra Large (>40 kg)", price: 799 },
      { category: "Premium & Medicated Bathing", name: "Premium Bathing - Small", price: 699 },
      { category: "Premium & Medicated Bathing", name: "Premium Bathing - Medium", price: 799 },
      { category: "Premium & Medicated Bathing", name: "Premium Bathing - Large", price: 899 },
      { category: "Premium & Medicated Bathing", name: "Premium Bathing - Extra Large", price: 999 },
      { category: "Premium & Medicated Bathing", name: "Medicated Bathing - Small", price: 699 },
      { category: "Premium & Medicated Bathing", name: "Medicated Bathing - Medium", price: 799 },
      { category: "Premium & Medicated Bathing", name: "Medicated Bathing - Large", price: 899 },
      { category: "Premium & Medicated Bathing", name: "Medicated Bathing - Extra Large", price: 999 },
      { category: "Spa", name: "Nail cutting & Filling", price: 300 },
      { category: "Spa", name: "Ear Cleaning", price: 200 },
      { category: "Spa", name: "Sanitary Cuts", price: 300 },
      { category: "Spa", name: "Sanitary cut & Face cut", price: 500 },
      { category: "Spa", name: "Anal Gland Expression (Standard)", price: 300 },
      { category: "Boarding", name: "Dog Boarding - Small Breed (Per Day)", price: 599 },
      { category: "Boarding", name: "Dog Boarding - Large Breed (Per Day)", price: 799 },
      { category: "Boarding", name: "Cat Boarding (Per Day)", price: 499 },
      { category: "Vet at Home", name: "Vet at Home Visit", price: 399 }
    ];

    const matched = findCatalogMatch(list) || findCatalogMatch(OFFICIAL_CATALOG_SERVICES);

    if (!matched) {
      return { ok: false, status: 400, error: "SERVICE_NOT_FOUND", message: "Selected service not found in catalog." };
    }
    const unitPrice = Number(matched.price ?? matched.base_price) || 0;
    const matchedCategory = String(matched.category || "").trim();
    const isBoarding = svcName.includes("boarding") || matchedCategory.toLowerCase() === "boarding";
    const serviceCategory = isBoarding ? "Boarding" : (matchedCategory || "Grooming");
    const visitMode = String(body.booking.visitMode || "at_clinic").trim().toLowerCase();
    let homeVisitAddon = 0;
    if (visitMode === "at_home" && (serviceCategory.toLowerCase() === "vaccination" || serviceCategory.toLowerCase() === "deworming")) {
      const homeRow = list.find((s) =>
        String(s.category || "").toLowerCase() === "vet at home" ||
        String(s.name || "").toLowerCase().includes("vet at home")
      ) || OFFICIAL_CATALOG_SERVICES.find((s) => String(s.category || "").toLowerCase() === "vet at home");
      homeVisitAddon = Number(homeRow?.price ?? homeRow?.base_price) || 0;
    }
    const fullPrice = Math.round((unitPrice * (isBoarding ? days : 1) + homeVisitAddon) * 100) / 100;
    let advanceAmount = 100;
    if (paymentMode === "clinic_advance" && visitMode === "at_home" && (serviceCategory.toLowerCase() === "vaccination" || serviceCategory.toLowerCase() === "deworming")) {
      try {
        const advRes = await fetch(
          `${supabaseUrl}/rest/v1/clinic_settings?setting_key=eq.home_visit_advance&select=setting_value&limit=1`,
          { method: "GET", headers: sbHeaders }
        );
        if (advRes.ok) {
          const advRows = await advRes.json().catch(() => []);
          const parsedAdv = Number(advRows?.[0]?.setting_value?.amount);
          if (Number.isFinite(parsedAdv) && parsedAdv >= 0) advanceAmount = parsedAdv;
        }
      } catch (_) {}
    }
    const payable = paymentMode === "clinic_advance" ? (fullPrice > 0 ? Math.min(advanceAmount, fullPrice) : advanceAmount) : fullPrice;

    if (payable <= 0) {
      return { ok: false, status: 400, error: "INVALID_BOOKING_AMOUNT", message: "Computed booking amount must be > 0." };
    }

    const appointmentDate = String(body.booking.appointment_date || "").trim().slice(0, 20);
    const appointmentTime = String(body.booking.appointment_time || "").trim().slice(0, 60);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(appointmentDate)) {
      return { ok: false, status: 400, error: "INVALID_APPOINTMENT_DATE", message: "Valid appointment_date (YYYY-MM-DD) is required." };
    }

    const normSlot = (v) => String(v || "").trim().toUpperCase().replace(/\s+/g, " ");
    if (!isBoarding) {
      if (!appointmentTime) {
        return { ok: false, status: 400, error: "INVALID_APPOINTMENT_SLOT", message: "Appointment time slot is required." };
      }
      const isVaccSlotFormat = serviceCategory.toLowerCase() === "vaccination" ||
        (serviceCategory.toLowerCase() === "deworming" && /-/.test(appointmentTime));
      if (isVaccSlotFormat) {
        let vaccSlots = [
          { slot_time: "10:00-12:00", slot_label: "10:00 AM - 12:00 PM", is_active: true },
          { slot_time: "16:00-18:00", slot_label: "04:00 PM - 06:00 PM", is_active: true }
        ];
        const vaccRes = await fetch(
          `${supabaseUrl}/rest/v1/clinic_settings?setting_key=eq.vaccination_slots&select=setting_value&limit=1`,
          { method: "GET", headers: sbHeaders }
        );
        if (vaccRes.ok) {
          const vaccRows = await vaccRes.json().catch(() => []);
          if (Array.isArray(vaccRows) && Array.isArray(vaccRows[0]?.setting_value) && vaccRows[0].setting_value.length > 0) {
            vaccSlots = vaccRows[0].setting_value.filter((s) => s.is_active !== false);
          }
        }
        const reqNorm = normSlot(appointmentTime);
        const validVaccSlot = vaccSlots.some(
          (s) => normSlot(s.slot_time) === reqNorm || normSlot(s.slot_label) === reqNorm
        );
        if (!validVaccSlot) {
          return { ok: false, status: 400, error: "INVALID_APPOINTMENT_SLOT", message: "Selected vaccination time is not an active vaccination slot." };
        }
      } else {
        const slotsRes = await fetch(
          `${supabaseUrl}/rest/v1/grooming_slots?is_active=eq.true&select=slot_time,slot_label`,
          { method: "GET", headers: sbHeaders }
        );
        if (slotsRes.ok) {
          const slotRows = await slotsRes.json().catch(() => []);
          if (Array.isArray(slotRows) && slotRows.length > 0) {
            const reqNorm = normSlot(appointmentTime);
            const validSlot = slotRows.some(
              (s) => normSlot(s.slot_time) === reqNorm || normSlot(s.slot_label) === reqNorm
            );
            if (!validSlot) {
              return { ok: false, status: 400, error: "INVALID_APPOINTMENT_SLOT", message: "Selected appointment time is not an active clinic slot." };
            }
          }
        }
      }
    } else if (!/^Boarding\s*\(\d{4}-\d{2}-\d{2}\s+to\s+\d{4}-\d{2}-\d{2}\)$/i.test(appointmentTime)) {
      return { ok: false, status: 400, error: "INVALID_BOARDING_DATES", message: "Boarding appointment_time must specify valid From and To dates." };
    }

    // Check clinic slot_blocks for the requested date/category/slot
    try {
      const blocksRes = await fetch(
        `${supabaseUrl}/rest/v1/slot_blocks?block_date=eq.${encodeURIComponent(appointmentDate)}&select=slot_time,service_category,reason`,
        { method: "GET", headers: sbHeaders }
      );
      if (blocksRes.ok) {
        const blocks = await blocksRes.json().catch(() => []);
        if (Array.isArray(blocks) && blocks.length > 0) {
          const reqCat = serviceCategory.toUpperCase();
          const reqTime = normSlot(appointmentTime);
          const blocked = blocks.find((b) => {
            const bCat = String(b.service_category || "ALL").trim().toUpperCase();
            const bTime = normSlot(b.slot_time || "ALL");
            const catMatch = bCat === "ALL" || bCat === reqCat;
            const timeMatch = bTime === "ALL" || (!isBoarding && bTime === reqTime);
            return catMatch && timeMatch;
          });
          if (blocked) {
            return {
              ok: false,
              status: 409,
              error: "SLOT_BLOCKED",
              message: blocked.reason || "Selected date/slot is blocked by the clinic."
            };
          }
        }
      }
    } catch (_) {}

    // Enforce slot uniqueness (non-Boarding) and configurable boarding_capacity cap (Boarding)
    if (isBoarding) {
      let maxBoardingCap = 10;
      try {
        const capCfgRes = await fetch(
          `${supabaseUrl}/rest/v1/clinic_settings?setting_key=eq.boarding_capacity&select=setting_value&limit=1`,
          { method: "GET", headers: sbHeaders }
        );
        if (capCfgRes.ok) {
          const capCfgRows = await capCfgRes.json().catch(() => []);
          const parsedCap = Number(capCfgRows?.[0]?.setting_value?.max_per_day);
          if (Number.isInteger(parsedCap) && parsedCap >= 1) maxBoardingCap = parsedCap;
        }
      } catch (_) {}

      const confirmedBoardingRes = await fetch(
        `${supabaseUrl}/rest/v1/bookings?appointment_date=eq.${encodeURIComponent(appointmentDate)}&service_category=eq.Boarding&status=eq.Confirmed&select=id`,
        { method: "GET", headers: sbHeaders }
      );
      if (confirmedBoardingRes.ok) {
        const confirmedRows = await confirmedBoardingRes.json().catch(() => []);
        if (Array.isArray(confirmedRows) && confirmedRows.length >= maxBoardingCap) {
          return {
            ok: false,
            status: 409,
            error: "BOARDING_CAPACITY_REACHED",
            message: `Boarding capacity (${maxBoardingCap} pets/day) is full for ${appointmentDate}.`
          };
        }
      }
    } else {
      const slotTakenRes = await fetch(
        `${supabaseUrl}/rest/v1/bookings?appointment_date=eq.${encodeURIComponent(appointmentDate)}&appointment_time=eq.${encodeURIComponent(appointmentTime)}&status=eq.Confirmed&service_category=neq.Boarding&select=id&limit=1`,
        { method: "GET", headers: sbHeaders }
      );
      if (slotTakenRes.ok) {
        const takenRows = await slotTakenRes.json().catch(() => []);
        if (Array.isArray(takenRows) && takenRows.length > 0) {
          return {
            ok: false,
            status: 409,
            error: "SLOT_ALREADY_BOOKED",
            message: "This time slot is already booked. Please select another slot."
          };
        }
      }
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
        serviceCategory,
        paymentMode,
        fullPrice,
        payable,
        appointmentDate,
        appointmentTime,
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
  const reqOrigin = new URL(request.url).origin;
  const configuredOrigin =
    typeof env.PUBLIC_SITE_URL === "string" ? env.PUBLIC_SITE_URL.trim().replace(/\/+$/, "") : "";
  const canonicalOrigin =
    configuredOrigin || (reqOrigin.endsWith(".pages.dev") ? "https://alphatails.in" : reqOrigin);

  const normalizeReturnUrl = (rawUrl) => {
    if (!rawUrl) return "";
    try {
      const parsed = new URL(rawUrl);
      const base = parsed.hostname.endsWith(".pages.dev") ? canonicalOrigin : parsed.origin;
      const cleanPath = parsed.pathname.replace(/\.html$/i, "") || "/checkout";
      parsed.searchParams.set("order_id", order_id);
      return `${base}${cleanPath}${parsed.search}`;
    } catch (_) {
      return "";
    }
  };

  const fallbackReturnUrl = `${canonicalOrigin}/checkout?order_id=${encodeURIComponent(
    order_id
  )}&payment_status=completed`;
  const resolvedReturnUrl = normalizeReturnUrl(return_url) || fallbackReturnUrl;
  const notifyUrl = `${canonicalOrigin}/api/payments/webhook`;

  const orderExpiryIso = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  const cfPayload = {
    order_id,
    order_amount,
    order_currency: "INR",
    order_expiry_time: orderExpiryIso,
    customer_details: {
      customer_id: customerId,
      customer_name,
      customer_phone: clean_phone,
      customer_email
    },
    order_meta: {
      return_url: resolvedReturnUrl,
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
          order_expiry_time: cfData.order_expiry_time || orderExpiryIso,
          order_sms_sent: false,
          items: pricing.serverCart.resolvedItems,
          raw_items_snapshot: {
            items: pricing.serverCart.resolvedItems,
            items_subtotal: pricing.serverCart.subtotal,
            coupon_code: pricing.serverCart.couponCode || null,
            coupon_discount: pricing.serverCart.couponDiscount || 0,
            free_sample_name: pricing.serverCart.freeSampleName || null,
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

        let candidateRow = { ...orderRow };
        let sbOrderRes = null;
        let errText = "";

        for (let attempt = 0; attempt < 6; attempt++) {
          sbOrderRes = await fetch(`${supabaseUrl}/rest/v1/shop_orders`, {
            method: "POST",
            headers: {
              apikey: serviceKey,
              Authorization: `Bearer ${serviceKey}`,
              "Content-Type": "application/json",
              Prefer: "return=minimal"
            },
            body: JSON.stringify(candidateRow)
          });
          if (sbOrderRes.ok) break;

          errText = await sbOrderRes.text().catch(() => `HTTP ${sbOrderRes.status}`);
          console.warn(`[CREATE_ORDER/SUPABASE_RETRY_${attempt + 1}]`, errText);

          let mutated = false;
          // Strip unknown/missing column reported by PostgREST (PGRST204) or Postgres (42703)
          const pgrstMatch = errText.match(/Could not find the '([^']+)' column/i);
          const pgColMatch = errText.match(/column "([^"]+)" of relation "shop_orders" does not exist/i);
          const missingCol = pgrstMatch?.[1] || pgColMatch?.[1];
          if (missingCol && Object.prototype.hasOwnProperty.call(candidateRow, missingCol)) {
            delete candidateRow[missingCol];
            mutated = true;
          }
          // Strip user_id if customer_profiles FK (23503) fails
          if ((errText.includes("23503") || errText.toLowerCase().includes("foreign key")) && "user_id" in candidateRow) {
            delete candidateRow.user_id;
            mutated = true;
          }
          // Fallback order_status if check constraint (23514) rejects 'Pending Payment'
          if ((errText.includes("23514") || errText.toLowerCase().includes("check constraint")) && candidateRow.order_status !== "Processing") {
            candidateRow.order_status = "Processing";
            mutated = true;
          }
          if (!mutated) break;
        }

        if (!sbOrderRes || !sbOrderRes.ok) {
          console.error("[CREATE_ORDER/SUPABASE_ERR]", errText);
          return jsonResponse(
            {
              ok: false,
              success: false,
              error: "ORDER_PERSIST_FAILED",
              message: "Unable to record order in database.",
              detail: String(errText || "").slice(0, 180)
            },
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
          service_category: pricing.serverBooking.serviceCategory,
          appointment_date: pricing.serverBooking.appointmentDate || new Date().toISOString().slice(0, 10),
          appointment_time: pricing.serverBooking.appointmentTime || "Pending",
          notes: pricing.serverBooking.notes || "",
          payment_mode: pricing.serverBooking.paymentMode,
          service_price: pricing.serverBooking.fullPrice,
          amount_paid: 0,
          cashfree_order_id: cfData.cf_order_id ? String(cfData.cf_order_id) : null,
          order_expiry_time: cfData.order_expiry_time || orderExpiryIso,
          status: "Pending Payment"
        };

        let sbBkRes = await fetch(`${supabaseUrl}/rest/v1/bookings`, {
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
          let errText = await sbBkRes.text().catch(() => `HTTP ${sbBkRes.status}`);
          console.error("[CREATE_ORDER/BOOKING_SUPABASE_ERR]", errText);

          // Retry without user_id if logged-in auth user has no customer_profiles row yet (FK 23503)
          if (bookingRow.user_id && (errText.includes("23503") || errText.includes("customer_profiles") || errText.includes("user_id"))) {
            const { user_id: _omitUser, ...rowWithoutUser } = bookingRow;
            sbBkRes = await fetch(`${supabaseUrl}/rest/v1/bookings`, {
              method: "POST",
              headers: {
                apikey: serviceKey,
                Authorization: `Bearer ${serviceKey}`,
                "Content-Type": "application/json",
                Prefer: "return=minimal"
              },
              body: JSON.stringify(rowWithoutUser)
            });
            if (!sbBkRes.ok) errText = await sbBkRes.text().catch(() => `HTTP ${sbBkRes.status}`);
          }

          // Retry with core schema columns if additive 20261205000400 columns are missing
          if (!sbBkRes.ok && (errText.includes("PGRST204") || errText.includes("schema cache") || errText.includes("42703"))) {
            const coreRow = {
              booking_ref: bookingRow.booking_ref,
              owner_name: bookingRow.owner_name,
              phone: bookingRow.phone,
              email: bookingRow.email,
              pet_name: bookingRow.pet_name,
              service_type: bookingRow.service_type,
              appointment_date: bookingRow.appointment_date,
              appointment_time: bookingRow.appointment_time,
              notes: bookingRow.notes,
              total_amount: bookingRow.service_price,
              payment_status: "Pending",
              status: bookingRow.status
            };
            sbBkRes = await fetch(`${supabaseUrl}/rest/v1/bookings`, {
              method: "POST",
              headers: {
                apikey: serviceKey,
                Authorization: `Bearer ${serviceKey}`,
                "Content-Type": "application/json",
                Prefer: "return=minimal"
              },
              body: JSON.stringify(coreRow)
            });
            if (!sbBkRes.ok) errText = await sbBkRes.text().catch(() => `HTTP ${sbBkRes.status}`);
          }

          if (!sbBkRes.ok) {
            return jsonResponse(
              {
                ok: false,
                success: false,
                error: "BOOKING_PERSIST_FAILED",
                message: "Unable to record pending booking.",
                detail: String(errText || "").slice(0, 180)
              },
              502
            );
          }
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
