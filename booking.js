let toastTimeout;

document.addEventListener('DOMContentLoaded', async () => {
    if (typeof window.ensureSupabaseClient === 'function') {
        await window.ensureSupabaseClient();
    }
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

    // 2. Sync Cart Count Badge from LocalStorage & Cart navigation
    const cartCountBadge = document.getElementById('cartCount');
    const savedCartCount = localStorage.getItem('alphatails_cart_count');
    if (cartCountBadge && savedCartCount !== null) {
        cartCountBadge.textContent = savedCartCount;
    }

    const cartNavBtn = document.getElementById('cartNavBtn');
    if (cartNavBtn) {
        cartNavBtn.addEventListener('click', () => {
            window.location.href = '/shop';
        });
    }

    // 3. Category selection listeners via data-category
    document.querySelectorAll('[data-category]').forEach(btn => {
        btn.addEventListener('click', () => {
            const cat = btn.getAttribute('data-category');
            selectCategory(cat);
        });
    });

    // 3b. Live search across all booking services & diagnostics
    const serviceSearchInput = document.getElementById('serviceSearchInput');
    const clearServiceSearchBtn = document.getElementById('clearServiceSearchBtn');
    if (serviceSearchInput) {
        serviceSearchInput.addEventListener('input', (e) => {
            const q = e.target.value || '';
            if (clearServiceSearchBtn) clearServiceSearchBtn.classList.toggle('hidden', !q.trim());
            filterAndRenderBookingServices(q);
        });
    }
    if (clearServiceSearchBtn && serviceSearchInput) {
        clearServiceSearchBtn.addEventListener('click', () => {
            serviceSearchInput.value = '';
            clearServiceSearchBtn.classList.add('hidden');
            filterAndRenderBookingServices('');
        });
    }

    // 4. Clear booking draft button listener
    const clearDraftBtn = document.getElementById('clearBookingDraftBtn');
    if (clearDraftBtn) {
        clearDraftBtn.addEventListener('click', clearBookingDraftAndReset);
    }

    // 5. Booking form submission listener
    const bookingForm = document.getElementById('bookingForm');
    if (bookingForm) {
        bookingForm.addEventListener('submit', handleFinalBooking);
    }

    // 6. Set minimum booking date to today & handle date change
    const dateInput = document.getElementById('bookingDate');
    if (dateInput) {
        const today = new Date();
        const localDate = new Date(
            today.getTime() - today.getTimezoneOffset() * 60000
        ).toISOString().split("T")[0];
        dateInput.min = localDate;

        dateInput.addEventListener('change', (e) => {
            handleBookingDateChange(e.target.value);
        });
    }

    // 7. Hydrate Clinic & Grooming Prices + Home Visit Advance from Supabase (Live Sync from Admin Panel)
    await syncServicePricesFromSupabase();
    await syncHomeVisitAdvanceFromServer();

    // 7b. Auto-select category from ?category= URL query parameter (e.g. Vet at Home, Boarding, Grooming)
    const urlCat = new URLSearchParams(window.location.search).get('category');
    if (urlCat && packageData[urlCat]) {
        selectCategory(urlCat);
        if (urlCat === 'Vet at Home' && Array.isArray(packageData['Vet at Home']) && packageData['Vet at Home'][0]) {
            const item = packageData['Vet at Home'][0];
            selectPackage(`${urlCat} - ${item.name}`, item.price);
        }
    }

    // 8. Restore Booking Draft & Pre-fill Authenticated Customer Info
    restoreBookingDraft();
    autoFillFromSession();
    attachBookingDraftListeners();

    // 9. Initialize Grooming Slots & Real-Time Sync
    const initialDate = document.getElementById('bookingDate')?.value;
    loadAndRenderGroomingSlots(initialDate || '');
    initBookingRealtimeSync();
});

// Package Database
const packageData = {
    'Deworming': {
        hasSubCats: true,
        subCategories: {
            'Dog Deworming': [
                { name: 'Puppy Deworming', price: 149 },
                { name: 'Adult Dog Deworming', price: 199 }
            ],
            'Cat Deworming': [
                { name: 'Kitten Deworming', price: 149 },
                { name: 'Adult Cat Deworming', price: 199 }
            ]
        }
    },
    'Diagnostics': [
        { name: 'CBC', price: 350 },
        { name: 'LFT', price: 500 },
        { name: 'KFT', price: 500 },
        { name: 'LP', price: 500 },
        { name: 'TOTAL PROFILE', price: 1500 },
        { name: 'ULTRA SONOGRAPHY', price: 1200 },
        { name: 'X-RAY', price: 800 },
        { name: 'VIRAL MARKER PANEL', price: 1200 },
        { name: 'TICK FEVER PANEL', price: 1200 }
    ],
    'Vaccination': {
        hasSubCats: true,
        subCategories: {
            'Dog Vaccination': [
                { name: 'Anti-Rabies (ARV)', price: 499 },
                { name: '7-in-1 (Dog Essential)', price: 1299 },
                { name: '9-in-1 (Advanced Dog)', price: 1499 },
                { name: 'DHPPI+RL(Combined Vaccine)', price: 1499 },
                { name: 'Kennel Cough Vaccine', price: 899 }
            ],
            'Cat Vaccination': [
                { name: 'Anti-Rabies (ARV)', price: 499 },
                { name: 'Tricat / FVRCP (Cat)', price: 1199 }
            ]
        }
    },
    'Grooming': {
        hasBreedSizes: true,
        sizes: {
            'Small Breed': [
                { name: 'Zero cut + bathing', price: 2000 },
                { name: 'Only haircut', price: 1500 },
                { name: 'Premium cut & Bathing', price: 2500 },
                { name: 'Puppy haircut (4MM) + Bathing', price: 1500 },
                { name: 'Summer haircut + Bathing', price: 2000 },
                { name: 'Teddy Bear haircut + Bathing', price: 2500 }
            ],
            'Medium Breed': [
                { name: 'Zero cut + bathing', price: 2200 },
                { name: 'Only haircut', price: 1700 },
                { name: 'Premium cut & Bathing', price: 2700 },
                { name: 'Puppy haircut (4MM) + Bathing', price: 1700 },
                { name: 'Summer haircut + Bathing', price: 2200 },
                { name: 'Teddy Bear haircut + Bathing', price: 2700 }
            ],
            'Large Breed': [
                { name: 'Zero cut + bathing', price: 2300 },
                { name: 'Only haircut', price: 1800 },
                { name: 'Premium cut & Bathing', price: 2800 },
                { name: 'Puppy haircut (4MM) + Bathing', price: 1800 },
                { name: 'Summer haircut + Bathing', price: 2300 },
                { name: 'Teddy Bear haircut + Bathing', price: 2800 }
            ]
        }
    },
    'Bathing & Drying': [
        { name: 'Small (>10 kg)', price: 499 },
        { name: 'Medium (10-20 kg)', price: 599 },
        { name: 'Large (20-40 kg)', price: 699 },
        { name: 'Xtra Large (>40 kg)', price: 799 }
    ],
    'Premium & Medicated Bathing': {
        hasSubCats: true,
        subCategories: {
            'Premium Bathing': [
                { name: 'Small', price: 699 },
                { name: 'Medium', price: 799 },
                { name: 'Large', price: 899 },
                { name: 'Extra Large', price: 999 }
            ],
            'Medicated Bathing': [
                { name: 'Small', price: 699 },
                { name: 'Medium', price: 799 },
                { name: 'Large', price: 899 },
                { name: 'Extra Large', price: 999 }
            ]
        }
    },
    'Spa': [
        { name: 'Nail cutting & Filling', price: 300 },
        { name: 'Ear Cleaning', price: 200 },
        { name: 'Sanitary Cuts', price: 300 },
        { name: 'Sanitary cut & Face cut', price: 500 },
        { name: 'Anal Gland Expression (Standard)', price: 300 }
    ],
    'Boarding': [
        { name: 'Dog Boarding - Small Breed (Per Day)', price: 599, pet: 'Dog', size: 'Small Breed' },
        { name: 'Dog Boarding - Large Breed (Per Day)', price: 799, pet: 'Dog', size: 'Large Breed' },
        { name: 'Cat Boarding (Per Day)', price: 499, pet: 'Cat', size: 'Small Breed' }
    ],
    'Vet at Home': [
        { name: 'Vet at Home Visit', price: 399 }
    ]
};

// Hydrate Clinic & Grooming Prices from Supabase (Live Sync from Admin Panel)
async function syncServicePricesFromSupabase() {
    if (typeof supabaseClient === 'undefined') return;
    try {
        const { data, error } = await supabaseClient
            .from('services')
            .select('*');

        if (error || !data || data.length === 0) return;

        const splitPrefix = (rawName, prefix) => {
            const lower = rawName.toLowerCase();
            if (lower.startsWith(prefix.toLowerCase() + ' - ')) {
                return rawName.slice(prefix.length + 3).trim();
            }
            return null;
        };

        const ALLOWED_DIAGNOSTICS_CAPS = new Set([
            'VIRAL MARKER PANEL',
            'TICK FEVER PANEL',
            'CBC',
            'LFT',
            'KFT',
            'LP',
            'TOTAL PROFILE',
            'ULTRA SONOGRAPHY',
            'X-RAY'
        ]);

        const byCat = {};
        const seenByCatName = new Set();
        const activeDiagKeys = new Set();
        const inactiveDiagKeys = new Set();
        data.forEach(srv => {
            const cat = (srv.category || '').toLowerCase().trim();
            let cleanName = String(srv.name || '').trim();
            const isActive = srv.is_active !== false;
            if (!cat || !cleanName) return;
            if (cat === 'diagnostics') {
                const upperName = cleanName.toUpperCase();
                if (!ALLOWED_DIAGNOSTICS_CAPS.has(upperName)) return;
                cleanName = upperName;
                if (isActive) {
                    activeDiagKeys.add(cleanName.toLowerCase());
                } else {
                    inactiveDiagKeys.add(cleanName.toLowerCase());
                }
            }
            if (!isActive) return;
            const price = Number(srv.price ?? srv.base_price);
            if (isNaN(price) || price <= 0) return;
            const dedupKey = `${cat}::${cleanName.toLowerCase()}`;
            if (seenByCatName.has(dedupKey)) return;
            seenByCatName.add(dedupKey);
            if (!byCat[cat]) byCat[cat] = [];
            byCat[cat].push({
                name: cleanName,
                price
            });
        });

        // 1. Deworming (Dog Deworming / Cat Deworming)
        if (byCat['deworming'] && packageData['Deworming']) {
            const dogItems = [];
            const catItems = [];
            byCat['deworming'].forEach(item => {
                const afterDog = splitPrefix(item.name, 'Dog Deworming');
                const afterCat = splitPrefix(item.name, 'Cat Deworming');
                if (afterDog) dogItems.push({ name: afterDog, price: item.price });
                else if (afterCat) catItems.push({ name: afterCat, price: item.price });
                else {
                    const low = item.name.toLowerCase();
                    if (low.includes('puppy') || low.includes('kitten')) {
                        packageData['Deworming'].subCategories['Dog Deworming']?.forEach(p => { if (p.name.includes('Puppy')) p.price = item.price; });
                        packageData['Deworming'].subCategories['Cat Deworming']?.forEach(p => { if (p.name.includes('Kitten')) p.price = item.price; });
                    }
                    if (low.includes('adult') || low.includes('broad')) {
                        packageData['Deworming'].subCategories['Dog Deworming']?.forEach(p => { if (p.name.includes('Adult')) p.price = item.price; });
                        packageData['Deworming'].subCategories['Cat Deworming']?.forEach(p => { if (p.name.includes('Adult')) p.price = item.price; });
                    }
                }
            });
            if (dogItems.length > 0) packageData['Deworming'].subCategories['Dog Deworming'] = dogItems;
            if (catItems.length > 0) packageData['Deworming'].subCategories['Cat Deworming'] = catItems;
        }

        // 2. Diagnostics (merge unseeded default diagnostics panels, respect deactivated/deleted items, & deduplicate)
        const strictlyDeactivatedDiag = new Set(
            [...inactiveDiagKeys].filter(k => !activeDiagKeys.has(k))
        );
        if (byCat['diagnostics'] || strictlyDeactivatedDiag.size > 0) {
            const mergedDiag = [];
            const seenDiag = new Set();
            (byCat['diagnostics'] || []).forEach(i => {
                const k = i.name.toLowerCase();
                if (!seenDiag.has(k)) {
                    seenDiag.add(k);
                    mergedDiag.push({ name: i.name, price: i.price });
                }
            });
            (packageData['Diagnostics'] || []).forEach(defItem => {
                const k = String(defItem.name || '').trim().toLowerCase();
                if (k && !seenDiag.has(k) && !strictlyDeactivatedDiag.has(k)) {
                    seenDiag.add(k);
                    mergedDiag.push({ name: defItem.name, price: defItem.price });
                }
            });
            packageData['Diagnostics'] = mergedDiag;
            const prices = packageData['Diagnostics'].map(p => Number(p.price)).filter(n => Number.isFinite(n) && n > 0);
            const minDiag = prices.length > 0 ? Math.min(...prices) : null;
            const minDiagLabel = document.getElementById('diagnosticsMinPriceLabel');
            if (minDiagLabel && minDiag !== null) {
                minDiagLabel.textContent = `From ₹${minDiag}/-`;
            }
        }

        // 3. Vaccination (Dog Vaccination / Cat Vaccination)
        if (byCat['vaccination'] && packageData['Vaccination']) {
            const dogVacc = [];
            const catVacc = [];
            byCat['vaccination'].forEach(item => {
                const afterDog = splitPrefix(item.name, 'Dog Vaccination');
                const afterCat = splitPrefix(item.name, 'Cat Vaccination');
                if (afterDog) dogVacc.push({ name: afterDog, price: item.price });
                else if (afterCat) catVacc.push({ name: afterCat, price: item.price });
                else {
                    const low = item.name.toLowerCase();
                    if (low.includes('cat') || low.includes('tricat') || low.includes('fvrcp')) {
                        catVacc.push({ name: item.name, price: item.price });
                    } else if (low.includes('rabies')) {
                        dogVacc.push({ name: item.name, price: item.price });
                        catVacc.push({ name: item.name, price: item.price });
                    } else {
                        dogVacc.push({ name: item.name, price: item.price });
                    }
                }
            });
            if (dogVacc.length > 0) packageData['Vaccination'].subCategories['Dog Vaccination'] = dogVacc;
            if (catVacc.length > 0) packageData['Vaccination'].subCategories['Cat Vaccination'] = catVacc;
        }

        // 4. Grooming (Small Breed, Medium Breed, Large Breed)
        if (byCat['grooming'] && packageData['Grooming']) {
            const sizeGroups = { 'Small Breed': [], 'Medium Breed': [], 'Large Breed': [] };
            const fallbackItems = [];
            byCat['grooming'].forEach(item => {
                let matched = false;
                for (const sz of Object.keys(sizeGroups)) {
                    const afterSize = splitPrefix(item.name, sz);
                    if (afterSize) {
                        sizeGroups[sz].push({ name: afterSize, price: item.price });
                        matched = true;
                        break;
                    }
                }
                if (!matched) {
                    const low = item.name.toLowerCase();
                    if (low.includes('small')) sizeGroups['Small Breed'].push({ name: item.name, price: item.price });
                    else if (low.includes('medium')) sizeGroups['Medium Breed'].push({ name: item.name, price: item.price });
                    else if (low.includes('large')) sizeGroups['Large Breed'].push({ name: item.name, price: item.price });
                    else fallbackItems.push(item);
                }
            });
            if (fallbackItems.length > 0) {
                Object.keys(sizeGroups).forEach(sz => {
                    if (sizeGroups[sz].length === 0) {
                        fallbackItems.forEach(fi => sizeGroups[sz].push({ name: fi.name, price: fi.price }));
                    } else {
                        fallbackItems.forEach(fi => sizeGroups[sz].push({ name: fi.name, price: fi.price }));
                    }
                });
            }
            Object.entries(sizeGroups).forEach(([sz, list]) => {
                if (list.length > 0) packageData['Grooming'].sizes[sz] = list;
            });
        }

        // 5. Bathing & Drying
        if (byCat['bathing & drying']) {
            packageData['Bathing & Drying'] = byCat['bathing & drying'].map(i => ({ name: i.name, price: i.price }));
        }

        // 6. Premium & Medicated Bathing
        if (byCat['premium & medicated bathing'] && packageData['Premium & Medicated Bathing']) {
            const prem = [];
            const med = [];
            byCat['premium & medicated bathing'].forEach(item => {
                const afterPrem = splitPrefix(item.name, 'Premium Bathing');
                const afterMed = splitPrefix(item.name, 'Medicated Bathing');
                if (afterPrem) prem.push({ name: afterPrem, price: item.price });
                else if (afterMed) med.push({ name: afterMed, price: item.price });
                else {
                    const low = item.name.toLowerCase();
                    if (low.includes('medicated') || low.includes('fungal')) med.push({ name: item.name, price: item.price });
                    else prem.push({ name: item.name, price: item.price });
                }
            });
            if (prem.length > 0) packageData['Premium & Medicated Bathing'].subCategories['Premium Bathing'] = prem;
            if (med.length > 0) packageData['Premium & Medicated Bathing'].subCategories['Medicated Bathing'] = med;
        }

        // 7. Spa & Hygiene
        const spaRows = [...(byCat['spa'] || []), ...(byCat['hygiene'] || [])];
        if (spaRows.length > 0) {
            packageData['Spa'] = spaRows.map(i => ({ name: i.name, price: i.price }));
        }

        // 8. Boarding
        if (byCat['boarding']) {
            packageData['Boarding'] = byCat['boarding'].map(i => {
                const low = i.name.toLowerCase();
                const pet = low.includes('cat') ? 'Cat' : 'Dog';
                const size = low.includes('large') ? 'Large Breed' : 'Small Breed';
                return { name: i.name, price: i.price, pet, size };
            });
            const minBoarding = Math.min(...packageData['Boarding'].map(p => Number(p.price) || 499));
            const minLabel = document.getElementById('boardingMinPriceLabel');
            if (minLabel && Number.isFinite(minBoarding)) {
                minLabel.textContent = `From ₹${minBoarding}/day`;
            }
        }

        // 9. Vet at Home
        const vetHomeRows = (byCat['vet at home'] || []).concat(
            (byCat['consultation'] || []).filter(i => i.name.toLowerCase().includes('vet at home') || i.name.toLowerCase().includes('home visit'))
        );
        if (vetHomeRows.length > 0) {
            packageData['Vet at Home'] = vetHomeRows.map(i => ({ name: i.name, price: i.price }));
        }

        console.log('✅ Synchronized service package names & pricing from Supabase live database.');
    } catch (err) {
        console.warn('Notice: Using default package prices. Supabase sync notice:', err);
    }
}

function appendStep2VisitModeToggle(grid, category, onModeChange) {
    if (category !== 'Vaccination' && category !== 'Deworming') return;
    const homeFee = getAdminHomeVisitFee();
    const isHome = window.__preferredVisitMode === 'at_home';
    const bar = document.createElement('div');
    bar.className = "col-span-full flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-sky-50 border border-sky-200 mb-1";
    bar.innerHTML = `
        <span class="text-xs font-extrabold text-[#023047]">
            <i class="fa-solid fa-house-medical text-sky-600 mr-1.5"></i>${category} Service Mode:
        </span>
        <div class="flex items-center gap-2">
            <button type="button" data-step2-visit="at_clinic" class="px-3 py-1.5 rounded-lg text-xs font-bold border transition ${!isHome ? 'bg-[#0f766e] text-white border-[#0f766e]' : 'bg-white text-slate-700 border-slate-200 hover:border-[#0f766e]'}">
                At Clinic (+₹0)
            </button>
            <button type="button" data-step2-visit="at_home" class="px-3 py-1.5 rounded-lg text-xs font-bold border transition ${isHome ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-slate-700 border-slate-200 hover:border-amber-500'}">
                <i class="fa-solid fa-house mr-1"></i>At Home (+₹${homeFee})
            </button>
        </div>
    `;
    bar.querySelectorAll('[data-step2-visit]').forEach(btn => {
        btn.addEventListener('click', () => {
            window.__preferredVisitMode = btn.getAttribute('data-step2-visit') === 'at_home' ? 'at_home' : 'at_clinic';
            onModeChange();
        });
    });
    grid.appendChild(bar);
}

function selectCategory(category, opts = {}) {
    window.__activeBookingCategory = category;
    if (opts && (opts.preferVisitMode === 'at_home' || opts.preferVisitMode === 'at_clinic')) {
        window.__preferredVisitMode = opts.preferVisitMode;
    } else if (!opts || !opts.preserveVisitMode) {
        window.__preferredVisitMode = 'at_clinic';
    }
    const existingDate = document.getElementById('bookingDate')?.value;
    if (existingDate && category !== 'Boarding') {
        loadAndRenderGroomingSlots(existingDate);
    }
    const container = document.getElementById('packageContainer');
    const grid = document.getElementById('packageListGrid');
    const header = document.getElementById('packageHeaderTitle');

    grid.innerHTML = '';
    container.classList.remove('hidden');
    document.getElementById('appointmentFormSection').classList.add('hidden');

    document.getElementById('step2Badge').className = "w-8 h-8 mx-auto rounded-full bg-[#0f766e] text-white font-bold flex items-center justify-center text-sm shadow-sm";
    document.getElementById('step2Text').className = "text-xs font-bold text-[#023047] uppercase tracking-wider";

    const categoryIconMap = {
        'Deworming': 'fa-capsules text-[#00796B]',
        'Diagnostics': 'fa-microscope text-emerald-600',
        'Vaccination': 'fa-shield-dog text-sky-600',
        'Grooming': 'fa-scissors text-[#D81B60]',
        'Bathing & Drying': 'fa-shower text-teal-600',
        'Premium & Medicated Bathing': 'fa-pump-soap text-teal-700',
        'Spa': 'fa-spa text-purple-600',
        'Boarding': 'fa-house-chimney text-indigo-600',
        'Vet at Home': 'fa-house-medical text-amber-600'
    };
    const parentIcon = categoryIconMap[category] || 'fa-paw text-teal-600';

    if (category === 'Grooming') {
        header.innerText = `Step 2: Select Breed Size for Grooming`;
        const sizes = Object.keys(packageData['Grooming'].sizes);
        const breedIcons = { 'Small Breed': 'fa-dog text-pink-500', 'Medium Breed': 'fa-shield-dog text-pink-600', 'Large Breed': 'fa-paw text-pink-700' };

        sizes.forEach(size => {
            const btn = document.createElement('div');
            btn.className = "sub-item p-4 rounded-xl border border-slate-200 hover:border-[#0f766e] hover:bg-slate-50 cursor-pointer flex items-center justify-between transition bg-pink-50/40";
            btn.innerHTML = `<span class="font-extrabold text-sm text-[#D81B60]"><i class="fa-solid ${breedIcons[size] || parentIcon} mr-2 text-base"></i>${size}</span><span class="text-xs font-bold text-slate-500">View Packages <i class="fa-solid fa-chevron-right ml-1"></i></span>`;
            btn.onclick = () => showGroomingPackages(size);
            grid.appendChild(btn);
        });
    } else if (packageData[category].hasSubCats) {
        const isBathing = category.toLowerCase().includes('bathing');
        header.innerText = isBathing ? `Step 2: Select Bathing Type for ${category}` : `Step 2: Select Pet Type for ${category}`;
        appendStep2VisitModeToggle(grid, category, () => selectCategory(category, { preserveVisitMode: true }));
        const subCats = Object.keys(packageData[category].subCategories);

        subCats.forEach(subCat => {
            const btn = document.createElement('div');
            btn.className = "sub-item p-4 rounded-xl border border-slate-200 hover:border-[#0f766e] hover:bg-slate-50 cursor-pointer flex items-center justify-between transition bg-teal-50/30";
            btn.innerHTML = `<span class="font-extrabold text-sm text-[#023047]"><i class="fa-solid ${parentIcon} mr-2 text-base"></i>${subCat}</span><span class="text-xs font-bold text-slate-500">View Options <i class="fa-solid fa-chevron-right ml-1"></i></span>`;
            btn.onclick = () => showSubCategoryPackages(category, subCat, parentIcon);
            grid.appendChild(btn);
        });
    } else if (category === 'Vet at Home') {
        const homeFee = getAdminHomeVisitFee();
        header.innerText = `Step 2: Select Home Visit Service`;
        packageData[category].forEach(item => {
            const btn = document.createElement('div');
            btn.className = "sub-item p-4 rounded-xl border border-slate-200 hover:border-[#0f766e] hover:bg-slate-50 cursor-pointer flex items-center justify-between transition";
            btn.innerHTML = `<span class="font-semibold text-sm text-slate-700"><i class="fa-solid ${parentIcon} mr-2"></i>${item.name}</span><span class="price-tag font-bold text-[#0f766e]">₹${item.price}/-</span>`;
            btn.onclick = () => selectPackage(`${category} - ${item.name}`, item.price);
            grid.appendChild(btn);
        });

        const homeExtras = [
            { targetCategory: 'Vaccination', title: 'Vaccination at Home (Dog / Cat)', icon: 'fa-shield-dog text-sky-600', priceLabel: `From ₹${499 + homeFee}/-` },
            { targetCategory: 'Deworming', title: 'Deworming at Home (Dog / Cat)', icon: 'fa-capsules text-[#00796B]', priceLabel: `From ₹${149 + homeFee}/-` }
        ];
        homeExtras.forEach(extra => {
            const card = document.createElement('div');
            card.className = "sub-item p-4 rounded-xl border border-amber-200 bg-amber-50/40 hover:border-[#0f766e] hover:bg-amber-50 cursor-pointer flex items-center justify-between transition";
            card.innerHTML = `<span class="font-bold text-sm text-[#023047]"><i class="fa-solid ${extra.icon} mr-2"></i>${extra.title}</span><span class="price-tag font-bold text-amber-800">${extra.priceLabel}</span>`;
            card.onclick = () => selectCategory(extra.targetCategory, { preferVisitMode: 'at_home' });
            grid.appendChild(card);
        });
    } else {
        header.innerText = `Step 2: Select ${category} Package`;
        packageData[category].forEach(item => {
            const btn = document.createElement('div');
            btn.className = "sub-item p-4 rounded-xl border border-slate-200 hover:border-[#0f766e] hover:bg-slate-50 cursor-pointer flex items-center justify-between transition";
            btn.innerHTML = `<span class="font-semibold text-sm text-slate-700"><i class="fa-solid ${parentIcon} mr-2"></i>${item.name}</span><span class="price-tag font-bold text-[#0f766e]">₹${item.price}/-</span>`;
            btn.onclick = () => selectPackage(`${category} - ${item.name}`, item.price);
            grid.appendChild(btn);
        });
    }
}

function showGroomingPackages(breedSize) {
    const grid = document.getElementById('packageListGrid');
    const header = document.getElementById('packageHeaderTitle');

    grid.innerHTML = '';
    header.innerText = `Step 2: Grooming Packages (${breedSize})`;

    const backBtn = document.createElement('div');
    backBtn.className = "col-span-full mb-1 text-xs font-bold text-[#0f766e] cursor-pointer hover:underline flex items-center gap-1";
    backBtn.innerHTML = `<i class="fa-solid fa-arrow-left"></i> Change Breed Size`;
    backBtn.onclick = () => selectCategory('Grooming');
    grid.appendChild(backBtn);

    packageData['Grooming'].sizes[breedSize].forEach(item => {
        const btn = document.createElement('div');
        btn.className = "sub-item p-4 rounded-xl border border-slate-200 hover:border-[#0f766e] hover:bg-slate-50 cursor-pointer flex items-center justify-between transition";
        btn.innerHTML = `<span class="font-semibold text-sm text-slate-700"><i class="fa-solid fa-scissors text-[#D81B60] mr-2"></i>${breedSize} - ${item.name}</span><span class="price-tag font-bold text-[#0f766e]">₹${item.price}/-</span>`;
        btn.onclick = () => selectPackage(`Grooming (${breedSize} - ${item.name})`, item.price);
        grid.appendChild(btn);
    });
}

function showSubCategoryPackages(category, subCat, parentIcon = 'fa-paw text-teal-600') {
    const grid = document.getElementById('packageListGrid');
    const header = document.getElementById('packageHeaderTitle');

    grid.innerHTML = '';
    header.innerText = `Step 2: ${subCat} Packages`;

    const backBtn = document.createElement('div');
    backBtn.className = "col-span-full mb-1 text-xs font-bold text-[#0f766e] cursor-pointer hover:underline flex items-center gap-1";
    backBtn.innerHTML = `<i class="fa-solid fa-arrow-left"></i> Change ${category} Option`;
    backBtn.onclick = () => selectCategory(category, { preserveVisitMode: true });
    grid.appendChild(backBtn);

    appendStep2VisitModeToggle(grid, category, () => showSubCategoryPackages(category, subCat, parentIcon));

    const isAtHome = (category === 'Vaccination' || category === 'Deworming') && window.__preferredVisitMode === 'at_home';
    const homeAddon = isAtHome ? getAdminHomeVisitFee() : 0;

    packageData[category].subCategories[subCat].forEach(item => {
        const shownPrice = Number(item.price) + homeAddon;
        const modeHint = isAtHome ? ' <span class="text-[11px] font-bold text-amber-700">(At Home)</span>' : '';
        const btn = document.createElement('div');
        btn.className = "sub-item p-4 rounded-xl border border-slate-200 hover:border-[#0f766e] hover:bg-slate-50 cursor-pointer flex items-center justify-between transition";
        btn.innerHTML = `<span class="font-semibold text-sm text-slate-700"><i class="fa-solid ${parentIcon} mr-2"></i>${subCat} - ${item.name}${modeHint}</span><span class="price-tag font-bold text-[#0f766e]">₹${shownPrice}/-</span>`;
        btn.onclick = () => selectPackage(`${subCat} (${item.name})`, item.price);
        grid.appendChild(btn);
    });
}

function getAllSearchablePackages() {
    const iconMap = {
        'Deworming': 'fa-capsules text-[#00796B]',
        'Diagnostics': 'fa-microscope text-emerald-600',
        'Vaccination': 'fa-shield-dog text-sky-600',
        'Grooming': 'fa-scissors text-[#D81B60]',
        'Bathing & Drying': 'fa-shower text-teal-600',
        'Premium & Medicated Bathing': 'fa-pump-soap text-teal-700',
        'Spa': 'fa-spa text-purple-600',
        'Boarding': 'fa-house-chimney text-indigo-600',
        'Vet at Home': 'fa-house-medical text-amber-600'
    };
    const results = [];
    Object.entries(packageData).forEach(([category, val]) => {
        const icon = iconMap[category] || 'fa-paw text-teal-600';
        if (val && val.hasBreedSizes && val.sizes) {
            Object.entries(val.sizes).forEach(([breedSize, list]) => {
                list.forEach(item => {
                    results.push({
                        category,
                        subLabel: breedSize,
                        name: item.name,
                        price: item.price,
                        icon,
                        serviceLabel: `${category} (${breedSize} - ${item.name})`
                    });
                });
            });
        } else if (val && val.hasSubCats && val.subCategories) {
            Object.entries(val.subCategories).forEach(([subCat, list]) => {
                list.forEach(item => {
                    results.push({
                        category,
                        subLabel: subCat,
                        name: item.name,
                        price: item.price,
                        icon,
                        serviceLabel: `${subCat} (${item.name})`
                    });
                });
            });
        } else if (Array.isArray(val)) {
            val.forEach(item => {
                results.push({
                    category,
                    subLabel: category,
                    name: item.name,
                    price: item.price,
                    icon,
                    serviceLabel: `${category} - ${item.name}`
                });
            });
        }
    });
    return results;
}

function filterAndRenderBookingServices(rawQuery) {
    const query = String(rawQuery || '').trim().toLowerCase();
    const container = document.getElementById('packageContainer');
    const grid = document.getElementById('packageListGrid');
    const header = document.getElementById('packageHeaderTitle');
    if (!container || !grid || !header) return;

    if (!query) {
        if (window.__activeBookingCategory && packageData[window.__activeBookingCategory]) {
            selectCategory(window.__activeBookingCategory);
        } else {
            grid.innerHTML = '';
            container.classList.add('hidden');
        }
        return;
    }

    const terms = query.split(/\s+/).filter(Boolean);
    const matches = getAllSearchablePackages().filter(entry => {
        const haystack = `${entry.category} ${entry.subLabel} ${entry.name} ${entry.serviceLabel}`.toLowerCase();
        return terms.every(t => haystack.includes(t));
    });

    container.classList.remove('hidden');
    header.innerText = `Search Results (${matches.length} found)`;
    grid.innerHTML = '';

    if (matches.length === 0) {
        grid.innerHTML = `<div class="col-span-full p-6 text-center rounded-2xl border border-dashed border-slate-200 text-sm text-slate-500">No services matched "${query.replace(/[<>&"']/g, '')}". Try CBC, X-Ray, Kitten, Puppy, or Grooming.</div>`;
        return;
    }

    matches.forEach(entry => {
        const btn = document.createElement('div');
        btn.className = "sub-item p-4 rounded-xl border border-slate-200 hover:border-[#0f766e] hover:bg-slate-50 cursor-pointer flex items-center justify-between gap-3 transition";
        btn.innerHTML = `
            <div class="min-w-0">
                <span class="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400">${entry.category}${entry.subLabel && entry.subLabel !== entry.category ? ` • ${entry.subLabel}` : ''}</span>
                <span class="font-semibold text-sm text-slate-700 block truncate"><i class="fa-solid ${entry.icon} mr-2"></i>${entry.name}</span>
            </div>
            <span class="price-tag font-bold text-[#0f766e] shrink-0">₹${entry.price}/-</span>
        `;
        btn.onclick = () => {
            window.__activeBookingCategory = entry.category;
            selectPackage(entry.serviceLabel, entry.price);
        };
        grid.appendChild(btn);
    });
}

function getBoardingDailyRate(petType, breedSize) {
    const list = Array.isArray(packageData['Boarding']) ? packageData['Boarding'] : [];
    const match = list.find(p => p.pet === petType && (petType === 'Cat' || p.size === breedSize));
    return match ? Number(match.price) : (petType === 'Cat' ? 499 : (breedSize === 'Large Breed' ? 799 : 599));
}

function recalculateBoardingPrice() {
    const fromEl = document.getElementById('boardingFromDate');
    const toEl = document.getElementById('boardingToDate');
    const petEl = document.getElementById('boardingPetType');
    const sizeEl = document.getElementById('boardingBreedSize');
    const priceEl = document.getElementById('finalSelectedPrice');
    const breakdownEl = document.getElementById('boardingPriceBreakdown');
    const serviceEl = document.getElementById('finalSelectedService');

    const petType = petEl ? petEl.value : 'Dog';
    const breedSize = sizeEl ? sizeEl.value : 'Small Breed';
    const dailyRate = getBoardingDailyRate(petType, breedSize);

    let days = 1;
    if (fromEl?.value && toEl?.value) {
        const d1 = new Date(fromEl.value + 'T00:00:00');
        const d2 = new Date(toEl.value + 'T00:00:00');
        const diff = Math.round((d2 - d1) / 86400000);
        days = diff >= 1 ? diff : 1;
    }

    const total = days * dailyRate;
    if (priceEl) priceEl.innerText = `₹${total.toLocaleString('en-IN')}/-`;
    if (breakdownEl) breakdownEl.textContent = `${days} day${days > 1 ? 's' : ''} × ₹${dailyRate}/day = ₹${total.toLocaleString('en-IN')}/-`;
    if (serviceEl && (window.__activeBookingCategory === 'Boarding' || (serviceEl.value || '').toLowerCase().includes('boarding'))) {
        serviceEl.value = `Boarding - ${petType} (${breedSize})`;
    }
    updateBookingPaymentSummary();
    return { days, dailyRate, total, petType, breedSize };
}

function getBookingFullPrice() {
    const priceText = document.getElementById('finalSelectedPrice')?.innerText || '0';
    const numeric = Number(String(priceText).replace(/[^0-9.]/g, '')) || 0;
    return numeric;
}

function getBookingPaymentMode() {
    const checked = document.querySelector('input[name="bookingPaymentMode"]:checked');
    return checked ? checked.value : 'full_online';
}

function getHomeVisitAdvanceFee() {
    const val = Number(window.__homeVisitAdvanceFee);
    return Number.isFinite(val) && val >= 0 ? val : 100;
}

async function syncHomeVisitAdvanceFromServer() {
    try {
        const res = await fetch('/api/slots', { cache: 'no-store' });
        const payload = await res.json().catch(() => ({}));
        if (res.ok && payload.ok && payload.homeVisitAdvance !== undefined) {
            const adv = Number(payload.homeVisitAdvance);
            if (Number.isFinite(adv) && adv >= 0) {
                window.__homeVisitAdvanceFee = adv;
                try { localStorage.setItem('alphatails_home_visit_advance', String(adv)); } catch (_) { }
                return;
            }
        }
    } catch (_) { }
    if (typeof supabaseClient !== 'undefined') {
        try {
            const { data } = await supabaseClient
                .from('clinic_settings')
                .select('setting_value')
                .eq('setting_key', 'home_visit_advance')
                .limit(1);
            const adv = Number(data?.[0]?.setting_value?.amount);
            if (Number.isFinite(adv) && adv >= 0) {
                window.__homeVisitAdvanceFee = adv;
                return;
            }
        } catch (_) { }
    }
    const saved = Number(localStorage.getItem('alphatails_home_visit_advance'));
    if (Number.isFinite(saved) && saved >= 0) window.__homeVisitAdvanceFee = saved;
}

function updateBookingPaymentSummary() {
    const fullPrice = getBookingFullPrice();
    const mode = getBookingPaymentMode();
    const isAtHome = getSelectedVisitMode() === 'at_home';
    const baseAdvance = isAtHome ? getHomeVisitAdvanceFee() : 100;
    const advanceAmount = fullPrice > 0 ? Math.min(baseAdvance, fullPrice) : baseAdvance;
    const payableNow = mode === 'clinic_advance' ? advanceAmount : fullPrice;
    const balanceRemaining = mode === 'clinic_advance' ? Math.max(0, fullPrice - payableNow) : 0;

    const advTitle = document.getElementById('bookingAdvanceCardTitle');
    const advBadge = document.getElementById('bookingAdvanceCardBadge');
    const advDesc = document.getElementById('bookingAdvanceCardDesc');
    if (advTitle) advTitle.textContent = isAtHome ? 'Pay at Home' : 'Pay at Clinic';
    if (advBadge) advBadge.textContent = `₹${baseAdvance} Advance`;
    if (advDesc) {
        advDesc.textContent = isAtHome
            ? `Pay ₹${baseAdvance} advance online to confirm slot; balance at home`
            : `Pay ₹100 advance online to lock slot; balance at clinic`;
    }

    const fullBadge = document.getElementById('bookingFullPriceBadge');
    if (fullBadge) fullBadge.textContent = `₹${fullPrice.toLocaleString('en-IN')}/-`;

    const fullCard = document.getElementById('bookingPayFullCard');
    const clinicCard = document.getElementById('bookingPayClinicCard');
    if (fullCard) {
        fullCard.classList.toggle('border-[#0f766e]', mode === 'full_online');
        fullCard.classList.toggle('border-slate-200', mode !== 'full_online');
    }
    if (clinicCard) {
        clinicCard.classList.toggle('border-[#0f766e]', mode === 'clinic_advance');
        clinicCard.classList.toggle('border-slate-200', mode !== 'clinic_advance');
    }

    const summaryEl = document.getElementById('bookingPayableSummary');
    if (summaryEl) {
        if (mode === 'clinic_advance') {
            const locLabel = isAtHome ? 'at home' : 'at clinic';
            summaryEl.textContent = `Payable Now: ₹${payableNow.toLocaleString('en-IN')}/- (Advance to confirm slot; Balance ₹${balanceRemaining.toLocaleString('en-IN')}/- ${locLabel})`;
        } else {
            summaryEl.textContent = `Payable Now: ₹${payableNow.toLocaleString('en-IN')}/- (Full Online Payment)`;
        }
    }

    const submitBtn = document.getElementById('bookingSubmitBtn');
    if (submitBtn && !submitBtn.disabled) {
        submitBtn.textContent = payableNow > 0
            ? `Pay ₹${payableNow.toLocaleString('en-IN')} & Confirm Slot`
            : 'Confirm & Book Appointment Now';
    }

    return { fullPrice, payableNow, balanceAtClinic: balanceRemaining, mode };
}

function syncDewormingSelection() {
    const petEl = document.getElementById('dewormingPetType');
    const stageEl = document.getElementById('dewormingStage');
    const serviceEl = document.getElementById('finalSelectedService');
    const priceEl = document.getElementById('finalSelectedPrice');

    const petType = petEl ? petEl.value : 'Dog';
    const stage = stageEl ? stageEl.value : 'young';
    const subCatKey = petType === 'Cat' ? 'Cat Deworming' : 'Dog Deworming';
    const items = packageData['Deworming']?.subCategories?.[subCatKey] || [];
    const matched = stage === 'adult'
        ? (items.find(i => i.name.toLowerCase().includes('adult')) || items[1] || items[0])
        : (items.find(i => i.name.toLowerCase().includes('puppy') || i.name.toLowerCase().includes('kitten')) || items[0]);

    const label = matched ? `${subCatKey} (${matched.name})` : `${subCatKey} (${stage === 'adult' ? 'Adult' : (petType === 'Cat' ? 'Kitten' : 'Puppy')})`;
    const price = matched ? Number(matched.price) : (stage === 'adult' ? 199 : 149);

    window.__baseSelectedPrice = price;
    if (serviceEl) serviceEl.value = label;
    refreshSelectedServiceTotalPrice();
}

function getAdminHomeVisitFee() {
    const list = Array.isArray(packageData['Vet at Home']) ? packageData['Vet at Home'] : [];
    const first = list[0];
    return first && Number(first.price) > 0 ? Number(first.price) : 399;
}

function getSelectedVisitMode() {
    const visitSection = document.getElementById('visitLocationSection');
    if (!visitSection || visitSection.classList.contains('hidden')) return 'at_clinic';
    return document.querySelector('input[name="visitLocationMode"]:checked')?.value === 'at_home' ? 'at_home' : 'at_clinic';
}

function refreshSelectedServiceTotalPrice() {
    const basePrice = Number(window.__baseSelectedPrice) || 0;
    const homeFee = getAdminHomeVisitFee();
    const visitHomeFeeLabel = document.getElementById('visitHomeFeeLabel');
    if (visitHomeFeeLabel) visitHomeFeeLabel.textContent = `+ ₹${homeFee}/-`;

    const mode = getSelectedVisitMode();
    window.__preferredVisitMode = mode;
    const clinicCard = document.getElementById('visitLocationClinicCard');
    const homeCard = document.getElementById('visitLocationHomeCard');
    if (clinicCard) {
        clinicCard.classList.toggle('border-[#0f766e]', mode === 'at_clinic');
        clinicCard.classList.toggle('border-slate-200', mode !== 'at_clinic');
    }
    if (homeCard) {
        homeCard.classList.toggle('border-amber-500', mode === 'at_home');
        homeCard.classList.toggle('border-slate-200', mode !== 'at_home');
    }
    const total = basePrice + (mode === 'at_home' ? homeFee : 0);
    const priceEl = document.getElementById('finalSelectedPrice');
    if (priceEl) priceEl.innerText = `₹${total}/-`;
    updateBookingPaymentSummary();
}

function selectPackage(serviceName, price) {
    const isBoarding = (window.__activeBookingCategory === 'Boarding') || serviceName.toLowerCase().includes('boarding');
    const isDeworming = (window.__activeBookingCategory === 'Deworming') || serviceName.toLowerCase().includes('deworming');
    const isVaccination = (window.__activeBookingCategory === 'Vaccination') || serviceName.toLowerCase().includes('vaccination');
    const showVisitLocation = isDeworming || isVaccination;

    window.__baseSelectedPrice = Number(price) || 0;
    document.getElementById('finalSelectedService').value = serviceName;
    document.getElementById('appointmentFormSection').classList.remove('hidden');

    const visitSection = document.getElementById('visitLocationSection');
    if (visitSection) {
        visitSection.classList.toggle('hidden', !showVisitLocation);
        const targetVal = showVisitLocation && window.__preferredVisitMode === 'at_home' ? 'at_home' : 'at_clinic';
        const targetRadio = document.querySelector(`input[name="visitLocationMode"][value="${targetVal}"]`);
        if (targetRadio) targetRadio.checked = true;
    }
    if (!window.__visitLocationListenersAttached) {
        window.__visitLocationListenersAttached = true;
        document.querySelectorAll('input[name="visitLocationMode"]').forEach(r => {
            r.addEventListener('change', refreshSelectedServiceTotalPrice);
        });
    }
    refreshSelectedServiceTotalPrice();

    const stdDateEl = document.getElementById('standardDateContainer');
    const timeContEl = document.getElementById('timeSelectionContainer');
    const boardingEl = document.getElementById('boardingFieldsSection');
    const dewormingEl = document.getElementById('dewormingFieldsSection');
    const bookingDateEl = document.getElementById('bookingDate');
    const bookingTimeEl = document.getElementById('bookingTime');
    const fromEl = document.getElementById('boardingFromDate');
    const toEl = document.getElementById('boardingToDate');
    const petEl = document.getElementById('boardingPetType');
    const sizeEl = document.getElementById('boardingBreedSize');
    const dwPetEl = document.getElementById('dewormingPetType');
    const dwStageEl = document.getElementById('dewormingStage');

    if (dewormingEl) dewormingEl.classList.toggle('hidden', !isDeworming);
    if (!window.__bookingPaymentListenersAttached) {
        window.__bookingPaymentListenersAttached = true;
        document.querySelectorAll('input[name="bookingPaymentMode"]').forEach(radio => {
            radio.addEventListener('change', updateBookingPaymentSummary);
        });
    }
    if (isDeworming) {
        if (dwPetEl) dwPetEl.value = serviceName.toLowerCase().includes('cat') || serviceName.toLowerCase().includes('kitten') ? 'Cat' : 'Dog';
        if (dwStageEl) dwStageEl.value = serviceName.toLowerCase().includes('adult') ? 'adult' : 'young';
        if (!window.__dewormingListenersAttached) {
            window.__dewormingListenersAttached = true;
            [dwPetEl, dwStageEl].forEach(el => {
                if (el) el.addEventListener('change', syncDewormingSelection);
            });
        }
        syncDewormingSelection();
    }

    if (isBoarding) {
        if (stdDateEl) stdDateEl.classList.add('hidden');
        if (timeContEl) timeContEl.classList.add('hidden');
        if (boardingEl) boardingEl.classList.remove('hidden');
        if (bookingDateEl) bookingDateEl.required = false;
        if (bookingTimeEl) bookingTimeEl.required = false;
        if (fromEl) {
            fromEl.required = true;
            const istToday = getISTNowParts().dateStr;
            fromEl.min = istToday;
            if (!fromEl.value) fromEl.value = istToday;
        }
        if (toEl) {
            toEl.required = true;
            toEl.min = fromEl?.value || getISTNowParts().dateStr;
            if (!toEl.value && fromEl?.value) {
                const next = new Date(fromEl.value + 'T00:00:00');
                next.setDate(next.getDate() + 1);
                toEl.value = next.toISOString().split('T')[0];
            }
        }
        if (petEl) petEl.value = serviceName.toLowerCase().includes('cat') ? 'Cat' : 'Dog';
        if (sizeEl) sizeEl.value = serviceName.toLowerCase().includes('large') ? 'Large Breed' : 'Small Breed';

        if (!window.__boardingListenersAttached) {
            window.__boardingListenersAttached = true;
            [fromEl, toEl, petEl, sizeEl].forEach(el => {
                if (el) el.addEventListener('change', () => {
                    if (fromEl && toEl && fromEl.value) {
                        toEl.min = fromEl.value;
                        if (toEl.value && toEl.value < fromEl.value) toEl.value = fromEl.value;
                    }
                    recalculateBoardingPrice();
                });
            });
        }
        recalculateBoardingPrice();
    } else {
        if (stdDateEl) stdDateEl.classList.remove('hidden');
        if (timeContEl) timeContEl.classList.remove('hidden');
        if (boardingEl) boardingEl.classList.add('hidden');
        if (bookingDateEl) bookingDateEl.required = true;
        if (bookingTimeEl) bookingTimeEl.required = true;
        if (fromEl) fromEl.required = false;
        if (toEl) toEl.required = false;
    }
    updateBookingPaymentSummary();

    document.getElementById('step3Badge').className = "w-8 h-8 mx-auto rounded-full bg-[#0f766e] text-white font-bold flex items-center justify-center text-sm shadow-sm";
    document.getElementById('step3Text').className = "text-xs font-bold text-[#023047] uppercase tracking-wider";

    document.getElementById('appointmentFormSection').scrollIntoView({ behavior: 'smooth' });
    saveBookingDraft();
}

// Twilio SMS Backend Dispatch
async function sendBookingConfirmation(booking) {
    try {
        const headers = { 'Content-Type': 'application/json' };
        if (typeof supabaseClient !== 'undefined' && supabaseClient?.auth) {
            const { data } = await supabaseClient.auth.getSession().catch(() => ({ data: null }));
            if (data?.session?.access_token) {
                headers['Authorization'] = `Bearer ${data.session.access_token}`;
            }
        }
        const response = await fetch('/api/send-booking-sms', {
            method: 'POST',
            headers,
            body: JSON.stringify({
                customerName: booking.customerName,
                phone: booking.phone,
                service: booking.service,
                bookingDate: booking.date,
                bookingTime: booking.time,
                bookingId: booking.id
            })
        });

        const result = await response.json().catch(() => ({}));

        // Gracefully handle unconfigured Twilio without throwing or breaking booking flow
        if (result && result.skipped && result.reason === 'TWILIO_NOT_CONFIGURED') {
            console.info('[SMS/TWILIO_NOTICE] SMS confirmation skipped: Twilio credentials not configured on server.');
            return false;
        }

        if (!response.ok || (!result.ok && !result.success)) {
            console.warn('[SMS/DISPATCH_NOTICE] SMS confirmation was not sent:', {
                httpStatus: response.status,
                error: result?.error,
                twilioStatus: result?.twilioStatus,
                twilioCode: result?.twilioCode,
                message: result?.message || `HTTP ${response.status}`
            });
            return false;
        }

        return true;
    } catch (error) {
        console.warn('[SMS/DISPATCH_NOTICE] Non-blocking SMS notice:', error.message || error);
        return false;
    }
}

async function handleFinalBooking(event) {
    event.preventDefault();

    // Preserve draft immediately before any redirect or network calls
    saveBookingDraft();

    const loggedInUser = await requireCustomerLogin();
    if (!loggedInUser) return; // Preserved in draft; redirects smoothly to login.html

    if (typeof window.recordDpdpConsent === 'function') {
        const mktOptIn = Boolean(document.getElementById('bookingMarketingOptIn')?.checked);
        void window.recordDpdpConsent({
            consents: [
                { purpose: 'booking_fulfillment', consented: true },
                { purpose: 'marketing_whatsapp', consented: mktOptIn }
            ],
            sourcePage: '/booking'
        });
    }

    const submitBtn = document.getElementById('bookingSubmitBtn');
    const statusEl = document.getElementById('bookingStatus');

    const customerName = document.getElementById('customerName').value.trim();
    const phone = document.getElementById('customerPhone').value.trim();
    const email = document.getElementById('customerEmail').value.trim();
    const service = document.getElementById('finalSelectedService').value.trim();
    const isBoarding = (window.__activeBookingCategory === 'Boarding') || service.toLowerCase().includes('boarding');

    let date = document.getElementById('bookingDate').value;
    let time = document.getElementById('bookingTime').value;

    // Optional fields if present in your HTML form
    const petNameEl = document.getElementById('petName');
    const notesEl = document.getElementById('bookingNotes');
    let petName = petNameEl ? petNameEl.value.trim() : 'Not Specified';
    let notes = notesEl ? notesEl.value.trim() : '';
    const isDeworming = (window.__activeBookingCategory === 'Deworming') || service.toLowerCase().includes('deworming');
    if (isDeworming && (!petName || petName === 'Not Specified')) {
        const dwPet = document.getElementById('dewormingPetType')?.value || 'Dog';
        const dwStage = document.getElementById('dewormingStage')?.value === 'adult' ? 'Adult' : (dwPet === 'Cat' ? 'Kitten' : 'Puppy');
        petName = `${dwPet} (${dwStage})`;
    }

    if (isBoarding) {
        const fromDate = document.getElementById('boardingFromDate')?.value || '';
        const toDate = document.getElementById('boardingToDate')?.value || '';
        const foodTimes = document.getElementById('boardingFoodTimes')?.value || '2 times/day';
        const healthConcerns = document.getElementById('boardingHealthConcerns')?.value.trim() || 'None';
        if (!customerName || !phone || !fromDate || !toDate) {
            alert('Please complete your name, phone, From Date, and To Date for Boarding.');
            return;
        }
        if (toDate < fromDate) {
            alert('To Date cannot be earlier than From Date.');
            return;
        }
        const calc = recalculateBoardingPrice();
        date = fromDate;
        time = `Boarding (${fromDate} to ${toDate})`;
        petName = `${calc.petType} (${calc.breedSize})`;
        notes = `Stay: ${fromDate} to ${toDate} (${calc.days} days @ ₹${calc.dailyRate}/day = ₹${calc.total}) | Food: ${foodTimes} | Health: ${healthConcerns}`;
    } else if (!customerName || !phone || !service || !date || !time) {
        if (!time) {
            alert('Please select an available appointment time slot (9:00 AM, 11:00 AM, 3:00 PM, or 5:00 PM).');
            return;
        }
        alert('Please complete all required fields (name, phone, service, and appointment date) to book your appointment.');
        return;
    }

    submitBtn.disabled = true;
    submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-2"></i> Confirming Appointment...`;
    statusEl.textContent = '';

    const bookingPayload = {
        id: 'AT-' + Math.floor(100000 + Math.random() * 900000),
        customerName,
        phone,
        email,
        service,
        date,
        time,
        status: 'Confirmed',
        createdAt: new Date().toISOString()
    };

    try {
        // 0. PRE-SUBMIT REALTIME GUARD: Reject past times (non-boarding), admin blocks, and already-booked slots
        if (!isBoarding && isSlotTimePassedIST(date, time)) {
            alert('This time slot has already passed. Please select an upcoming slot.');
            if (document.getElementById('bookingTime')) document.getElementById('bookingTime').value = '';
            loadAndRenderGroomingSlots(date);
            submitBtn.disabled = false;
            submitBtn.innerHTML = `<i class="fa-solid fa-calendar-check mr-2"></i> Confirm & Book Appointment`;
            return;
        }

        try {
            const slotRes = await fetch(`/api/slots?date=${encodeURIComponent(date)}`, { cache: 'no-store' });
            const slotData = await slotRes.json().catch(() => ({}));
            if (slotRes.ok && slotData.ok) {
                const activeBlocks = slotData.blocks || [];
                const activeCat = window.__activeBookingCategory || '';
                const existingBooked = (activeCat === 'Vaccination' || activeCat === 'Deworming')
                    ? (slotData.bookedVaccinationTimes || [])
                    : (activeCat === 'Grooming' && Array.isArray(slotData.bookedGroomingTimes)
                        ? slotData.bookedGroomingTimes
                        : (slotData.bookedTimes || []));
                const normTime = normalizeSlotKey(time);
                const blockedMatch = activeBlocks.find(b => {
                    const cat = normalizeSlotKey(b.service_category || 'ALL');
                    const catMatches = !cat || cat === 'ALL' || !activeCat || cat === normalizeSlotKey(activeCat);
                    return catMatches && (normalizeSlotKey(b.slot_time) === 'ALL' || (!isBoarding && normalizeSlotKey(b.slot_time) === normTime));
                });
                if (blockedMatch) {
                    alert(`Sorry, this date/slot was blocked by the clinic (${blockedMatch.reason || 'Unavailable'}). Please choose another date or slot.`);
                    if (!isBoarding && document.getElementById('bookingTime')) document.getElementById('bookingTime').value = '';
                    if (!isBoarding) loadAndRenderGroomingSlots(date);
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = `<i class="fa-solid fa-calendar-check mr-2"></i> Confirm & Book Appointment`;
                    return;
                }

                const alreadyBooked = !isBoarding && existingBooked.some(bt => normalizeSlotKey(bt) === normTime);
                if (alreadyBooked) {
                    alert('This time slot has already been reserved by another customer. Please choose another available slot.');
                    if (document.getElementById('bookingTime')) document.getElementById('bookingTime').value = '';
                    loadAndRenderGroomingSlots(date);
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = `<i class="fa-solid fa-calendar-check mr-2"></i> Confirm & Book Appointment`;
                    return;
                }
            }
        } catch (preErr) {
            console.warn('Pre-submit /api/slots guard notice:', preErr);
        }

        // 0.5 PAYMENT GATEWAY (Cashfree PG: Full Online or ₹100 Clinic Advance)
        const payInfo = updateBookingPaymentSummary();
        const payableAmount = payInfo.payableNow > 0 ? payInfo.payableNow : (payInfo.mode === 'clinic_advance' ? 100 : 1);
        let cashfreeOrderId = null;

        if (payableAmount > 0) {
            submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-2"></i> Opening Payment Gateway...`;
            const createHeaders = { 'Content-Type': 'application/json' };
            if (typeof supabaseClient !== 'undefined' && supabaseClient?.auth) {
                const { data: sd } = await supabaseClient.auth.getSession().catch(() => ({ data: null }));
                if (sd?.session?.access_token) createHeaders['Authorization'] = `Bearer ${sd.session.access_token}`;
            }
            const createRes = await fetch('/api/payments/create-order', {
                method: 'POST',
                headers: createHeaders,
                body: JSON.stringify({
                    order_id: bookingPayload.id,
                    order_amount: payableAmount,
                    booking: {
                        serviceName: service,
                        visitMode: getSelectedVisitMode(),
                        paymentMode: payInfo.mode,
                        days: isBoarding ? recalculateBoardingPrice().days : 1,
                        appointment_date: date,
                        appointment_time: time,
                        pet_name: petName || 'Pet',
                        notes: getSelectedVisitMode() === 'at_home'
                            ? `${notes ? notes + ' | ' : ''}Visit Mode: At Home (+₹${getAdminHomeVisitFee()})`
                            : notes
                    },
                    customer_name: customerName,
                    customer_phone: phone,
                    customer_email: email || 'guest@alphatails.in',
                    order_note: `${service} (${payInfo.mode === 'clinic_advance' ? '₹100 Clinic Advance' : 'Full Online Payment'})`,
                    return_url: `${window.location.hostname.endsWith('.pages.dev') ? 'https://alphatails.in' : window.location.origin}/booking?order_id=${encodeURIComponent(bookingPayload.id)}&payment_status=completed`
                })
            });
            const createData = await createRes.json().catch(() => ({}));
            if (!createRes.ok || !createData.payment_session_id) {
                throw new Error(createData.message || 'Unable to initialize Cashfree payment session.');
            }
            if (createData.order_id) bookingPayload.id = createData.order_id;
            if (typeof window.Cashfree !== 'function') {
                throw new Error('Cashfree payment SDK failed to load. Please refresh and try again.');
            }
            if ((createData.env || createData.mode) === 'production' && window.location.hostname.endsWith('.pages.dev')) {
                throw new Error(`Live Cashfree payments are only enabled on https://alphatails.in (preview URL ${window.location.hostname} is not whitelisted). Please open https://alphatails.in/booking.`);
            }

            const cashfree = window.Cashfree({
                mode: (createData.env || createData.mode) === 'production' ? 'production' : 'sandbox'
            });
            const cfResult = await cashfree.checkout({
                paymentSessionId: createData.payment_session_id,
                redirectTarget: '_modal'
            });
            if (cfResult && cfResult.error) {
                throw new Error(cfResult.error.message || 'Payment was cancelled or failed.');
            }

            submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-2"></i> Verifying Payment...`;
            const verifyRes = await fetch('/api/payments/verify-order', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ order_id: bookingPayload.id })
            });
            const verifyData = await verifyRes.json().catch(() => ({}));
            if (!verifyRes.ok || !verifyData.ok || !verifyData.is_paid) {
                throw new Error(verifyData.message || 'Payment not completed. Your slot has not been booked.');
            }

            cashfreeOrderId = createData.cf_order_id || bookingPayload.id;
            const visitLocLabel = getSelectedVisitMode() === 'at_home' ? 'at home' : 'at clinic';
            const paymentTag = payInfo.mode === 'clinic_advance'
                ? `[Payment: Clinic Advance ₹${payableAmount} Paid | Balance ₹${payInfo.balanceAtClinic} ${visitLocLabel} | CF Order: ${cashfreeOrderId}]`
                : `[Payment: Full Online ₹${payableAmount} Paid | CF Order: ${cashfreeOrderId}]`;
            notes = notes ? `${notes} | ${paymentTag}` : paymentTag;
            bookingPayload.paymentMode = payInfo.mode;
            bookingPayload.amountPaid = payableAmount;
            bookingPayload.totalPrice = payInfo.fullPrice;
            bookingPayload.cashfreeOrderId = cashfreeOrderId;
        }

        // 1. SAVE TO SUPABASE DATABASE VIA SERVER-SIDE /api/bookings
        if (typeof supabaseClient !== 'undefined') {
            const { data: sessData } = await supabaseClient.auth.getSession().catch(() => ({ data: null }));
            const accessToken = sessData?.session?.access_token;
            const bkRes = await fetch('/api/bookings', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
                },
                body: JSON.stringify({
                    booking_ref: bookingPayload.id,
                    owner_name: customerName,
                    phone: phone,
                    email: email || null,
                    pet_name: petName || 'Pet',
                    service_type: service,
                    appointment_date: date,
                    appointment_time: time,
                    notes: notes
                })
            });
            const bkData = await bkRes.json().catch(() => ({}));
            if (bkRes.status === 409 || bkData.code === '23505') {
                alert('This time slot was just reserved by another customer. Please select another available slot.');
                if (document.getElementById('bookingTime')) document.getElementById('bookingTime').value = '';
                loadAndRenderGroomingSlots(date);
                submitBtn.disabled = false;
                submitBtn.innerHTML = `<i class="fa-solid fa-calendar-check mr-2"></i> Confirm & Book Appointment`;
                return;
            }
            if (!bkRes.ok || !bkData.ok) {
                console.error('Server booking insert error:', bkData);
            } else {
                console.log('Booking saved to Supabase successfully!');
            }
        }

        // 2. SAVE TO LOCALSTORAGE AS BACKUP FOR ADMIN PANEL
        const existingBookings = JSON.parse(localStorage.getItem('alphatails_bookings') || '[]');
        existingBookings.unshift(bookingPayload);
        localStorage.setItem('alphatails_bookings', JSON.stringify(existingBookings));

        // 3. Trigger Backend WhatsApp Notification (Legacy EmailJS relay removed per DPDP Rule 15)
        let smsSuccess = false;
        try {
            smsSuccess = await sendBookingConfirmation(bookingPayload);
        } catch (smsErr) {
            console.warn('SMS dispatch notice:', smsErr);
        }

        // Update SMS flag via server /api/bookings if dispatch succeeded
        if (smsSuccess && typeof supabaseClient !== 'undefined') {
            try {
                const { data: sessData } = await supabaseClient.auth.getSession().catch(() => ({ data: null }));
                const accessToken = sessData?.session?.access_token;
                if (accessToken) {
                    await fetch('/api/bookings', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
                        body: JSON.stringify({ action: 'mark_sms_sent', booking_ref: bookingPayload.id })
                    });
                }
            } catch (uErr) {
                console.warn('Supabase SMS status update notice:', uErr);
            }
        }

        // Successfully confirmed: clear the draft and resume alert
        clearBookingDraft();
        const resumeAlert = document.getElementById('bookingResumeAlert');
        if (resumeAlert) resumeAlert.classList.add('hidden');

        statusEl.className = "text-sm text-center font-semibold text-teal-700 mt-3";
        statusEl.innerHTML = smsSuccess
            ? `<i class="fa-solid fa-circle-check mr-1.5 text-teal-600"></i> Appointment booked successfully! Ref: <span class="font-mono font-bold">${bookingPayload.id}</span>. We've sent a confirmation message to ${phone}. We look forward to welcoming you and your pet!`
            : `<i class="fa-solid fa-circle-check mr-1.5 text-teal-600"></i> Appointment booked successfully! Ref: <span class="font-mono font-bold">${bookingPayload.id}</span>. We look forward to welcoming you and your pet!`;

        document.getElementById('bookingForm').reset();
    } catch (error) {
        console.error('Booking submission error:', error);
        statusEl.className = "text-sm text-center font-semibold text-red-600 mt-3";
        statusEl.textContent = error.message || 'Payment or booking could not be completed. Please try again.';
    } finally {
        submitBtn.disabled = false;
        updateBookingPaymentSummary();
    }
}

// ==============================================================================
// APPOINTMENT BOOKING DRAFT & RESUME STATE MANAGER
// Preserves customer progress across auth/login/signup redirects seamlessly.
// ==============================================================================
const BOOKING_DRAFT_KEY = 'alphatails_booking_draft';

            function saveBookingDraft() {
                const service = document.getElementById('finalSelectedService')?.value?.trim() || '';
                const price = document.getElementById('finalSelectedPrice')?.innerText?.trim() || '';
                const name = document.getElementById('customerName')?.value?.trim() || '';
                const phone = document.getElementById('customerPhone')?.value?.trim() || '';
                const email = document.getElementById('customerEmail')?.value?.trim() || '';
                const date = document.getElementById('bookingDate')?.value || '';
                const time = document.getElementById('bookingTime')?.value || '';
                const petNameEl = document.getElementById('petName');
                const notesEl = document.getElementById('bookingNotes');
                const petName = petNameEl ? petNameEl.value.trim() : '';
                const notes = notesEl ? notesEl.value.trim() : '';

                if (service || name || phone || email || date || time) {
                    const draft = {
                        service,
                        price,
                        visitMode: getSelectedVisitMode(),
                        name,
                        phone,
                        email,
                        date,
                        time,
                        petName,
                        notes,
                        timestamp: Date.now()
                    };
                    try {
                        sessionStorage.setItem(BOOKING_DRAFT_KEY, JSON.stringify(draft));
                        localStorage.setItem(BOOKING_DRAFT_KEY, JSON.stringify(draft));
                    } catch (e) {
                        console.warn('Booking draft save notice:', e);
                    }
                }
            }
            window.saveBookingDraft = saveBookingDraft;

            function clearBookingDraft() {
                try {
                    sessionStorage.removeItem(BOOKING_DRAFT_KEY);
                    localStorage.removeItem(BOOKING_DRAFT_KEY);
                } catch (e) { }
            }

            function restoreBookingDraft() {
                try {
                    const draftRaw = sessionStorage.getItem(BOOKING_DRAFT_KEY) || localStorage.getItem(BOOKING_DRAFT_KEY);
                    if (!draftRaw) return false;

                    const draft = JSON.parse(draftRaw);
                    // Expire draft after 24 hours
                    if (Date.now() - draft.timestamp > 24 * 60 * 60 * 1000) {
                        clearBookingDraft();
                        return false;
                    }

                    let hasData = false;

                    if (draft.service) {
                        const serviceInput = document.getElementById('finalSelectedService');
                        const priceTag = document.getElementById('finalSelectedPrice');
                        const formSection = document.getElementById('appointmentFormSection');
                        const step3Badge = document.getElementById('step3Badge');
                        const step3Text = document.getElementById('step3Text');
                        const lowerSrv = String(draft.service).toLowerCase();
                        const showVisit = lowerSrv.includes('vaccin') || lowerSrv.includes('deworm');
                        const visitSection = document.getElementById('visitLocationSection');

                        if (serviceInput) serviceInput.value = draft.service;
                        if (priceTag && draft.price) priceTag.innerText = draft.price;
                        if (visitSection) {
                            visitSection.classList.toggle('hidden', !showVisit);
                            if (showVisit && (draft.visitMode === 'at_home' || draft.visitMode === 'at_clinic')) {
                                window.__preferredVisitMode = draft.visitMode;
                                const r = document.querySelector(`input[name="visitLocationMode"][value="${draft.visitMode}"]`);
                                if (r) r.checked = true;
                            }
                        }

                        if (formSection) formSection.classList.remove('hidden');
                        if (step3Badge) step3Badge.className = "w-8 h-8 mx-auto rounded-full bg-[#0f766e] text-white font-bold flex items-center justify-center text-sm shadow-sm";
                        if (step3Text) step3Text.className = "text-xs font-bold text-[#023047] uppercase tracking-wider";
                        hasData = true;
                    }

                    if (draft.name) {
                        const el = document.getElementById('customerName');
                        if (el) { el.value = draft.name; hasData = true; }
                    }
                    if (draft.phone) {
                        const el = document.getElementById('customerPhone');
                        const localDraftPhone = typeof window.toLocal10Phone === 'function'
                            ? window.toLocal10Phone(draft.phone)
                            : String(draft.phone).replace(/\D/g, '').slice(-10);
                        if (el && localDraftPhone) { el.value = localDraftPhone; hasData = true; }
                    }
                    if (draft.email) {
                        const el = document.getElementById('customerEmail');
                        const cleanDraftEmail = typeof window.sanitizeDisplayEmail === 'function'
                            ? window.sanitizeDisplayEmail(draft.email)
                            : (/@whatsapp\.alphatails\.in$/i.test(draft.email) ? '' : draft.email);
                        if (el && cleanDraftEmail) { el.value = cleanDraftEmail; hasData = true; }
                    }
                    if (draft.date) {
                        const el = document.getElementById('bookingDate');
                        if (el) {
                            el.value = draft.date;
                            hasData = true;
                            loadAndRenderGroomingSlots(draft.date, draft.time);
                        }
                    }
                    if (draft.time) {
                        const el = document.getElementById('bookingTime');
                        if (el) { el.value = draft.time; hasData = true; }
                    }
                    if (draft.petName && document.getElementById('petName')) {
                        document.getElementById('petName').value = draft.petName;
                    }
                    if (draft.notes && document.getElementById('bookingNotes')) {
                        document.getElementById('bookingNotes').value = draft.notes;
                    }

                    if (hasData) {
                        const urlParams = new URLSearchParams(window.location.search);
                        const isResumed = urlParams.get('resumed') === '1' || sessionStorage.getItem(BOOKING_DRAFT_KEY);
                        const resumeAlert = document.getElementById('bookingResumeAlert');

                        if (resumeAlert) {
                            resumeAlert.classList.remove('hidden');
                        }

                        if (isResumed && document.getElementById('appointmentFormSection')) {
                            setTimeout(() => {
                                document.getElementById('appointmentFormSection').scrollIntoView({ behavior: 'smooth' });
                            }, 300);
                        }
                    }

                    return hasData;
                } catch (e) {
                    console.warn('Booking draft restore notice:', e);
                    return false;
                }
            }

            function clearBookingDraftAndReset() {
                clearBookingDraft();
                const resumeAlert = document.getElementById('bookingResumeAlert');
                if (resumeAlert) resumeAlert.classList.add('hidden');
                const form = document.getElementById('bookingForm');
                if (form) form.reset();
                const serviceInput = document.getElementById('finalSelectedService');
                const priceTag = document.getElementById('finalSelectedPrice');
                if (serviceInput) serviceInput.value = '';
                if (priceTag) priceTag.innerText = '₹0/-';

                const formSection = document.getElementById('appointmentFormSection');
                if (formSection) formSection.classList.add('hidden');

                const step3Badge = document.getElementById('step3Badge');
                const step3Text = document.getElementById('step3Text');
                if (step3Badge) step3Badge.className = "w-8 h-8 mx-auto rounded-full bg-slate-100 text-slate-500 font-bold flex items-center justify-center text-sm";
                if (step3Text) step3Text.className = "text-xs font-bold text-slate-400 uppercase tracking-wider";
            }

            async function autoFillFromSession() {
                const sb = typeof supabaseClient !== 'undefined' ? supabaseClient : null;
                if (!sb) return;
                try {
                    const { data: { session } } = await sb.auth.getSession();
                    if (session && session.user) {
                        const user = session.user;
                        const nameEl = document.getElementById('customerName');
                        const emailEl = document.getElementById('customerEmail');
                        const phoneEl = document.getElementById('customerPhone');

                        const toLocal10 = (v) => typeof window.toLocal10Phone === 'function'
                            ? window.toLocal10Phone(v)
                            : String(v || '').replace(/\D/g, '').slice(-10);
                        const cleanUserEmail = typeof window.sanitizeDisplayEmail === 'function'
                            ? window.sanitizeDisplayEmail(user.email)
                            : (/@whatsapp\.alphatails\.in$/i.test(String(user.email || '')) ? '' : String(user.email || ''));

                        if (emailEl && !emailEl.value && cleanUserEmail) {
                            emailEl.value = cleanUserEmail;
                        }
                        if (nameEl && !nameEl.value && user.user_metadata?.full_name) {
                            nameEl.value = user.user_metadata.full_name;
                        }
                        if (phoneEl && !phoneEl.value) {
                            const sessionPhone = toLocal10(user.user_metadata?.phone || user.phone);
                            if (sessionPhone) phoneEl.value = sessionPhone;
                        }

                        // Fetch profile for phone and latest info if available
                        const { data: profile } = await sb
                            .from('customer_profiles')
                            .select('phone, full_name')
                            .eq('id', user.id)
                            .maybeSingle();

                        if (profile) {
                            if (nameEl && !nameEl.value && profile.full_name) {
                                nameEl.value = profile.full_name;
                            }
                            if (phoneEl && profile.phone) {
                                const cleanProfPhone = toLocal10(profile.phone);
                                if (cleanProfPhone) phoneEl.value = cleanProfPhone;
                            }
                        }
                    }
                } catch (e) {
                    console.warn('Profile auto-fill notice:', e);
                }
            }

            function attachBookingDraftListeners() {
                const form = document.getElementById('bookingForm');
                if (!form) return;
                form.addEventListener('input', () => saveBookingDraft());
                form.addEventListener('change', () => saveBookingDraft());
            }

            // ==============================================================================
            // 4 GROOMING DAILY TIME SLOTS (09:00 AM, 11:00 AM, 03:00 PM, 05:00 PM)
            // Real-time slot availability, booking conflict detection & emergency block check
            // ==============================================================================

            const CLIENT_DEFAULT_GROOMING_SLOTS = [
                { slot_time: '09:00', slot_label: '09:00 AM' },
                { slot_time: '11:00', slot_label: '11:00 AM' },
                { slot_time: '15:00', slot_label: '03:00 PM' },
                { slot_time: '17:00', slot_label: '05:00 PM' }
            ];

            let availableGroomingSlots = [...CLIENT_DEFAULT_GROOMING_SLOTS];

            function normalizeSlotKey(val) {
                return String(val || '').trim().toUpperCase().replace(/\s+/g, ' ');
            }

            function getISTNowParts() {
                const now = new Date();
                const istStr = now.toLocaleString('en-CA', {
                    timeZone: 'Asia/Kolkata',
                    year: 'numeric',
                    month: '2-digit',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false
                });
                const [datePart, timePart] = istStr.split(', ');
                const [hh, mm] = (timePart || '00:00').split(':').map(Number);
                return {
                    dateStr: datePart,
                    minutesSinceMidnight: (hh * 60) + (mm || 0)
                };
            }

            function parseSlotTimeMinutes(slotTime) {
                const str = normalizeSlotKey(slotTime);
                const match12 = str.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
                if (match12) {
                    let h = parseInt(match12[1], 10);
                    const m = parseInt(match12[2], 10);
                    const ampm = match12[3];
                    if (ampm === 'PM' && h < 12) h += 12;
                    if (ampm === 'AM' && h === 12) h = 0;
                    return h * 60 + m;
                }
                const match24 = str.match(/^(\d{1,2}):(\d{2})$/);
                if (match24) {
                    return parseInt(match24[1], 10) * 60 + parseInt(match24[2], 10);
                }
                return null;
            }

            function isSlotTimePassedIST(dateStr, slotTime) {
                if (!dateStr) return false;
                const ist = getISTNowParts();
                if (dateStr < ist.dateStr) return true;
                if (dateStr > ist.dateStr) return false;
                const slotMinutes = parseSlotTimeMinutes(slotTime);
                if (slotMinutes === null) return false;
                return slotMinutes <= ist.minutesSinceMidnight;
            }

            let bookingRealtimeChannel = null;
            let bookingSlotTicker = null;
            let bookingRealtimeDebounce = null;
            let latestSlotLoadSeq = 0;

            function scheduleSilentSlotRefresh() {
                clearTimeout(bookingRealtimeDebounce);
                bookingRealtimeDebounce = setTimeout(() => {
                    const currentDate = document.getElementById('bookingDate')?.value;
                    if (currentDate) loadAndRenderGroomingSlots(currentDate, '', { silent: true });
                }, 300);
            }

            function initBookingRealtimeSync() {
                if (typeof supabaseClient !== 'undefined' && !bookingRealtimeChannel && typeof supabaseClient.channel === 'function') {
                    try {
                        bookingRealtimeChannel = supabaseClient
                            .channel('public-booking-slots-sync')
                            .on('postgres_changes', { event: '*', schema: 'public', table: 'slot_blocks' }, scheduleSilentSlotRefresh)
                            .on('postgres_changes', { event: '*', schema: 'public', table: 'grooming_slots' }, scheduleSilentSlotRefresh)
                            .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, scheduleSilentSlotRefresh)
                            .subscribe();
                    } catch (err) {
                        console.warn('Realtime slot sync notice:', err);
                    }
                }

                if (!bookingSlotTicker) {
                    bookingSlotTicker = setInterval(() => {
                        const currentDate = document.getElementById('bookingDate')?.value;
                        if (currentDate) loadAndRenderGroomingSlots(currentDate, '', { silent: true });
                    }, 30000);
                }
            }

            function handleBookingDateChange(dateStr) {
                saveBookingDraft();
                loadAndRenderGroomingSlots(dateStr);
            }

            async function loadAndRenderGroomingSlots(dateStr, preSelectedTime = '', options = {}) {
                const grid = document.getElementById('groomingSlotsGrid');
                const indicator = document.getElementById('slotStatusIndicator');
                const timeInput = document.getElementById('bookingTime');
                const isSilent = Boolean(options && options.silent);

                if (!grid) return;

                const reqSeq = ++latestSlotLoadSeq;

                if (!dateStr) {
                    grid.dataset.renderedDate = '';
                    grid.dataset.renderSig = '';
                    grid.innerHTML = `
            <div class="col-span-full py-4 px-4 rounded-2xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-500 font-medium">
                <i class="fa-solid fa-calendar-days mr-1.5 text-[#0f766e]"></i> Please pick an appointment date above to check available grooming slots.
            </div>
        `;
                    if (indicator) {
                        indicator.className = "text-[11px] font-semibold text-slate-500 bg-slate-100 px-2.5 py-0.5 rounded-full border border-slate-200";
                        indicator.textContent = "Select date above";
                    }
                    return;
                }

                if (!isSilent && grid.dataset.renderedDate !== dateStr) {
                    grid.innerHTML = `
        <div class="col-span-full py-4 px-4 rounded-2xl bg-teal-50/50 border border-teal-100 text-center text-xs text-teal-800 font-medium flex items-center justify-center gap-2">
            <i class="fa-solid fa-spinner fa-spin text-[#0f766e]"></i> Checking slot availability for ${dateStr}...
        </div>
    `;
                }

                // 1, 2, 3. Fetch live slots, admin blocks, and active bookings from /api/slots (service-role backed)
                const activeCat = window.__activeBookingCategory || '';
                const isVaccination = (activeCat === 'Vaccination' || activeCat === 'Deworming');
                const CLIENT_DEFAULT_VACCINATION_SLOTS = [
                    { from_time: '10:00', to_time: '12:00', slot_time: '10:00-12:00', slot_label: '10:00 AM - 12:00 PM', is_active: true },
                    { from_time: '16:00', to_time: '18:00', slot_time: '16:00-18:00', slot_label: '04:00 PM - 06:00 PM', is_active: true }
                ];
                let slots = null;
                let dateBlocks = null;
                let bookedTimes = [];

                try {
                    const res = await fetch(`/api/slots?date=${encodeURIComponent(dateStr)}`, { cache: 'no-store' });
                    const data = await res.json().catch(() => ({}));
                    if (res.ok && data.ok) {
                        if (isVaccination) {
                            if (Array.isArray(data.vaccinationSlots) && data.vaccinationSlots.length > 0) {
                                slots = data.vaccinationSlots.filter(s => s.is_active !== false);
                                try { localStorage.setItem('alphatails_vaccination_slots', JSON.stringify(data.vaccinationSlots)); } catch (_) { }
                            }
                            if (Array.isArray(data.bookedVaccinationTimes)) {
                                bookedTimes = data.bookedVaccinationTimes.map(t => normalizeSlotKey(t));
                            }
                        } else {
                            if (Array.isArray(data.slots) && data.slots.length > 0) {
                                slots = data.slots.filter(s => s.is_active !== false);
                                try { localStorage.setItem('alphatails_grooming_slots', JSON.stringify(data.slots)); } catch (_) { }
                            }
                            if (Array.isArray(data.bookedGroomingTimes) && window.__activeBookingCategory === 'Grooming') {
                                bookedTimes = data.bookedGroomingTimes.map(t => normalizeSlotKey(t));
                            } else if (Array.isArray(data.bookedTimes)) {
                                bookedTimes = data.bookedTimes.map(t => normalizeSlotKey(t));
                            }
                        }
                        if (Array.isArray(data.blocks)) {
                            dateBlocks = data.blocks;
                        }
                    }
                } catch (e) {
                    console.warn('/api/slots fetch warning:', e);
                }

                if (!slots && !isVaccination && typeof supabaseClient !== 'undefined') {
                    try {
                        const { data, error } = await supabaseClient
                            .from('grooming_slots')
                            .select('*')
                            .eq('is_active', true)
                            .order('sort_order', { ascending: true });
                        if (!error && Array.isArray(data)) slots = data;
                    } catch (_) { }
                }
                if (!slots) {
                    const storageKey = isVaccination ? 'alphatails_vaccination_slots' : 'alphatails_grooming_slots';
                    const local = localStorage.getItem(storageKey);
                    if (local) {
                        try {
                            const parsed = JSON.parse(local);
                            if (Array.isArray(parsed) && parsed.length > 0) slots = parsed.filter(s => s.is_active !== false);
                        } catch (_) { }
                    }
                }
                if (!slots || slots.length === 0) {
                    slots = isVaccination ? [...CLIENT_DEFAULT_VACCINATION_SLOTS] : [...CLIENT_DEFAULT_GROOMING_SLOTS];
                }
                availableGroomingSlots = slots;

                if (!dateBlocks) {
                    const localBlocks = JSON.parse(localStorage.getItem('alphatails_slot_blocks') || '[]');
                    dateBlocks = localBlocks.filter(b => b.block_date === dateStr);
                }

                dateBlocks = dateBlocks.filter(b => {
                    const cat = normalizeSlotKey(b.service_category || 'ALL');
                    return !cat || cat === 'ALL' || !activeCat || cat === normalizeSlotKey(activeCat);
                });

                if (bookedTimes.length === 0) {
                    const localBookings = JSON.parse(localStorage.getItem('alphatails_bookings') || '[]');
                    bookedTimes = localBookings
                        .filter(b => b.date === dateStr && b.status !== 'Cancelled')
                        .map(b => normalizeSlotKey(b.time));
                }

                if (reqSeq !== latestSlotLoadSeq) return;

                const isAllDayBlocked = dateBlocks.find(b => normalizeSlotKey(b.slot_time) === 'ALL');
                const currentTimeVal = preSelectedTime || (timeInput ? timeInput.value : '');

                const nextSig = JSON.stringify({
                    dateStr,
                    activeCat,
                    allBlocked: Boolean(isAllDayBlocked),
                    blockReason: isAllDayBlocked?.reason || '',
                    currentTimeVal: normalizeSlotKey(currentTimeVal),
                    slots: slots.map(s => {
                        const nt = normalizeSlotKey(s.slot_time);
                        const nl = normalizeSlotKey(s.slot_label);
                        const passed = isSlotTimePassedIST(dateStr, s.to_time || s.slot_time);
                        const blk = dateBlocks.find(b => {
                            const bt = normalizeSlotKey(b.slot_time);
                            return bt === nt || bt === nl;
                        });
                        const bkd = bookedTimes.includes(nt) || bookedTimes.includes(nl);
                        return [nt, s.slot_label, passed, blk?.reason || Boolean(blk), bkd];
                    })
                });

                if (grid.dataset.renderedDate === dateStr && grid.dataset.renderSig === nextSig) {
                    return;
                }
                grid.dataset.renderedDate = dateStr;
                grid.dataset.renderSig = nextSig;

                // Render Slots Grid
                grid.innerHTML = '';

                if (isAllDayBlocked) {
                    if (indicator) {
                        indicator.className = "text-[11px] font-bold text-red-800 bg-red-100 px-2.5 py-0.5 rounded-full border border-red-300";
                        indicator.innerHTML = `<i class="fa-solid fa-ban mr-1"></i> Clinic Closed / Blocked`;
                    }
                    grid.innerHTML = `
            <div class="col-span-full p-4 rounded-2xl bg-red-50 border border-red-200 text-red-900 text-xs font-semibold text-center space-y-1">
                <div class="font-bold text-sm text-red-700 flex items-center justify-center gap-1.5">
                    <i class="fa-solid fa-triangle-exclamation"></i> Grooming Unavailable on this Date
                </div>
                <p class="text-xs text-red-600">${isAllDayBlocked.reason || 'Closed due to emergency or maintenance'}. Please choose another date.</p>
            </div>
        `;
                    if (timeInput) timeInput.value = '';
                    return;
                }

                let availableCount = 0;
                let visibleCount = 0;
                const frag = document.createDocumentFragment();

                slots.forEach(slot => {
                    // Hide completed time slots on today's date (IST)
                    if (isSlotTimePassedIST(dateStr, slot.to_time || slot.slot_time)) {
                        if (timeInput && (normalizeSlotKey(timeInput.value) === normalizeSlotKey(slot.slot_time) || normalizeSlotKey(timeInput.value) === normalizeSlotKey(slot.slot_label))) {
                            timeInput.value = '';
                        }
                        return;
                    }

                    visibleCount++;
                    const normSlotTime = normalizeSlotKey(slot.slot_time);
                    const normSlotLabel = normalizeSlotKey(slot.slot_label);
                    const isSlotBlocked = dateBlocks.find(b => {
                        const bt = normalizeSlotKey(b.slot_time);
                        return bt === normSlotTime || bt === normSlotLabel;
                    });
                    const isBooked = bookedTimes.includes(normSlotTime) || bookedTimes.includes(normSlotLabel);
                    const isSelected = !isSlotBlocked && !isBooked && (normalizeSlotKey(currentTimeVal) === normSlotTime || normalizeSlotKey(currentTimeVal) === normSlotLabel);

                    const slotBtn = document.createElement('button');
                    slotBtn.type = 'button';

                    if (isSlotBlocked) {
                        if (timeInput && (normalizeSlotKey(timeInput.value) === normSlotTime || normalizeSlotKey(timeInput.value) === normSlotLabel)) {
                            timeInput.value = '';
                        }
                        slotBtn.disabled = true;
                        slotBtn.className = "p-3.5 rounded-2xl border-2 border-red-200 bg-red-50/70 text-left text-red-800 opacity-80 cursor-not-allowed transition flex flex-col justify-between";
                        slotBtn.innerHTML = `
                <div class="flex items-center justify-between w-full mb-1">
                    <span class="font-extrabold text-xs text-red-900"><i class="fa-solid fa-clock mr-1"></i>${slot.slot_label}</span>
                    <span class="text-[9px] font-bold uppercase tracking-wider text-red-700 bg-red-200/80 px-1.5 py-0.5 rounded">Blocked</span>
                </div>
                <span class="text-[10px] text-red-600 line-clamp-1">${isSlotBlocked.reason || 'Blocked by clinic'}</span>
            `;
                    } else if (isBooked) {
                        if (timeInput && (normalizeSlotKey(timeInput.value) === normSlotTime || normalizeSlotKey(timeInput.value) === normSlotLabel)) {
                            timeInput.value = '';
                        }
                        slotBtn.disabled = true;
                        slotBtn.className = "p-3.5 rounded-2xl border border-slate-200 bg-slate-100 text-left text-slate-400 cursor-not-allowed transition flex flex-col justify-between";
                        slotBtn.innerHTML = `
                <div class="flex items-center justify-between w-full mb-1">
                    <span class="font-bold text-xs text-slate-500"><i class="fa-solid fa-clock mr-1"></i>${slot.slot_label}</span>
                    <span class="text-[9px] font-bold uppercase tracking-wider text-slate-500 bg-slate-200 px-1.5 py-0.5 rounded">Booked</span>
                </div>
                <span class="text-[10px] text-slate-400">Reserved</span>
            `;
                    } else {
                        availableCount++;
                        const activeClasses = isSelected
                            ? "border-2 border-[#0f766e] bg-[#0f766e] text-white shadow-md ring-2 ring-teal-200"
                            : "border-2 border-teal-100 hover:border-[#0f766e] bg-white hover:bg-teal-50/50 text-[#023047]";

                        const sessionLabel = activeCat === 'Vaccination'
                            ? 'Vaccination session'
                            : (activeCat === 'Deworming'
                                ? 'Deworming session'
                                : (activeCat === 'Diagnostics'
                                    ? 'Diagnostics session'
                                    : (activeCat === 'Vet at Home' ? 'Home visit session' : 'Grooming session')));

                        slotBtn.className = `grooming-slot-btn p-3.5 rounded-2xl ${activeClasses} text-left transition transform active:scale-95 flex flex-col justify-between group cursor-pointer`;
                        slotBtn.innerHTML = `
                <div class="flex items-center justify-between w-full mb-1">
                    <span class="font-extrabold text-xs"><i class="fa-solid fa-clock mr-1"></i>${slot.slot_label}</span>
                    <span class="text-[9px] font-bold uppercase tracking-wider ${isSelected ? 'text-teal-200 bg-[#115e59]' : 'text-teal-700 bg-teal-50 group-hover:bg-teal-100'} px-1.5 py-0.5 rounded">Available</span>
                </div>
                <span class="text-[10px] ${isSelected ? 'text-teal-100' : 'text-slate-500'}">${sessionLabel}</span>
            `;
                        slotBtn.addEventListener('click', () => selectGroomingSlot(slot.slot_time, slot.slot_label, slotBtn));

                        // If pre-selected time matches, populate input
                        if (isSelected && timeInput) {
                            timeInput.value = slot.slot_time;
                        }
                    }

                    frag.appendChild(slotBtn);
                });

                if (visibleCount === 0) {
                    const slotScopeLabel = activeCat ? activeCat.toLowerCase() : 'appointment';
                    grid.innerHTML = `
            <div class="col-span-full p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold text-center">
                <i class="fa-solid fa-clock-rotate-left mr-1.5"></i> All ${slotScopeLabel} slots for today have already passed. Please select another date.
            </div>
        `;
                } else {
                    grid.appendChild(frag);
                }

                if (indicator) {
                    if (availableCount > 0) {
                        indicator.className = "text-[11px] font-bold text-teal-800 bg-teal-50 px-2.5 py-0.5 rounded-full border border-teal-200";
                        indicator.innerHTML = `<i class="fa-solid fa-circle-check text-[#0f766e] mr-1"></i> ${availableCount} of ${visibleCount} slots available`;
                    } else {
                        indicator.className = "text-[11px] font-bold text-amber-800 bg-amber-50 px-2.5 py-0.5 rounded-full border border-amber-200";
                        indicator.innerHTML = `<i class="fa-solid fa-circle-exclamation text-amber-600 mr-1"></i> ${visibleCount === 0 ? 'No upcoming slots today' : 'No slots available for this date'}`;
                    }
                }
            }

            function selectGroomingSlot(slotTime, slotLabel, btnEl) {
                const timeInput = document.getElementById('bookingTime');
                if (timeInput) {
                    timeInput.value = slotTime;
                }

                // Un-highlight previous slot buttons
                document.querySelectorAll('.grooming-slot-btn').forEach(btn => {
                    btn.className = "grooming-slot-btn p-3.5 rounded-2xl border-2 border-teal-100 hover:border-[#0f766e] bg-white hover:bg-teal-50/50 text-[#023047] text-left transition transform active:scale-95 flex flex-col justify-between group cursor-pointer";
                    const badge = btn.querySelector('span:nth-child(2)');
                    if (badge) badge.className = "text-[9px] font-bold uppercase tracking-wider text-teal-700 bg-teal-50 group-hover:bg-teal-100 px-1.5 py-0.5 rounded";
                    const subtitle = btn.querySelector('span:last-child');
                    if (subtitle) subtitle.className = "text-[10px] text-slate-500";
                });

                // Highlight clicked slot button
                if (btnEl) {
                    btnEl.className = "grooming-slot-btn p-3.5 rounded-2xl border-2 border-[#0f766e] bg-[#0f766e] text-white shadow-md ring-2 ring-teal-200 text-left transition transform active:scale-95 flex flex-col justify-between group cursor-pointer";
                    const badge = btnEl.querySelector('span:nth-child(2)');
                    if (badge) badge.className = "text-[9px] font-bold uppercase tracking-wider text-teal-200 bg-[#115e59] px-1.5 py-0.5 rounded";
                    const subtitle = btnEl.querySelector('span:last-child');
                    if (subtitle) subtitle.className = "text-[10px] text-teal-100";
                }

                saveBookingDraft();
            }
