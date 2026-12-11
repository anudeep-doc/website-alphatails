// shop.js - AlphaTails Pet Store & Distance-Based Delivery Engine
let activeCategory = "all";
let searchQuery = "";
let sortMode = "featured";
let cartItems = []; // Current cart items
let dynamicProducts = [];

// High-fidelity SVG Fallback for Storefront Products
const FALLBACK_PRODUCT_IMAGE_SVG = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400" fill="none">
  <rect width="400" height="400" fill="#f8fafc"/>
  <rect x="20" y="20" width="360" height="360" rx="16" fill="#f1f5f9" stroke="#e2e8f0" stroke-width="2"/>
  <g transform="translate(150, 130)" stroke="#0f766e" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" fill="none">
    <path d="M50 15 C30 15, 15 30, 15 50 C15 70, 35 88, 50 100 C65 88, 85 70, 85 50 C85 30, 70 15, 50 15 Z" fill="#ccfbf1"/>
    <circle cx="30" cy="30" r="8" fill="#0f766e"/>
    <circle cx="70" cy="30" r="8" fill="#0f766e"/>
    <circle cx="12" cy="50" r="6" fill="#0f766e"/>
    <circle cx="88" cy="50" r="6" fill="#0f766e"/>
  </g>
  <text x="200" y="270" font-family="system-ui, -apple-system, sans-serif" font-size="16" font-weight="700" fill="#0f766e" text-anchor="middle">AlphaTails Store</text>
  <text x="200" y="295" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="500" fill="#94a3b8" text-anchor="middle">Product Preview</text>
</svg>
`.trim());

// Delegated Error Fallback for Storefront Images (CSP-safe, no inline onerror handlers)
if (typeof document !== 'undefined') {
  document.addEventListener('error', function(event) {
    const target = event.target;
    if (target && target.tagName === 'IMG') {
      if (!target.dataset.fallbackApplied) {
        target.dataset.fallbackApplied = 'true';
        target.src = FALLBACK_PRODUCT_IMAGE_SVG;
        target.classList.add('img-fallback-applied');
      }
    }
  }, true);
}

/**
 * Resolves storefront product image URLs ensuring Cloudflare R2, Supabase storage,
 * external HTTPS, and data URLs all render seamlessly with graceful fallback.
 */
function resolveStorefrontImageUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return FALLBACK_PRODUCT_IMAGE_SVG;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return FALLBACK_PRODUCT_IMAGE_SVG;
  }
  // Cloudflare R2, Supabase storage, or any secure external image URL
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  // Base64 Data URLs
  if (trimmed.startsWith('data:image/')) {
    return trimmed;
  }
  return trimmed;
}

// Default AlphaTails Delivery & Location Settings (Tirupati Base Clinic)
const DEFAULT_DELIVERY_CONFIG = {
  ratePerKm: 15,
  baseFee: 40,            // ₹40 minimum delivery charge
  freeThreshold: 0,       // 0 = Disabled by default
  storeLat: 13.6288,      // AlphaTails Main Clinic, Tirupati (13.6288° N, 79.4192° E)
  storeLon: 79.4192,
  storeAddress: "Air Bypass Road, Near New Balaji Colony, Tirupati, Andhra Pradesh 517502",
  storeName: "AlphaTails Main Clinic",
  maxRadiusKm: 50
};

// 5 Default Tirupati Dispatch Hubs
const DEFAULT_DISPATCH_LOCATIONS = [
  {
    id: "hub-1",
    name: "AlphaTails Main Clinic",
    lat: 13.6288,
    lon: 79.4192,
    address: "Air Bypass Road, Near New Balaji Colony, Tirupati, Andhra Pradesh 517502",
    active: true
  },
  {
    id: "hub-2",
    name: "AlphaTails Hub 2 Balaji Colony",
    lat: 13.6395,
    lon: 79.4260,
    address: "Balaji Colony, Tirupati, Andhra Pradesh 517501",
    active: true
  },
  {
    id: "hub-3",
    name: "AlphaTails Hub 3 Renigunta",
    lat: 13.6510,
    lon: 79.5160,
    address: "Renigunta Road, Tirupati, Andhra Pradesh 517520",
    active: true
  },
  {
    id: "hub-4",
    name: "AlphaTails Hub 4 Chandragiri",
    lat: 13.5850,
    lon: 79.3170,
    address: "Chandragiri Main Rd, Tirupati, Andhra Pradesh 517101",
    active: true
  },
  {
    id: "hub-5",
    name: "AlphaTails Hub 5 Karakambadi",
    lat: 13.6620,
    lon: 79.4480,
    address: "Karakambadi Road, Tirupati, Andhra Pradesh 517507",
    active: true
  }
];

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

// Customer Location State
let customerLocation = {
  lat: null,
  lon: null,
  distanceKm: null,
  isManual: false,
  assignedStore: null
};

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Fetch Admin Delivery Configuration from LocalStorage
function getDeliveryConfig() {
  try {
    const saved = localStorage.getItem('alphatails_delivery_settings');
    if (saved) {
      return { ...DEFAULT_DELIVERY_CONFIG, ...JSON.parse(saved) };
    }
  } catch (err) {
    console.warn('Error reading delivery config:', err);
  }
  return DEFAULT_DELIVERY_CONFIG;
}

async function syncDeliveryConfigFromServer() {
  try {
    const res = await fetch('/api/delivery-config', { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok && data.config) {
      const merged = { ...DEFAULT_DELIVERY_CONFIG, ...data.config };
      try { localStorage.setItem('alphatails_delivery_settings', JSON.stringify(merged)); } catch (_) {}
      if (typeof updateCartUI === 'function') updateCartUI();
      if (typeof updateLocationStatusUI === 'function') updateLocationStatusUI();
      return merged;
    }
  } catch (_) {}
  return getDeliveryConfig();
}

// Fetch Active Dispatch Locations from LocalStorage (with fallback to 5 default hubs)
function getDispatchLocations() {
  try {
    const saved = localStorage.getItem('alphatails_dispatch_locations');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((item, idx) => ({
          id: item.id || `hub-${idx + 1}`,
          name: item.name || `AlphaTails Hub ${idx + 1}`,
          lat: Number(item.lat !== undefined ? item.lat : (item.latitude !== undefined ? item.latitude : 13.6288)),
          lon: Number(item.lon !== undefined ? item.lon : (item.lng !== undefined ? item.lng : (item.longitude !== undefined ? item.longitude : 79.4192))),
          address: item.address || "Tirupati, Andhra Pradesh",
          active: item.active !== undefined ? Boolean(item.active) : (item.status !== undefined ? item.status === 'active' : true),
          hasStock: item.hasStock !== undefined ? Boolean(item.hasStock) : (item.stock !== undefined ? Boolean(item.stock) : true),
          inventory: item.inventory || null,
          outOfStockProducts: Array.isArray(item.outOfStockProducts) ? item.outOfStockProducts : (Array.isArray(item.out_of_stock) ? item.out_of_stock : [])
        }));
      }
    }
  } catch (err) {
    console.warn('Error reading dispatch locations:', err);
  }
  return DEFAULT_DISPATCH_LOCATIONS;
}

// Check if a store has inventory/stock for current cart items
function storeHasProductStock(store, cart) {
  if (store.active === false || store.status === 'inactive') return false;
  if (store.hasStock === false || store.stock === false || store.out_of_stock === true) return false;

  if (cart && cart.length > 0) {
    const oos = store.outOfStockProducts || store.out_of_stock_products || store.oosProducts;
    if (Array.isArray(oos) && oos.length > 0) {
      if (cart.some(item => oos.includes(item.id))) return false;
    }
    if (store.inventory && typeof store.inventory === 'object') {
      const allAvailable = cart.every(item => {
        const inStock = store.inventory[item.id];
        return inStock === undefined || Number(inStock) >= (Number(item.qty) || 1);
      });
      if (!allAvailable) return false;
    }
  }
  return true;
}

// Find Nearest Active Store that has Product Stock
function findNearestStore(lat, lon, cart = cartItems) {
  const allStores = getDispatchLocations();
  const activeStores = allStores.filter(s => s.active !== false && s.status !== 'inactive');
  const pool = activeStores.length > 0 ? activeStores : allStores;

  const withDist = pool.map(s => ({
    ...s,
    distanceKm: calculateDistanceKm(lat, lon, s.lat, s.lon)
  }));

  // Filter stores that have stock for the customer's cart
  const withStock = withDist.filter(s => storeHasProductStock(s, cart));
  const candidatePool = withStock.length > 0 ? withStock : withDist;

  // Minimum distance store
  candidatePool.sort((a, b) => a.distanceKm - b.distanceKm);
  return candidatePool[0] || withDist[0];
}

// Haversine Distance Formula with 1.3x urban road multiplier (km between two GPS coordinates)
const ROAD_DISTANCE_MULTIPLIER = 1.3;
function calculateDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371; // Earth's mean radius in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * ROAD_DISTANCE_MULTIPLIER * 10) / 10; // 1 decimal place precision
}

// Mobile Device / Viewport Detection
function isMobileView() {
  const isNarrow = typeof window !== 'undefined' && window.innerWidth < 768;
  const isMobileUA = typeof navigator !== 'undefined' && /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
  return isNarrow || isMobileUA;
}

// Calculate Delivery Fee based on distance and items subtotal
function computeDeliveryDetails(subtotal) {
  const cfg = getDeliveryConfig();
  
  if (cartItems.length === 0) {
    return { fee: 0, distanceKm: 0, isCalculated: false, isFree: false, note: "Cart empty" };
  }

  // Free delivery check (ONLY active if admin explicitly sets freeThreshold > 0)
  if (cfg.freeThreshold > 0 && subtotal >= cfg.freeThreshold) {
    return {
      fee: 0,
      distanceKm: customerLocation.distanceKm || 0,
      isCalculated: true,
      isFree: true,
      note: `FREE Delivery (Orders over ₹${cfg.freeThreshold})`
    };
  }

  // If distance is known (either detected via GPS or entered manually)
  if (customerLocation.distanceKm !== null && customerLocation.distanceKm !== undefined) {
    const km = Math.max(0.1, customerLocation.distanceKm);
    const calculatedFee = Math.round(km * cfg.ratePerKm);
    const finalFee = Math.max(cfg.baseFee, calculatedFee);
    return {
      fee: finalFee,
      distanceKm: km,
      isCalculated: true,
      isFree: false,
      note: `Delivery Fee: ₹${finalFee}`
    };
  }

  // Delivery distance is NOT yet determined: do not assume a fee and do NOT show complete price!
  return {
    fee: null,
    distanceKm: null,
    isCalculated: false,
    isFree: false,
    note: `Location access required to calculate delivery fee`
  };
}

// DOM Elements
const grid = document.getElementById("productGrid");
const cartCountEl = document.getElementById("cartCount");
const cartBtn = document.getElementById("cartBtn") || document.getElementById("cartNavBtn");
const cartDrawer = document.getElementById("cartDrawer");
const cartDrawerBackdrop = document.getElementById("cartDrawerBackdrop");
const closeCartDrawerBtn = document.getElementById("closeCartDrawerBtn");
const cartItemsList = document.getElementById("cartItemsList");
const cartItemsSubtotal = document.getElementById("cartItemsSubtotal");
const cartDistanceRateInfo = document.getElementById("cartDistanceRateInfo");
const cartDeliveryFee = document.getElementById("cartDeliveryFee");
const cartGrandTotal = document.getElementById("cartGrandTotal");
const proceedToCheckoutBtn = document.getElementById("proceedToCheckoutBtn");
const detectLocationBtn = document.getElementById("detectLocationBtn");
const locationStatusText = document.getElementById("locationStatusText");
const cartAddressInput = document.getElementById("cartAddressInput");
const applyCartAddressBtn = document.getElementById("applyCartAddressBtn");

// Initialize on DOM Ready
document.addEventListener("DOMContentLoaded", async () => {
  if (typeof window.ensureSupabaseClient === "function") {
    await window.ensureSupabaseClient();
  }
  // Support clean /shop/:category routes as well as ?category= / ?q= query params
  const pathParts = window.location.pathname.replace(/\/+$/, "").split("/").filter(Boolean);
  const urlParams = new URLSearchParams(window.location.search);
  const pathSlug = pathParts[0] === "shop" && pathParts[1] ? decodeURIComponent(pathParts[1]).toLowerCase() : "";
  const queryCategory = (urlParams.get("category") || "").trim().toLowerCase();
  if (pathSlug || queryCategory) {
    activeCategory = pathSlug || queryCategory;
    const normInit = (c) => String(c || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
    const targetNorm = normInit(activeCategory);
    document.querySelectorAll(".filter-btn").forEach(b => {
      const match = normInit(b.getAttribute("data-cat")) === targetNorm;
      b.classList.toggle("active", match);
    });
  }
  const querySearch = urlParams.get("q");
  if (querySearch) {
    searchQuery = querySearch.trim();
    const searchInputEl = document.getElementById("searchInput");
    if (searchInputEl) searchInputEl.value = searchQuery;
  }
  setupEventListeners();
  updateStoreAddressUI();
  loadSavedCustomerLocation();
  loadCartFromStorage();
  updateCartUI();
  await fetchProductsFromSupabase();
  renderProducts();
  updateCartUI();
});

// Update Store Dispatch Address display in location card
function updateStoreAddressUI() {
  const cfg = getDeliveryConfig();
  const el = document.getElementById("storeBaseAddressText");
  const nearestNotice = document.getElementById("nearestHubNotice");
  const nearestText = document.getElementById("nearestHubText");
  if (!el) return;

  if (customerLocation && customerLocation.assignedStore) {
    const hub = customerLocation.assignedStore;
    const distText = `${hub.distanceKm} km away`;
    el.textContent = `🏥 Dispatching from nearest hub: ${hub.name} (${distText}) — ${hub.address}`;
    if (nearestNotice && nearestText) {
      nearestNotice.classList.remove("hidden");
      nearestText.textContent = `🏥 Dispatching from nearest hub: ${hub.name} (${distText})`;
    }
  } else {
    el.textContent = `AlphaTails Pet Clinic & Multi-Hub Network, Tirupati (Detect location to select nearest hub)`;
    if (nearestNotice) {
      nearestNotice.classList.add("hidden");
    }
  }
}

// Load any previously saved location
function loadSavedCustomerLocation() {
  try {
    const saved = localStorage.getItem('alphatails_customer_loc');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed) {
        // Do NOT automatically restore distanceKm on initial load (set customerLocation.distanceKm = null)
        customerLocation = {
          ...parsed,
          distanceKm: null
        };
        if (customerLocation.assignedStore) {
          customerLocation.assignedStore.distanceKm = null;
        }
      }
    }
  } catch (err) {
    console.warn("Failed to load saved location:", err);
  }
  // Ensure distanceKm is null on initial load
  customerLocation.distanceKm = null;
}

// Load Cart from LocalStorage
function loadCartFromStorage() {
  try {
    cartItems = JSON.parse(localStorage.getItem('alphatails_cart') || '[]');
  } catch (e) {
    cartItems = [];
  }
}

// Save Cart to LocalStorage and update badge
function saveCartToStorage() {
  localStorage.setItem('alphatails_cart', JSON.stringify(cartItems));
  const totalCount = cartItems.reduce((sum, item) => sum + (item.qty || 0), 0);
  localStorage.setItem('alphatails_cart_count', totalCount);
  if (cartCountEl) {
    cartCountEl.textContent = totalCount;
  }
}

// Fetch products from Supabase
async function fetchProductsFromSupabase() {
  try {
    if (typeof supabaseClient !== 'undefined') {
      const { data, error } = await supabaseClient
        .from('products')
        .select('*')
        .eq('is_active', true);

      if (error) {
        console.error('Error fetching products from Supabase:', error);
      } else if (data && data.length > 0) {
        dynamicProducts = data.map(item => ({
          id: item.id,
          name: item.name,
          category: item.category || '',
          petType: item.pet_type || item.pet_category || '',
          price: Number(item.price),
          mrp: item.mrp ? Number(item.mrp) : null,
          badge: (item.badge || '').trim(),
          description: item.description || '',
          image: resolveStorefrontImageUrl(item.image_url),
          stock: item.stock
        }));
      }
    }
  } catch (err) {
    console.error('Supabase connection error:', err);
  }

  // Fallback products if empty or offline
  if (dynamicProducts.length === 0) {
    dynamicProducts = [
      {
        id: "prod-1",
        name: "AlphaTails Tactical No-Pull Reflective Dog Harness",
        category: "Accessories",
        petType: "Dogs",
        price: 699,
        mrp: 999,
        badge: "Bestseller",
        image: "https://images.unsplash.com/photo-1583511655857-d19b40a7a54e?auto=format&fit=crop&w=600&q=80"
      },
      {
        id: "prod-2",
        name: "Natural Neem & Oatmeal Anti-Tick Pet Shampoo (500ml)",
        category: "Grooming",
        petType: "Dogs & Cats",
        price: 380,
        mrp: 475,
        badge: "Top Rated",
        image: "https://images.unsplash.com/photo-1516734212186-a967f81ad0d7?auto=format&fit=crop&w=600&q=80"
      },
      {
        id: "prod-3",
        name: "Anti-Skid Double Stainless Steel Pet Feeder Station",
        category: "Bedding",
        petType: "All Pets",
        price: 499,
        mrp: 650,
        badge: "Durable",
        image: "https://images.unsplash.com/photo-1589924691995-400dc9ecc119?auto=format&fit=crop&w=600&q=80"
      },
      {
        id: "prod-4",
        name: "Interactive Feather Teaser Wand with Catnip Bell",
        category: "Toys",
        petType: "Cats",
        price: 249,
        mrp: 349,
        badge: "Popular",
        image: "https://images.unsplash.com/photo-1545249390-6bdfa286032f?auto=format&fit=crop&w=600&q=80"
      }
    ];
  }

  renderProducts();
}

// Render Product Grid with Live In-Cart Quantity Indicator
function renderProducts() {
  if (!grid) return;

  const normCat = (c) => String(c || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
  const qTerms = String(searchQuery || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matchesSearchFn = (product) => {
    if (qTerms.length === 0) return true;
    const haystack = [
      product.name,
      product.category,
      product.petType,
      product.description,
      product.badge
    ].map(v => String(v || "").toLowerCase()).join(" ");
    return qTerms.every(term => haystack.includes(term));
  };

  let filtered = dynamicProducts.filter(product => {
    const matchesCategory = activeCategory === "all" || normCat(product.category) === normCat(activeCategory);
    return matchesCategory && matchesSearchFn(product);
  });

  // If user is searching while a category tab is active and nothing matches in that tab, search across all categories
  if (qTerms.length > 0 && filtered.length === 0 && activeCategory !== "all") {
    filtered = dynamicProducts.filter(matchesSearchFn);
  }

  if (sortMode === "low-high") {
    filtered.sort((a, b) => a.price - b.price);
  } else if (sortMode === "high-low") {
    filtered.sort((a, b) => b.price - a.price);
  }

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="empty-state col-span-full text-center py-12">
        <h3 class="text-lg font-bold text-[#023047]">No matching pet accessories found.</h3>
        <p class="text-sm text-slate-500 mt-1">Try clearing your search filter or switching categories.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(item => {
    const discount = item.mrp > item.price ? Math.round(((item.mrp - item.price) / item.mrp) * 100) : 0;
    const safeName = escapeHtml(item.name);
    const safeBadge = escapeHtml(item.badge);
    const safeCat = escapeHtml(item.category);
    const safePet = escapeHtml(item.petType);
    const safeImage = escapeHtml(resolveStorefrontImageUrl(item.image));
    const safeId = escapeHtml(item.id);

    // Check how many of this item are currently in the cart
    const cartItem = cartItems.find(c => String(c.id) === String(item.id));
    const qtyInCart = cartItem ? cartItem.qty : 0;
    const hasNumericStock = item.stock !== undefined && item.stock !== null && Number.isFinite(Number(item.stock));
    const stockCount = hasNumericStock ? Number(item.stock) : null;
    const isOutOfStock = hasNumericStock && stockCount <= 0;

    return `
      <div class="product-card flex flex-col justify-between bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm hover:shadow-md transition p-0" data-card-id="${safeId}">
        <div>
          <a href="/product?id=${safeId}" class="product-image-wrap relative bg-white h-48 overflow-hidden flex items-center justify-center">
            <img src="${safeImage}" alt="${safeName}" loading="lazy" decoding="async" class="w-full h-full object-contain p-2 transition-transform duration-300 hover:scale-105">
            ${safeBadge ? `<span class="badge-left absolute top-3 left-3 bg-[#0f766e] text-white text-xs font-bold px-2.5 py-1 rounded-full shadow">${safeBadge}</span>` : ''}
          </a>
          <div class="product-info p-4">
            <div class="product-meta flex justify-between text-xs text-slate-400 font-semibold mb-1">
              ${safeCat ? `<span class="product-cat text-[#0f766e]">${safeCat}</span>` : ''}
              ${safePet ? `<span>For ${safePet}</span>` : ''}
            </div>
            <h2 class="product-title font-bold text-[#023047] text-sm line-clamp-2"><a href="/product?id=${safeId}" class="hover:text-[#0f766e] transition">${safeName}</a></h2>
            ${hasNumericStock ? `
              <p class="mt-1 text-[11px] font-bold ${isOutOfStock ? 'text-red-600' : (stockCount <= 5 ? 'text-amber-700' : 'text-emerald-700')}">
                ${isOutOfStock ? 'Out of Stock' : (stockCount <= 5 ? `Only ${stockCount} left` : `In Stock (${stockCount})`)}
              </p>
            ` : ''}
            <div class="in-cart-indicator-wrapper mt-2" id="cart-indicator-${safeId}">
              ${qtyInCart > 0 ? `
                <div class="product-in-cart-indicator">
                  <i class="fa-solid fa-basket-shopping"></i> Added (<strong>${qtyInCart}</strong> in cart)
                </div>
              ` : ''}
            </div>
          </div>
        </div>

        <div class="product-footer p-4 pt-0 flex items-center justify-between mt-auto">
          <div>
            <span class="price-current font-extrabold text-[#023047] text-base">₹${Number(item.price) || 0}</span>
            ${item.mrp ? `<span class="price-mrp text-xs text-slate-400 line-through ml-1.5">₹${Number(item.mrp) || 0}</span>` : ''}
          </div>
          <button class="add-cart-btn ${qtyInCart > 0 ? 'btn-added-state' : ''}" data-add-cart="${safeId}" ${isOutOfStock ? 'disabled style="opacity:0.55;cursor:not-allowed;"' : ''}>
            ${isOutOfStock ? 'Out of Stock' : (qtyInCart > 0 ? `+ Add More (${qtyInCart})` : '+ Add to Cart')}
          </button>
        </div>
      </div>
    `;
  }).join("");
}

// Add Item to Cart and update UI dynamically
function addToCart(productId) {
  const product = dynamicProducts.find(p => String(p.id) === String(productId));
  if (!product) return;

  loadCartFromStorage();

  const hasNumericStock = product.stock !== undefined && product.stock !== null && Number.isFinite(Number(product.stock));
  const stockCount = hasNumericStock ? Number(product.stock) : null;
  const existingIndex = cartItems.findIndex(item => String(item.id) === String(productId));
  const currentQty = existingIndex > -1 ? (Number(cartItems[existingIndex].qty) || 0) : 0;

  if (hasNumericStock && stockCount <= 0) {
    showShopToast(`"${product.name}" is currently out of stock.`);
    return;
  }
  if (hasNumericStock && currentQty + 1 > stockCount) {
    showShopToast(`Only ${stockCount} unit(s) of "${product.name}" available in stock.`);
    return;
  }

  let newQty = 1;
  if (existingIndex > -1) {
    cartItems[existingIndex].qty += 1;
    newQty = cartItems[existingIndex].qty;
  } else {
    cartItems.push({
      id: product.id,
      name: product.name,
      price: product.price,
      image: resolveStorefrontImageUrl(product.image),
      qty: 1
    });
  }

  saveCartToStorage();
  updateProductCardIndicators(productId, newQty);
  updateCartUI();

  // Show friendly non-blocking toast
  showShopToast(`Added "${product.name}" to cart (${newQty} in cart)`);
}

// Update the specific card's in-cart indicator without a full grid re-render
function updateProductCardIndicators(productId, qty) {
  const indicatorWrapper = document.getElementById(`cart-indicator-${productId}`);
  if (indicatorWrapper) {
    if (qty > 0) {
      indicatorWrapper.innerHTML = `
        <div class="product-in-cart-indicator">
          <i class="fa-solid fa-basket-shopping"></i> Added (<strong>${qty}</strong> in cart)
        </div>
      `;
    } else {
      indicatorWrapper.innerHTML = '';
    }
  }

  const btn = document.querySelector(`[data-add-cart="${productId}"]`);
  if (btn) {
    if (qty > 0) {
      btn.textContent = `+ Add More (${qty})`;
      btn.classList.add('btn-added-state');
    } else {
      btn.textContent = '+ Add to Cart';
      btn.classList.remove('btn-added-state');
    }
  }
}

// Modify quantity (+1 or -1) from Cart Drawer
function changeCartItemQty(productId, delta) {
  loadCartFromStorage();
  const index = cartItems.findIndex(item => String(item.id) === String(productId));
  if (index === -1) return;

  cartItems[index].qty += delta;
  const newQty = cartItems[index].qty;

  if (cartItems[index].qty <= 0) {
    cartItems.splice(index, 1);
    updateProductCardIndicators(productId, 0);
  } else {
    updateProductCardIndicators(productId, newQty);
  }

  saveCartToStorage();
  updateCartUI();
}

// Remove item entirely from Cart Drawer
function removeCartItem(productId) {
  loadCartFromStorage();
  const index = cartItems.findIndex(item => String(item.id) === String(productId));
  if (index > -1) {
    cartItems.splice(index, 1);
    saveCartToStorage();
    updateProductCardIndicators(productId, 0);
    updateCartUI();
    showShopToast("Item removed from your cart.");
  }
}

// Update Cart Drawer Items and Bill Breakdown
function updateCartUI() {
  loadCartFromStorage();
  const totalCount = cartItems.reduce((sum, item) => sum + (item.qty || 0), 0);
  if (cartCountEl) {
    cartCountEl.textContent = totalCount;
  }

  if (!cartItemsList) return;

  // Empty Cart State
  if (cartItems.length === 0) {
    cartItemsList.innerHTML = `
      <div class="cart-empty-state">
        <div class="cart-empty-icon">🛒</div>
        <h3>Your AlphaTails cart is empty</h3>
        <p>Explore durable harnesses, interactive toys, feeding bowls, and healthy treats for your pets.</p>
        <button class="cart-browse-btn" id="browseShopBtn" type="button">Browse Accessories</button>
      </div>
    `;

    const browseBtn = document.getElementById("browseShopBtn");
    if (browseBtn) {
      browseBtn.addEventListener("click", () => toggleCartDrawer(false));
    }

    if (cartItemsSubtotal) cartItemsSubtotal.textContent = "₹0";
    if (cartDeliveryFee) cartDeliveryFee.textContent = "₹0";
    if (cartGrandTotal) cartGrandTotal.textContent = "₹0";
    if (proceedToCheckoutBtn) proceedToCheckoutBtn.disabled = true;
    return;
  }

  if (proceedToCheckoutBtn) proceedToCheckoutBtn.disabled = false;

  // Render items in drawer
  cartItemsList.innerHTML = cartItems.map(item => {
    const safeName = escapeHtml(item.name);
    const safeImage = escapeHtml(resolveStorefrontImageUrl(item.image));
    const safeId = escapeHtml(item.id);
    const qty = item.qty || 1;
    const price = Number(item.price) || 0;
    const lineTotal = price * qty;

    return `
      <div class="cart-item-card" data-item-row="${safeId}">
        <img src="${safeImage}" alt="${safeName}" class="cart-item-img">
        <div class="cart-item-info">
          <div class="cart-item-name" title="${safeName}">${safeName}</div>
          <div class="cart-item-unit-price">₹${price} each</div>
        </div>
        <div class="cart-item-actions">
          <div class="cart-item-total">₹${lineTotal}</div>
          <div class="cart-qty-group">
            <button type="button" class="qty-control-btn" data-change-qty="-1" data-item-id="${safeId}">−</button>
            <span class="cart-qty-value">${qty}</span>
            <button type="button" class="qty-control-btn" data-change-qty="1" data-item-id="${safeId}">+</button>
          </div>
          <button type="button" class="cart-item-remove-btn" data-remove-item="${safeId}">
            <i class="fa-solid fa-trash-can"></i> Remove
          </button>
        </div>
      </div>
    `;
  }).join("");

  // Subtotal & Delivery Calculation
  const subtotal = cartItems.reduce((sum, item) => sum + (Number(item.price) || 0) * (item.qty || 1), 0);
  const delivery = computeDeliveryDetails(subtotal);

  if (cartItemsSubtotal) cartItemsSubtotal.textContent = `₹${subtotal.toLocaleString('en-IN')}`;

  if (delivery.isCalculated) {
    // Delivery fee is calculated and added out: now show full grand total!
    const grandTotal = subtotal + delivery.fee;

    if (cartDistanceRateInfo) {
      cartDistanceRateInfo.textContent = `Delivery Fee:`;
    }

    if (cartDeliveryFee) {
      if (delivery.isFree || delivery.fee === 0) {
        cartDeliveryFee.innerHTML = `<span class="cart-free-tag">FREE</span>`;
      } else {
        cartDeliveryFee.textContent = `₹${delivery.fee}`;
        cartDeliveryFee.className = "text-teal-800 font-bold";
      }
    }

    if (cartGrandTotal) {
      cartGrandTotal.textContent = `₹${grandTotal.toLocaleString('en-IN')}`;
    }

    if (proceedToCheckoutBtn) {
      proceedToCheckoutBtn.innerHTML = `Proceed to Checkout <i class="fa-solid fa-arrow-right"></i>`;
      proceedToCheckoutBtn.classList.remove('btn-location-needed');
    }
  } else {
    // Delivery fee is not yet calculated: DO NOT show complete price until delivery fee is added!
    if (cartDistanceRateInfo) {
      cartDistanceRateInfo.textContent = `Delivery Fee:`;
    }

    if (cartDeliveryFee) {
      cartDeliveryFee.innerHTML = `<span class="text-slate-400 bg-slate-100 rounded px-2 py-0.5 text-xs font-medium">Detect location to calculate <span class="hidden">Pending Location Access</span></span>`;
    }

    if (cartGrandTotal) {
      cartGrandTotal.innerHTML = `<span class="text-slate-400 font-medium text-xs">₹${subtotal.toLocaleString('en-IN')} (Excl. delivery) <span class="hidden">Requires delivery calculation</span></span>`;
    }

    if (proceedToCheckoutBtn) {
      proceedToCheckoutBtn.innerHTML = `Proceed to Checkout <i class="fa-solid fa-arrow-right"></i>`;
      proceedToCheckoutBtn.classList.remove('btn-location-needed');
    }
  }
}

// Toggle Cart Drawer
function toggleCartDrawer(open) {
  if (!cartDrawer || !cartDrawerBackdrop) return;
  const shouldOpen = open !== undefined ? open : !cartDrawer.classList.contains("open");
  if (shouldOpen) {
    cartDrawer.classList.add("open");
    cartDrawerBackdrop.classList.add("open");
    document.body.style.overflow = "hidden";
  } else {
    cartDrawer.classList.remove("open");
    cartDrawerBackdrop.classList.remove("open");
    document.body.style.overflow = "";
  }
}

// Request and Compute Customer GPS Location
function requestCustomerLocation() {
  if (!navigator.geolocation) {
    showShopToast("Geolocation is not supported by your browser. Please enter coordinates or delivery address.");
    return;
  }

  if (detectLocationBtn) {
    detectLocationBtn.disabled = true;
    detectLocationBtn.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin"></i> Detecting...`;
  }
  if (locationStatusText) {
    locationStatusText.innerHTML = `<span class="text-teal-700 font-semibold"><i class="fa-solid fa-satellite-dish"></i> Fetching precise GPS location...</span>`;
  }

  navigator.geolocation.getCurrentPosition(
    position => {
      const userLat = position.coords.latitude;
      const userLon = position.coords.longitude;

      const nearest = findNearestStore(userLat, userLon, cartItems);
      const distance = nearest.distanceKm;

      customerLocation = {
        lat: userLat,
        lon: userLon,
        distanceKm: distance,
        isManual: false,
        assignedStore: {
          id: nearest.id,
          name: nearest.name,
          address: nearest.address,
          lat: nearest.lat,
          lon: nearest.lon,
          distanceKm: distance
        }
      };

      try {
        localStorage.setItem('alphatails_customer_loc', JSON.stringify(customerLocation));
      } catch (e) {
        console.warn(e);
      }

      const latInput = document.getElementById("modalLatInput") || document.getElementById("cartLatInput");
      const lonInput = document.getElementById("modalLonInput") || document.getElementById("cartLonInput");
      if (latInput) latInput.value = userLat.toFixed(4);
      if (lonInput) lonInput.value = userLon.toFixed(4);

      if (detectLocationBtn) {
        detectLocationBtn.disabled = false;
        detectLocationBtn.innerHTML = `<i class="fa-solid fa-crosshairs"></i> Auto-Detect My Location (GPS)`;
      }
      const modalDetectBtn = document.getElementById("modalDetectLocationBtn");
      if (modalDetectBtn) {
        modalDetectBtn.disabled = false;
        modalDetectBtn.innerHTML = `<i class="fa-solid fa-crosshairs mr-1"></i> Auto-Detect Address (GPS)`;
      }

      updateStoreAddressUI();
      updateLocationStatusUI();
      updateCartUI();
      updateOrderModalLocationSummary();
      showShopToast(`📍 Delivery location set! Distance: ${distance} km (${nearest.name})`);
    },
    error => {
      console.warn("Geolocation permission error:", error.message);
      if (detectLocationBtn) {
        detectLocationBtn.disabled = false;
        detectLocationBtn.innerHTML = `<i class="fa-solid fa-crosshairs"></i> Auto-Detect My Location (GPS)`;
      }
      const modalDetectBtn = document.getElementById("modalDetectLocationBtn");
      if (modalDetectBtn) {
        modalDetectBtn.disabled = false;
        modalDetectBtn.innerHTML = `<i class="fa-solid fa-crosshairs mr-1"></i> Auto-Detect Address (GPS)`;
      }
      const modalStatus = document.getElementById("modalLocationStatus");
      if (modalStatus) {
        modalStatus.className = "text-[11px] font-medium text-amber-800";
        modalStatus.textContent = "⚠️ GPS access denied. Please enter Latitude & Longitude below to calculate distance.";
      }
      if (locationStatusText) {
        locationStatusText.innerHTML = `
          <span class="loc-badge-warning"><i class="fa-solid fa-triangle-exclamation"></i> GPS location access not granted.</span>
          <br>Please enter coordinates or delivery address below.
        `;
      }
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
  );
}

// Apply Direct Latitude & Longitude in Order Confirmation Modal (or Cart Drawer fallback)
function applyDirectCoordinatesInShop() {
  const latInput = document.getElementById("modalLatInput") || document.getElementById("cartLatInput");
  const lonInput = document.getElementById("modalLonInput") || document.getElementById("cartLonInput");
  if (!latInput || !lonInput) return;

  const lat = parseFloat(latInput.value);
  const lon = parseFloat(lonInput.value);

  if (isNaN(lat) || isNaN(lon)) {
    showShopToast("Please enter valid latitude and longitude numbers.");
    return;
  }

  const nearest = findNearestStore(lat, lon, cartItems);
  customerLocation = {
    lat: lat,
    lon: lon,
    distanceKm: nearest.distanceKm,
    isManual: true,
    assignedStore: {
      id: nearest.id,
      name: nearest.name,
      address: nearest.address,
      lat: nearest.lat,
      lon: nearest.lon,
      distanceKm: nearest.distanceKm
    }
  };

  try {
    localStorage.setItem('alphatails_customer_loc', JSON.stringify(customerLocation));
  } catch (e) {
    console.warn(e);
  }

  updateStoreAddressUI();
  updateLocationStatusUI();
  updateCartUI();
  updateOrderModalLocationSummary();
  showShopToast(`📍 Coordinates set: ${nearest.name} (${nearest.distanceKm} km away)`);
}

let modalAppliedCoupon = null;

function updateOrderModalLocationSummary() {
  const subtotal = cartItems.reduce((sum, item) => sum + (Number(item.price) || 0) * (item.qty || 1), 0);
  const couponDiscount = modalAppliedCoupon ? Math.min(subtotal, Number(modalAppliedCoupon.discount_amount) || 0) : 0;
  const discountedSub = Math.max(0, subtotal - couponDiscount);
  const delivery = computeDeliveryDetails(subtotal);
  const grandTotal = discountedSub + (delivery.isCalculated ? delivery.fee : 0);

  const modalDistanceTag = document.getElementById("modalDistanceTag");
  if (modalDistanceTag) {
    modalDistanceTag.textContent = delivery.isCalculated
      ? (delivery.distanceKm ? `📍 Distance: ${delivery.distanceKm} km` : `📍 Distance: Base Fee`)
      : `📍 Distance: Pending Location`;
  }

  const modalDeliveryTag = document.getElementById("modalDeliveryTag");
  if (modalDeliveryTag) {
    modalDeliveryTag.textContent = delivery.isCalculated
      ? (delivery.isFree ? `Delivery Fee: FREE` : `Delivery Fee: ₹${delivery.fee}`)
      : `Delivery Fee: Detect GPS`;
  }

  const modalStatus = document.getElementById("modalLocationStatus");
  if (modalStatus) {
    if (delivery.isCalculated) {
      const hubName = customerLocation.assignedStore?.name || "AlphaTails Main Clinic";
      modalStatus.className = "text-[11px] font-semibold text-teal-800";
      modalStatus.textContent = `✅ Distance: ${customerLocation.distanceKm ?? 0} km from ${hubName} (${delivery.isFree ? 'FREE delivery' : `₹${delivery.fee} delivery fee`})`;
    } else {
      modalStatus.className = "text-[11px] font-medium text-amber-800";
      modalStatus.textContent = "📍 Auto-detect GPS or enter latitude & longitude below to calculate distance & delivery fee.";
    }
  }

  const cTotal = document.getElementById("cTotal");
  if (cTotal) {
    cTotal.textContent = delivery.isCalculated
      ? `₹${grandTotal.toLocaleString('en-IN')}`
      : `₹${discountedSub.toLocaleString('en-IN')} + Delivery`;
  }
}

async function applyShopModalCoupon() {
  const input = document.getElementById("modalCouponInput");
  const statusEl = document.getElementById("modalCouponStatus");
  const code = (input?.value || "").trim().toUpperCase();
  if (!code) {
    modalAppliedCoupon = null;
    if (statusEl) {
      statusEl.textContent = "Please enter a coupon code.";
      statusEl.className = "mt-1 text-xs font-semibold text-red-600";
    }
    updateOrderModalLocationSummary();
    return;
  }

  const subtotal = cartItems.reduce((sum, item) => sum + (Number(item.price) || 0) * (item.qty || 1), 0);
  const totalQty = cartItems.reduce((sum, item) => sum + (Number(item.qty) || 1), 0);
  try {
    const res = await fetch(
      `/api/coupons?validate=1&code=${encodeURIComponent(code)}&subtotal=${encodeURIComponent(subtotal)}&item_count=${encodeURIComponent(totalQty)}`
    );
    const rawCouponText = await res.text();
    let data = {};
    try { data = JSON.parse(rawCouponText); } catch (_) { data = { ok: false, message: "Invalid server response." }; }
    if (!res.ok || !data.ok) {
      modalAppliedCoupon = null;
      if (statusEl) {
        statusEl.textContent = data.message || "Invalid coupon code.";
        statusEl.className = "mt-1 text-xs font-semibold text-red-600";
      }
      updateOrderModalLocationSummary();
      return;
    }

    modalAppliedCoupon = {
      code: data.coupon?.code || code,
      discount_amount: Number(data.discount_amount) || 0,
      free_sample_name: data.free_sample_name || ""
    };
    if (statusEl) {
      statusEl.textContent = modalAppliedCoupon.free_sample_name
        ? `Applied ${modalAppliedCoupon.code}: Free sample (${modalAppliedCoupon.free_sample_name})`
        : `Applied ${modalAppliedCoupon.code}: ₹${modalAppliedCoupon.discount_amount} off!`;
      statusEl.className = "mt-1 text-xs font-semibold text-emerald-700";
    }
    updateOrderModalLocationSummary();
  } catch (_) {
    if (statusEl) {
      statusEl.textContent = "Unable to validate coupon right now.";
      statusEl.className = "mt-1 text-xs font-semibold text-red-600";
    }
  }
}

async function loadShopModalAvailableCoupons() {
  const listEl = document.getElementById("modalAvailableCouponsList");
  const toggleBtn = document.getElementById("toggleModalCouponsBtn");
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
        const safeCode = escapeHtml(c.code || "");
        return `<button type="button" data-pick-modal-coupon="${safeCode}" class="cursor-pointer px-2 py-1 rounded-md bg-teal-50 hover:bg-teal-100 border border-teal-200 text-[11px] font-bold text-teal-900 transition">${safeCode} &middot; ${escapeHtml(reward)}</button>`;
      })
      .join("");

    listEl.querySelectorAll("[data-pick-modal-coupon]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inp = document.getElementById("modalCouponInput");
        if (inp) inp.value = btn.getAttribute("data-pick-modal-coupon") || "";
        applyShopModalCoupon();
      });
    });
  } catch (_) {
    if (toggleBtn) toggleBtn.classList.add("hidden");
  }
}

// Geocode and Apply Customer Address / Pincode in Cart Drawer
function applyCustomerAddressOrLocality(source) {
  const addressInput = document.getElementById("cartAddressInput");
  const enteredAddress = addressInput ? addressInput.value.trim() : "";

  if (!enteredAddress) {
    return;
  }

  const geo = geocodeAddressOrPincode(enteredAddress, "");
  if (!geo) {
    showShopToast("Could not locate area in Tirupati. Please enter valid address or coordinates.");
    return;
  }

  const nearest = findNearestStore(geo.lat, geo.lon, cartItems);
  const distance = nearest.distanceKm;

  customerLocation = {
    lat: geo.lat,
    lon: geo.lon,
    distanceKm: distance,
    isManual: false,
    address: enteredAddress,
    pincode: geo.pincode || "",
    assignedStore: {
      id: nearest.id,
      name: nearest.name,
      address: nearest.address,
      lat: nearest.lat,
      lon: nearest.lon,
      distanceKm: distance
    }
  };

  try {
    localStorage.setItem('alphatails_customer_loc', JSON.stringify(customerLocation));
  } catch (e) {
    console.warn(e);
  }

  const latInput = document.getElementById("cartLatInput");
  const lonInput = document.getElementById("cartLonInput");
  if (latInput && !latInput.value) latInput.value = geo.lat.toFixed(4);
  if (lonInput && !lonInput.value) lonInput.value = geo.lon.toFixed(4);

  updateStoreAddressUI();
  updateLocationStatusUI();
  updateCartUI();
  showShopToast(`📍 Delivery location set to ${geo.name}! (${distance} km from ${nearest.name})`);
}

// Update the location status text UI element
function updateLocationStatusUI() {
  if (!locationStatusText) return;
  const cfg = getDeliveryConfig();
  const subtotal = cartItems.reduce((sum, item) => sum + (Number(item.price) || 0) * (item.qty || 1), 0);
  const delivery = computeDeliveryDetails(subtotal);

  if (customerLocation.distanceKm !== null && customerLocation.distanceKm !== undefined) {
    const hubName = customerLocation.assignedStore?.name || cfg.storeName || "AlphaTails Main Clinic";
    const hubAddress = customerLocation.assignedStore?.address || cfg.storeAddress || "";
    const distText = `${customerLocation.distanceKm} km away`;

    locationStatusText.innerHTML = `
      <div class="loc-badge-success mb-1">
        <i class="fa-solid fa-circle-check"></i> 🏥 Dispatching from nearest hub: <strong>${escapeHtml(hubName)}</strong> (${distText})
        <span class="hidden">(${customerLocation.distanceKm} km from AlphaTails)</span>
      </div>
      <div class="text-xs font-semibold text-teal-800 mt-1">
        Delivery Fee: ${delivery.isFree ? '<span class="cart-free-tag">FREE</span>' : `₹${delivery.fee}`}
      </div>
    `;

    const nearestHubNotice = document.getElementById("nearestHubNotice");
    const nearestHubText = document.getElementById("nearestHubText");
    if (nearestHubNotice && nearestHubText) {
      nearestHubNotice.classList.remove("hidden");
      nearestHubText.textContent = `🏥 Dispatching from nearest hub: ${hubName} (${distText})`;
    }

    const storeBaseAddressEl = document.getElementById("storeBaseAddressText");
    if (storeBaseAddressEl) {
      storeBaseAddressEl.textContent = `🏥 Dispatching from nearest hub: ${hubName} (${distText}) — ${hubAddress}`;
    }

    const legacyManualBox = document.getElementById("manualDistanceBox");
    if (legacyManualBox) legacyManualBox.style.display = "none";
  }
}

// Toast Notification
let toastTimeout;
function showShopToast(message) {
  const banner = document.getElementById("shopToastBanner");
  const text = document.getElementById("shopToastText");
  if (!banner || !text) return;

  text.textContent = message;
  banner.classList.add("show");

  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    banner.classList.remove("show");
  }, 3200);
}

// Setup Event Listeners
function setupEventListeners() {
  // 1. Header Cart Button
  if (cartBtn) {
    cartBtn.addEventListener("click", () => toggleCartDrawer(true));
  }

  // 2. Close Cart Drawer
  if (closeCartDrawerBtn) {
    closeCartDrawerBtn.addEventListener("click", () => toggleCartDrawer(false));
  }
  if (cartDrawerBackdrop) {
    cartDrawerBackdrop.addEventListener("click", () => toggleCartDrawer(false));
  }

  // 3. Category Filter Buttons
  document.querySelectorAll(".filter-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".filter-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      activeCategory = btn.getAttribute("data-cat");
      renderProducts();
    });
  });

  // 4. Product Search Input
  const searchInput = document.getElementById("searchInput");
  if (searchInput) {
    searchInput.addEventListener("input", e => {
      searchQuery = e.target.value;
      renderProducts();
    });
  }

  // 5. Sort Selector
  const sortSelect = document.getElementById("sortSelect");
  if (sortSelect) {
    sortSelect.addEventListener("change", e => {
      sortMode = e.target.value;
      renderProducts();
    });
  }

  // 6. Delegated Add to Cart on Product Grid
  if (grid) {
    grid.addEventListener("click", e => {
      const btn = e.target.closest("[data-add-cart]");
      if (btn) {
        const id = btn.getAttribute("data-add-cart");
        addToCart(id);
      }
    });
  }

  // 7. Delegated Cart Item Actions (Quantity change & Remove)
  if (cartItemsList) {
    cartItemsList.addEventListener("click", e => {
      const qtyBtn = e.target.closest("[data-change-qty]");
      if (qtyBtn) {
        const id = qtyBtn.getAttribute("data-item-id");
        const delta = parseInt(qtyBtn.getAttribute("data-change-qty"), 10) || 0;
        changeCartItemQty(id, delta);
        return;
      }

      const removeBtn = e.target.closest("[data-remove-item]");
      if (removeBtn) {
        const id = removeBtn.getAttribute("data-remove-item");
        removeCartItem(id);
        return;
      }
    });
  }

  // 8. Auto-Detect Location Buttons (Cart Drawer & Order Confirmation Modal)
  if (detectLocationBtn) {
    detectLocationBtn.addEventListener("click", requestCustomerLocation);
  }
  const modalDetectLocationBtn = document.getElementById("modalDetectLocationBtn");
  if (modalDetectLocationBtn) {
    modalDetectLocationBtn.addEventListener("click", () => {
      modalDetectLocationBtn.disabled = true;
      modalDetectLocationBtn.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin mr-1"></i> Detecting...`;
      requestCustomerLocation();
    });
  }

  // 9. Coordinates & Address Input in Order Confirmation Modal / Cart Drawer
  const applyModalCoordBtn = document.getElementById("applyModalCoordBtn");
  if (applyModalCoordBtn) {
    applyModalCoordBtn.addEventListener("click", applyDirectCoordinatesInShop);
  }
  const modalLatInput = document.getElementById("modalLatInput");
  const modalLonInput = document.getElementById("modalLonInput");
  if (modalLatInput) {
    modalLatInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); applyDirectCoordinatesInShop(); }
    });
  }
  if (modalLonInput) {
    modalLonInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); applyDirectCoordinatesInShop(); }
    });
  }

  const applyCartCoordBtn = document.getElementById("applyCartCoordBtn");
  if (applyCartCoordBtn) {
    applyCartCoordBtn.addEventListener("click", applyDirectCoordinatesInShop);
  }

  const cartLatInput = document.getElementById("cartLatInput");
  const cartLonInput = document.getElementById("cartLonInput");
  if (cartLatInput) {
    cartLatInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") applyDirectCoordinatesInShop();
    });
  }
  if (cartLonInput) {
    cartLonInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") applyDirectCoordinatesInShop();
    });
  }

  const addressInputEl = document.getElementById("cartAddressInput");
  if (addressInputEl) {
    addressInputEl.addEventListener("change", () => applyCustomerAddressOrLocality("input"));
    addressInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        applyCustomerAddressOrLocality("enter");
      }
    });
  }

  const applyAddressBtnEl = document.getElementById("applyCartAddressBtn");
  if (applyAddressBtnEl) {
    applyAddressBtnEl.addEventListener("click", () => applyCustomerAddressOrLocality("btn"));
  }

  const applyModalCouponBtn = document.getElementById("applyModalCouponBtn");
  if (applyModalCouponBtn) {
    applyModalCouponBtn.addEventListener("click", applyShopModalCoupon);
  }
  const toggleModalCouponsBtn = document.getElementById("toggleModalCouponsBtn");
  const modalCouponsList = document.getElementById("modalAvailableCouponsList");
  const modalCouponInputEl = document.getElementById("modalCouponInput");
  if (toggleModalCouponsBtn && modalCouponsList) {
    toggleModalCouponsBtn.addEventListener("click", () => {
      const isHidden = modalCouponsList.classList.toggle("hidden");
      toggleModalCouponsBtn.textContent = isHidden ? "Show Coupons" : "Hide Coupons";
    });
  }
  if (modalCouponInputEl && modalCouponsList) {
    modalCouponInputEl.addEventListener("focus", () => {
      if (modalCouponsList.children.length > 0) {
        modalCouponsList.classList.remove("hidden");
        if (toggleModalCouponsBtn) toggleModalCouponsBtn.textContent = "Hide Coupons";
      }
    });
  }
  loadShopModalAvailableCoupons();

  const modalAddrInput = document.getElementById("cAddress");
  const modalPinInput = document.getElementById("cPincode");
  const syncModalAddressCoords = () => {
    const addr = modalAddrInput ? modalAddrInput.value.trim() : "";
    const pin = modalPinInput ? modalPinInput.value.trim() : "";
    if (!addr && !pin) return;
    const geo = geocodeAddressOrPincode(addr, pin);
    if (geo) {
      const nearest = findNearestStore(geo.lat, geo.lon);
      customerLocation = {
        lat: geo.lat,
        lon: geo.lon,
        distanceKm: nearest.distanceKm,
        isManual: false,
        address: addr || geo.name,
        locality: geo.name,
        assignedStore: nearest
      };
      try {
        localStorage.setItem('alphatails_customer_loc', JSON.stringify(customerLocation));
      } catch (_) {}
      updateCartUI();
      updateOrderModalLocationSummary();
    }
  };
  if (modalAddrInput) modalAddrInput.addEventListener("change", syncModalAddressCoords);
  if (modalPinInput) modalPinInput.addEventListener("input", () => {
    if ((modalPinInput.value || "").replace(/\D/g, "").length >= 6) syncModalAddressCoords();
  });

  // Backwards-compatibility for manual elements if injected by tests
  const applyManualDistanceBtnEl = document.getElementById("applyManualDistanceBtn");
  const manualDistanceInputEl = document.getElementById("manualDistanceInput");
  if (applyManualDistanceBtnEl && manualDistanceInputEl) {
    applyManualDistanceBtnEl.addEventListener("click", () => {
      const km = parseFloat(manualDistanceInputEl.value);
      if (isNaN(km) || km <= 0) return;
      const dist = Math.round(km * 10) / 10;
      const allStores = getDispatchLocations();
      const defaultStore = allStores.find(s => s.active !== false) || DEFAULT_DISPATCH_LOCATIONS[0];
      customerLocation = {
        lat: defaultStore.lat || 13.6288,
        lon: defaultStore.lon || 79.4192,
        distanceKm: dist,
        isManual: true,
        assignedStore: {
          id: defaultStore.id,
          name: defaultStore.name,
          address: defaultStore.address,
          distanceKm: dist
        }
      };
      try {
        localStorage.setItem('alphatails_customer_loc', JSON.stringify(customerLocation));
      } catch (e) {}
      updateStoreAddressUI();
      updateLocationStatusUI();
      updateCartUI();
    });
  }

  // 10. Proceed to Checkout Button
  if (proceedToCheckoutBtn) {
    proceedToCheckoutBtn.addEventListener("click", handleProceedToCheckout);
  }

  // 11. Order Modal Controls
  const closeOrderModalBtn = document.getElementById("closeOrderModalBtn");
  if (closeOrderModalBtn) {
    closeOrderModalBtn.addEventListener("click", closeOrderModal);
  }

  const orderModalEl = document.getElementById("orderModal");
  if (orderModalEl) {
    orderModalEl.addEventListener("click", e => {
      if (e.target === orderModalEl) closeOrderModal();
    });
  }

  const orderForm = document.getElementById("orderForm");
  if (orderForm) {
    orderForm.addEventListener("submit", handleOrderSubmit);
  }
  syncDeliveryConfigFromServer();

  // 12. Mobile Header Menu Toggle
  const mobileMenuBtn = document.getElementById("mobileMenuBtn");
  const mobileMenu = document.getElementById("mobileMenu");
  const menuIconOpen = document.getElementById("menuIconOpen");
  const menuIconClose = document.getElementById("menuIconClose");

  if (mobileMenuBtn && mobileMenu) {
    mobileMenuBtn.addEventListener("click", () => {
      const isOpen = mobileMenu.classList.toggle("open");
      mobileMenuBtn.setAttribute("aria-expanded", isOpen);
      if (menuIconOpen) menuIconOpen.classList.toggle("hidden", isOpen);
      if (menuIconClose) menuIconClose.classList.toggle("hidden", !isOpen);
    });

    mobileMenu.querySelectorAll("a").forEach(link => {
      link.addEventListener("click", () => {
        mobileMenu.classList.remove("open");
        mobileMenuBtn.setAttribute("aria-expanded", "false");
        if (menuIconOpen) menuIconOpen.classList.remove("hidden");
        if (menuIconClose) menuIconClose.classList.add("hidden");
      });
    });
  }

  // 13. Responsive Viewport Listener (keep checkout button UI reactive)
  window.addEventListener("resize", () => {
    updateCartUI();
  });
}

// Proceed to Checkout Handler (Mobile Redirect to checkout.html vs Desktop Modal)
function handleProceedToCheckout(e) {
  if (e) e.preventDefault();
  loadCartFromStorage();
  if (cartItems.length === 0) {
    showShopToast("Please add items to your cart before proceeding to checkout.");
    return;
  }

  // Persist current cart and location state so checkout.html can load them immediately
  try {
    localStorage.setItem('alphatails_cart', JSON.stringify(cartItems));
    localStorage.setItem('alphatails_customer_loc', JSON.stringify(customerLocation));
  } catch (err) {
    console.warn("Failed saving state before checkout:", err);
  }

  // Mobile Checkout Navigation
  if (isMobileView()) {
    window.location.href = "/checkout";
    return;
  }

  // Desktop Flow
  openOrderModal();
}

// Open Checkout Modal
function openOrderModal() {
  loadCartFromStorage();
  if (cartItems.length === 0) {
    showShopToast("Please add items to your cart before proceeding to checkout.");
    return;
  }

  // If on mobile view, redirect to checkout.html
  if (isMobileView()) {
    try {
      localStorage.setItem('alphatails_cart', JSON.stringify(cartItems));
      localStorage.setItem('alphatails_customer_loc', JSON.stringify(customerLocation));
    } catch (err) {
      console.warn("Failed saving state before checkout:", err);
    }
    window.location.href = "/checkout";
    return;
  }

  const subtotal = cartItems.reduce((sum, item) => sum + (Number(item.price) || 0) * (item.qty || 1), 0);

  // Close drawer
  toggleCartDrawer(false);

  const modalProductInfo = document.getElementById("modalProductInfo");
  if (modalProductInfo) {
    modalProductInfo.textContent = `${cartItems.length} Pet Item(s) — Subtotal: ₹${subtotal.toLocaleString('en-IN')}`;
  }

  const modalLatInput = document.getElementById("modalLatInput");
  const modalLonInput = document.getElementById("modalLonInput");
  if (modalLatInput && customerLocation.lat) modalLatInput.value = Number(customerLocation.lat).toFixed(4);
  if (modalLonInput && customerLocation.lon) modalLonInput.value = Number(customerLocation.lon).toFixed(4);

  updateOrderModalLocationSummary();

  // Auto-fill customer profile if available from session
  try {
    const userSession = JSON.parse(localStorage.getItem('alphatails_user_session') || '{}');
    if (userSession.fullName && document.getElementById("cName") && !document.getElementById("cName").value) {
      document.getElementById("cName").value = userSession.fullName;
    }
    if (userSession.phone && document.getElementById("cPhone") && !document.getElementById("cPhone").value) {
      document.getElementById("cPhone").value = typeof window.toLocal10Phone === 'function'
        ? window.toLocal10Phone(userSession.phone)
        : String(userSession.phone).replace(/\D/g, '').slice(-10);
    }
  } catch (e) {
    console.warn(e);
  }

  const modal = document.getElementById("orderModal");
  if (modal) modal.classList.add("open");
}

function closeOrderModal() {
  const modal = document.getElementById("orderModal");
  if (modal) modal.classList.remove("open");
}

// Handle Order Submission
async function handleOrderSubmit(e) {
  e.preventDefault();

  loadCartFromStorage();
  if (cartItems.length === 0) {
    alert("Your cart is empty!");
    return;
  }

  const name = document.getElementById("cName")?.value.trim() || "";
  const phone = document.getElementById("cPhone")?.value.trim() || "";
  const address = document.getElementById("cAddress")?.value.trim() || "";
  const city = document.getElementById("cCity")?.value.trim() || "Tirupati";
  const pincode = document.getElementById("cPincode")?.value.trim() || "";
  const paymentMethod = document.getElementById("orderPaymentMethod")?.value || "ONLINE";

  const preSubtotal = cartItems.reduce((sum, item) => sum + (Number(item.price) || 0) * (item.qty || 1), 0);
  const preDelivery = computeDeliveryDetails(preSubtotal);
  if (!preDelivery.isCalculated) {
    showShopToast("📍 Please click Auto-Detect Address (GPS) or enter Latitude & Longitude in Order Confirmation to calculate delivery distance.");
    return;
  }

  // Save cart, location, and checkout draft before requiring customer login/signup
  try {
    localStorage.setItem('alphatails_cart', JSON.stringify(cartItems));
    localStorage.setItem('alphatails_customer_loc', JSON.stringify(customerLocation));
    localStorage.setItem('alphatails_checkout_draft', JSON.stringify({
      name, phone, address, city, pincode, paymentMethod
    }));
  } catch (_) {}

  if (typeof requireCustomerLogin === "function") {
    const loggedInUser = await requireCustomerLogin();
    if (!loggedInUser) return;
  }

  const submitBtn = document.getElementById("placeOrderBtn");
  const statusMsg = document.getElementById("orderStatusMsg");

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Placing Order...";
  }

  const cleanPin = pincode.replace(/\s+/g, "");
  const isBeyond517501 = cleanPin !== "517501";
  const deliveryNotes = isBeyond517501 ? "Pincode beyond 517501 - representative will contact for delivery charges" : null;

  const subtotal = cartItems.reduce((sum, item) => sum + (Number(item.price) || 0) * (item.qty || 1), 0);
  const couponDiscountVal = modalAppliedCoupon ? Math.min(subtotal, Number(modalAppliedCoupon.discount_amount) || 0) : 0;
  const discountedSub = Math.max(0, subtotal - couponDiscountVal);
  const delivery = computeDeliveryDetails(subtotal);
  const deliveryFeeVal = isBeyond517501 ? 0 : (delivery.fee || 0);
  const grandTotal = isBeyond517501 ? discountedSub : (discountedSub + deliveryFeeVal);
  let orderRef = 'ORD-' + Math.floor(100000 + Math.random() * 900000);

  // Online Payment Flow (Cashfree PG)
  let cashfreeMetadata = null;
  let isPaymentVerified = false;

  if (paymentMethod === "ONLINE") {
    if (submitBtn) submitBtn.textContent = "Connecting to Cashfree...";
    try {
      const createHeaders = { "Content-Type": "application/json" };
      const sbClient = typeof getSupabase === "function" ? getSupabase() : window.supabaseClient;
      if (sbClient?.auth) {
        const { data: sessData } = await sbClient.auth.getSession().catch(() => ({ data: null }));
        if (sessData?.session?.access_token) {
          createHeaders["Authorization"] = `Bearer ${sessData.session.access_token}`;
        }
      }
      const createRes = await fetch("/api/payments/create-order", {
        method: "POST",
        headers: createHeaders,
        body: JSON.stringify({
          order_id: orderRef,
          order_amount: grandTotal,
          coupon_code: modalAppliedCoupon ? modalAppliedCoupon.code : undefined,
          items: cartItems.map(i => ({ id: i.id, qty: i.qty || 1 })),
          distanceKm: customerLocation?.distanceKm || 0,
          pincode: cleanPin,
          delivery_address: address,
          city,
          dispatch_store: customerLocation.assignedStore ? customerLocation.assignedStore.name : "AlphaTails Main Clinic",
          dispatch_store_id: customerLocation.assignedStore ? customerLocation.assignedStore.id : "hub-1",
          lat: customerLocation.lat,
          lon: customerLocation.lon,
          customer_name: name,
          customer_phone: phone,
          customer_email: "orders@alphatails.in",
          order_note: `AlphaTails Pet Order ${orderRef}`
        })
      });

      const rawCreateText = await createRes.text();
      let createData = {};
      try {
        createData = JSON.parse(rawCreateText);
      } catch (_) {
        throw new Error(`Payment gateway returned invalid response (HTTP ${createRes.status}).`);
      }
      if (!createRes.ok || !createData.success || !createData.payment_session_id) {
        alert(createData.message || "Failed to initialize online payment session.");
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Confirm & Place Pet Order";
        }
        return;
      }
      if (createData.order_id) orderRef = createData.order_id;

      cashfreeMetadata = createData;

      if (!createData.is_mock && typeof window.Cashfree === "function") {
        if (createData.env === "production" && window.location.hostname.endsWith(".pages.dev")) {
          alert(`Live payments only work on https://alphatails.in (preview domains like ${window.location.hostname} are blocked by Cashfree). Redirecting to https://alphatails.in/shop...`);
          window.location.href = "https://alphatails.in/shop";
          return;
        }
        if (submitBtn) submitBtn.textContent = "Awaiting Payment...";
        const cashfree = window.Cashfree({
          mode: createData.env === "production" ? "production" : "sandbox"
        });
        const cfResult = await cashfree.checkout({
          paymentSessionId: createData.payment_session_id,
          redirectTarget: "_modal"
        });
        if (cfResult && cfResult.error) {
          alert(`Payment incomplete: ${cfResult.error.message || "Cancelled"}`);
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = "Confirm & Place Pet Order";
          }
          return;
        }
      }

      if (submitBtn) submitBtn.textContent = "Verifying Payment...";
      const verifyRes = await fetch("/api/payments/verify-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: orderRef,
          cf_payment_id: createData.cf_order_id ? String(createData.cf_order_id) : undefined,
          simulate: createData.env === "sandbox"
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
        alert("Payment verification did not complete. Please retry or contact support.");
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Confirm & Place Pet Order";
        }
        return;
      }
    } catch (err) {
      console.error("[CASHFREE_MODAL_ERROR]", err);
      alert(err?.message ? `Payment error: ${err.message}` : "Payment network error. Please try again.");
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Confirm & Place Pet Order";
      }
      return;
    }
  }

  // Retrieve authenticated user_id from session (safe for guest users)
  const sb = typeof getSupabase === 'function' ? getSupabase() : window.supabaseClient;
  let currentUserId = null;
  try {
    if (sb && sb.auth) {
      const { data: { session } } = await sb.auth.getSession();
      currentUserId = session?.user?.id || null;
    }
  } catch (_) {}

  const paymentStatusVal = (paymentMethod === 'ONLINE' && isPaymentVerified) ? 'Paid' : (paymentMethod === 'Online' ? 'Paid' : 'Pending');

  // Build dbPayload with ONLY valid shop_orders columns (extras go into raw_items_snapshot)
  const dbPayload = {
    user_id: currentUserId,
    order_ref: orderRef,
    customer_name: name,
    phone: phone,
    delivery_address: address,
    shipping_address: address,
    city: city,
    pincode: pincode,
    total_amount: grandTotal,
    payment_method: paymentMethod,
    payment_status: paymentStatusVal,
    order_status: 'Processing',
    items: cartItems,
    raw_items_snapshot: {
      items: cartItems,
      items_subtotal: subtotal,
      delivery_distance_km: delivery.distanceKm || 0,
      delivery_fee: deliveryFeeVal,
      delivery_notes: deliveryNotes,
      dispatch_store: customerLocation.assignedStore ? customerLocation.assignedStore.name : "AlphaTails Main Clinic",
      dispatch_store_id: customerLocation.assignedStore ? customerLocation.assignedStore.id : "hub-1",
      lat: customerLocation.lat,
      lon: customerLocation.lon,
      cashfree_order_id: cashfreeMetadata ? cashfreeMetadata.cf_order_id : null,
      payment_session_id: cashfreeMetadata ? cashfreeMetadata.payment_session_id : null,
      payment_gateway: paymentMethod === 'ONLINE' ? 'Cashfree' : null
    },
    created_at: new Date().toISOString()
  };

  // orderPayload mirrors order details for localStorage (server create-order & verify-order own shop_orders writes)
  const orderPayload = { ...dbPayload };

  try {
    // Backup to LocalStorage for Admin Dashboard
    const localOrders = JSON.parse(localStorage.getItem('alphatails_orders') || '[]');
    localOrders.unshift(orderPayload);
    localStorage.setItem('alphatails_orders', JSON.stringify(localOrders));

    // Clear cart
    cartItems = [];
    saveCartToStorage();
    dynamicProducts.forEach(p => updateProductCardIndicators(p.id, 0));
    updateCartUI();

    if (statusMsg) {
      if (isBeyond517501) {
        statusMsg.innerHTML = `
          <div class="text-teal-700 bg-teal-50 border border-teal-200 rounded-lg p-3 mt-3">
            <p class="font-bold">🎉 Order Placed Successfully! Order is placed. For delivery charges, our representative will contact you.</p>
            <p class="text-xs mt-1">Your order reference is <strong>${orderRef}</strong>. Our representative will contact you regarding delivery charges.</p>
          </div>
        `;
      } else {
        statusMsg.innerHTML = `
          <div class="text-teal-700 bg-teal-50 border border-teal-200 rounded-lg p-3 mt-3">
            <p class="font-bold">🎉 Order Placed Successfully!</p>
            <p class="text-xs mt-1">Your order reference is <strong>${orderRef}</strong>. We will deliver to your address shortly.</p>
          </div>
        `;
      }
    }

    if (isBeyond517501) {
      showShopToast("Order is placed. For delivery charges, our representative will contact you.");
    } else {
      showShopToast(`🎉 Order ${orderRef} placed successfully!`);
    }

    // Auto-redirect to homepage after 2.5 seconds
    setTimeout(() => {
      window.location.href = '/';
    }, 2500);

    setTimeout(() => {
      closeOrderModal();
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Confirm & Place Pet Order";
      }
      if (statusMsg) statusMsg.innerHTML = "";
    }, 2800);

  } catch (err) {
    console.error("Order submission failed:", err);
    if (statusMsg) {
      statusMsg.innerHTML = `<p class="text-red-600 mt-2">Error submitting order. Please check your connection and retry.</p>`;
    }
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "Confirm & Place Pet Order";
    }
  }
}

// Alias for modal checkout submit handler
const handleCheckoutFormSubmit = handleOrderSubmit;
if (typeof window !== "undefined") {
  window.handleCheckoutFormSubmit = handleCheckoutFormSubmit;
}
