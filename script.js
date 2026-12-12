// Pre-fetch admin-configured home hero banners immediately on script load
const homeBannersPromise = (typeof fetch === 'function')
  ? fetch('/api/home-banners', { cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .catch(() => null)
  : Promise.resolve(null);

// Homepage Featured Pet Products Data
const homeProducts = [
  {
    id: 'p1',
    name: 'Royal Canin Maxi Adult Dry Dog Food (4 kg)',
    category: 'dogfood',
    categoryLabel: 'Dog Food',
    price: 2890,
    mrp: 3400,
    discount: '15% OFF',
    rating: '4.9',
    image: 'https://images.unsplash.com/photo-1589924691995-400dc9ecc119?auto=format&fit=crop&w=600&q=80'
  },
  {
    id: 'p2',
    name: 'Bravecto Chewable Tick & Flea Tablet for Dogs',
    category: 'deworming',
    categoryLabel: 'Deworming & Tick',
    price: 1620,
    mrp: 1800,
    discount: '10% OFF',
    rating: '4.8',
    image: 'https://images.unsplash.com/photo-1601758228041-f3b2795255f1?auto=format&fit=crop&w=600&q=80'
  },
  {
    id: 'p3',
    name: 'Pedigree Pro Expert Nutrition Chicken & Rice (3 kg)',
    category: 'dogfood',
    categoryLabel: 'Dog Food',
    price: 1105,
    mrp: 1300,
    discount: '15% OFF',
    rating: '4.7',
    image: 'https://images.unsplash.com/photo-1568640347023-a616a30bc3bd?auto=format&fit=crop&w=600&q=80'
  },
  {
    id: 'p4',
    name: 'Drontal Plus Tasty Bone Deworming Tablets (Pack of 4)',
    category: 'deworming',
    categoryLabel: 'Deworming & Tick',
    price: 495,
    mrp: 550,
    discount: '10% OFF',
    rating: '4.9',
    image: 'https://images.unsplash.com/photo-1583337130417-3346a1be7dee?auto=format&fit=crop&w=600&q=80'
  }
];

let cart = JSON.parse(localStorage.getItem('alphatails_cart') || '[]');

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

document.addEventListener('DOMContentLoaded', () => {
  // 1. Mobile Hamburger Menu Toggle
  const mobileMenuBtn = document.getElementById('mobileMenuBtn');
  const mobileNav = document.getElementById('mobileNav');
  const hamburgerIcon = document.getElementById('hamburgerIcon');
  const closeIcon = document.getElementById('closeIcon');

  if (mobileMenuBtn && mobileNav) {
    mobileMenuBtn.addEventListener('click', () => {
      const isOpen = mobileNav.classList.toggle('open');
      mobileMenuBtn.setAttribute('aria-expanded', isOpen);
      if (hamburgerIcon) hamburgerIcon.classList.toggle('hidden', isOpen);
      if (closeIcon) closeIcon.classList.toggle('hidden', !isOpen);
    });
  }

  // Close mobile nav on link click
  document.querySelectorAll('#mobileNav a').forEach(link => {
    link.addEventListener('click', () => {
      if (mobileNav && mobileNav.classList.contains('open')) {
        mobileNav.classList.remove('open');
        if (mobileMenuBtn) mobileMenuBtn.setAttribute('aria-expanded', 'false');
        if (hamburgerIcon) hamburgerIcon.classList.remove('hidden');
        if (closeIcon) closeIcon.classList.add('hidden');
      }
    });
  });

  // 2. Bento Card Navigation Links
  document.querySelectorAll('[data-href]').forEach(el => {
    el.addEventListener('click', () => {
      window.location.href = el.getAttribute('data-href');
    });
  });

  // 3. Cart Drawer Toggle Controls
  const cartNavBtn = document.getElementById('cartNavBtn');
  const closeCartDrawerBtn = document.getElementById('closeCartDrawerBtn');
  const cartDrawerBackdrop = document.getElementById('cartDrawerBackdrop');
  const checkoutCartBtn = document.getElementById('checkoutCartBtn');

  if (cartNavBtn) cartNavBtn.addEventListener('click', toggleCartDrawer);
  if (closeCartDrawerBtn) closeCartDrawerBtn.addEventListener('click', toggleCartDrawer);
  if (cartDrawerBackdrop) cartDrawerBackdrop.addEventListener('click', toggleCartDrawer);
  if (checkoutCartBtn) checkoutCartBtn.addEventListener('click', checkoutCart);

  // 4. Shop Category Filter Tabs
  document.querySelectorAll('.shop-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      filterProducts(tab.getAttribute('data-cat') || 'all');
    });
  });

  // 5. Booking Modal Controls
  const closeBookingModalBtn = document.getElementById('closeBookingModalBtn');
  const bookingForm = document.getElementById('bookingForm');
  if (closeBookingModalBtn) closeBookingModalBtn.addEventListener('click', closeBookingModal);
  if (bookingForm) bookingForm.addEventListener('submit', submitBookingForm);

  // 6. Delegated Cart Add Buttons
  const productGrid = document.getElementById('productGrid');
  if (productGrid) {
    productGrid.addEventListener('click', e => {
      const btn = e.target.closest('[data-add-home-cart]');
      if (btn) {
        addToCart(btn.getAttribute('data-add-home-cart'));
      }
    });
  }

  // 7. Delegated Cart Qty Buttons in Drawer
  const cartItemsList = document.getElementById('cartItemsList');
  if (cartItemsList) {
    cartItemsList.addEventListener('click', e => {
      const btn = e.target.closest('[data-change-qty]');
      if (btn) {
        const id = btn.getAttribute('data-item-id');
        const delta = parseInt(btn.getAttribute('data-change-qty'), 10) || 0;
        changeQty(id, delta);
      }
    });
  }

  // 8. Safe Image Fallbacks
  setupImageFallbacks();

  // 9. Render Homepage Product Preview Grid & Update Cart UI
  renderHomeProducts('all');
  updateCartUI();

  // 10. Load Admin-Configurable Home Hero Banners
  loadHomeBanners();
});

function applyHomeBannersData(banners) {
  if (!banners) return;
  const applyBanner = (prefix, item) => {
    if (!item) return;
    const imgEl = document.getElementById(`${prefix}Img`);
    const badgeEl = document.getElementById(`${prefix}Badge`);
    const titleEl = document.getElementById(`${prefix}Title`);
    const subEl = document.getElementById(`${prefix}Subtitle`);
    if (imgEl && item.image_url) {
      const revealImg = () => imgEl.classList.remove('opacity-0');
      if (imgEl.getAttribute('src') !== item.image_url) {
        imgEl.addEventListener('load', revealImg, { once: true });
        imgEl.addEventListener('error', revealImg, { once: true });
        imgEl.src = item.image_url;
      }
      if (imgEl.complete) revealImg();
    }
    if (badgeEl && item.badge) badgeEl.textContent = item.badge;
    if (titleEl && item.title) titleEl.textContent = item.title;
    if (subEl && item.subtitle) subEl.textContent = item.subtitle;
  };

  applyBanner('homeBannerVet', banners.vet);
  applyBanner('homeBannerGrooming', banners.grooming);
  applyBanner('homeBannerStore', banners.store);
}

async function loadHomeBanners() {
  try {
    const cachedRaw = localStorage.getItem('alphatails_home_banners');
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw);
      if (cached) applyHomeBannersData(cached);
    }
  } catch (_) {}

  try {
    const data = await homeBannersPromise;
    const banners = data?.banners;
    if (!banners) return;
    applyHomeBannersData(banners);
    try {
      localStorage.setItem('alphatails_home_banners', JSON.stringify(banners));
    } catch (_) {}
  } catch (_) {}
}

function setupImageFallbacks() {
  document.querySelectorAll('img[data-fallback]').forEach(img => {
    img.addEventListener('error', () => {
      if (!img.dataset.fallbackLoaded) {
        img.dataset.fallbackLoaded = 'true';
        img.src = img.getAttribute('data-fallback');
      }
    }, { once: true });
  });
}

// Render Products in #productGrid
function renderHomeProducts(filterCat = 'all') {
  const grid = document.getElementById('productGrid');
  if (!grid) return;

  const normCat = (c) => String(c || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
  const targetNorm = normCat(filterCat);
  const filtered = filterCat === 'all'
    ? homeProducts
    : homeProducts.filter(item => normCat(item.category) === targetNorm);

  grid.innerHTML = filtered.map(product => {
    const safeName = escapeHtml(product.name);
    const safeCat = escapeHtml(product.categoryLabel);
    const safeRating = escapeHtml(product.rating);
    const safeDiscount = escapeHtml(product.discount);
    const safeImage = escapeHtml(product.image);
    const safeId = escapeHtml(product.id);
    return `
    <div class="product-card">
      <div>
        <div class="product-image-wrap">
          <img src="${safeImage}" alt="${safeName}" data-fallback="https://placehold.co/400x300/0f766e/ffffff?text=AlphaTails+Product">
        </div>
        <div class="product-info">
          <div class="product-meta">
            <span class="product-cat">${safeCat}</span>
            <span>In Stock</span>
          </div>
          <h3 class="product-title">${safeName}</h3>
        </div>
      </div>
      <div class="product-footer">
        <div>
          <span class="price-current">₹${Number(product.price).toLocaleString('en-IN')}</span>
          <span class="price-mrp">₹${Number(product.mrp).toLocaleString('en-IN')}</span>
        </div>
        <button data-add-home-cart="${safeId}" class="add-cart-btn">+ Add</button>
      </div>
    </div>
  `;
  }).join('');

  setupImageFallbacks();
}

// Category Tab Filter on Homepage
function filterProducts(category) {
  const tabs = document.querySelectorAll('.shop-tab');
  tabs.forEach(tab => {
    if (tab.dataset.cat === category) {
      tab.className = 'shop-tab px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-[#0f766e] text-white transition';
    } else {
      tab.className = 'shop-tab px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-[#f0fdfa] text-[#023047] border border-[#ccfbf1] hover:bg-[#0f766e]/10 transition';
    }
  });
  renderHomeProducts(category);
}

// Add Item to Cart
function addToCart(productId) {
  const product = homeProducts.find(p => p.id === productId);
  if (!product) return;

  const existing = cart.find(item => item.id === productId);
  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({ ...product, qty: 1 });
  }

  saveCart();
  updateCartUI();
  showToast(`${product.name} added to cart!`);
}

// Remove or Update Item Quantity
function changeQty(productId, delta) {
  const index = cart.findIndex(item => item.id === productId);
  if (index === -1) return;

  cart[index].qty += delta;
  if (cart[index].qty <= 0) {
    cart.splice(index, 1);
  }

  saveCart();
  updateCartUI();
}

function saveCart() {
  localStorage.setItem('alphatails_cart', JSON.stringify(cart));
  const totalCount = cart.reduce((sum, item) => sum + item.qty, 0);
  localStorage.setItem('alphatails_cart_count', totalCount);
}

function updateCartUI() {
  const cartCountBadge = document.getElementById('cartCount');
  const totalCount = cart.reduce((sum, item) => sum + item.qty, 0);

  if (cartCountBadge) {
    cartCountBadge.textContent = totalCount;
  }

  const cartItemsList = document.getElementById('cartItemsList');
  const cartTotalPrice = document.getElementById('cartTotalPrice');
  if (!cartItemsList || !cartTotalPrice) return;

  if (cart.length === 0) {
    cartItemsList.innerHTML = `
      <div class="text-center py-12 text-slate-400">
        <p class="text-sm font-semibold">Your AlphaTails cart is empty.</p>
      </div>
    `;
    cartTotalPrice.textContent = '₹0';
    return;
  }

  const totalAmount = cart.reduce((sum, item) => sum + item.price * item.qty, 0);
  cartTotalPrice.textContent = `₹${totalAmount.toLocaleString('en-IN')}`;

  cartItemsList.innerHTML = cart.map(item => {
    const safeName = escapeHtml(item.name);
    const safeImage = escapeHtml(item.image);
    const safeId = escapeHtml(item.id);
    const safeQty = parseInt(item.qty, 10) || 1;
    const safePrice = (Number(item.price) || 0) * safeQty;
    return `
    <div class="flex items-center justify-between gap-3 p-3 rounded-2xl border border-slate-100 bg-slate-50/60">
      <img src="${safeImage}" alt="${safeName}" class="w-14 h-14 rounded-xl object-cover shrink-0">
      <div class="flex-1 min-w-0">
        <h4 class="text-xs font-bold text-[#023047] truncate">${safeName}</h4>
        <p class="text-xs font-extrabold text-[#0f766e] mt-0.5">₹${safePrice.toLocaleString('en-IN')}</p>
      </div>
      <div class="flex items-center gap-2">
        <button type="button" data-change-qty="-1" data-item-id="${safeId}" class="w-7 h-7 rounded-lg bg-white border border-slate-200 font-bold text-xs">-</button>
        <span class="text-xs font-bold w-4 text-center">${safeQty}</span>
        <button type="button" data-change-qty="1" data-item-id="${safeId}" class="w-7 h-7 rounded-lg bg-white border border-slate-200 font-bold text-xs">+</button>
      </div>
    </div>
  `;
  }).join('');
}

// Slide-Over Cart Drawer Toggle
function toggleCartDrawer() {
  const drawer = document.getElementById('cartDrawer');
  const backdrop = document.getElementById('cartDrawerBackdrop');
  if (!drawer || !backdrop) return;

  const isClosed = drawer.classList.contains('translate-x-full');
  drawer.classList.toggle('translate-x-full', !isClosed);
  backdrop.classList.toggle('hidden', !isClosed);
}

function checkoutCart() {
  if (cart.length === 0) {
    showToast('Please add items to your cart first.');
    return;
  }
  window.location.href = '/shop';
}

// Booking Modal Controls
function closeBookingModal() {
  const modal = document.getElementById('bookingModal');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
}

function submitBookingForm(event) {
  event.preventDefault();
  closeBookingModal();
  showToast('Appointment request received! Our team will call you shortly.');
}

// Toast Notification Helper
function showToast(message) {
  const banner = document.getElementById('toastBanner');
  const text = document.getElementById('toastMessage');
  if (!banner || !text) return;

  text.textContent = message;
  banner.classList.remove('hidden');
  banner.classList.add('flex');

  setTimeout(() => {
    banner.classList.add('hidden');
    banner.classList.remove('flex');
  }, 3000);
}
