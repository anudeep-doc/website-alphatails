// product.js - Dedicated Product Detail Page Controller

let currentProduct = null;

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDateDisplay(val) {
  if (!val) return "Not Specified";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function updateProductPageCartCount() {
  try {
    const cart = JSON.parse(localStorage.getItem("alphatails_cart") || "[]");
    const total = cart.reduce((sum, item) => sum + (Number(item.qty) || 1), 0);
    const el = document.getElementById("productPageCartCount");
    if (el) el.textContent = String(total);
  } catch (_) {}
}

function addProductToCart(goToCheckout = false) {
  if (!currentProduct) return;
  let cart = [];
  try {
    cart = JSON.parse(localStorage.getItem("alphatails_cart") || "[]");
  } catch (_) {
    cart = [];
  }

  const existing = cart.find((c) => String(c.id) === String(currentProduct.id));
  if (existing) {
    existing.qty = (Number(existing.qty) || 1) + 1;
  } else {
    cart.push({
      id: currentProduct.id,
      name: currentProduct.name,
      price: Number(currentProduct.price),
      image: currentProduct.image_url || "",
      qty: 1
    });
  }

  localStorage.setItem("alphatails_cart", JSON.stringify(cart));
  const count = cart.reduce((sum, item) => sum + (Number(item.qty) || 1), 0);
  localStorage.setItem("alphatails_cart_count", String(count));
  updateProductPageCartCount();

  if (goToCheckout) {
    window.location.href = "/checkout";
  } else {
    const btn = document.getElementById("pdAddToCartBtn");
    if (btn) {
      btn.innerHTML = `<i class="fa-solid fa-circle-check"></i> Added to Cart`;
      setTimeout(() => {
        btn.innerHTML = `<i class="fa-solid fa-cart-plus"></i> Add to Cart`;
      }, 1500);
    }
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  updateProductPageCartCount();

  const mobileMenuBtn = document.getElementById("mobileMenuBtn");
  const mobileMenu = document.getElementById("mobileMenu");
  const menuIconOpen = document.getElementById("menuIconOpen");
  const menuIconClose = document.getElementById("menuIconClose");
  if (mobileMenuBtn && mobileMenu) {
    mobileMenuBtn.addEventListener("click", () => {
      const isOpen = mobileMenu.classList.toggle("active");
      mobileMenuBtn.setAttribute("aria-expanded", String(isOpen));
      if (menuIconOpen) menuIconOpen.classList.toggle("hidden", isOpen);
      if (menuIconClose) menuIconClose.classList.toggle("hidden", !isOpen);
    });
  }

  if (typeof window.ensureSupabaseClient === "function") {
    await window.ensureSupabaseClient();
  }

  const loadingEl = document.getElementById("productLoading");
  const errorEl = document.getElementById("productError");
  const errorTextEl = document.getElementById("productErrorText");
  const cardEl = document.getElementById("productDetailCard");

  const params = new URLSearchParams(window.location.search);
  const idParam = (params.get("id") || "").trim();
  const pathParts = window.location.pathname.replace(/\/+$/, "").split("/").filter(Boolean);
  const slugParam = pathParts[0] === "product" && pathParts[1] ? decodeURIComponent(pathParts[1]) : (params.get("slug") || "").trim();

  if (!idParam && !slugParam) {
    if (loadingEl) loadingEl.classList.add("hidden");
    if (errorEl) errorEl.classList.remove("hidden");
    return;
  }

  try {
    const sb = (typeof getSupabase === "function" ? getSupabase() : null) || window.supabaseClient;
    if (!sb) throw new Error("Database connection unavailable.");

    let query = sb.from("products").select("*");
    if (idParam) {
      query = query.eq("id", idParam);
    } else {
      query = query.eq("slug", slugParam);
    }

    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Product not found in catalog.");

    currentProduct = data;
    document.title = `${data.name} | AlphaTails Pet Care`;

    document.getElementById("pdImage").src = data.image_url || "";
    document.getElementById("pdImage").alt = data.name;

    const catEl = document.getElementById("pdCategory");
    const catVal = String(data.category || "").trim();
    if (catEl) {
      if (catVal) catEl.textContent = catVal;
      else catEl.classList.add("hidden");
    }

    const badgeEl = document.getElementById("pdBadge");
    const badgeVal = String(data.badge || "").trim();
    if (badgeEl) {
      if (badgeVal) badgeEl.textContent = badgeVal;
      else badgeEl.classList.add("hidden");
    }

    const brandEl = document.getElementById("pdBrand");
    const brandVal = String(data.brand || "").trim();
    if (brandEl) {
      if (brandVal) brandEl.textContent = brandVal;
      else brandEl.classList.add("hidden");
    }

    document.getElementById("pdName").textContent = data.name;

    const price = Number(data.price) || 0;
    const mrp = Number(data.mrp) || 0;
    document.getElementById("pdPrice").textContent = `₹${price.toLocaleString("en-IN")}`;
    const mrpEl = document.getElementById("pdMrp");
    const discEl = document.getElementById("pdDiscount");
    if (mrp > price) {
      mrpEl.textContent = `₹${mrp.toLocaleString("en-IN")}`;
      const pct = Math.round(((mrp - price) / mrp) * 100);
      discEl.textContent = `${pct}% OFF`;
      discEl.classList.remove("hidden");
    } else {
      mrpEl.classList.add("hidden");
    }

    const descBox = document.getElementById("pdDescBox");
    const descText = String(data.description || "").trim();
    if (descText) {
      document.getElementById("pdDescription").textContent = descText;
    } else if (descBox) {
      descBox.classList.add("hidden");
    }

    const toggleOptionalSpec = (cardId, valId, val) => {
      const card = document.getElementById(cardId);
      const valEl = document.getElementById(valId);
      const clean = String(val || "").trim();
      if (clean && valEl) {
        valEl.textContent = clean;
      } else if (card) {
        card.classList.add("hidden");
      }
    };

    toggleOptionalSpec("pdSkuCard", "pdSku", data.sku);
    toggleOptionalSpec("pdWeightCard", "pdWeight", data.weight);
    toggleOptionalSpec("pdMfdCard", "pdMfd", data.mfd_date ? formatDateDisplay(data.mfd_date) : "");
    toggleOptionalSpec("pdExpCard", "pdExp", data.exp_date ? formatDateDisplay(data.exp_date) : "");
    toggleOptionalSpec("pdPetTypeCard", "pdPetType", data.pet_type || data.pet_category);

    const hasStockVal = data.stock !== undefined && data.stock !== null || data.stock_quantity !== undefined && data.stock_quantity !== null;
    const stockCard = document.getElementById("pdStockCard");
    const stockEl = document.getElementById("pdStock");
    if (hasStockVal && stockEl) {
      const stockCount = data.stock !== undefined && data.stock !== null ? Number(data.stock) : Number(data.stock_quantity || 0);
      if (stockCount > 0) {
        stockEl.textContent = `In Stock (${stockCount})`;
      } else {
        stockEl.textContent = "Out of Stock";
        stockEl.className = "text-sm font-extrabold text-red-600";
      }
    } else if (stockCard) {
      stockCard.classList.add("hidden");
    }

    document.getElementById("pdAddToCartBtn")?.addEventListener("click", () => addProductToCart(false));
    document.getElementById("pdBuyNowBtn")?.addEventListener("click", () => addProductToCart(true));

    if (loadingEl) loadingEl.classList.add("hidden");
    if (cardEl) cardEl.classList.remove("hidden");

    const descEl = document.getElementById("pdDescription");
    const descToggleBtn = document.getElementById("pdDescToggleBtn");
    const specsGrid = document.getElementById("pdSpecsGrid");
    if (descEl && descToggleBtn) {
      const isLongDesc = descEl.scrollHeight > descEl.clientHeight + 2 || descText.length > 160;
      if (isLongDesc) {
        descToggleBtn.classList.remove("hidden");
        let isExpanded = false;
        descToggleBtn.addEventListener("click", () => {
          isExpanded = !isExpanded;
          descEl.classList.toggle("line-clamp-3", !isExpanded);
          if (specsGrid) specsGrid.classList.toggle("hidden", isExpanded);
          descToggleBtn.innerHTML = isExpanded
            ? `<span>Read less</span><i class="fa-solid fa-chevron-up text-[10px]"></i>`
            : `<span>Read more</span><i class="fa-solid fa-chevron-down text-[10px]"></i>`;
        });
      }
    }

    await loadRecommendedProducts(sb, data);
  } catch (err) {
    if (loadingEl) loadingEl.classList.add("hidden");
    if (errorTextEl) errorTextEl.textContent = err.message || "Could not load product.";
    if (errorEl) errorEl.classList.remove("hidden");
  }
});

async function loadRecommendedProducts(sb, current) {
  const section = document.getElementById("recommendedProductsSection");
  const track = document.getElementById("recommendedProductsTrack");
  const subtitleEl = document.getElementById("recommendedSubtitle");
  if (!section || !track || !sb || !current) return;

  try {
    const { data: rawRows, error } = await sb
      .from("products")
      .select("*")
      .neq("id", current.id)
      .limit(40);

    const rows = Array.isArray(rawRows) ? rawRows.filter((item) => item && item.is_active !== false) : [];
    if (error || rows.length === 0) return;

    const currentCat = String(current.category || "").trim().toLowerCase();
    const currentName = String(current.name || "").trim().toLowerCase();
    const currentPet = String(current.pet_type || "").trim().toLowerCase();

    const isFoodProduct =
      currentCat.includes("food") || /\b(food|kibble|meal|diet)\b/i.test(currentName);
    const isDog =
      currentPet.includes("dog") || currentCat.includes("dog") || /\b(dog|puppy)\b/i.test(currentName);
    const isCat =
      currentPet.includes("cat") || currentCat.includes("cat") || /\b(cat|kitten)\b/i.test(currentName);

    const isTreatItem = (item) => {
      const text = `${item.category || ""} ${item.name || ""}`.toLowerCase();
      return /\b(treat|treats|chew|chews|biscuit|biscuits|snack|snacks|jerky|stick|sticks)\b/.test(text);
    };

    const isFoodItem = (item) => {
      const cat = String(item.category || "").toLowerCase();
      const name = String(item.name || "").toLowerCase();
      return !isTreatItem(item) && (cat.includes("food") || /\b(food|kibble|meal|diet)\b/.test(name));
    };

    const matchesPet = (item) => {
      const pet = String(item.pet_type || "").toLowerCase();
      const text = `${item.category || ""} ${item.name || ""} ${pet}`.toLowerCase();
      if (isDog) return text.includes("dog") || text.includes("puppy") || pet === "all" || !pet;
      if (isCat) return text.includes("cat") || text.includes("kitten") || pet === "all" || !pet;
      return true;
    };

    const getRank = (item) => {
      if (isFoodProduct) {
        if (isTreatItem(item)) return matchesPet(item) ? 0 : 1;
        if (!isFoodItem(item)) return matchesPet(item) ? 2 : 3;
        return 4; // deprioritize other food when viewing dog/cat food
      }
      const itemCat = String(item.category || "").trim().toLowerCase();
      if (currentCat && itemCat === currentCat) return 0;
      return matchesPet(item) ? 1 : 2;
    };

    const sorted = [...rows].sort((a, b) => getRank(a) - getRank(b)).slice(0, 24);

    track.classList.toggle("grid-rows-1", sorted.length <= 4);
    track.classList.toggle("grid-rows-2", sorted.length > 4);

    if (subtitleEl && isFoodProduct) {
      subtitleEl.textContent = "Pair this meal with tasty treats & essentials";
    }

    track.innerHTML = sorted
      .map((item) => {
        const safeId = encodeURIComponent(String(item.id || ""));
        const safeName = escapeHtml(item.name || "Pet Essential");
        const safeCat = escapeHtml(item.category || "Pet Care");
        const safeBadge = escapeHtml(String(item.badge || "").trim());
        const safeImg = escapeHtml(item.image_url || "images/shop-placeholder.png");
        const price = Number(item.price || 0);
        const mrp = Number(item.mrp || 0);

        return `
          <a href="/product?id=${safeId}" class="product-card cursor-pointer w-full snap-start flex flex-col justify-between bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm hover:shadow-md transition p-0">
            <div class="relative bg-white h-36 sm:h-48 overflow-hidden flex items-center justify-center p-2">
              <img src="${safeImg}" alt="${safeName}" loading="lazy" class="w-full h-full object-contain transition-transform duration-300 hover:scale-105" />
              ${safeBadge ? `<span class="absolute top-2.5 left-2.5 bg-[#0f766e] text-white text-[11px] font-bold px-2 py-0.5 rounded-full shadow">${safeBadge}</span>` : ""}
            </div>
            <div class="p-3 sm:p-4 flex-1 flex flex-col justify-between gap-1.5 border-t border-slate-100">
              <div>
                <span class="inline-block text-[11px] font-semibold text-[#0f766e] mb-1">${safeCat}</span>
                <h3 class="text-xs sm:text-sm font-bold text-[#023047] leading-snug line-clamp-2">${safeName}</h3>
              </div>
              <div class="flex items-baseline gap-1.5 pt-1">
                <span class="text-sm sm:text-base font-extrabold text-[#023047]">&#8377;${price.toLocaleString("en-IN")}</span>
                ${mrp > price ? `<span class="text-xs text-slate-400 line-through">&#8377;${mrp.toLocaleString("en-IN")}</span>` : ""}
              </div>
            </div>
          </a>
        `;
      })
      .join("");

    const leftBtn = document.getElementById("recSlideLeftBtn");
    const rightBtn = document.getElementById("recSlideRightBtn");
    leftBtn?.addEventListener("click", () => {
      track.scrollBy({ left: -320, behavior: "smooth" });
    });
    rightBtn?.addEventListener("click", () => {
      track.scrollBy({ left: 320, behavior: "smooth" });
    });

    section.classList.remove("hidden");
  } catch (_) {}
}
