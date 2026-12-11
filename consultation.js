// consultation.js - Veterinary Consultation Page Logic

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

  // Restore saved consultation draft after login/signup redirect
  try {
    const rawDraft = localStorage.getItem('alphatails_consult_draft');
    if (rawDraft) {
      const draft = JSON.parse(rawDraft);
      if (draft.service) openBookingModal(draft.service);
      const ownerEl = document.getElementById('consultOwnerName');
      const phoneEl = document.getElementById('consultPhone');
      const dateEl = document.getElementById('consultDate');
      if (ownerEl && draft.ownerName) ownerEl.value = draft.ownerName;
      if (phoneEl && draft.phone) {
        phoneEl.value = typeof window.toLocal10Phone === 'function'
          ? window.toLocal10Phone(draft.phone)
          : String(draft.phone).replace(/\D/g, '').slice(-10);
      }
      if (dateEl && draft.preferredDate) dateEl.value = draft.preferredDate;
    }
  } catch (_) {}

  // Prefill consultation owner name & 10-digit phone (without +91) from logged-in Supabase session
  (async () => {
    try {
      const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) ||
        (typeof getSupabase === 'function' ? getSupabase() : null) ||
        window.supabaseClient;
      if (!sb?.auth) return;
      const { data: { session } } = await sb.auth.getSession();
      if (!session?.user) return;
      const user = session.user;
      const toLocal10 = (v) => typeof window.toLocal10Phone === 'function'
        ? window.toLocal10Phone(v)
        : String(v || '').replace(/\D/g, '').slice(-10);
      const ownerEl = document.getElementById('consultOwnerName');
      const phoneEl = document.getElementById('consultPhone');
      if (ownerEl && !ownerEl.value && user.user_metadata?.full_name) ownerEl.value = user.user_metadata.full_name;
      if (phoneEl && !phoneEl.value) {
        const p = toLocal10(user.user_metadata?.phone || user.phone);
        if (p) phoneEl.value = p;
      }
      const { data: profile } = await sb.from('customer_profiles').select('full_name, phone').eq('id', user.id).maybeSingle();
      if (profile) {
        if (ownerEl && !ownerEl.value && profile.full_name) ownerEl.value = profile.full_name;
        if (phoneEl && profile.phone) {
          const cp = toLocal10(profile.phone);
          if (cp) phoneEl.value = cp;
        }
      }
    } catch (_) {}
  })();

  // Close mobile menu when clicking a link inside it
  const mobileLinks = document.querySelectorAll('#mobileNav a');
  mobileLinks.forEach(link => {
    link.addEventListener('click', () => {
      if (mobileNav && mobileNav.classList.contains('open')) {
        mobileNav.classList.remove('open');
        if (mobileMenuBtn) mobileMenuBtn.setAttribute('aria-expanded', 'false');
        if (hamburgerIcon) hamburgerIcon.classList.remove('hidden');
        if (closeIcon) closeIcon.classList.add('hidden');
      }
    });
  });

  // 2. Sync Cart Count Badge from LocalStorage
  const cartCountBadge = document.getElementById('cartCount');
  const savedCartCount = localStorage.getItem('alphatails_cart_count');
  if (cartCountBadge && savedCartCount !== null) {
    cartCountBadge.textContent = savedCartCount;
  }

  // 3. Cart Navigation Button
  const cartNavBtn = document.getElementById('cartNavBtn');
  if (cartNavBtn) {
    cartNavBtn.addEventListener('click', () => {
      window.location.href = '/shop';
    });
  }

  // 4. Sync Admin-configured Home Visit Fee from Supabase & attach Visit Mode listeners
  syncConsultHomeVisitFee();
  document.querySelectorAll('input[name="consultVisitMode"]').forEach(r => {
    r.addEventListener('change', refreshConsultTotalPrice);
  });

  // 4b. Modal Triggers via Data Attributes
  document.querySelectorAll('[data-consult-service]').forEach(el => {
    el.addEventListener('click', () => {
      const service = el.getAttribute('data-consult-service');
      const fee = Number(el.getAttribute('data-consult-fee') || 299);
      openBookingModal(service, fee);
    });
  });

  // 5. Close Modal Button & Backdrop
  const closeBtn = document.getElementById('closeConsultModalBtn');
  if (closeBtn) {
    closeBtn.addEventListener('click', closeBookingModal);
  }

  const modal = document.getElementById('bookingModal');
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeBookingModal();
    });
  }

  // 6. Consultation Form Submission & Live Date Block Check
  const form = document.getElementById('consultationForm');
  if (form) {
    form.addEventListener('submit', handleBookingSubmit);
  }
  const consultDateEl = document.getElementById('consultDate');
  if (consultDateEl) {
    consultDateEl.addEventListener('change', () => checkConsultationDateBlocked(consultDateEl.value));
  }

  // 7. Safe Image Fallbacks
  document.querySelectorAll('img[data-fallback]').forEach(img => {
    img.addEventListener('error', () => {
      if (!img.dataset.fallbackLoaded) {
        img.dataset.fallbackLoaded = 'true';
        img.src = img.dataset.fallback;
      }
    }, { once: true });
  });
});

let consultHomeVisitFee = 399;
let consultHomeVisitAdvance = 100;
let consultBasePrice = 0;

async function syncConsultHomeVisitFee() {
  try {
    const slotRes = await fetch('/api/slots', { cache: 'no-store' });
    const slotData = await slotRes.json().catch(() => ({}));
    if (slotRes.ok && slotData.ok && slotData.homeVisitAdvance !== undefined) {
      const adv = Number(slotData.homeVisitAdvance);
      if (Number.isFinite(adv) && adv >= 0) consultHomeVisitAdvance = adv;
    }
  } catch (_) {}
  try {
    const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) ||
      (typeof getSupabase === 'function' ? getSupabase() : null) ||
      window.supabaseClient;
    if (!sb) { refreshConsultTotalPrice(); return; }
    const { data, error } = await sb.from('services').select('*').eq('is_active', true);
    if (!error && Array.isArray(data)) {
      const homeSrv = data.find(s =>
        String(s.category || '').toLowerCase() === 'vet at home' ||
        String(s.name || '').toLowerCase().includes('vet at home')
      );
      const fee = Number(homeSrv?.price ?? homeSrv?.base_price);
      if (fee > 0) {
        consultHomeVisitFee = fee;
        const lbl = document.getElementById('consultHomeFeeLabel');
        if (lbl) lbl.textContent = `+ ₹${fee}/-`;
        const homeCardFee = document.querySelector('[data-consult-service="Consulting - Vet At Home Visit"] .price-tag');
        if (homeCardFee) homeCardFee.textContent = `₹${fee}/-`;
        const homeCard = document.querySelector('[data-consult-service="Consulting - Vet At Home Visit"]');
        if (homeCard) homeCard.setAttribute('data-consult-fee', String(fee));
      }
    }
    refreshConsultTotalPrice();
  } catch (_) {}
}

function getConsultVisitMode() {
  const sec = document.getElementById('consultVisitLocationSection');
  if (!sec || sec.classList.contains('hidden')) return 'at_clinic';
  return document.querySelector('input[name="consultVisitMode"]:checked')?.value === 'at_home' ? 'at_home' : 'at_clinic';
}

function refreshConsultTotalPrice() {
  const priceDisplay = document.getElementById('selectedPrice');
  const advSummary = document.getElementById('consultHomeAdvanceSummary');
  const mode = getConsultVisitMode();
  const total = consultBasePrice + (mode === 'at_home' ? consultHomeVisitFee : 0);
  if (priceDisplay) priceDisplay.textContent = '₹' + total + '/-';
  if (advSummary) {
    const showAdv = mode === 'at_home';
    advSummary.classList.toggle('hidden', !showAdv);
    if (showAdv) {
      const adv = Math.min(consultHomeVisitAdvance, total);
      const bal = Math.max(0, total - adv);
      advSummary.textContent = `Pay at Home • Slot Confirmation Advance: ₹${adv}/- (Balance ₹${bal}/- Pay at Home)`;
    }
  }
}

// Open Appointment Booking Modal
function openBookingModal(serviceName, price) {
  const modal = document.getElementById('bookingModal');
  const serviceInput = document.getElementById('selectedService');
  const visitSec = document.getElementById('consultVisitLocationSection');
  const isDedicatedHomeVisit = String(serviceName || '').toLowerCase().includes('vet at home');

  consultBasePrice = Number(price) || (isDedicatedHomeVisit ? consultHomeVisitFee : 299);
  if (isDedicatedHomeVisit) consultBasePrice = consultHomeVisitFee;

  if (serviceInput) serviceInput.value = serviceName;
  if (visitSec) {
    visitSec.classList.toggle('hidden', isDedicatedHomeVisit);
    const clinicRadio = document.querySelector('input[name="consultVisitMode"][value="at_clinic"]');
    if (clinicRadio) clinicRadio.checked = true;
  }
  const lbl = document.getElementById('consultHomeFeeLabel');
  if (lbl) lbl.textContent = `+ ₹${consultHomeVisitFee}/-`;
  refreshConsultTotalPrice();

  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
}

// Close Appointment Booking Modal
function closeBookingModal() {
  const modal = document.getElementById('bookingModal');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
}

// Live Date Block Check for Vet Consultation
async function checkConsultationDateBlocked(dateStr) {
  const noticeEl = document.getElementById('consultBlockNotice');
  const submitBtn = document.getElementById('consultSubmitBtn');
  if (!noticeEl || !dateStr) return;

  noticeEl.classList.add('hidden');
  noticeEl.textContent = '';
  if (submitBtn) submitBtn.disabled = false;

  try {
    const slotRes = await fetch(`/api/slots?date=${encodeURIComponent(dateStr)}`, { cache: 'no-store' });
    const slotData = await slotRes.json().catch(() => ({}));
    if (slotRes.ok && slotData.ok) {
      const blocked = (slotData.blocks || []).find(b => {
        const cat = String(b.service_category || 'ALL').trim().toUpperCase();
        const st = String(b.slot_time || 'ALL').trim().toUpperCase();
        return (cat === 'ALL' || cat === 'CONSULTATION') && (st === 'ALL' || st === '10:00' || st === '10:00 AM');
      });
      if (blocked) {
        noticeEl.textContent = `Unavailable on ${dateStr}: ${blocked.reason || 'Blocked by clinic'}. Please choose another date.`;
        noticeEl.classList.remove('hidden');
        if (submitBtn) submitBtn.disabled = true;
      }
    }
  } catch (_) {}
}

// Handle Form Submission
async function handleBookingSubmit(e) {
  e.preventDefault();
  const ownerName = document.getElementById('consultOwnerName')?.value || 'Guest';
  const phone = document.getElementById('consultPhone')?.value || '';
  const preferredDate = document.getElementById('consultDate')?.value || new Date().toISOString().split('T')[0];
  const service = document.getElementById('selectedService')?.value || 'General Consultation';

  try {
    localStorage.setItem('alphatails_consult_draft', JSON.stringify({
      ownerName, phone, preferredDate, service
    }));
  } catch (_) {}

  if (typeof requireCustomerLogin === 'function') {
    const loggedInUser = await requireCustomerLogin();
    if (!loggedInUser) return;
  }

  // Check if Admin blocked Consultation or All Services on preferredDate via /api/slots
  try {
    const slotRes = await fetch(`/api/slots?date=${encodeURIComponent(preferredDate)}`, { cache: 'no-store' });
    const slotData = await slotRes.json().catch(() => ({}));
    if (slotRes.ok && slotData.ok) {
      const blocked = (slotData.blocks || []).find(b => {
        const cat = String(b.service_category || 'ALL').trim().toUpperCase();
        const st = String(b.slot_time || 'ALL').trim().toUpperCase();
        const catOk = cat === 'ALL' || cat === 'CONSULTATION';
        const timeOk = st === 'ALL' || st === '10:00' || st === '10:00 AM';
        return catOk && timeOk;
      });
      if (blocked) {
        alert(`Consultations are unavailable on ${preferredDate}: ${blocked.reason || 'Blocked by clinic'}. Please choose another date.`);
        return;
      }
    }
  } catch (_) {}

  let consultRef = 'DOC-' + Math.floor(100000 + Math.random() * 900000);

  // 1. Save via server-side POST /api/consultations
  const sb = typeof getSupabase === 'function' ? getSupabase() : window.supabaseClient;
  let userId = null;
  let accessToken = null;
  try {
    if (sb && sb.auth) {
      const { data: { session } } = await sb.auth.getSession();
      userId = session?.user?.id || null;
      accessToken = session?.access_token || null;
    }
  } catch (_) {}

  const visitMode = getConsultVisitMode();
  const isDedicatedHome = service.toLowerCase().includes('vet at home');
  const effectiveMode = (visitMode === 'at_home' || isDedicatedHome) ? 'Home Visit' : 'Clinic Visit';
  const totalFee = consultBasePrice + (visitMode === 'at_home' ? consultHomeVisitFee : 0);
  const adv = (visitMode === 'at_home' || isDedicatedHome) ? Math.min(consultHomeVisitAdvance, totalFee) : 0;
  const bal = Math.max(0, totalFee - adv);

  let serverConsultation = null;
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;
    const apiRes = await fetch('/api/consultations', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        owner_name: ownerName,
        phone,
        pet_name: 'Pet',
        doctor_name: service,
        consultation_mode: effectiveMode,
        preferred_date: preferredDate,
        preferred_time: '10:00 AM',
        symptoms: effectiveMode === 'Home Visit'
          ? `${service} (Home Visit — Advance ₹${adv} | Balance ₹${bal} Pay at Home)`
          : `${service} (Clinic Visit — ₹${totalFee})`
      })
    });
    const apiData = await apiRes.json().catch(() => ({}));
    if (apiRes.status === 409 && apiData.error === 'SLOT_BLOCKED') {
      alert(apiData.message || 'Consultations are unavailable on this date.');
      return;
    }
    if (apiRes.ok && apiData.consultation) {
      serverConsultation = apiData.consultation;
      if (serverConsultation.consultation_ref) consultRef = serverConsultation.consultation_ref;
    }
  } catch (apiErr) {
    console.warn('Consultation API insert notice:', apiErr);
  }

  const consultationRecord = serverConsultation || {
    id: consultRef,
    consultation_ref: consultRef,
    user_id: userId,
    owner_name: ownerName,
    phone: phone,
    pet_name: 'Pet',
    doctor_name: service,
    consultation_mode: 'Clinic Visit',
    preferred_date: preferredDate,
    preferred_time: '10:00 AM',
    symptoms: service,
    fee: 499.00,
    status: 'Confirmed',
    created_at: new Date().toISOString()
  };

  // 2. Always backup to localStorage so profile page can display consultations offline/on-failure
  try {
    const localConsultations = JSON.parse(localStorage.getItem('alphatails_consultations') || '[]');
    localConsultations.unshift(consultationRecord);
    localStorage.setItem('alphatails_consultations', JSON.stringify(localConsultations));
  } catch (lsErr) {
    console.warn('localStorage consultation backup failed:', lsErr);
  }

  // 3. Send WhatsApp Confirmation to Customer + Admin(s)
  try {
    await fetch('/api/send-booking-sms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: ownerName,
        phone,
        service: `Vet Consultation - ${service}`,
        bookingDate: preferredDate,
        bookingTime: '10:00 AM',
        bookingId: consultRef
      })
    });
  } catch (waErr) {
    console.warn('Consultation WhatsApp dispatch notice:', waErr);
  }

  if (typeof window.recordDpdpConsent === 'function') {
    const mktOptIn = Boolean(document.getElementById('consultMarketingOptIn')?.checked);
    void window.recordDpdpConsent({
      consents: [
        { purpose: 'consultation_fulfillment', consented: true },
        { purpose: 'marketing_whatsapp', consented: mktOptIn }
      ],
      sourcePage: '/consultation',
      subjectPhone: phone
    });
  }

  try { localStorage.removeItem('alphatails_consult_draft'); } catch (_) {}
  closeBookingModal();
  showToast(`Doctor consultation booked successfully! (Ref: ${consultRef}). Our team will contact you shortly.`);
  e.target.reset();
}

let toastTimeout;
// Toast Notification Helper
function showToast(message) {
  const toast = document.getElementById('toastBanner') || document.getElementById('toastNotification');
  const toastMsg = document.getElementById('toastMessage');
  if (!toast || !toastMsg) return;

  toastMsg.textContent = message;
  toast.classList.remove('hidden');
  toast.classList.add('flex');

  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toast.classList.add('hidden');
    toast.classList.remove('flex');
  }, 4000);
}
