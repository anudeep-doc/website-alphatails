// Context-Aware HTML Escaper (Anti-XSS)
function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

let currentUser = null;
let profileHistoryPromise = null;

async function fetchProfileHistory() {
    if (profileHistoryPromise) return profileHistoryPromise;
    profileHistoryPromise = (async () => {
        try {
            const { data: sessData } = await supabaseClient.auth.getSession();
            const tok = sessData?.session?.access_token;
            if (!tok) return null;
            const res = await fetch('/api/profile/history', {
                method: 'GET',
                headers: { Authorization: `Bearer ${tok}` }
            });
            if (!res.ok) return null;
            const json = await res.json().catch(() => null);
            return json && json.ok ? json : null;
        } catch {
            return null;
        }
    })();
    return profileHistoryPromise;
}

document.addEventListener('DOMContentLoaded', async () => {
    if (typeof window.ensureSupabaseClient === 'function') {
        await window.ensureSupabaseClient();
    }
    // Redirect to login.html if not logged in
    currentUser = await requireCustomerLogin();
    if (!currentUser) return;

    // Populate header greeting
    const fullName = currentUser.user_metadata?.full_name || 'Pet Parent';
    document.getElementById('profileHeaderName').textContent = `Welcome, ${fullName}`;
    const displayContact = (typeof window.sanitizeDisplayEmail === 'function'
        ? window.sanitizeDisplayEmail(currentUser.email)
        : (/@whatsapp\.alphatails\.in$/i.test(String(currentUser.email || '')) ? '' : String(currentUser.email || ''))) ||
        (typeof window.toLocal10Phone === 'function'
            ? window.toLocal10Phone(currentUser.user_metadata?.phone || currentUser.phone)
            : String(currentUser.user_metadata?.phone || currentUser.phone || '').replace(/\D/g, '').slice(-10));
    document.getElementById('profileHeaderEmail').textContent = displayContact;
    document.getElementById('avatarInitial').textContent = fullName.charAt(0).toUpperCase();

    // Load all customer data concurrently
    await Promise.all([
        loadCustomerProfile(),
        loadMyBookings(),
        loadMyConsultations(),
        loadMyOrders()
    ]);

    // Attach event listeners for strict CSP compliance
    const logoutBtn = document.getElementById('logoutCustomerBtn');
    if (logoutBtn) logoutBtn.addEventListener('click', logoutCustomer);

    document.querySelectorAll('[data-profile-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            const tab = btn.getAttribute('data-profile-tab');
            switchProfileTab(tab);
        });
    });

    const profileForm = document.getElementById('profileForm');
    if (profileForm) profileForm.addEventListener('submit', saveProfileDetails);

    initPrivacyRightsTab();
});

// ─── Tab Switching ─────────────────────────────────────────────────────────────
function switchProfileTab(tabName) {
    const tabs = ['bookings', 'consultations', 'orders', 'details', 'privacy'];
    tabs.forEach(t => {
        document.getElementById(`tabContent-${t}`).classList.toggle('hidden', t !== tabName);
        const btn = document.getElementById(`tabBtn-${t}`);
        if (t === tabName) {
            btn.className = 'profile-tab tab-active px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-[#0f766e] text-white transition';
        } else {
            btn.className = 'profile-tab tab-inactive px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-white text-slate-600 border border-slate-200 hover:border-[#0f766e] transition';
        }
    });
}

// ─── Helper: Update tab count badge ───────────────────────────────────────────
function updateTabCount(badgeId, count) {
    const badge = document.getElementById(badgeId);
    if (!badge) return;
    if (count > 0) {
        badge.textContent = count;
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }
}

// ─── Helper: Status badge colour ──────────────────────────────────────────────
function statusBadgeClass(status) {
    const s = (status || '').toLowerCase();
    if (s === 'confirmed' || s === 'completed' || s === 'delivered') return 'bg-teal-100 text-teal-800';
    if (s === 'cancelled' || s === 'rejected') return 'bg-red-100 text-red-700';
    if (s === 'processing' || s === 'pending') return 'bg-amber-100 text-amber-800';
    return 'bg-blue-100 text-blue-800';
}

// ─── Helper: Safe parse localStorage JSON ─────────────────────────────────────
function getLocalList(key) {
    try {
        return JSON.parse(localStorage.getItem(key) || '[]') || [];
    } catch {
        return [];
    }
}

// ─── 1. Load & save Profile Details ───────────────────────────────────────────
async function loadCustomerProfile() {
    // Pull cached local profile as fallback
    let localProfile = {};
    try { localProfile = JSON.parse(localStorage.getItem('alphatails_user_profile') || '{}'); } catch {}
    let localLoc = {};
    try { localLoc = JSON.parse(localStorage.getItem('alphatails_customer_loc') || '{}'); } catch {}

    const { data } = await supabaseClient
        .from('customer_profiles')
        .select('*')
        .eq('id', currentUser.id)
        .single();

    // Merge: Supabase row takes priority, fallback to local caches, then auth metadata
    const rawMergedPhone = data?.phone || localProfile?.phone || localLoc?.phone || currentUser.user_metadata?.phone || currentUser.phone || '';
    const merged = {
        full_name: data?.full_name || localProfile?.full_name || currentUser.user_metadata?.full_name || '',
        phone:     typeof window.toLocal10Phone === 'function' ? window.toLocal10Phone(rawMergedPhone) : String(rawMergedPhone).replace(/\D/g, '').slice(-10),
        pet_name:  data?.pet_name  || localProfile?.pet_name  || '',
        pet_type:  data?.pet_type  || localProfile?.pet_type  || 'Dog',
        address:   data?.address   || localProfile?.address   || localLoc?.address   || '',
        city:      data?.city      || localProfile?.city      || localLoc?.city      || 'Tirupati',
        pincode:   data?.pincode   || localProfile?.pincode   || localLoc?.pincode   || '',
    };

    document.getElementById('profName').value    = merged.full_name;
    document.getElementById('profPhone').value   = merged.phone;
    document.getElementById('profPetName').value = merged.pet_name;
    document.getElementById('profPetType').value = merged.pet_type;
    document.getElementById('profAddress').value = merged.address;
    document.getElementById('profCity').value    = merged.city;
    document.getElementById('profPincode').value = merged.pincode;
}

async function saveProfileDetails(event) {
    event.preventDefault();
    const btn = document.getElementById('saveProfileBtn');
    const msg = document.getElementById('profileSaveMsg');
    btn.disabled = true;
    btn.textContent = 'Saving...';
    msg.textContent = '';

    const newPhone = document.getElementById('profPhone').value.trim();
    const updates = {
        id:         currentUser.id,
        full_name:  document.getElementById('profName').value.trim(),
        pet_name:   document.getElementById('profPetName').value.trim(),
        pet_type:   document.getElementById('profPetType').value,
        address:    document.getElementById('profAddress').value.trim(),
        city:       document.getElementById('profCity').value.trim(),
        pincode:    document.getElementById('profPincode').value.trim(),
        updated_at: new Date().toISOString()
    };

    const { error } = await supabaseClient.from('customer_profiles').upsert(updates);
    let phoneError = null;
    if (!error && newPhone) {
        try {
            const { data: sessData } = await supabaseClient.auth.getSession();
            const tok = sessData?.session?.access_token;
            if (tok) {
                const phRes = await fetch('/api/profile/update-phone', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
                    body: JSON.stringify({ phone: newPhone })
                });
                if (!phRes.ok) {
                    const phJson = await phRes.json().catch(() => ({}));
                    phoneError = phJson.message || 'Unable to update phone number.';
                }
            }
        } catch (phErr) {
            phoneError = phErr.message;
        }
    }

    if (error || phoneError) {
        msg.className = 'text-xs font-semibold text-red-600';
        msg.textContent = phoneError || 'Unable to save profile changes right now. Please try again.';
    } else {
        msg.className = 'text-xs font-semibold text-teal-700';
        msg.textContent = 'Profile updated successfully!';
        document.getElementById('profileHeaderName').textContent = `Welcome, ${updates.full_name}`;

        // Sync to localStorage so checkout & shop pages pick up changes
        const profileCache = {
            full_name: updates.full_name,
            phone:     newPhone,
            pet_name:  updates.pet_name,
            pet_type:  updates.pet_type,
            address:   updates.address,
            city:      updates.city,
            pincode:   updates.pincode,
        };
        localStorage.setItem('alphatails_user_profile', JSON.stringify(profileCache));
        localStorage.setItem('alphatails_customer_loc', JSON.stringify({
            phone:   updates.phone,
            address: updates.address,
            city:    updates.city,
            pincode: updates.pincode,
        }));
    }

    btn.disabled = false;
    btn.textContent = 'Save Changes';
}

// ─── 2. Load Grooming & Boarding Bookings ─────────────────────────────────────
async function loadMyBookings() {
    const container = document.getElementById('bookingsList');

    const [historyData, sbRes] = await Promise.all([
        fetchProfileHistory(),
        supabaseClient
            .from('bookings')
            .select('*')
            .eq('user_id', currentUser.id)
            .order('created_at', { ascending: false })
    ]);
    const sbData = [
        ...(Array.isArray(historyData?.bookings) ? historyData.bookings : []),
        ...(Array.isArray(sbRes?.data) ? sbRes.data : [])
    ];

    // Local storage
    const localBookings = getLocalList('alphatails_bookings').filter(b =>
        b.user_id === currentUser.id ||
        (currentUser.email && b.email === currentUser.email) ||
        !b.user_id  // created on this client before login
    );

    // Merge & deduplicate by booking ref/id
    const seen = new Set();
    const merged = [];
    for (const b of [...(sbData || []), ...localBookings]) {
        const key = b.booking_ref || b.id || b.booking_id;
        if (key && seen.has(key)) continue;
        if (key) seen.add(key);
        merged.push(b);
    }

    // Sort by date descending
    merged.sort((a, b) => {
        const da = new Date(a.created_at || a.appointment_date || a.date || 0);
        const db = new Date(b.created_at || b.appointment_date || b.date || 0);
        return db - da;
    });

    updateTabCount('bookingsCountBadge', merged.length);

    if (merged.length === 0) {
        container.innerHTML = `
            <div class="col-span-full bg-white p-8 rounded-2xl border border-slate-200 text-center space-y-3">
                <div class="text-4xl">🐾</div>
                <p class="text-sm font-semibold text-slate-600">No bookings yet</p>
                <p class="text-xs text-slate-400">Your grooming, boarding & spa appointments will appear here.</p>
                <a href="/booking" class="inline-block mt-2 px-5 py-2.5 rounded-xl bg-[#0f766e] text-white font-bold text-xs hover:bg-[#115e59] transition">
                    Book Your First Appointment
                </a>
            </div>`;
        return;
    }

    // Auto-sync local unsynced bookings in background
    syncLocalBookings(localBookings);

    container.innerHTML = merged.map(b => {
        const ref         = escapeHtml(b.booking_ref || b.id || b.booking_id || 'BK–');
        const service     = escapeHtml(b.service_type || b.service || 'Grooming/Boarding');
        const date        = escapeHtml(b.appointment_date || b.date || '—');
        const time        = escapeHtml(b.appointment_time || b.time || '');
        const pet         = escapeHtml(b.pet_name || b.petName || 'Your Pet');
        const status      = b.status || 'Pending';
        const price       = b.price || b.amount || b.total || null;
        const notes       = b.notes || b.special_instructions || '';
        const statusClass = statusBadgeClass(status);

        return `
        <div class="bg-white p-5 rounded-2xl border border-[#ccfbf1] shadow-sm space-y-2 hover:shadow-md transition">
            <div class="flex justify-between items-start gap-2">
                <span class="text-xs font-extrabold text-[#0f766e] bg-[#f0fdfa] px-2.5 py-1 rounded-lg">${ref}</span>
                <span class="text-xs font-bold px-2.5 py-1 rounded-full ${statusClass}">${escapeHtml(status)}</span>
            </div>
            <h3 class="font-extrabold text-[#023047] text-sm">${service}</h3>
            <p class="text-xs text-slate-500"><i class="fa-regular fa-calendar mr-1"></i> ${date}${time ? ' at ' + time : ''}</p>
            <p class="text-xs text-slate-500"><i class="fa-solid fa-paw mr-1"></i> Pet: ${pet}</p>
            ${price ? `<p class="text-xs font-bold text-[#023047]">₹${Number(price).toFixed(2)}</p>` : ''}
            ${notes ? `<p class="text-xs text-slate-400 italic">${escapeHtml(notes)}</p>` : ''}
        </div>`;
    }).join('');
}

async function syncLocalBookings() {
    // bookings are created and managed server-side via /api/bookings
    return;
}

// ─── 3. Load Doctor Consultations ─────────────────────────────────────────────
async function loadMyConsultations() {
    const container = document.getElementById('consultationsList');

    const [historyData, sbRes] = await Promise.all([
        fetchProfileHistory(),
        supabaseClient
            .from('doctor_consultations')
            .select('*')
            .eq('user_id', currentUser.id)
            .order('created_at', { ascending: false })
    ]);
    const sbData = [
        ...(Array.isArray(historyData?.consultations) ? historyData.consultations : []),
        ...(Array.isArray(sbRes?.data) ? sbRes.data : [])
    ];

    const localConsults = getLocalList('alphatails_consultations').filter(c =>
        c.user_id === currentUser.id ||
        (currentUser.email && c.email === currentUser.email) ||
        (currentUser.phone && c.phone === currentUser.phone) ||
        !c.user_id
    );

    // Merge & deduplicate by consultation_ref
    const seen = new Set();
    const merged = [];
    for (const c of [...(sbData || []), ...localConsults]) {
        const key = c.consultation_ref || c.id;
        if (key && seen.has(key)) continue;
        if (key) seen.add(key);
        merged.push(c);
    }

    merged.sort((a, b) => {
        const da = new Date(a.created_at || a.preferred_date || 0);
        const db = new Date(b.created_at || b.preferred_date || 0);
        return db - da;
    });

    updateTabCount('consultationsCountBadge', merged.length);

    if (merged.length === 0) {
        container.innerHTML = `
            <div class="col-span-full bg-white p-8 rounded-2xl border border-slate-200 text-center space-y-3">
                <div class="text-4xl">🩺</div>
                <p class="text-sm font-semibold text-slate-600">No consultations yet</p>
                <p class="text-xs text-slate-400">Your veterinary consultation bookings will appear here.</p>
                <a href="/consultation" class="inline-block mt-2 px-5 py-2.5 rounded-xl bg-[#0f766e] text-white font-bold text-xs hover:bg-[#115e59] transition">
                    Book a Vet Visit
                </a>
            </div>`;
        return;
    }

    // Auto-sync in background
    syncLocalConsultations(localConsults);

    container.innerHTML = merged.map(c => {
        const ref      = escapeHtml(c.consultation_ref || c.id || 'CN–');
        const doctor   = escapeHtml(c.doctor_name || c.vet_name || 'Veterinarian');
        const mode     = escapeHtml(c.consultation_mode || c.mode || 'Clinic Visit');
        const date     = escapeHtml(c.preferred_date || c.date || '—');
        const time     = escapeHtml(c.preferred_time || c.time || '');
        const symptoms = escapeHtml(c.symptoms || c.complaint || '');
        const fee      = c.fee || c.consultation_fee || null;
        const status   = c.status || 'Pending';
        const statusClass = statusBadgeClass(status);

        return `
        <div class="bg-white p-5 rounded-2xl border border-[#ccfbf1] shadow-sm space-y-2 hover:shadow-md transition">
            <div class="flex justify-between items-start gap-2">
                <span class="text-xs font-extrabold text-[#0f766e] bg-[#f0fdfa] px-2.5 py-1 rounded-lg">${ref}</span>
                <span class="text-xs font-bold px-2.5 py-1 rounded-full ${statusClass}">${escapeHtml(status)}</span>
            </div>
            <h3 class="font-extrabold text-[#023047] text-sm">${doctor}
                <span class="text-xs font-normal text-slate-500 ml-1">(${mode})</span>
            </h3>
            <p class="text-xs text-slate-500"><i class="fa-regular fa-calendar mr-1"></i> ${date}${time ? ' • ' + time : ''}</p>
            ${symptoms ? `<p class="text-xs text-slate-600"><span class="font-semibold">Symptoms:</span> ${symptoms}</p>` : ''}
            ${fee ? `<p class="text-xs font-bold text-[#023047]">Fee: ₹${Number(fee).toFixed(2)}</p>` : ''}
        </div>`;
    }).join('');
}

async function syncLocalConsultations(localConsults) {
    for (const c of localConsults) {
        if (c.synced || c.user_id === currentUser.id) continue;
        try {
            await supabaseClient.from('doctor_consultations').upsert({ ...c, user_id: currentUser.id });
            const list = getLocalList('alphatails_consultations').map(x =>
                (x.id === c.id || x.consultation_ref === c.consultation_ref) ? { ...x, synced: true, user_id: currentUser.id } : x
            );
            localStorage.setItem('alphatails_consultations', JSON.stringify(list));
        } catch {}
    }
}

// ─── 4. Load Shop Orders ───────────────────────────────────────────────────────
async function loadMyOrders() {
    const container = document.getElementById('ordersList');

    const [historyData, primary] = await Promise.all([
        fetchProfileHistory(),
        supabaseClient
            .from('shop_orders')
            .select('*')
            .eq('user_id', currentUser.id)
            .order('created_at', { ascending: false })
    ]);
    let sbData = [
        ...(Array.isArray(historyData?.orders) ? historyData.orders : []),
        ...(Array.isArray(primary?.data) ? primary.data : [])
    ];

    if (sbData.length === 0) {
        const fallback = await supabaseClient
            .from('orders')
            .select('*')
            .eq('user_id', currentUser.id)
            .order('created_at', { ascending: false });
        if (fallback.data && fallback.data.length > 0) sbData = fallback.data;
    }

    // Local storage orders
    const localOrders = getLocalList('alphatails_orders').filter(o =>
        o.user_id === currentUser.id ||
        (currentUser.email && o.email === currentUser.email) ||
        !o.user_id
    );

    // Merge & deduplicate by order_ref
    const seen = new Set();
    const merged = [];
    for (const o of [...(sbData || []), ...localOrders]) {
        const key = o.order_ref || o.id;
        if (key && seen.has(key)) continue;
        if (key) seen.add(key);
        merged.push(o);
    }

    merged.sort((a, b) => {
        const da = new Date(a.created_at || 0);
        const db = new Date(b.created_at || 0);
        return db - da;
    });

    updateTabCount('ordersCountBadge', merged.length);

    if (merged.length === 0) {
        container.innerHTML = `
            <div class="bg-white p-8 rounded-2xl border border-slate-200 text-center space-y-3">
                <div class="text-4xl">🛍️</div>
                <p class="text-sm font-semibold text-slate-600">No shop orders yet</p>
                <p class="text-xs text-slate-400">Your pet accessory orders will appear here once placed.</p>
                <a href="/shop" class="inline-block mt-2 px-5 py-2.5 rounded-xl bg-[#0f766e] text-white font-bold text-xs hover:bg-[#115e59] transition">
                    Explore AlphaTails Shop
                </a>
            </div>`;
        return;
    }

    // Auto-sync in background
    syncLocalOrders(localOrders);

    container.innerHTML = merged.map(o => {
        // Normalise items from various schema shapes
        let items = [];
        if (Array.isArray(o.items)) {
            items = o.items;
        } else if (o.raw_items_snapshot) {
            try { items = JSON.parse(o.raw_items_snapshot); } catch { items = []; }
            if (!Array.isArray(items)) items = [];
        }

        const itemSummary = items.length
            ? items.map(i => `${escapeHtml(i.name || i.product_name || 'Item')} (x${escapeHtml(String(i.qty || i.quantity || 1))})`).join(', ')
            : escapeHtml(o.item_summary || 'Pet Accessories');

        const dispatchHub = o.dispatch_store
            || (o.raw_items_snapshot && (() => { try { return JSON.parse(o.raw_items_snapshot)?.dispatch_store; } catch { return null; } })())
            || null;

        const ref           = escapeHtml(o.order_ref || o.id || 'ORD–');
        const status        = o.order_status || o.status || 'Pending';
        const statusClass   = statusBadgeClass(status);
        const deliveryAddr  = escapeHtml(o.delivery_address || o.address || '—');
        const city          = escapeHtml(o.city || '');
        const total         = Number(o.total_amount || o.grand_total || o.total || 0).toFixed(2);
        const payMethod     = escapeHtml(o.payment_method || 'COD');
        const payStatus     = escapeHtml(o.payment_status || 'Pending');

        return `
        <div class="bg-white p-5 rounded-2xl border border-[#ccfbf1] shadow-sm hover:shadow-md transition">
            <div class="flex flex-col sm:flex-row justify-between gap-4">
                <div class="space-y-1.5 flex-grow">
                    <div class="flex flex-wrap items-center gap-2">
                        <span class="text-xs font-extrabold text-[#0f766e] bg-[#f0fdfa] px-2.5 py-1 rounded-lg">${ref}</span>
                        <span class="text-xs font-bold px-2.5 py-1 rounded-full ${statusClass}">${escapeHtml(status)}</span>
                    </div>
                    <p class="text-sm font-bold text-[#023047]">${itemSummary}</p>
                    ${dispatchHub ? `<p class="text-xs text-slate-500"><i class="fa-solid fa-store mr-1"></i> Dispatch Hub: ${escapeHtml(dispatchHub)}</p>` : ''}
                    <p class="text-xs text-slate-500"><i class="fa-solid fa-location-dot mr-1"></i> ${deliveryAddr}${city ? ', ' + city : ''}</p>
                </div>
                <div class="sm:text-right shrink-0">
                    <p class="text-lg font-extrabold text-[#023047]">₹${total}</p>
                    <p class="text-xs text-slate-400">${payMethod} <span class="font-semibold">(${payStatus})</span></p>
                </div>
            </div>
        </div>`;
    }).join('');
}

async function syncLocalOrders() {
    // shop_orders are created and managed server-side (/api/payments/create-order, verify-order, webhook)
    return;
}

// ─── 5. DPDP Privacy & Data Rights Tab ─────────────────────────────────────────
async function getAuthHeaders() {
    const headers = { 'Content-Type': 'application/json' };
    if (typeof supabaseClient !== 'undefined' && supabaseClient?.auth) {
        const { data } = await supabaseClient.auth.getSession().catch(() => ({ data: null }));
        if (data?.session?.access_token) {
            headers['Authorization'] = `Bearer ${data.session.access_token}`;
        }
    }
    return headers;
}

function initPrivacyRightsTab() {
    const downloadBtn = document.getElementById('downloadMyDataBtn');
    const saveConsentsBtn = document.getElementById('saveConsentsBtn');
    const grievanceCat = document.getElementById('grievanceCategory');
    const grievanceForm = document.getElementById('grievanceForm');
    const eraseBtn = document.getElementById('eraseAccountBtn');

    if (downloadBtn) downloadBtn.addEventListener('click', handleDownloadPersonalData);
    if (saveConsentsBtn) saveConsentsBtn.addEventListener('click', handleSaveConsents);
    if (grievanceCat) {
        grievanceCat.addEventListener('change', () => {
            const wrap = document.getElementById('nomineeFieldsWrap');
            if (wrap) wrap.classList.toggle('hidden', grievanceCat.value !== 'nomination');
        });
    }
    if (grievanceForm) grievanceForm.addEventListener('submit', handleSubmitGrievance);
    if (eraseBtn) eraseBtn.addEventListener('click', handleEraseAccount);

    loadPrivacyPreferencesAndTickets();
}

async function loadPrivacyPreferencesAndTickets() {
    try {
        const headers = await getAuthHeaders();
        if (!headers.Authorization) return;

        const [consentRes, grvRes] = await Promise.all([
            fetch('/api/privacy/consent', { headers }),
            fetch('/api/privacy/grievance', { headers })
        ]);

        if (consentRes.ok) {
            const cData = await consentRes.json().catch(() => ({}));
            const latest = cData.latestByPurpose || {};
            const waEl = document.getElementById('consentMktWhatsapp');
            const emEl = document.getElementById('consentMktEmail');
            if (waEl && latest.marketing_whatsapp) waEl.checked = Boolean(latest.marketing_whatsapp.consented);
            if (emEl && latest.marketing_email) emEl.checked = Boolean(latest.marketing_email.consented);
        }

        if (grvRes.ok) {
            const gData = await grvRes.json().catch(() => ({}));
            renderGrievanceHistory(gData.requests || []);
        }
    } catch (_) {}
}

function renderGrievanceHistory(requests) {
    const listEl = document.getElementById('grievanceHistoryList');
    if (!listEl) return;
    if (!Array.isArray(requests) || requests.length === 0) {
        listEl.innerHTML = '<p class="text-slate-400">No privacy requests or grievances submitted yet.</p>';
        return;
    }
    listEl.innerHTML = '<p class="font-bold text-[#023047]">Your Submitted Requests:</p>' + requests.map((r) => `
        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
            <div>
                <span class="font-bold text-[#0f766e]">${escapeHtml(r.ticket_ref)}</span>
                <span class="text-slate-500">&middot; ${escapeHtml(r.category)}</span>
                <p class="font-semibold text-[#023047]">${escapeHtml(r.subject)}</p>
            </div>
            <span class="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 font-bold text-[10px]">${escapeHtml(r.status || 'Open')}</span>
        </div>
    `).join('');
}

async function handleDownloadPersonalData() {
    const statusEl = document.getElementById('exportDataStatus');
    if (statusEl) statusEl.textContent = 'Preparing your personal data export...';
    try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/privacy/export?download=1', { headers });
        if (!res.ok) throw new Error('Unable to export personal data.');
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `alphatails-personal-data-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        if (statusEl) statusEl.textContent = 'Personal data JSON downloaded.';
    } catch (err) {
        if (statusEl) statusEl.textContent = err.message || 'Export failed.';
    }
}

async function handleSaveConsents() {
    const statusEl = document.getElementById('consentSaveStatus');
    if (statusEl) statusEl.textContent = 'Saving consent preferences...';
    try {
        const headers = await getAuthHeaders();
        const waChecked = Boolean(document.getElementById('consentMktWhatsapp')?.checked);
        const emChecked = Boolean(document.getElementById('consentMktEmail')?.checked);
        const res = await fetch('/api/privacy/consent', {
            method: 'POST',
            headers,
            body: JSON.stringify({
                sourcePage: '/profile',
                noticeVersion: 'dpdp-2026-v1',
                consents: [
                    { purpose: 'marketing_whatsapp', consented: waChecked },
                    { purpose: 'marketing_email', consented: emChecked }
                ]
            })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error('Could not save consent preferences.');
        if (statusEl) statusEl.textContent = 'Consent preferences updated and logged.';
    } catch (err) {
        if (statusEl) statusEl.textContent = err.message || 'Update failed.';
    }
}

async function handleSubmitGrievance(e) {
    e.preventDefault();
    const statusEl = document.getElementById('grievanceStatusMsg');
    const btn = document.getElementById('submitGrievanceBtn');
    const category = document.getElementById('grievanceCategory')?.value || 'grievance';
    const subject = document.getElementById('grievanceSubject')?.value.trim() || '';
    const description = document.getElementById('grievanceDescription')?.value.trim() || '';
    const nomineeName = document.getElementById('grievanceNomineeName')?.value.trim() || '';
    const nomineeRelation = document.getElementById('grievanceNomineeRelation')?.value.trim() || '';

    if (btn) btn.disabled = true;
    if (statusEl) {
        statusEl.className = 'text-xs font-semibold text-slate-600';
        statusEl.textContent = 'Submitting request...';
    }

    try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/privacy/grievance', {
            method: 'POST',
            headers,
            body: JSON.stringify({ category, subject, description, nomineeName, nomineeRelation })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.message || 'Unable to submit request.');
        if (statusEl) {
            statusEl.className = 'text-xs font-semibold text-teal-700';
            statusEl.textContent = `Submitted successfully (Ticket: ${data.ticketRef}).`;
        }
        e.target.reset();
        const wrap = document.getElementById('nomineeFieldsWrap');
        if (wrap) wrap.classList.add('hidden');
        await loadPrivacyPreferencesAndTickets();
    } catch (err) {
        if (statusEl) {
            statusEl.className = 'text-xs font-semibold text-red-600';
            statusEl.textContent = err.message || 'Submission failed.';
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function handleEraseAccount() {
    const confirmInput = document.getElementById('eraseConfirmInput');
    const msgEl = document.getElementById('eraseAccountMsg');
    const btn = document.getElementById('eraseAccountBtn');
    const confirmText = (confirmInput?.value || '').trim();

    if (confirmText !== 'DELETE') {
        if (msgEl) {
            msgEl.className = 'text-xs font-bold text-red-700';
            msgEl.textContent = 'Please type "DELETE" in the confirmation box to proceed.';
        }
        return;
    }

    if (btn) btn.disabled = true;
    if (msgEl) {
        msgEl.className = 'text-xs font-bold text-slate-700';
        msgEl.textContent = 'Processing account erasure & anonymization...';
    }

    try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/privacy/erase', {
            method: 'POST',
            headers,
            body: JSON.stringify({ confirmText: 'DELETE' })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
            throw new Error(data.message || 'Unable to erase account.');
        }

        if (msgEl) {
            msgEl.className = 'text-xs font-bold text-teal-700';
            msgEl.textContent = 'Account erased and personal data anonymized. Signing out...';
        }
        setTimeout(() => {
            if (typeof logoutCustomer === 'function') {
                logoutCustomer();
            } else {
                window.location.href = '/';
            }
        }, 1200);
    } catch (err) {
        if (msgEl) {
            msgEl.className = 'text-xs font-bold text-red-700';
            msgEl.textContent = err.message || 'Erasure failed.';
        }
        if (btn) btn.disabled = false;
    }
}
