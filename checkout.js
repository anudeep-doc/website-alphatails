/**
 * AlphaTails Mobile Checkout Engine
 * Dedicated, App-like Mobile Checkout Controller
 *
 * Responsibilities:
 * - Load cart from 'alphatails_cart' (redirect to shop.html if empty)
 * - Load dispatch locations from 'alphatails_dispatch_locations' (with 5 store fallback)
 * - Load / detect customer location via navigator.geolocation & assign nearest dispatch store
 * - Compute delivery fee dynamically without exposing per-km rate
 * - Process and record order into Supabase ('shop_orders') & localStorage ('alphatails_orders')
 * - Display post-purchase Order Confirmation screen
 * - Strict CSP compliance: zero inline handlers
 */

// Default Dispatch Locations (5 Hubs across Tirupati Area)
const DEFAULT_DISPATCH_LOCATIONS = [
  {
    id: "branch-1",
    name: "AlphaTails Main Clinic",
    address: "Air Bypass Road, Near New Balaji Colony, Tirupati, Andhra Pradesh 517502",
    lat: 13.6288,
    lon: 79.4192,
    phone: "+91 98765 43210",
    is_active: true
  },
  {
    id: "branch-2",
    name: "AlphaTails Hub 2 Balaji Colony",
    address: "New Balaji Colony Main Rd, Tirupati, Andhra Pradesh 517501",
    lat: 13.6395,
    lon: 79.4260,
    phone: "+91 98765 43211",
    is_active: true
  },
  {
    id: "branch-3",
    name: "AlphaTails Hub 3 Renigunta",
    address: "Renigunta Road, Near Railway Junction, Tirupati, Andhra Pradesh 517520",
    lat: 13.6510,
    lon: 79.5160,
    phone: "+91 98765 43212",
    is_active: true
  },
  {
    id: "branch-4",
    name: "AlphaTails Hub 4 Chandragiri",
    address: "Chandragiri Main Road, Near Fort Gate, Tirupati District 517101",
    lat: 13.5850,
    lon: 79.3170,
    phone: "+91 98765 43213",
    is_active: true
  },
  {
    id: "branch-5",
    name: "AlphaTails Hub 5 Karakambadi",
    address: "Karakambadi Road, Industrial Area, Tirupati, Andhra Pradesh 517507",
    lat: 13.6620,
    lon: 79.4480,
    phone: "+91 98765 43214",
    is_active: true
  }
];

// Delivery fee configuration
const DEFAULT_DELIVERY_CONFIG = {
  ratePerKm: 15,
  baseFee: 40,
  freeThreshold: 0
};

// Tirupati Localities and Coordinates for Address Geocoding
const TIRUPATI_LOCALITIES = [
  { name: "Balaji Colony", aliases: ["balaji colony", "new balaji colony"], lat: 13.6395, lon: 79.4260, pincode: "517501" },
  { name: "Bhavani Nagar", aliases: ["bhavani nagar"], lat: 13.6340, lon: 79.4180, pincode: "517501" },
  { name: "Kapilatheertham", aliases: ["kapilatheertham", "kapila teertham", "kapila"], lat: 13.6515, lon: 79.4210, pincode: "517507" },
  { name: "Alipiri", aliases: ["alipiri", "alipiri footpath", "alipiri gate"], lat: 13.6550, lon: 79.4050, pincode: "517507" },
  { name: "SV University", aliases: ["sv university", "sri venkateswara university", "svu", "sv arts"], lat: 13.6300, lon: 79.4000, pincode: "517502" },
  { name: "Air Bypass Road", aliases: ["air bypass", "air bypass road", "bypass road"], lat: 13.6288, lon: 79.4192, pincode: "517502" },
  { name: "MR Palli", aliases: ["mr palli", "m.r. palli", "mahila university", "spmvv"], lat: 13.6220, lon: 79.4100, pincode: "517502" },
  { name: "Korlagunta", aliases: ["korlagunta", "korlagunta main"], lat: 13.6360, lon: 79.4320, pincode: "517501" },
  { name: "Leela Mahal", aliases: ["leela mahal", "leelamahal"], lat: 13.6380, lon: 79.4210, pincode: "517501" },
  { name: "Tiruchanoor", aliases: ["tiruchanoor", "tiruchanur", "padmavathi"], lat: 13.6120, lon: 79.4480, pincode: "517503" },
  { name: "Renigunta", aliases: ["renigunta", "renigunta road", "renigunta jn"], lat: 13.6510, lon: 79.5160, pincode: "517520" },
  { name: "Chandragiri", aliases: ["chandragiri", "chandragiri fort", "chandragiri road"], lat: 13.5850, lon: 79.3170, pincode: "517101" },
  { name: "Karakambadi", aliases: ["karakambadi", "karakambadi road", "industrial estate"], lat: 13.6620, lon: 79.4480, pincode: "517507" },
  { name: "Settipalli", aliases: ["settipalli", "settipalle"], lat: 13.6450, lon: 79.4850, pincode: "517506" },
  { name: "Tirumala", aliases: ["tirumala", "seven hills"], lat: 13.6833, lon: 79.3500, pincode: "517504" },
  { name: "Tirupati Central", aliases: ["tirupati", "rtc bus stand", "railway station"], lat: 13.6288, lon: 79.4192, pincode: "517501" }
];

const TIRUPATI_PINCODES = {
  "517501": { lat: 13.6395, lon: 79.4260, locality: "Balaji Colony / Central Tirupati" },
  "517502": { lat: 13.6288, lon: 79.4192, locality: "Air Bypass Road / SV University" },
  "517503": { lat: 13.6120, lon: 79.4480, locality: "Tiruchanoor" },
  "517504": { lat: 13.6833, lon: 79.3500, locality: "Tirumala" },
  "517505": { lat: 13.5850, lon: 79.3170, locality: "Chandragiri" },
  "517506": { lat: 13.6450, lon: 79.4850, locality: "Settipalli" },
  "517507": { lat: 13.6620, lon: 79.4480, locality: "Karakambadi / Kapilatheertham" },
  "517520": { lat: 13.6510, lon: 79.5160, locality: "Renigunta" },
  "517101": { lat: 13.5850, lon: 79.3170, locality: "Chandragiri" },
  "517561": { lat: 13.6800, lon: 79.5500, locality: "Srikalahasti Road" }
};

// Geocode Tirupati address or pincode or locality name to coordinates
function geocodeAddressOrPincode(addressStr, pincodeStr) {
  const combined = `${addressStr || ""} ${pincodeStr || ""}`.toLowerCase();
  if (!combined.trim()) return null;

  // 1. Check for specific locality alias match
  for (const loc of TIRUPATI_LOCALITIES) {
    for (const alias of loc.aliases) {
      if (combined.includes(alias)) {
        return {
          lat: loc.lat,
          lon: loc.lon,
          name: loc.name,
          pincode: loc.pincode
        };
      }
    }
  }

  // 2. Check for 6-digit pincode in query or pincodeStr
  const pinMatch = combined.match(/\b(517\d{3})\b/);
  const pin = (pincodeStr && pincodeStr.trim()) || (pinMatch ? pinMatch[1] : null);
  if (pin && TIRUPATI_PINCODES[pin]) {
    const pinData = TIRUPATI_PINCODES[pin];
    return {
      lat: pinData.lat,
      lon: pinData.lon,
      name: pinData.locality,
      pincode: pin
    };
  }

  // 3. Fallback for generic non-empty address in Tirupati
  if (combined.length >= 3) {
    return {
      lat: 13.6288,
      lon: 79.4192,
      name: "Tirupati City",
      pincode: "517501"
    };
  }

  return null;
}

// Checkout State
let cartItems = [];
let itemsSubtotal = 0;
let deliveryFee = null;
let grandTotal = null;
let selectedPaymentMethod = "ONLINE";
let dispatchLocations = [];

let customerLocation = {
  lat: null,
  lon: null,
  distanceKm: null,
  isManual: false,
  assignedStore: null
};

// Utility: HTML Sanitizer
function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// Utility: Haversine distance in km with 1.3x urban road multiplier
const ROAD_DISTANCE_MULTIPLIER = 1.3;
function calculateDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371; // Earth's radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * ROAD_DISTANCE_MULTIPLIER * 10) / 10;
}

// Get Normalized Pincode (removing spaces, e.g. "517 501" -> "517501")
function getNormalizedPincode() {
  const pinInput = document.getElementById("customerPincode");
  if (!pinInput) return "517501";
  const raw = pinInput.value.trim();
  if (!raw) return "517501";
  return raw.replace(/\s+/g, "");
}

// Fetch Delivery Configuration
function getDeliveryConfig() {
  try {
    const saved = localStorage.getItem("alphatails_delivery_settings");
    if (saved) {
      return { ...DEFAULT_DELIVERY_CONFIG, ...JSON.parse(saved) };
    }
  } catch (err) {
    console.warn("Could not read delivery settings:", err);
  }
  return DEFAULT_DELIVERY_CONFIG;
}

async function syncDeliveryConfigFromServer() {
  try {
    const res = await fetch("/api/delivery-config", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok && data.config) {
      const merged = { ...DEFAULT_DELIVERY_CONFIG, ...data.config };
      try { localStorage.setItem("alphatails_delivery_settings", JSON.stringify(merged)); } catch (_) {}
      return merged;
    }
  } catch (_) {}
  return getDeliveryConfig();
}

// Load Dispatch Locations
function loadDispatchLocations() {
  try {
    const saved = localStorage.getItem("alphatails_dispatch_locations");
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        dispatchLocations = parsed;
        return;
      }
    }
  } catch (err) {
    console.warn("Could not read dispatch locations:", err);
  }
  dispatchLocations = DEFAULT_DISPATCH_LOCATIONS;
}

// Find Nearest Store based on GPS coordinates
function findNearestStore(userLat, userLon) {
  const activeStores = dispatchLocations.filter((s) => s.is_active !== false && s.active !== false && s.status !== "inactive");
  const candidateStores = activeStores.length > 0 ? activeStores : dispatchLocations;

  if (candidateStores.length === 0) {
    return DEFAULT_DISPATCH_LOCATIONS[0];
  }

  let nearest = candidateStores[0];
  let minDistance = calculateDistanceKm(userLat, userLon, nearest.lat, nearest.lon);

  for (let i = 1; i < candidateStores.length; i++) {
    const store = candidateStores[i];
    const dist = calculateDistanceKm(userLat, userLon, store.lat, store.lon);
    if (dist < minDistance) {
      minDistance = dist;
      nearest = store;
    }
  }

  return {
    id: nearest.id,
    name: nearest.name,
    address: nearest.address,
    lat: nearest.lat,
    lon: nearest.lon,
    phone: nearest.phone,
    distanceKm: minDistance
  };
}

// Compute Delivery Fee and Details
function computeDelivery() {
  const cfg = getDeliveryConfig();

  // If cart is empty
  if (cartItems.length === 0) {
    return { fee: 0, distanceKm: 0, isCalculated: false, isBeyond517501: false };
  }

  const cleanPin = getNormalizedPincode();
  const isBeyond517501 = cleanPin !== "517501";

  if (isBeyond517501) {
    return {
      fee: 0,
      distanceKm: customerLocation.distanceKm || 0,
      isCalculated: true,
      isFree: false,
      isBeyond517501: true
    };
  }

  // Free delivery threshold check
  if (cfg.freeThreshold > 0 && itemsSubtotal >= cfg.freeThreshold) {
    return {
      fee: 0,
      distanceKm: customerLocation.distanceKm || 0,
      isCalculated: true,
      isFree: true,
      isBeyond517501: false
    };
  }

  // Distance determined
  if (customerLocation.distanceKm !== null && customerLocation.distanceKm !== undefined) {
    const km = Math.max(0.1, customerLocation.distanceKm);
    const calculatedFee = Math.round(km * cfg.ratePerKm);
    const finalFee = Math.max(cfg.baseFee, calculatedFee);
    return {
      fee: finalFee,
      distanceKm: km,
      isCalculated: true,
      isFree: false,
      isBeyond517501: false
    };
  }

  // Distance pending
  return {
    fee: null,
    distanceKm: null,
    isCalculated: false,
    isFree: false,
    isBeyond517501: false
  };
}

// Load Cart Items from LocalStorage
function loadCart() {
  try {
    cartItems = JSON.parse(localStorage.getItem("alphatails_cart") || "[]");
  } catch (err) {
    cartItems = [];
  }

  // If cart is completely empty and no test override, redirect back to shop.html
  const urlParams = new URLSearchParams(window.location.search);
  const isDemo = urlParams.get("demo") === "true";

  if ((!cartItems || cartItems.length === 0) && !isDemo) {
    console.warn("Cart is empty. Redirecting to shop.html...");
    window.location.href = "/shop";
    return false;
  }

  // Demo fallback items if opened with ?demo=true
  if ((!cartItems || cartItems.length === 0) && isDemo) {
    cartItems = [
      {
        id: "prod-1",
        name: "AlphaTails Tactical No-Pull Reflective Dog Harness",
        price: 699,
        qty: 1,
        image: "https://images.unsplash.com/photo-1583511655857-d19b40a7a54e?auto=format&fit=crop&w=600&q=80"
      }
    ];
  }

  // Calculate items subtotal
  itemsSubtotal = cartItems.reduce((sum, item) => {
    const price = Number(item.price) || 0;
    const qty = Number(item.qty) || 1;
    return sum + price * qty;
  }, 0);

  return true;
}

// Load Saved Customer Location
function loadSavedCustomerLocation() {
  try {
    const saved = localStorage.getItem("alphatails_customer_loc");
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed) {
        customerLocation = {
          ...parsed
        };
        if (typeof parsed.lat === "number" && typeof parsed.lon === "number") {
          const nearest = findNearestStore(parsed.lat, parsed.lon);
          customerLocation.assignedStore = nearest;
          customerLocation.distanceKm = nearest.distanceKm;
        } else {
          customerLocation.distanceKm = null;
        }
      }
    }
  } catch (err) {
    console.warn("Could not parse saved customer location:", err);
  }

  // Ensure distanceKm is null only when no coordinates exist
  if (typeof customerLocation.distanceKm !== "number") {
    customerLocation.distanceKm = null;
    if (customerLocation.assignedStore) {
      customerLocation.assignedStore.distanceKm = null;
    }
  }

  // If no store assigned yet, pick default main store
  if (!customerLocation.assignedStore) {
    const defaultStore = dispatchLocations[0] || DEFAULT_DISPATCH_LOCATIONS[0];
    customerLocation.assignedStore = {
      id: defaultStore.id,
      name: defaultStore.name,
      address: defaultStore.address,
      lat: defaultStore.lat,
      lon: defaultStore.lon,
      phone: defaultStore.phone,
      distanceKm: null
    };
  }
}

// Render Order Items
function renderOrderItems() {
  const container = document.getElementById("checkoutItemsContainer");
  const countBadge = document.getElementById("itemsCountBadge");
  if (!container) return;

  const totalQty = cartItems.reduce((sum, i) => sum + (Number(i.qty) || 1), 0);
  if (countBadge) {
    countBadge.textContent = `${totalQty} item${totalQty !== 1 ? "s" : ""}`;
  }

  if (cartItems.length === 0) {
    container.innerHTML = `
      <div class="text-center py-6 text-slate-400 text-sm">
        <p>Your cart is empty.</p>
        <a href="/shop" class="inline-block mt-2 text-teal-700 font-bold underline">Return to Shop</a>
      </div>
    `;
    return;
  }

  container.innerHTML = cartItems
    .map((item) => {
      const safeId = escapeHtml(item.id);
      const safeName = escapeHtml(item.name);
      const safeImage = escapeHtml(
        item.image ||
          "https://images.unsplash.com/photo-1589924691995-400dc9ecc119?auto=format&fit=crop&w=600&q=80"
      );
      const price = Number(item.price) || 0;
      const qty = Number(item.qty) || 1;
      const lineTotal = price * qty;

      return `
      <div class="checkout-item-row" data-item-id="${safeId}">
        <div class="item-thumb-wrapper">
          <img src="${safeImage}" alt="${safeName}" class="item-thumb-img" loading="lazy">
          <span class="item-qty-badge">${qty}</span>
        </div>
        <div class="item-details">
          <h3 class="item-title" title="${safeName}">${safeName}</h3>
          <div class="item-meta">
            <span>Unit: ₹${price}</span>
            <span>&bull;</span>
            <span>Qty: ${qty}</span>
          </div>
        </div>
        <div class="item-total-price">
          ₹${lineTotal}
        </div>
      </div>
    `;
    })
    .join("");
}

// Render Assigned Store Card
function renderAssignedStore() {
  const storeNameEl = document.getElementById("assignedStoreName");
  const storeDistTextEl = document.getElementById("assignedStoreDistanceText");
  const storeAddrEl = document.getElementById("assignedStoreAddress");
  const store = customerLocation.assignedStore || dispatchLocations[0] || DEFAULT_DISPATCH_LOCATIONS[0];

  if (storeNameEl) {
    storeNameEl.textContent = store.name;
  }
  if (storeAddrEl) {
    storeAddrEl.textContent = store.address;
  }
  if (storeDistTextEl) {
    if (customerLocation.distanceKm !== null && customerLocation.distanceKm !== undefined) {
      storeDistTextEl.textContent = `🏥 Dispatching from ${store.name} (${customerLocation.distanceKm} km away)`;
    } else {
      storeDistTextEl.textContent = `Dispatching from ${store.name}`;
    }
  }
}

// Render Bill Breakdown and Bottom Sticky Bar
let appliedCoupon = null;

function renderBillBreakdown() {
  const itemsSubtotalEl = document.getElementById("billItemsSubtotal");
  const deliveryFeeEl = document.getElementById("billDeliveryFee");
  const totalAmountEl = document.getElementById("billTotalAmount");
  const stickyGrandTotalEl = document.getElementById("stickyGrandTotal");
  const placeOrderBtn = document.getElementById("placeOrderBtn");
  const placeOrderBtnText = document.getElementById("placeOrderBtnText");

  if (itemsSubtotalEl) {
    itemsSubtotalEl.textContent = `₹${itemsSubtotal}`;
  }

  const cleanPin = getNormalizedPincode();
  const isBeyond517501 = cleanPin !== "517501";

  // Location not yet detected (initial load state)
  if (customerLocation.distanceKm === null || customerLocation.distanceKm === undefined) {
    deliveryFee = null;
    grandTotal = null;

    if (deliveryFeeEl) {
      deliveryFeeEl.textContent = "Detect location to calculate";
      deliveryFeeEl.className = "bill-amount-val text-slate-400 bg-slate-100 border border-slate-200 rounded px-2 py-0.5 text-xs font-medium";
    }
    if (totalAmountEl) {
      totalAmountEl.textContent = `₹${itemsSubtotal} (Excl. delivery)`;
      totalAmountEl.className = "bill-amount-val text-slate-400 font-medium text-xs";
    }
    if (stickyGrandTotalEl) {
      stickyGrandTotalEl.textContent = "Location Required";
      stickyGrandTotalEl.className = "sticky-price-val text-slate-400 font-semibold text-sm";
    }
    if (placeOrderBtn) {
      placeOrderBtn.disabled = true;
      if (placeOrderBtnText) {
        placeOrderBtnText.textContent = "Detect Location to Place Order";
      } else {
        placeOrderBtn.textContent = "Detect Location to Place Order";
      }
    }
    return;
  }

  const couponDiscount = appliedCoupon ? Math.min(itemsSubtotal, Number(appliedCoupon.discount_amount) || 0) : 0;
  const discountedSubtotal = Math.max(0, itemsSubtotal - couponDiscount);
  const discountRow = document.getElementById("billDiscountRow");
  const discountVal = document.getElementById("billDiscountVal");
  const couponCodeLabel = document.getElementById("billCouponCodeLabel");
  const sampleRow = document.getElementById("billFreeSampleRow");
  const sampleVal = document.getElementById("billFreeSampleVal");

  if (discountRow && discountVal) {
    if (couponDiscount > 0 && appliedCoupon) {
      discountRow.classList.remove("hidden");
      if (couponCodeLabel) couponCodeLabel.textContent = appliedCoupon.code;
      discountVal.textContent = `-₹${couponDiscount}`;
    } else {
      discountRow.classList.add("hidden");
    }
  }
  if (sampleRow && sampleVal) {
    if (appliedCoupon && appliedCoupon.free_sample_name) {
      sampleRow.classList.remove("hidden");
      sampleVal.textContent = `🎁 ${appliedCoupon.free_sample_name}`;
    } else {
      sampleRow.classList.add("hidden");
    }
  }

  // Location has been detected!
  if (isBeyond517501) {
    deliveryFee = 0;
    grandTotal = discountedSubtotal;

    if (deliveryFeeEl) {
      deliveryFeeEl.textContent = "Representative will contact you for delivery charges";
      deliveryFeeEl.className = "bill-amount-val text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 text-xs font-semibold";
    }
    if (totalAmountEl) {
      totalAmountEl.textContent = `₹${discountedSubtotal} (Representative will contact for delivery charges)`;
      totalAmountEl.className = "bill-amount-val text-teal-900 font-extrabold text-xs sm:text-sm";
    }
    if (stickyGrandTotalEl) {
      stickyGrandTotalEl.textContent = `₹${discountedSubtotal}`;
      stickyGrandTotalEl.className = "sticky-price-val text-teal-900 font-bold";
    }
    if (placeOrderBtn) {
      placeOrderBtn.disabled = false;
      if (placeOrderBtnText) {
        placeOrderBtnText.textContent = "Confirm & Place Order";
      } else {
        placeOrderBtn.textContent = "Confirm & Place Order";
      }
    }
  } else {
    // Normal 517501 standard distance-based delivery fee
    const delivery = computeDelivery();
    const fee = delivery.fee !== null ? delivery.fee : Math.max(40, Math.round((customerLocation.distanceKm || 0) * 15));
    deliveryFee = fee;
    grandTotal = discountedSubtotal + fee;

    if (deliveryFeeEl) {
      deliveryFeeEl.textContent = fee === 0 ? "FREE" : `₹${fee}`;
      deliveryFeeEl.className = "bill-amount-val text-teal-800 font-bold";
    }
    if (totalAmountEl) {
      totalAmountEl.textContent = `₹${grandTotal}`;
      totalAmountEl.className = "bill-amount-val text-teal-900 font-extrabold";
    }
    if (stickyGrandTotalEl) {
      stickyGrandTotalEl.textContent = `₹${grandTotal}`;
      stickyGrandTotalEl.className = "sticky-price-val text-teal-900 font-bold";
    }
    if (placeOrderBtn) {
      placeOrderBtn.disabled = false;
      if (placeOrderBtnText) {
        placeOrderBtnText.textContent = "Confirm & Place Order";
      } else {
        placeOrderBtn.textContent = "Confirm & Place Order";
      }
    }
  }
}

// Update GPS Status Box
function updateGpsStatusUI(type, message) {
  const box = document.getElementById("gpsStatusBox");
  const msgEl = document.getElementById("gpsStatusMessage");
  const syncStatus = document.getElementById("locationSyncStatus");

  if (!box || !msgEl) return;

  box.className = "gps-status-indicator";

  if (type === "success") {
    box.classList.add("gps-status-success");
    msgEl.textContent = message || "Location detected and verified successfully!";
    if (syncStatus) {
      syncStatus.textContent = "📍 Location Verified";
      syncStatus.className = "text-xs text-emerald-700 font-bold";
    }
  } else if (type === "error") {
    box.classList.add("gps-status-error");
    msgEl.textContent = message || "Could not access GPS. Please enter coordinates or address below.";
    if (syncStatus) {
      syncStatus.textContent = "Location Required";
      syncStatus.className = "text-xs text-rose-700 font-bold";
    }
  } else {
    box.classList.add("gps-status-pending");
    msgEl.textContent = message || "Please auto-detect GPS location or enter coordinates below to compute distance and fee.";
    if (syncStatus) {
      syncStatus.textContent = "GPS Location Required";
      syncStatus.className = "text-xs text-amber-700 font-semibold";
    }
  }
}

// Detect GPS Location Action
function detectLocation() {
  const btn = document.getElementById("detectLocationBtn");
  const icon = document.getElementById("detectLocationIcon");
  const btnText = document.getElementById("detectLocationBtnText");

  if (!navigator.geolocation) {
    updateGpsStatusUI("error", "Geolocation is not supported by your browser. Please enter coordinates or address below.");
    return;
  }

  if (btn) btn.disabled = true;
  if (icon) icon.className = "fa-solid fa-spinner fa-spin text-base";
  if (btnText) btnText.textContent = "Detecting GPS Location...";

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;

      // Find nearest active store
      const nearest = findNearestStore(lat, lon);

      customerLocation = {
        lat: lat,
        lon: lon,
        distanceKm: nearest.distanceKm,
        isManual: false,
        assignedStore: nearest
      };

      try {
        localStorage.setItem("alphatails_customer_loc", JSON.stringify(customerLocation));
      } catch (e) {}

      // Internally match nearest known locality & auto-fill address/pincode if empty
      let nearestLocality = null;
      let minLocDist = Infinity;
      for (const loc of TIRUPATI_LOCALITIES) {
        const d = calculateDistanceKm(lat, lon, loc.lat, loc.lon);
        if (d < minLocDist) {
          minLocDist = d;
          nearestLocality = loc;
        }
      }
      const addrInput = document.getElementById("customerAddress");
      const pinInput = document.getElementById("customerPincode");
      if (nearestLocality && minLocDist <= 15) {
        if (addrInput && !addrInput.value.trim()) addrInput.value = `${nearestLocality.name}, Tirupati`;
        if (pinInput && !pinInput.value.trim()) pinInput.value = nearestLocality.pincode;
      }

      renderAssignedStore();
      renderBillBreakdown();
      updateGpsStatusUI("success", `Location detected: Nearest branch is ${nearest.name} (${nearest.distanceKm} km away)`);

      if (btn) btn.disabled = false;
      if (icon) icon.className = "fa-solid fa-crosshairs text-base";
      if (btnText) btnText.textContent = "📍 Auto-Detect My Location (GPS)";
    },
    (err) => {
      console.warn("Geolocation error:", err);
      updateGpsStatusUI("error", "GPS permission denied or unavailable. Please enter your delivery address and pincode below.");

      if (btn) btn.disabled = false;
      if (icon) icon.className = "fa-solid fa-crosshairs text-base";
      if (btnText) btnText.textContent = "📍 Auto-Detect My Location (GPS)";
    },
    {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 0
    }
  );
}

// Apply Direct Latitude & Longitude Coordinates
function applyDirectCoordinates() {
  const latInput = document.getElementById("coordLatitude");
  const lonInput = document.getElementById("coordLongitude");
  if (!latInput || !lonInput) return;

  const lat = parseFloat(latInput.value);
  const lon = parseFloat(lonInput.value);

  if (isNaN(lat) || isNaN(lon)) {
    showAlert("Please enter valid latitude and longitude numbers.");
    return;
  }

  const nearest = findNearestStore(lat, lon);
  customerLocation = {
    lat: lat,
    lon: lon,
    distanceKm: nearest.distanceKm,
    isManual: true,
    assignedStore: nearest
  };

  try {
    localStorage.setItem("alphatails_customer_loc", JSON.stringify(customerLocation));
  } catch (e) {}

  renderAssignedStore();
  renderBillBreakdown();
  updateGpsStatusUI("success", `GPS verified: Nearest branch is ${nearest.name} (${nearest.distanceKm} km away)`);
}

// Geocode and Apply Customer Address / Pincode on Checkout Page
function applyCheckoutAddressOrLocality(source) {
  const addressInput = document.getElementById("customerAddress");
  const pincodeInput = document.getElementById("customerPincode");

  const address = addressInput ? addressInput.value.trim() : "";
  const pincode = pincodeInput ? pincodeInput.value.trim() : "";

  if (!address && !pincode) {
    return;
  }

  // Update real-time bill breakdown for pincode
  renderBillBreakdown();

  // If GPS is already active and distance is computed, don't overwrite precise coordinates
  if (customerLocation.lat && typeof customerLocation.distanceKm === "number" && !customerLocation.isManual) {
    return;
  }

  const geo = geocodeAddressOrPincode(address, pincode);
  if (!geo) {
    // Allow valid 6-digit pincodes outside local Tirupati map to proceed (representative contacts for delivery fee)
    const cleanPin = pincode.replace(/\D/g, "");
    if (cleanPin.length >= 6) {
      const defaultStore = dispatchLocations[0] || DEFAULT_DISPATCH_LOCATIONS[0];
      customerLocation = {
        lat: defaultStore.lat,
        lon: defaultStore.lon,
        distanceKm: 0,
        isManual: false,
        address: address || `Pincode ${cleanPin}`,
        locality: `Pincode ${cleanPin}`,
        assignedStore: { ...defaultStore, distanceKm: 0 }
      };
      renderAssignedStore();
      renderBillBreakdown();
      updateGpsStatusUI("info", "Pincode saved. Our representative will confirm delivery charges if applicable.");
    }
    return;
  }

  const nearest = findNearestStore(geo.lat, geo.lon);

  customerLocation = {
    lat: geo.lat,
    lon: geo.lon,
    distanceKm: nearest.distanceKm,
    isManual: false,
    address: address || geo.name,
    locality: geo.name,
    assignedStore: nearest
  };

  try {
    localStorage.setItem("alphatails_customer_loc", JSON.stringify(customerLocation));
  } catch (e) {}

  const latInput = document.getElementById("coordLatitude");
  const lonInput = document.getElementById("coordLongitude");
  if (latInput && !latInput.value) latInput.value = geo.lat.toFixed(4);
  if (lonInput && !lonInput.value) lonInput.value = geo.lon.toFixed(4);

  renderAssignedStore();
  renderBillBreakdown();
  updateGpsStatusUI("success", `Address verified: Nearest branch is ${nearest.name} (${nearest.distanceKm} km away)`);
}

// Reveal manual distance inputs (legacy fallback)
function revealManualDistance() {
  const group = document.getElementById("manualDistanceInputGroup");
  if (group) {
    group.classList.remove("hidden");
  }
}

// Apply Manual Distance (legacy fallback)
function applyManualDistance() {
  const input = document.getElementById("manualKmInput");
  if (!input) return;

  const val = parseFloat(input.value);
  if (isNaN(val) || val <= 0) {
    showAlert("Please enter a valid positive distance in km.", "error");
    return;
  }

  // When manually entered, use default or nearest store
  const defaultStore = dispatchLocations[0] || DEFAULT_DISPATCH_LOCATIONS[0];
  const roundedKm = Math.round(val * 10) / 10;

  customerLocation = {
    lat: defaultStore.lat,
    lon: defaultStore.lon,
    distanceKm: roundedKm,
    isManual: true,
    assignedStore: {
      ...defaultStore,
      distanceKm: roundedKm
    }
  };

  try {
    localStorage.setItem("alphatails_customer_loc", JSON.stringify(customerLocation));
  } catch (e) {}

  renderAssignedStore();
  renderBillBreakdown();
  updateGpsStatusUI("success", `Distance set manually to ${roundedKm} km`);
  showAlert(`Distance set to ${roundedKm} km. Delivery fee updated!`, "success");
}

// Alert banner
function showAlert(message, type = "error") {
  const box = document.getElementById("checkoutAlertBox");
  if (!box) return;

  box.classList.remove("hidden", "bg-rose-50", "text-rose-800", "border-rose-200", "bg-emerald-50", "text-emerald-800", "border-emerald-200");

  if (type === "success") {
    box.classList.add("bg-emerald-50", "text-emerald-800", "border", "border-emerald-200");
  } else {
    box.classList.add("bg-rose-50", "text-rose-800", "border", "border-rose-200");
  }

  box.textContent = message;
  box.scrollIntoView({ behavior: "smooth", block: "center" });

  setTimeout(() => {
    box.classList.add("hidden");
  }, 6000);
}

// Select Payment Option
function setupPaymentOptionListeners() {
  const codCard = document.getElementById("payOptionCOD");
  const upiCard = document.getElementById("payOptionUPI");
  const onlineCard = document.getElementById("payOptionONLINE");

  const cards = [
    { el: codCard, method: "COD" },
    { el: upiCard, method: "UPI" },
    { el: onlineCard, method: "ONLINE" }
  ];

  cards.forEach(({ el, method }) => {
    if (el) {
      el.addEventListener("click", () => {
        selectedPaymentMethod = method;
        cards.forEach((c) => {
          if (c.el) {
            if (c.method === method) {
              c.el.classList.add("active");
            } else {
              c.el.classList.remove("active");
            }
          }
        });
      });
    }
  });
}

// Pre-fill user profile details if signed in
async function prefillUserProfile() {
  try {
    const sb = typeof getSupabase === "function" ? getSupabase() : window.supabaseClient;
    if (!sb) return;

    const {
      data: { session }
    } = await sb.auth.getSession();
    if (!session || !session.user) return;

    const user = session.user;
    const nameInput = document.getElementById("customerFullName");
    const phoneInput = document.getElementById("customerPhone");
    const addressInput = document.getElementById("customerAddress");

    const toLocal10 = (v) => typeof window.toLocal10Phone === "function"
      ? window.toLocal10Phone(v)
      : String(v || "").replace(/\D/g, "").slice(-10);

    if (nameInput && !nameInput.value) {
      nameInput.value = user.user_metadata?.full_name || user.user_metadata?.name || "";
    }
    if (phoneInput && !phoneInput.value) {
      phoneInput.value = toLocal10(user.user_metadata?.phone || user.phone);
    }

    // Try fetching customer profile
    const { data: profile } = await sb
      .from("customer_profiles")
      .select("full_name, phone, address, city, pincode")
      .eq("id", user.id)
      .maybeSingle();

    if (profile) {
      if (nameInput && profile.full_name) nameInput.value = profile.full_name;
      if (phoneInput && profile.phone) {
        const cleanProfPhone = toLocal10(profile.phone);
        if (cleanProfPhone) phoneInput.value = cleanProfPhone;
      }
      if (addressInput && profile.address) addressInput.value = profile.address;
      const cityInput = document.getElementById("customerCity");
      if (cityInput && profile.city) cityInput.value = profile.city;
      const pinInput = document.getElementById("customerPincode");
      if (pinInput && profile.pincode) pinInput.value = profile.pincode;
    }
  } catch (err) {
    console.warn("Notice: could not prefill user profile:", err);
  }
}

function saveCheckoutDraft(fields) {
  try {
    localStorage.setItem("alphatails_checkout_draft", JSON.stringify(fields));
  } catch (_) {}
}

function restoreCheckoutDraft() {
  try {
    const raw = localStorage.getItem("alphatails_checkout_draft");
    if (!raw) return;
    const draft = JSON.parse(raw);
    const toLocal10 = (v) => typeof window.toLocal10Phone === "function"
      ? window.toLocal10Phone(v)
      : String(v || "").replace(/\D/g, "").slice(-10);
    const map = {
      customerFullName: draft.name,
      customerPhone: draft.phone ? toLocal10(draft.phone) : "",
      customerAddress: draft.address,
      customerCity: draft.city,
      customerPincode: draft.pincode
    };
    Object.entries(map).forEach(([id, val]) => {
      const el = document.getElementById(id);
      if (el && val && !el.value) el.value = val;
    });
  } catch (_) {}
}

// Submit & Place Order
async function handlePlaceOrder() {
  const nameInput = document.getElementById("customerFullName");
  const phoneInput = document.getElementById("customerPhone");
  const addressInput = document.getElementById("customerAddress");
  const cityInput = document.getElementById("customerCity");
  const pincodeInput = document.getElementById("customerPincode");
  const placeOrderBtn = document.getElementById("placeOrderBtn");
  const placeOrderBtnText = document.getElementById("placeOrderBtnText");

  const name = nameInput ? nameInput.value.trim() : "";
  const phone = phoneInput ? phoneInput.value.trim() : "";
  const address = addressInput ? addressInput.value.trim() : "";
  const city = cityInput ? cityInput.value.trim() : "Tirupati";
  const pincode = pincodeInput ? pincodeInput.value.trim() : "";

  // Validation
  if (!name) {
    showAlert("Please enter your full name.");
    if (nameInput) nameInput.focus();
    return;
  }
  if (!phone || phone.replace(/\D/g, "").length < 10) {
    showAlert("Please enter a valid 10-digit mobile phone number.");
    if (phoneInput) phoneInput.focus();
    return;
  }
  if (!address) {
    showAlert("Please enter your complete delivery address.");
    if (addressInput) addressInput.focus();
    return;
  }
  if (!city) {
    showAlert("Please specify your delivery city.");
    if (cityInput) cityInput.focus();
    return;
  }
  if (!pincode || pincode.replace(/\D/g, "").length < 6) {
    showAlert("Please enter a valid 6-digit postal pincode.");
    if (pincodeInput) pincodeInput.focus();
    return;
  }

  saveCheckoutDraft({ name, phone, address, city, pincode, paymentMethod: selectedPaymentMethod });

  if (typeof requireCustomerLogin === "function") {
    const loggedInUser = await requireCustomerLogin();
    if (!loggedInUser) return;
  }

  // Pincode normalization and Beyond 517501 detection
  const cleanPin = (pincode || "").replace(/\s+/g, "");
  const isBeyond517501 = cleanPin !== "517501";

  // Verify delivery calculation or location coordinates
  if (customerLocation.distanceKm === null && !customerLocation.lat) {
    // Attempt fallback geocoding from address/pincode if user didn't hit GPS
    const geoFallback = geocodeAddressOrPincode(address, pincode) || { lat: 13.6288, lon: 79.4192, name: "Tirupati City" };
    const nearest = findNearestStore(geoFallback.lat, geoFallback.lon);
    customerLocation = {
      lat: geoFallback.lat,
      lon: geoFallback.lon,
      distanceKm: nearest.distanceKm,
      isManual: true,
      assignedStore: nearest
    };
  }

  // Prepare UI state
  if (placeOrderBtn) {
    placeOrderBtn.disabled = true;
    if (placeOrderBtnText) placeOrderBtnText.textContent = "Placing Order...";
  }

  let orderRef = "ORD-" + Math.floor(100000 + Math.random() * 900000);
  const assignedStore = customerLocation.assignedStore || findNearestStore(customerLocation.lat || 13.6288, customerLocation.lon || 79.4192);
  const distKm = customerLocation.distanceKm !== null ? customerLocation.distanceKm : (assignedStore.distanceKm || 0);

  const delivery = computeDelivery();
  const deliveryFeeVal = isBeyond517501 ? 0 : (delivery.fee !== null ? delivery.fee : Math.max(40, Math.round(distKm * 15)));
  const couponDiscountVal = appliedCoupon ? Math.min(itemsSubtotal, Number(appliedCoupon.discount_amount) || 0) : 0;
  const discountedSub = Math.max(0, itemsSubtotal - couponDiscountVal);
  const finalGrandTotal = isBeyond517501 ? discountedSub : (discountedSub + deliveryFeeVal);
  const deliveryNotes = isBeyond517501 ? "Pincode beyond 517501 - representative will contact for delivery charges" : null;

  if (typeof window.recordDpdpConsent === "function") {
    const mktOptIn = Boolean(document.getElementById("checkoutMarketingOptIn")?.checked);
    void window.recordDpdpConsent({
      consents: [
        { purpose: "order_fulfillment", consented: true },
        { purpose: "marketing_whatsapp", consented: mktOptIn }
      ],
      sourcePage: "/checkout",
      subjectPhone: phone
    });
  }

  // 1. ONLINE PAYMENT HANDLING (Cashfree Payment Gateway)
  let cashfreeMetadata = null;
  let isPaymentVerified = false;

  if (selectedPaymentMethod === "ONLINE") {
    if (placeOrderBtnText) placeOrderBtnText.textContent = "Connecting to Cashfree...";
    try {
      const createHeaders = { "Content-Type": "application/json" };
      const sbClient = typeof getSupabase === "function" ? getSupabase() : window.supabaseClient;
      if (sbClient?.auth) {
        const { data: sessData } = await sbClient.auth.getSession().catch(() => ({ data: null }));
        if (sessData?.session?.access_token) {
          createHeaders["Authorization"] = `Bearer ${sessData.session.access_token}`;
        }
      }
      const orderCreateRes = await fetch("/api/payments/create-order", {
        method: "POST",
        headers: createHeaders,
        body: JSON.stringify({
          order_id: orderRef,
          order_amount: finalGrandTotal,
          coupon_code: appliedCoupon ? appliedCoupon.code : undefined,
          items: cartItems.map(i => ({ id: i.id, qty: i.qty || 1 })),
          distanceKm: customerLocation?.distanceKm || 0,
          pincode: getNormalizedPincode(),
          delivery_address: address,
          city,
          dispatch_store: assignedStore?.name || "AlphaTails Main Clinic",
          dispatch_store_id: assignedStore?.id || "hub-1",
          lat: customerLocation.lat,
          lon: customerLocation.lon,
          customer_name: name,
          customer_phone: phone,
          customer_email: "orders@alphatails.in",
          order_note: `AlphaTails Pet Order ${orderRef}`
        })
      });

      const rawCreateText = await orderCreateRes.text();
      let orderCreateData = {};
      try {
        orderCreateData = JSON.parse(rawCreateText);
      } catch (_) {
        throw new Error(`Payment gateway returned invalid response (HTTP ${orderCreateRes.status}).`);
      }
      if (!orderCreateRes.ok || !orderCreateData.success || !orderCreateData.payment_session_id) {
        showAlert(orderCreateData.message || "Failed to initialize Cashfree payment. Please try again.");
        if (placeOrderBtn) placeOrderBtn.disabled = false;
        if (placeOrderBtnText) placeOrderBtnText.textContent = "Confirm & Place Order";
        return;
      }
      if (orderCreateData.order_id) orderRef = orderCreateData.order_id;

      cashfreeMetadata = orderCreateData;

      // If live Cashfree SDK is present and not running purely in simulated mock mode
      if (!orderCreateData.is_mock && typeof window.Cashfree === "function") {
        if (orderCreateData.env === "production" && window.location.hostname.endsWith(".pages.dev")) {
          const prodUrl = `https://alphatails.in${window.location.pathname}${window.location.search}`;
          showAlert(`Live payments only work on https://alphatails.in (preview domains like ${window.location.hostname} are blocked by Cashfree). Opening production site...`);
          setTimeout(() => { window.location.href = prodUrl; }, 1200);
          return;
        }
        if (placeOrderBtnText) placeOrderBtnText.textContent = "Awaiting Cashfree Payment...";
        const cashfree = window.Cashfree({
          mode: orderCreateData.env === "production" ? "production" : "sandbox"
        });

        const checkoutResult = await cashfree.checkout({
          paymentSessionId: orderCreateData.payment_session_id,
          redirectTarget: "_modal"
        });

        if (checkoutResult && checkoutResult.error) {
          showAlert(`Payment cancelled or incomplete: ${checkoutResult.error.message || "User exited"}`);
          if (placeOrderBtn) placeOrderBtn.disabled = false;
          if (placeOrderBtnText) placeOrderBtnText.textContent = "Confirm & Place Order";
          return;
        }
      }

      // Verify payment status with server
      if (placeOrderBtnText) placeOrderBtnText.textContent = "Verifying Payment...";
      const verifyRes = await fetch("/api/payments/verify-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: orderRef,
          cf_payment_id: orderCreateData.cf_order_id ? String(orderCreateData.cf_order_id) : undefined,
          simulate: orderCreateData.env === "sandbox"
        })
      });

      const rawVerifyText = await verifyRes.text();
      let verifyData = {};
      try {
        verifyData = JSON.parse(rawVerifyText);
      } catch (_) {
        throw new Error(`Payment verification returned invalid response (HTTP ${verifyRes.status}).`);
      }
      if (verifyData.success && (verifyData.is_paid || verifyData.payment_status === "Paid")) {
        isPaymentVerified = true;
      } else {
        showAlert("Payment verification did not complete. Please retry or contact support.");
        if (placeOrderBtn) placeOrderBtn.disabled = false;
        if (placeOrderBtnText) placeOrderBtnText.textContent = "Confirm & Place Order";
        return;
      }
    } catch (paymentErr) {
      console.error("[CASHFREE_CHECKOUT_ERROR]", paymentErr);
      showAlert(paymentErr?.message ? `Payment error: ${paymentErr.message}` : "Payment network error. Please try again.");
      if (placeOrderBtn) placeOrderBtn.disabled = false;
      if (placeOrderBtnText) placeOrderBtnText.textContent = "Confirm & Place Order";
      return;
    }
  }

  let currentUserId = null;
  try {
    const sb = typeof getSupabase === "function" ? getSupabase() : window.supabaseClient;
    if (sb) {
      const {
        data: { session }
      } = await sb.auth.getSession();
      if (session && session.user) {
        currentUserId = session.user.id;
      }
    }
  } catch (e) {}

  const orderPaymentStatus = (selectedPaymentMethod === "ONLINE" && isPaymentVerified) ? "Paid" : "Pending";

  const orderPayload = {
    order_ref: orderRef,
    customer_name: name,
    phone: phone,
    delivery_address: address,
    shipping_address: address,
    city: city,
    pincode: pincode,
    lat: customerLocation.lat,
    lon: customerLocation.lon,
    latitude: customerLocation.lat,
    longitude: customerLocation.lon,
    items: cartItems,
    raw_items_snapshot: {
      items: cartItems,
      items_subtotal: itemsSubtotal,
      delivery_distance_km: distKm,
      delivery_fee: deliveryFeeVal,
      delivery_notes: deliveryNotes,
      dispatch_store: assignedStore.name,
      lat: customerLocation.lat,
      lon: customerLocation.lon,
      cashfree_order_id: cashfreeMetadata ? cashfreeMetadata.cf_order_id : null,
      payment_session_id: cashfreeMetadata ? cashfreeMetadata.payment_session_id : null,
      payment_gateway: selectedPaymentMethod === "ONLINE" ? "Cashfree" : null
    },
    items_subtotal: itemsSubtotal,
    delivery_distance_km: distKm,
    delivery_fee: deliveryFeeVal,
    delivery_notes: deliveryNotes,
    total_amount: finalGrandTotal,
    dispatch_store: assignedStore.name,
    payment_method: selectedPaymentMethod,
    payment_status: orderPaymentStatus,
    order_status: "Processing",
    created_at: new Date().toISOString()
  };

  const dbPayload = {
    order_ref: orderRef,
    customer_name: name,
    phone: phone,
    delivery_address: address,
    shipping_address: address,
    city: city,
    pincode: pincode,
    total_amount: finalGrandTotal,
    payment_method: selectedPaymentMethod,
    payment_status: orderPaymentStatus,
    order_status: "Processing",
    items: cartItems,
    raw_items_snapshot: {
      items: cartItems,
      items_subtotal: itemsSubtotal,
      delivery_distance_km: distKm,
      delivery_fee: deliveryFeeVal,
      delivery_notes: deliveryNotes,
      dispatch_store: assignedStore.name,
      lat: customerLocation.lat,
      lon: customerLocation.lon,
      cashfree_order_id: cashfreeMetadata ? cashfreeMetadata.cf_order_id : null,
      payment_session_id: cashfreeMetadata ? cashfreeMetadata.payment_session_id : null,
      payment_gateway: selectedPaymentMethod === "ONLINE" ? "Cashfree" : null
    }
  };
  if (currentUserId) {
    dbPayload.user_id = currentUserId;
  }

  // 1. shop_orders is created server-side by /api/payments/create-order and updated by verify-order/webhook.
  // 2. Backup to LocalStorage ('alphatails_orders')
  try {
    const localOrders = JSON.parse(localStorage.getItem("alphatails_orders") || "[]");
    localOrders.unshift(orderPayload);
    localStorage.setItem("alphatails_orders", JSON.stringify(localOrders));
  } catch (e) {
    console.warn("Error saving to local storage orders:", e);
  }

  // 2.5. Dispatch Order Placed SMS Notification for COD orders (non-blocking)
  if (selectedPaymentMethod === "COD") {
    try {
      const smsHeaders = { "Content-Type": "application/json" };
      if (typeof supabaseClient !== "undefined" && supabaseClient?.auth) {
        const { data } = await supabaseClient.auth.getSession().catch(() => ({ data: null }));
        if (data?.session?.access_token) {
          smsHeaders["Authorization"] = `Bearer ${data.session.access_token}`;
        }
      }
      const smsRes = await fetch("/api/send-order-sms", {
        method: "POST",
        headers: smsHeaders,
        body: JSON.stringify({
          orderId: orderRef,
          customerName: name,
          phone: phone,
          totalAmount: finalGrandTotal,
          items: cartItems,
          orderTime: orderPayload.created_at,
          paymentMethod: "COD"
        })
      });
      const smsData = await smsRes.json().catch(() => ({}));
      if (smsData && smsData.skipped && smsData.reason === "TWILIO_NOT_CONFIGURED") {
        console.info("[ORDER_SMS] Skipped: Twilio not configured on server.");
      } else if (!smsRes.ok || !smsData.ok) {
        console.warn("[ORDER_SMS] Non-blocking SMS dispatch notice:", {
          httpStatus: smsRes.status,
          twilioStatus: smsData.twilioStatus,
          twilioCode: smsData.twilioCode,
          message: smsData.message || smsData.error
        });
      }
    } catch (smsErr) {
      console.warn("[ORDER_SMS] Non-blocking network notice:", smsErr.message || smsErr);
    }
  }

  // 3. Clear cart
  try {
    localStorage.setItem("alphatails_cart", "[]");
    localStorage.setItem("alphatails_cart_count", "0");
  } catch (e) {}

  // 4. Show Order Confirmation Screen
  showOrderConfirmationScreen(orderPayload);
}

// Render Order Confirmation Overlay
function showOrderConfirmationScreen(order) {
  const overlay = document.getElementById("confirmationOverlay");
  const refEl = document.getElementById("confirmOrderRef");
  const branchEl = document.getElementById("confirmDispatchBranch");
  const addressEl = document.getElementById("confirmDeliveryAddress");
  const paymentEl = document.getElementById("confirmPaymentMethod");
  const deliveryChargeVal = document.getElementById("confirmDeliveryChargeVal");
  const totalEl = document.getElementById("confirmTotalPaid");
  const beyondNotice = document.getElementById("confirmBeyondNotice");
  const subheading = document.getElementById("confirmationSubheading");

  if (refEl) refEl.textContent = order.order_ref;
  if (branchEl) branchEl.textContent = order.dispatch_store || "AlphaTails Main Clinic";
  if (addressEl) addressEl.textContent = `${order.delivery_address}, ${order.city} - ${order.pincode}`;
  if (paymentEl) {
    if (order.payment_method === "ONLINE") {
      paymentEl.textContent = "Paid Online (Cashfree PG)";
    } else if (order.payment_method === "UPI") {
      paymentEl.textContent = "UPI / QR on Delivery";
    } else {
      paymentEl.textContent = "Cash on Delivery (COD)";
    }
  }

  const cleanPin = (order.pincode || "").replace(/\s+/g, "");
  const isBeyond517501 = cleanPin !== "517501" || (order.delivery_notes && order.delivery_notes.includes("beyond 517501"));

  if (isBeyond517501) {
    if (beyondNotice) {
      beyondNotice.classList.remove("hidden");
      beyondNotice.textContent = "Order is placed. For delivery charges, our representative will contact you.";
    }
    if (subheading) {
      subheading.textContent = "Order is placed. For delivery charges, our representative will contact you.";
    }
    if (deliveryChargeVal) {
      deliveryChargeVal.textContent = "Representative will contact you";
      deliveryChargeVal.className = "font-bold text-amber-800 text-xs sm:text-sm";
    }
    if (totalEl) {
      totalEl.textContent = `₹${order.total_amount}`;
    }
  } else {
    if (beyondNotice) {
      beyondNotice.classList.add("hidden");
    }
    if (subheading) {
      subheading.textContent = "Thank you for shopping with AlphaTails Pet Care.";
    }
    if (deliveryChargeVal) {
      deliveryChargeVal.textContent = order.delivery_fee === 0 ? "FREE" : `₹${order.delivery_fee}`;
      deliveryChargeVal.className = "font-bold text-teal-800";
    }
    if (totalEl) {
      totalEl.textContent = `₹${order.total_amount}`;
    }
  }

  if (overlay) {
    overlay.classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // 4-second countdown & auto-redirect to index.html
  let seconds = 4;
  const countdownEl = document.getElementById("confCountdown");
  if (countdownEl) {
    countdownEl.textContent = String(seconds);
  }

  const timer = setInterval(() => {
    seconds -= 1;
    if (countdownEl) {
      countdownEl.textContent = String(Math.max(0, seconds));
    }
    if (seconds <= 0) {
      clearInterval(timer);
      window.location.href = "/";
    }
  }, 1000);

  const returnBtn = document.getElementById("returnHomepageBtn");
  if (returnBtn) {
    returnBtn.addEventListener("click", () => {
      clearInterval(timer);
    });
  }
}

// Setup Event Listeners
function setupEventListeners() {
  const detectBtn = document.getElementById("detectLocationBtn");
  if (detectBtn) {
    detectBtn.addEventListener("click", detectLocation);
  }

  const applyCoordBtn = document.getElementById("applyCoordinatesBtn");
  if (applyCoordBtn) {
    applyCoordBtn.addEventListener("click", applyDirectCoordinates);
  }

  const latInput = document.getElementById("coordLatitude");
  const lonInput = document.getElementById("coordLongitude");
  if (latInput) {
    latInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") applyDirectCoordinates();
    });
  }
  if (lonInput) {
    lonInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") applyDirectCoordinates();
    });
  }

  const addressInput = document.getElementById("customerAddress");
  if (addressInput) {
    let addrDebounce;
    addressInput.addEventListener("input", () => {
      clearTimeout(addrDebounce);
      addrDebounce = setTimeout(() => applyCheckoutAddressOrLocality("address_input"), 200);
    });
    addressInput.addEventListener("change", () => applyCheckoutAddressOrLocality("address_change"));
  }

  const pincodeInput = document.getElementById("customerPincode");
  if (pincodeInput) {
    let pinDebounce;
    pincodeInput.addEventListener("input", () => {
      clearTimeout(pinDebounce);
      pinDebounce = setTimeout(() => applyCheckoutAddressOrLocality("pin_input"), 100);
    });
    pincodeInput.addEventListener("change", () => applyCheckoutAddressOrLocality("pin_change"));
  }

  const toggleManualBtn = document.getElementById("toggleManualDistanceBtn");
  if (toggleManualBtn) {
    toggleManualBtn.addEventListener("click", () => {
      const group = document.getElementById("manualDistanceInputGroup");
      if (group) group.classList.toggle("hidden");
    });
  }

  const applyManualBtn = document.getElementById("applyManualKmBtn");
  if (applyManualBtn) {
    applyManualBtn.addEventListener("click", applyManualDistance);
  }

  const placeOrderBtn = document.getElementById("placeOrderBtn");
  if (placeOrderBtn) {
    placeOrderBtn.addEventListener("click", handlePlaceOrder);
  }

  const applyCouponBtn = document.getElementById("applyCouponBtn");
  const removeCouponBtn = document.getElementById("removeCouponBtn");
  const toggleCouponsBtn = document.getElementById("toggleCouponsBtn");
  const couponInput = document.getElementById("checkoutCouponInput");
  const availableCouponsList = document.getElementById("availableCouponsList");
  if (applyCouponBtn) applyCouponBtn.addEventListener("click", applyCheckoutCoupon);
  if (removeCouponBtn) removeCouponBtn.addEventListener("click", removeCheckoutCoupon);
  if (toggleCouponsBtn && availableCouponsList) {
    toggleCouponsBtn.addEventListener("click", () => {
      const isHidden = availableCouponsList.classList.toggle("hidden");
      toggleCouponsBtn.textContent = isHidden ? "Show Coupons" : "Hide Coupons";
    });
  }
  if (couponInput && availableCouponsList) {
    couponInput.addEventListener("focus", () => {
      if (availableCouponsList.children.length > 0) {
        availableCouponsList.classList.remove("hidden");
        if (toggleCouponsBtn) toggleCouponsBtn.textContent = "Hide Coupons";
      }
    });
  }
  loadCheckoutAvailableCoupons();

  setupPaymentOptionListeners();
}

async function loadCheckoutAvailableCoupons() {
  const listEl = document.getElementById("availableCouponsList");
  const toggleBtn = document.getElementById("toggleCouponsBtn");
  if (!listEl) return;
  try {
    const res = await fetch("/api/coupons");
    const raw = await res.text();
    const data = JSON.parse(raw);
    const coupons = Array.isArray(data?.coupons) ? data.coupons : [];
    if (coupons.length === 0) {
      if (toggleBtn) toggleBtn.classList.add("hidden");
      return;
    }
    listEl.innerHTML = coupons
      .map((c) => {
        const reward =
          c.discount_type === "free_sample"
            ? `Free ${c.free_sample_name || "Sample"}`
            : c.discount_type === "flat"
              ? `₹${Number(c.discount_value || 0)} OFF`
              : `${Number(c.discount_value || 0)}% OFF`;
        const conds = [];
        if ((c.condition_type === "price" || c.condition_type === "both") && Number(c.min_order_amount) > 0) {
          conds.push(`Min ₹${c.min_order_amount}`);
        }
        if ((c.condition_type === "items" || c.condition_type === "both") && Number(c.min_item_count) > 0) {
          conds.push(`Min ${c.min_item_count} items`);
        }
        const safeCode = escapeHtml(c.code || "");
        const meta = conds.length ? ` (${conds.join(", ")})` : "";
        return `<button type="button" data-pick-coupon="${safeCode}" class="cursor-pointer px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 border border-teal-200 text-[11px] font-bold text-teal-900 transition">${safeCode} &middot; ${escapeHtml(reward)}${escapeHtml(meta)}</button>`;
      })
      .join("");

    listEl.querySelectorAll("[data-pick-coupon]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inp = document.getElementById("checkoutCouponInput");
        if (inp) inp.value = btn.getAttribute("data-pick-coupon") || "";
        applyCheckoutCoupon();
      });
    });
  } catch (_) {
    if (toggleBtn) toggleBtn.classList.add("hidden");
  }
}

async function applyCheckoutCoupon() {
  const input = document.getElementById("checkoutCouponInput");
  const msgEl = document.getElementById("couponStatusMsg");
  const removeBtn = document.getElementById("removeCouponBtn");
  const code = (input?.value || "").trim().toUpperCase();
  if (!code) {
    if (msgEl) {
      msgEl.textContent = "Please enter a coupon code.";
      msgEl.className = "mt-1.5 text-xs font-semibold text-red-600";
    }
    return;
  }

  const totalQty = cartItems.reduce((sum, i) => sum + (Number(i.qty) || 1), 0);
  try {
    const res = await fetch(
      `/api/coupons?validate=1&code=${encodeURIComponent(code)}&subtotal=${encodeURIComponent(itemsSubtotal)}&item_count=${encodeURIComponent(totalQty)}`
    );
    const data = await res.json();
    if (!res.ok || !data.ok) {
      appliedCoupon = null;
      if (msgEl) {
        msgEl.textContent = data.message || "Invalid coupon code.";
        msgEl.className = "mt-1.5 text-xs font-semibold text-red-600";
      }
      if (removeBtn) removeBtn.classList.add("hidden");
      renderBillBreakdown();
      return;
    }

    appliedCoupon = {
      code: data.coupon?.code || code,
      discount_amount: Number(data.discount_amount) || 0,
      free_sample_name: data.free_sample_name || ""
    };
    if (msgEl) {
      msgEl.textContent = appliedCoupon.free_sample_name
        ? `Coupon ${appliedCoupon.code} applied: Free sample (${appliedCoupon.free_sample_name}) included!`
        : `Coupon ${appliedCoupon.code} applied: ₹${appliedCoupon.discount_amount} off!`;
      msgEl.className = "mt-1.5 text-xs font-semibold text-emerald-700";
    }
    if (removeBtn) removeBtn.classList.remove("hidden");
    renderBillBreakdown();
  } catch (_) {
    if (msgEl) {
      msgEl.textContent = "Unable to validate coupon right now.";
      msgEl.className = "mt-1.5 text-xs font-semibold text-red-600";
    }
  }
}

function removeCheckoutCoupon() {
  appliedCoupon = null;
  const input = document.getElementById("checkoutCouponInput");
  const msgEl = document.getElementById("couponStatusMsg");
  const removeBtn = document.getElementById("removeCouponBtn");
  if (input) input.value = "";
  if (msgEl) msgEl.className = "hidden mt-1.5 text-xs font-semibold";
  if (removeBtn) removeBtn.classList.add("hidden");
  renderBillBreakdown();
}

// Initialize on DOM Ready
document.addEventListener("DOMContentLoaded", async () => {
  if (typeof window.ensureSupabaseClient === "function") {
    await window.ensureSupabaseClient();
  }

  // Handle redirect-mode Cashfree return (?order_id=...&payment_status=completed)
  const retParams = new URLSearchParams(window.location.search);
  const retOrderId = (retParams.get("order_id") || "").trim();
  if (retOrderId && retParams.get("payment_status") === "completed") {
    try {
      const vRes = await fetch("/api/payments/verify-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: retOrderId })
      });
      const vText = await vRes.text();
      const vData = JSON.parse(vText);
      if (vData.success && (vData.is_paid || vData.payment_status === "Paid")) {
        localStorage.setItem("alphatails_cart", "[]");
        localStorage.setItem("alphatails_cart_count", "0");
        loadDispatchLocations();
        loadSavedCustomerLocation();
        showOrderConfirmation({
          order_ref: retOrderId,
          dispatch_store: customerLocation.assignedStore?.name || "AlphaTails Main Clinic",
          delivery_address: customerLocation.address || "Confirmed Online Order",
          payment_method: "ONLINE",
          delivery_fee: 0,
          total_amount: Number(vData.amount) || 0,
          is_beyond_517501: false
        });
        return;
      }
    } catch (_) {}
  }

  await syncDeliveryConfigFromServer();
  loadDispatchLocations();
  const hasItems = loadCart();
  if (!hasItems) return;

  loadSavedCustomerLocation();
  renderOrderItems();
  renderAssignedStore();
  renderBillBreakdown();
  setupEventListeners();

  if (customerLocation.distanceKm !== null && customerLocation.distanceKm !== undefined) {
    const store = customerLocation.assignedStore || dispatchLocations[0] || DEFAULT_DISPATCH_LOCATIONS[0];
    updateGpsStatusUI("success", `Nearest branch is ${store.name} (${customerLocation.distanceKm} km away)`);
  }

  await prefillUserProfile();
  restoreCheckoutDraft();
  if (customerLocation.distanceKm === null || customerLocation.distanceKm === undefined) {
    applyCheckoutAddressOrLocality("init");
  }
});
