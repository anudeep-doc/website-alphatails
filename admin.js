// ==============================================================================
// ALPHATAILS: ADMIN DASHBOARD & LIVE SUPABASE INTEGRATION
// Handles Bi-Directional Sync: Products, Prices, Appointments, Services, Orders
// ==============================================================================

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

// State Storage
let liveProducts = [];
let liveAppointments = [];
let liveServices = [];
let liveOrders = [];
let rawBillingBookings = [];
let rawBillingConsultations = [];
let activeTargetAppointment = null;

// Initialize on DOM Ready
document.addEventListener('DOMContentLoaded', () => {
    initAdminPortal();
});

async function initAdminPortal() {
    // 0. Ensure Supabase client is initialized from /api/config before any auth/DB calls
    if (typeof window.ensureSupabaseClient === 'function') {
        await window.ensureSupabaseClient();
    }

    // 1. STRICT ADMIN AUTH GUARD
    const adminUser = await requireAdminLogin();
    if (!adminUser) return; // Completely halts execution if not authorized admin

    // Populate Top Header with Admin Info
    const emailEl = document.getElementById('admin-user-email');
    if (emailEl) emailEl.textContent = adminUser.email;

    // Reveal protected Admin interface
    const guardEl = document.getElementById('admin-auth-guard');
    const appEl = document.getElementById('admin-app');
    if (guardEl) guardEl.style.display = 'none';
    if (appEl) appEl.style.display = 'flex';

    // Setup drag-and-drop for product image uploads
    setupImageDragAndDrop();

    // Attach all admin event listeners (Strict CSP compliant, zero inline handlers)
    attachAdminEventListeners();

    await Promise.all([
        loadDashboardStats(),
        loadAppointments(),
        loadProducts(),
        loadServices(),
        loadOrders(),
        loadSlotManagementData(),
        loadDeliverySettings(),
        loadDispatchLocations()
    ]);
}

// Tab Switching Helper
function switchTab(tabId, event) {
    if (event) event.preventDefault();
    document.querySelectorAll('.tab-section').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.sidebar .nav-links a').forEach(l => l.classList.remove('active'));
    
    const target = document.getElementById(tabId);
    if (target) target.classList.add('active');

    const sidebarLink = document.querySelector(`.sidebar .nav-links a[data-admin-tab="${tabId}"]`);
    if (sidebarLink) {
        sidebarLink.classList.add('active');
        const titleEl = document.getElementById('page-title');
        if (titleEl) titleEl.innerText = sidebarLink.innerText.trim();
    } else if (event && event.currentTarget) {
        event.currentTarget.classList.add('active');
        const titleEl = document.getElementById('page-title');
        if (titleEl) titleEl.innerText = event.currentTarget.innerText.trim();
    }

    if (tabId === 'logs-tab' && typeof loadSystemLogs === 'function') {
        loadSystemLogs();
    }
    if (tabId === 'refunds-tab' && typeof loadRefundHistory === 'function') {
        loadRefundHistory();
    }
    if (tabId === 'coupons-tab' && typeof loadAdminCoupons === 'function') {
        loadAdminCoupons();
    }
    if (tabId === 'banners-tab' && typeof loadAdminHomeBanners === 'function') {
        loadAdminHomeBanners();
    }
    if (tabId === 'billing-tab' && typeof loadAndRenderBillingLedger === 'function') {
        loadAndRenderBillingLedger();
    }
    if (tabId === 'walkin-tab') {
        if (typeof populateTempBillProductSelect === 'function') populateTempBillProductSelect();
        if (typeof renderWalkinProductResults === 'function') renderWalkinProductResults();
    }
}

// Attach all static & delegated listeners for Admin Portal (Zero Inline Handlers for Strict CSP)
function attachAdminEventListeners() {
    // 1. Sidebar Tab Switching
    initHomeBannersAdmin();
    document.querySelectorAll('[data-admin-tab]').forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            const tabId = link.getAttribute('data-admin-tab');
            switchTab(tabId, e);
        });
    });

    const refreshLogsBtn = document.getElementById('refreshLogsBtn');
    const logsLevelFilter = document.getElementById('logsLevelFilter');
    if (refreshLogsBtn) refreshLogsBtn.addEventListener('click', () => loadSystemLogs());
    if (logsLevelFilter) logsLevelFilter.addEventListener('change', () => loadSystemLogs());

    // Bulk CSV Product Upload & Per-Row Image Upload
    const csvFileInput = document.getElementById('csv-bulk-file');
    const csvTemplateBtn = document.getElementById('downloadCsvTemplateBtn');
    const csvBulkSaveBtn = document.getElementById('csv-bulk-save-btn');
    if (csvFileInput) csvFileInput.addEventListener('change', handleCsvFileSelect);
    if (csvTemplateBtn) csvTemplateBtn.addEventListener('click', downloadCsvTemplate);
    if (csvBulkSaveBtn) csvBulkSaveBtn.addEventListener('click', handleCsvBulkSave);

    // Payment Refunds Section & Confirmation Modal
    const refundLookupBtn = document.getElementById('refundLookupBtn');
    const refundForm = document.getElementById('refund-form');
    const refundSourceType = document.getElementById('refund-source-type');
    const refundChannel = document.getElementById('refund-channel');
    const confirmRefundSubmitBtn = document.getElementById('confirmRefundSubmitBtn');
    const cancelRefundModalBtn = document.getElementById('cancelRefundModalBtn');
    const refreshRefundsBtn = document.getElementById('refreshRefundsBtn');
    if (refundLookupBtn) refundLookupBtn.addEventListener('click', handleRefundLookup);
    if (refundForm) refundForm.addEventListener('submit', handleRefundFormSubmit);
    if (refundSourceType) refundSourceType.addEventListener('change', syncRefundChannelFields);
    if (refundChannel) refundChannel.addEventListener('change', syncRefundChannelFields);
    if (confirmRefundSubmitBtn) confirmRefundSubmitBtn.addEventListener('click', executeConfirmedRefund);
    if (cancelRefundModalBtn) cancelRefundModalBtn.addEventListener('click', closeRefundConfirmModal);
    if (refreshRefundsBtn) refreshRefundsBtn.addEventListener('click', loadRefundHistory);
    syncRefundChannelFields();

    // Coupon Codes Admin Section
    const cpnDiscountType = document.getElementById('cpnDiscountType');
    const cpnConditionType = document.getElementById('cpnConditionType');
    const cpnForm = document.getElementById('coupon-admin-form');
    const cpnTableBody = document.getElementById('coupons-table-body');
    if (cpnDiscountType) cpnDiscountType.addEventListener('change', syncCouponFormFields);
    if (cpnConditionType) cpnConditionType.addEventListener('change', syncCouponFormFields);
    if (cpnForm) cpnForm.addEventListener('submit', saveAdminCoupon);
    if (cpnTableBody) {
        cpnTableBody.addEventListener('click', (e) => {
            const editBtn = e.target.closest('[data-coupon-edit]');
            if (editBtn) {
                editAdminCoupon(editBtn.getAttribute('data-coupon-edit'));
                return;
            }
            const toggleBtn = e.target.closest('[data-coupon-toggle]');
            if (toggleBtn) {
                mutateAdminCoupon({ action: 'toggle', id: toggleBtn.getAttribute('data-coupon-toggle') });
                return;
            }
            const delBtn = e.target.closest('[data-coupon-delete]');
            if (delBtn) {
                const delId = delBtn.getAttribute('data-coupon-delete');
                const delCode = delBtn.getAttribute('data-coupon-code') || '';
                confirmAndDeleteCoupon(delId, delCode);
            }
        });
    }
    const deleteCouponFormBtn = document.getElementById('deleteCouponFormBtn');
    if (deleteCouponFormBtn) {
        deleteCouponFormBtn.addEventListener('click', () => {
            const editId = (document.getElementById('cpnEditId')?.value || '').trim();
            const code = (document.getElementById('cpnCode')?.value || '').trim().toUpperCase();
            confirmAndDeleteCoupon(editId, code);
        });
    }
    syncCouponFormFields();

    // 2. Admin Logout
    const adminLogoutBtn = document.getElementById('adminLogoutBtn');
    if (adminLogoutBtn) adminLogoutBtn.addEventListener('click', logoutCustomer);

    // 3. Appointment Filters
    document.querySelectorAll('[data-booking-filter]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('#bookings-tab .filter-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            filterBookings(btn.getAttribute('data-booking-filter'), btn);
        });
    });

    // 4. Delegated Actions on Bookings Table
    const bookingsTableBody = document.getElementById('bookings-table-body');
    if (bookingsTableBody) {
        bookingsTableBody.addEventListener('click', (e) => {
            const revealBtn = e.target.closest('[data-reveal-id]');
            if (revealBtn) {
                handleRevealPiiClick(revealBtn);
                return;
            }
            const btn = e.target.closest('[data-appt-action]');
            if (!btn) return;
            const action = btn.getAttribute('data-appt-action');
            const id = btn.getAttribute('data-appt-id');
            const table = btn.getAttribute('data-appt-table');
            if (action === 'status') {
                const status = btn.getAttribute('data-appt-status');
                updateAppointmentStatus(id, table, status);
            } else if (action === 'postpone') {
                openPostponeModal(id, table);
            }
        });
    }

    // 5. Delegated Actions on Inventory Table
    const inventoryTableBody = document.getElementById('inventory-table-body');
    if (inventoryTableBody) {
        inventoryTableBody.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-prod-action]');
            if (!btn) return;
            const action = btn.getAttribute('data-prod-action');
            const id = btn.getAttribute('data-prod-id');
            if (action === 'edit') {
                openEditProductModal(id);
            } else if (action === 'delete') {
                const name = btn.getAttribute('data-prod-name');
                deleteProduct(id, name);
            } else if (action === 'add-bill') {
                addTempBillItem(id, 1);
                switchTab('walkin-tab');
                const walkinLink = document.querySelector('[data-admin-tab="walkin-tab"]');
                if (walkinLink) {
                    walkinLink.classList.add('active');
                    const titleEl = document.getElementById('page-title');
                    if (titleEl) titleEl.innerText = 'Walk-In Counter';
                }
            }
        });
    }

    // 5b. Admin Live Catalog Search / Filter / Sort Controls
    ['adminCatalogSearch', 'adminCatalogCategory', 'adminCatalogStockFilter', 'adminCatalogSort'].forEach(elId => {
        const el = document.getElementById(elId);
        if (!el) return;
        el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', () => renderInventoryTable());
    });

    // 5c. Temp Billing Center (Walk-in POS Sync)
    const tempAddBtn = document.getElementById('tempBillAddBtn');
    const tempClearBtn = document.getElementById('tempBillClearBtn');
    const tempSubmitBtn = document.getElementById('tempBillSubmitBtn');
    const tempBillBody = document.getElementById('temp-bill-items-body');
    if (tempAddBtn) {
        tempAddBtn.addEventListener('click', () => {
            const selId = document.getElementById('tempBillProductSelect')?.value || '';
            const qty = parseInt(document.getElementById('tempBillQtyInput')?.value || '1', 10) || 1;
            addTempBillItem(selId, qty);
        });
    }
    if (tempClearBtn) {
        tempClearBtn.addEventListener('click', () => {
            tempBillItems = [];
            renderTempBill();
        });
    }

    const walkinSearch = document.getElementById('walkinCatalogSearch');
    const walkinCat = document.getElementById('walkinCatalogCategory');
    const walkinResults = document.getElementById('walkinProductResults');
    if (walkinSearch) walkinSearch.addEventListener('input', () => renderWalkinProductResults());
    if (walkinCat) walkinCat.addEventListener('change', () => renderWalkinProductResults());
    if (walkinResults) {
        walkinResults.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-walkin-add]');
            if (!btn) return;
            addTempBillItem(btn.getAttribute('data-walkin-add'), 1);
        });
    }
    if (tempSubmitBtn) {
        tempSubmitBtn.addEventListener('click', submitTempBill);
    }

    // 5d. Unified Billing Ledger Listeners
    ['billingSearchInput', 'billingChannelFilter', 'billingStatusFilter'].forEach(elId => {
        const el = document.getElementById(elId);
        if (!el) return;
        el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', () => renderBillingLedger());
    });
    const periodSel = document.getElementById('billingPeriodFilter');
    const dateFromEl = document.getElementById('billingDateFrom');
    const dateToEl = document.getElementById('billingDateTo');
    if (periodSel) {
        periodSel.addEventListener('change', () => {
            applyBillingPeriodPreset(periodSel.value);
            renderBillingLedger();
        });
    }
    if (dateFromEl) {
        dateFromEl.addEventListener('change', () => {
            if (periodSel && periodSel.value !== 'custom') periodSel.value = 'custom';
            renderBillingLedger();
        });
    }
    if (dateToEl) {
        dateToEl.addEventListener('change', () => {
            if (periodSel && periodSel.value !== 'custom') periodSel.value = 'custom';
            renderBillingLedger();
        });
    }
    const refreshBillingBtn = document.getElementById('refreshBillingLedgerBtn');
    const exportBillingBtn = document.getElementById('exportBillingLedgerBtn');
    if (refreshBillingBtn) refreshBillingBtn.addEventListener('click', () => loadAndRenderBillingLedger(true));
    if (exportBillingBtn) exportBillingBtn.addEventListener('click', exportBillingLedgerCsv);
    if (tempBillBody) {
        tempBillBody.addEventListener('click', (e) => {
            const rmBtn = e.target.closest('[data-bill-remove]');
            if (rmBtn) {
                const idx = parseInt(rmBtn.getAttribute('data-bill-remove'), 10);
                if (!Number.isNaN(idx)) {
                    tempBillItems.splice(idx, 1);
                    renderTempBill();
                }
            }
        });
        tempBillBody.addEventListener('change', (e) => {
            const qtyInp = e.target.closest('[data-bill-qty]');
            if (qtyInp) {
                const idx = parseInt(qtyInp.getAttribute('data-bill-qty'), 10);
                if (tempBillItems[idx]) {
                    const maxS = Math.max(1, Number(tempBillItems[idx].maxStock || 1));
                    tempBillItems[idx].qty = Math.max(1, Math.min(maxS, parseInt(qtyInp.value, 10) || 1));
                    renderTempBill();
                }
                return;
            }
            const priceInp = e.target.closest('[data-bill-price]');
            if (priceInp) {
                const idx = parseInt(priceInp.getAttribute('data-bill-price'), 10);
                if (tempBillItems[idx]) {
                    tempBillItems[idx].unitPrice = Math.max(0, parseFloat(priceInp.value) || 0);
                    renderTempBill();
                }
            }
        });
    }

    // 6. Delegated Actions on Services Table
    const servicesSearchInput = document.getElementById('services-search-input');
    if (servicesSearchInput) {
        servicesSearchInput.addEventListener('input', () => renderServicesTable());
    }
    const servicesCategoryFilter = document.getElementById('services-category-filter');
    if (servicesCategoryFilter) {
        servicesCategoryFilter.addEventListener('change', () => renderServicesTable());
    }

    const servicesTableBody = document.getElementById('services-table-body');
    if (servicesTableBody) {
        servicesTableBody.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-srv-action]');
            if (!btn) return;
            const action = btn.getAttribute('data-srv-action');
            const id = btn.getAttribute('data-srv-id');
            if (action === 'delete') {
                deleteAdminService(id);
            } else {
                openEditServiceModal(id);
            }
        });
        servicesTableBody.addEventListener('input', (e) => {
            if (e.target.matches('.srv-inline-name, .srv-inline-price')) {
                trackInlineServiceEdit(e.target.getAttribute('data-srv-id'), e.target.closest('tr'));
            }
        });
    }

    const toggleEditServicesBtn = document.getElementById('toggleEditServicesBtn');
    if (toggleEditServicesBtn) toggleEditServicesBtn.addEventListener('click', enterServicesEditMode);

    const cancelEditServicesBtn = document.getElementById('cancelEditServicesBtn');
    if (cancelEditServicesBtn) cancelEditServicesBtn.addEventListener('click', cancelServicesEditMode);

    const saveAllServicesBtn = document.getElementById('saveAllServicesBtn');
    if (saveAllServicesBtn) saveAllServicesBtn.addEventListener('click', saveAllServicesChanges);

    const saveAllSlotsBtn = document.getElementById('saveAllSlotsBtn');
    if (saveAllSlotsBtn) saveAllSlotsBtn.addEventListener('click', saveAllSlotsConfig);

    // 7. Delegated Status Updates & Audited PII Reveal on Orders Table
    const ordersTableBody = document.getElementById('orders-table-body');
    if (ordersTableBody) {
        ordersTableBody.addEventListener('change', (e) => {
            const select = e.target.closest('.order-status-select');
            if (select && select.value) {
                updateOrderStatus(select.getAttribute('data-order-id'), select.value);
            }
        });
        ordersTableBody.addEventListener('click', (e) => {
            const revealBtn = e.target.closest('[data-reveal-id]');
            if (revealBtn) {
                handleRevealPiiClick(revealBtn);
            }
        });
    }

    // 8. Slot Management Controls
    const saveSlotsBtn = document.getElementById('saveGroomingSlotsConfigBtn');
    if (saveSlotsBtn) saveSlotsBtn.addEventListener('click', saveGroomingSlotsConfig);

    const addSlotBtn = document.getElementById('addNewSlotRowBtn');
    if (addSlotBtn) addSlotBtn.addEventListener('click', addNewSlotRow);

    const resetSlotsBtn = document.getElementById('resetDefaultSlotsBtn');
    if (resetSlotsBtn) resetSlotsBtn.addEventListener('click', resetDefaultSlots);

    const blockSlotForm = document.getElementById('block-slot-form');
    if (blockSlotForm) blockSlotForm.addEventListener('submit', handleBlockSlotSubmit);

    const inspectorDateInput = document.getElementById('inspector-date-input');
    if (inspectorDateInput) inspectorDateInput.addEventListener('change', (e) => renderDaySlotInspector(e.target.value));

    const inspectorTodayBtn = document.getElementById('inspectorDateTodayBtn');
    if (inspectorTodayBtn) inspectorTodayBtn.addEventListener('click', setInspectorDateToday);

    const inspectorTomorrowBtn = document.getElementById('inspectorDateTomorrowBtn');
    if (inspectorTomorrowBtn) inspectorTomorrowBtn.addEventListener('click', setInspectorDateTomorrow);

    // 8b. Vaccination Slot & Inspector Controls
    const saveVaccSlotsBtn = document.getElementById('saveVaccinationSlotsConfigBtn');
    if (saveVaccSlotsBtn) saveVaccSlotsBtn.addEventListener('click', saveVaccinationSlotsConfig);

    const addVaccSlotBtn = document.getElementById('addNewVaccSlotRowBtn');
    if (addVaccSlotBtn) addVaccSlotBtn.addEventListener('click', addNewVaccSlotRow);

    const resetVaccSlotsBtn = document.getElementById('resetDefaultVaccSlotsBtn');
    if (resetVaccSlotsBtn) resetVaccSlotsBtn.addEventListener('click', resetDefaultVaccSlots);

    const vaccInspectorDateInput = document.getElementById('vacc-inspector-date-input');
    if (vaccInspectorDateInput) vaccInspectorDateInput.addEventListener('change', (e) => renderVaccinationSlotInspector(e.target.value));

    const vaccInspectorTodayBtn = document.getElementById('vaccInspectorDateTodayBtn');
    if (vaccInspectorTodayBtn) vaccInspectorTodayBtn.addEventListener('click', setVaccInspectorDateToday);

    const vaccInspectorTomorrowBtn = document.getElementById('vaccInspectorDateTomorrowBtn');
    if (vaccInspectorTomorrowBtn) vaccInspectorTomorrowBtn.addEventListener('click', setVaccInspectorDateTomorrow);

    const adminVaccSlotsList = document.getElementById('admin-vacc-slots-list');
    if (adminVaccSlotsList) {
        adminVaccSlotsList.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-vacc-slot-action="remove"]');
            if (btn) {
                const idx = parseInt(btn.getAttribute('data-vacc-slot-index'), 10);
                removeVaccSlotRow(idx);
            }
        });
        adminVaccSlotsList.addEventListener('input', (e) => {
            if (e.target.matches('.vacc-slot-from-input, .vacc-slot-to-input')) {
                const idx = parseInt(e.target.getAttribute('data-vacc-slot-index'), 10);
                handleVaccSlotTimeChange(idx);
            } else {
                handleVaccSlotRowInput();
            }
        });
        adminVaccSlotsList.addEventListener('change', (e) => {
            if (e.target.matches('.vacc-slot-from-input, .vacc-slot-to-input')) {
                const idx = parseInt(e.target.getAttribute('data-vacc-slot-index'), 10);
                handleVaccSlotTimeChange(idx);
            } else {
                handleVaccSlotRowInput();
            }
        });
    }

    // 9. Slot rows list dynamic delegation
    const adminSlotsList = document.getElementById('admin-slots-list');
    if (adminSlotsList) {
        adminSlotsList.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-slot-action="remove"]');
            if (btn) {
                const idx = parseInt(btn.getAttribute('data-slot-index'), 10);
                removeSlotRow(idx);
            }
        });
        adminSlotsList.addEventListener('input', (e) => {
            if (e.target.matches('.slot-time-input')) {
                const idx = parseInt(e.target.getAttribute('data-slot-index'), 10);
                handleSlotTimeChange(idx, e.target.value);
            }
            handleSlotRowInput();
        });
        adminSlotsList.addEventListener('change', () => {
            handleSlotRowInput();
        });
    }

    // 10. Unblock / Quick block actions delegation
    document.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-block-action]');
        if (!btn) return;
        const action = btn.getAttribute('data-block-action');
        if (action === 'unblock') {
            const id = btn.getAttribute('data-block-id');
            const date = btn.getAttribute('data-block-date');
            const time = btn.getAttribute('data-block-time');
            unblockSlot(id, date, time);
        } else if (action === 'quick-block') {
            const date = btn.getAttribute('data-block-date');
            const time = btn.getAttribute('data-block-time');
            quickBlockSlot(date, time);
        }
    });

    // 11. Image source tabs & panel
    document.querySelectorAll('[data-img-source]').forEach(btn => {
        btn.addEventListener('click', () => {
            switchImageSource(btn.getAttribute('data-img-source'));
        });
    });

    const imgUploadPanel = document.getElementById('image-upload-panel');
    const prodImageFile = document.getElementById('prod-image-file');
    if (imgUploadPanel && prodImageFile) {
        imgUploadPanel.addEventListener('click', () => prodImageFile.click());
        prodImageFile.addEventListener('change', handleProductFileSelect);
    }

    const prodImageInput = document.getElementById('prod-image');
    if (prodImageInput) {
        prodImageInput.addEventListener('input', (e) => handleUrlImagePreview(e.target.value));
    }

    const clearImgBtn = document.getElementById('clearSelectedImageBtn');
    if (clearImgBtn) clearImgBtn.addEventListener('click', clearSelectedImage);

    const rotateAddBtn = document.getElementById('rotateAddImageBtn');
    if (rotateAddBtn) rotateAddBtn.addEventListener('click', handleRotateAddImage);

    const inventoryForm = document.getElementById('inventory-form');
    if (inventoryForm) inventoryForm.addEventListener('submit', handleInventorySubmit);

    // 12. Shop preview filters
    document.querySelectorAll('[data-shop-filter]').forEach(btn => {
        btn.addEventListener('click', () => {
            filterShop(btn.getAttribute('data-shop-filter'), btn);
        });
    });

    // 13. Modals
    const confirmPostponeBtn = document.getElementById('confirmPostponeBtn');
    if (confirmPostponeBtn) confirmPostponeBtn.addEventListener('click', confirmPostpone);

    const closePostponeModalBtn = document.getElementById('closePostponeModalBtn');
    if (closePostponeModalBtn) closePostponeModalBtn.addEventListener('click', closePostponeModal);

    const editProdUploadBtn = document.getElementById('editProdUploadBtn');
    const rotateEditBtn = document.getElementById('rotateEditImageBtn');
    const editProdFileInput = document.getElementById('edit-prod-file-input');
    const editProdImageInput = document.getElementById('edit-prod-image');
    const editProdThumb = document.getElementById('edit-prod-thumb');

    if (editProdUploadBtn && editProdFileInput) {
        editProdUploadBtn.addEventListener('click', () => editProdFileInput.click());
        editProdFileInput.addEventListener('change', handleEditFileSelect);
    }
    if (rotateEditBtn) {
        rotateEditBtn.addEventListener('click', handleRotateEditImage);
    }
    if (editProdImageInput && editProdThumb) {
        editProdImageInput.addEventListener('input', (e) => {
            editProdThumb.src = e.target.value;
        });
    }

    const saveProductPriceBtn = document.getElementById('saveProductPriceChangesBtn');
    if (saveProductPriceBtn) saveProductPriceBtn.addEventListener('click', saveProductPriceChanges);

    const closeEditProdBtn = document.getElementById('closeEditProductModalBtn');
    if (closeEditProdBtn) closeEditProdBtn.addEventListener('click', closeEditProductModal);

    const saveServicePriceBtn = document.getElementById('saveServicePriceChangesBtn');
    if (saveServicePriceBtn) saveServicePriceBtn.addEventListener('click', saveServicePriceChanges);

    const closeEditServiceBtn = document.getElementById('closeEditServiceModalBtn');
    if (closeEditServiceBtn) closeEditServiceBtn.addEventListener('click', closeEditServiceModal);

    // 14. Delivery & Distance Pricing Settings
    const deliveryForm = document.getElementById('delivery-config-form');
    if (deliveryForm) deliveryForm.addEventListener('submit', handleDeliverySettingsSubmit);

    const useCurrLocBtn = document.getElementById('adminUseCurrentLocationBtn');
    if (useCurrLocBtn) useCurrLocBtn.addEventListener('click', adminUseCurrentLocation);

    const simDistance = document.getElementById('simDistance');
    const simSubtotal = document.getElementById('simSubtotal');
    if (simDistance) simDistance.addEventListener('input', updateDeliverySimulation);
    if (simSubtotal) simSubtotal.addEventListener('input', updateDeliverySimulation);

    ['cfgRatePerKm', 'cfgBaseFee', 'cfgFreeThreshold'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', updateDeliverySimulation);
    });

    // 15. Multi-Store Dispatch Locations & Hubs
    const openAddLocBtn = document.getElementById('openAddLocationModalBtn');
    if (openAddLocBtn) openAddLocBtn.addEventListener('click', openAddLocationModal);

    const closeLocModalBtn = document.getElementById('closeLocationModalBtn');
    if (closeLocModalBtn) closeLocModalBtn.addEventListener('click', closeLocationModal);

    const saveLocBtn = document.getElementById('saveLocationBtn');
    if (saveLocBtn) saveLocBtn.addEventListener('click', handleSaveLocation);

    const locModalGpsBtn = document.getElementById('locModalDetectGpsBtn');
    if (locModalGpsBtn) locModalGpsBtn.addEventListener('click', handleModalDetectGps);

    const locTableBody = document.getElementById('dispatch-locations-table-body');
    if (locTableBody) {
        locTableBody.addEventListener('click', handleDispatchTableClick);
    }
}

// ==============================================================================
// 1. DASHBOARD METRICS
// ==============================================================================
async function loadDashboardStats() {
    if (typeof supabaseClient === 'undefined') return;

    try {
        // Pending Appointments (Bookings + Consultations)
        const [resC, resP, resS] = await Promise.all([
            supabaseClient.from('doctor_consultations').select('id', { count: 'exact' }).eq('status', 'Pending'),
            supabaseClient.from('products').select('id', { count: 'exact' }).eq('is_active', true),
            supabaseClient.from('services').select('id', { count: 'exact' }).eq('is_active', true)
        ]);

        let ordersCount = Array.isArray(liveOrders) ? liveOrders.length : 0;
        let pendingBookingsCount = 0;
        try {
            const { data: sessData } = await supabaseClient.auth.getSession();
            const token = sessData?.session?.access_token;
            if (token) {
                const [ordRes, bkRes] = await Promise.all([
                    fetch('/api/orders?limit=1&offset=0', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }),
                    fetch('/api/bookings?limit=100&offset=0', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
                ]);
                const ordData = await ordRes.json().catch(() => ({}));
                const bkData = await bkRes.json().catch(() => ({}));
                if (ordRes.ok && ordData.ok) {
                    ordersCount = Number.isFinite(ordData.totalCount) ? ordData.totalCount : (ordData.orders?.length || 0);
                }
                if (bkRes.ok && bkData.ok && Array.isArray(bkData.bookings)) {
                    pendingBookingsCount = bkData.bookings.filter(b => b.status === 'Pending').length;
                }
            }
        } catch (_) {}

        const pendingCount = pendingBookingsCount + (resC.count || 0);
        document.getElementById('stat-pending').innerText = pendingCount;
        document.getElementById('stat-inventory').innerText = resP.count || 0;
        document.getElementById('stat-services').innerText = resS.count || 0;
        document.getElementById('stat-orders').innerText = ordersCount;
    } catch (err) {
        console.warn('Dashboard stats error:', err);
    }
}

// ==============================================================================
// 2. APPOINTMENTS (GROOMING & DOCTOR CONSULTATIONS)
// ==============================================================================
let appointmentsPageOffset = 0;

async function loadAppointments(offset = appointmentsPageOffset) {
    const tbody = document.getElementById('bookings-table-body');
    if (typeof supabaseClient === 'undefined') {
        if (tbody) tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; color: var(--danger);">Supabase not connected.</td></tr>';
        return;
    }
    appointmentsPageOffset = Math.max(0, offset);

    try {
        const { data: sessData } = await supabaseClient.auth.getSession();
        const token = sessData?.session?.access_token;
        const [bkRes, consultsRes] = await Promise.all([
            token ? fetch(`/api/bookings?limit=${ADMIN_PAGE_LIMIT}&offset=${appointmentsPageOffset}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }).then(r => r.json()).catch(() => ({ bookings: [] })) : Promise.resolve({ bookings: [] }),
            token
                ? fetch('/api/consultations?limit=100&offset=0', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
                    .then(r => r.json())
                    .then(d => (d?.ok && Array.isArray(d.consultations) ? { data: d.consultations } : supabaseClient.from('doctor_consultations').select('*').order('created_at', { ascending: false })))
                    .catch(() => supabaseClient.from('doctor_consultations').select('*').order('created_at', { ascending: false }))
                : supabaseClient.from('doctor_consultations').select('*').order('created_at', { ascending: false })
        ]);
        const bookingsRes = { data: bkRes?.bookings || [] };
        rawBillingBookings = Array.isArray(bkRes?.bookings) ? bkRes.bookings : [];
        rawBillingConsultations = Array.isArray(consultsRes?.data) ? consultsRes.data : [];
        window.__bookingsPaging = { hasMore: Boolean(bkRes?.hasMore), totalCount: bkRes?.totalCount ?? null };

        const list = [];
        if (bookingsRes.data) {
            bookingsRes.data.forEach(b => {
                list.push({
                    id: b.id,
                    type: 'Grooming / Clinic',
                    ref: b.booking_ref || 'BK-' + b.id.slice(0, 6),
                    parentName: b.owner_name || 'Customer',
                    phone: maskPhoneNumber(b.phone),
                    petName: b.pet_name || 'Pet',
                    petType: b.pet_type || 'Dog',
                    service: b.service_type || 'Grooming',
                    date: b.appointment_date,
                    time: b.appointment_time,
                    status: b.status || 'Pending',
                    rawTable: 'bookings'
                });
            });
        }

        if (consultsRes.data) {
            consultsRes.data.forEach(c => {
                list.push({
                    id: c.id,
                    type: 'Doctor Visit',
                    ref: c.consultation_ref || 'DOC-' + c.id.slice(0, 6),
                    parentName: c.owner_name || 'Customer',
                    phone: maskPhoneNumber(c.phone),
                    petName: c.pet_name || 'Pet',
                    petType: c.pet_type || 'Dog',
                    service: `${c.doctor_name || 'Vet'} (${c.consultation_mode || 'Clinic'})`,
                    date: c.preferred_date,
                    time: c.preferred_time,
                    status: c.status || 'Pending',
                    rawTable: 'doctor_consultations'
                });
            });
        }

        // Sort by date descending
        list.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
        liveAppointments = list;
        renderAppointments('all');
        loadDashboardStats();
    } catch (err) {
        console.error('Error loading appointments:', err);
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color: var(--danger);">Failed to load appointments: ${err.message}</td></tr>`;
    }
}

function renderAppointments(filter) {
    const tbody = document.getElementById('bookings-table-body');
    tbody.innerHTML = '';

    let filtered = liveAppointments;
    if (filter === 'grooming') {
        filtered = liveAppointments.filter(a => a.type === 'Grooming / Clinic');
    } else if (filter === 'doctor') {
        filtered = liveAppointments.filter(a => a.type === 'Doctor Visit');
    } else if (filter === 'Pending' || filter === 'Confirmed') {
        filtered = liveAppointments.filter(a => a.status === filter);
    }

    if (filtered.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; color: var(--text-muted); padding: 24px;">No appointments found under this filter.</td></tr>';
        return;
    }

    filtered.forEach(item => {
        let badgeClass = 'pending';
        if (item.status === 'Confirmed') badgeClass = 'confirmed';
        if (item.status === 'Completed') badgeClass = 'confirmed';
        if (item.status === 'Postponed') badgeClass = 'postponed';
        if (item.status === 'Rejected' || item.status === 'Cancelled') badgeClass = 'rejected';

        const safeId = escapeHtml(item.id);
        const safeRawTable = escapeHtml(item.rawTable);
        const safeRef = escapeHtml(item.ref);
        const safeType = escapeHtml(item.type);
        const safeParent = escapeHtml(item.parentName);
        const safePhone = escapeHtml(item.phone);
        const safePetName = escapeHtml(item.petName);
        const safePetType = escapeHtml(item.petType);
        const safeService = escapeHtml(item.service);
        const safeDate = escapeHtml(item.date || 'TBD');
        const safeTime = item.time ? '• ' + escapeHtml(item.time) : '';
        const safeStatus = escapeHtml(item.status);

        const tr = document.createElement('tr');
        const revealResourceType = item.rawTable === 'doctor_consultations' ? 'consultation' : 'booking';
        tr.innerHTML = `
            <td><code>${safeRef}</code></td>
            <td><span style="font-size: 0.75rem; font-weight: bold; background: #e0f2fe; color: #0369a1; padding: 3px 8px; border-radius: 6px;">${safeType}</span></td>
            <td><strong>${safeParent}</strong><br><small data-pii-phone style="color: var(--text-muted);">${safePhone}</small></td>
            <td>${safePetName} <small>(${safePetType})</small></td>
            <td><strong>${safeService}</strong></td>
            <td>${safeDate} ${safeTime}</td>
            <td><span class="badge ${badgeClass}">${safeStatus}</span></td>
            <td>
                <button class="btn-confirm" data-appt-action="status" data-appt-id="${safeId}" data-appt-table="${safeRawTable}" data-appt-status="Confirmed" title="Confirm Appointment"><i class="fa-solid fa-check"></i></button>
                <button class="btn-postpone" data-appt-action="postpone" data-appt-id="${safeId}" data-appt-table="${safeRawTable}" title="Reschedule Date"><i class="fa-solid fa-calendar-days"></i></button>
                <button class="btn-reject" data-appt-action="status" data-appt-id="${safeId}" data-appt-table="${safeRawTable}" data-appt-status="Cancelled" title="Cancel Appointment"><i class="fa-solid fa-xmark"></i></button>
                <button type="button" class="btn-secondary" data-reveal-type="${revealResourceType}" data-reveal-id="${safeId}" title="Reveal Contact (Audited)" style="font-size:0.7rem;padding:4px 7px;margin-left:3px;">Reveal</button>
            </td>
        `;
        tbody.appendChild(tr);
    });

    // Bookings Pagination Bar
    const table = tbody.closest('table');
    if (table && table.parentElement) {
        let pager = document.getElementById('bookings-pagination-bar');
        if (!pager) {
            pager = document.createElement('div');
            pager.id = 'bookings-pagination-bar';
            pager.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:12px 4px;font-size:0.85rem;';
            table.parentElement.appendChild(pager);
        }
        const { hasMore = false, totalCount = null } = window.__bookingsPaging || {};
        const start = appointmentsPageOffset + 1;
        const end = appointmentsPageOffset + liveAppointments.length;
        const totalLabel = Number.isFinite(totalCount) ? ` of ${totalCount}` : '';
        pager.innerHTML = `
            <span style="color:var(--text-muted);">Showing ${start}–${end}${totalLabel}</span>
            <div style="display:flex;gap:8px;">
                <button type="button" id="bookingsPrevBtn" class="btn-secondary" ${appointmentsPageOffset === 0 ? 'disabled' : ''}>Prev</button>
                <button type="button" id="bookingsNextBtn" class="btn-secondary" ${!hasMore ? 'disabled' : ''}>Next</button>
            </div>
        `;
        document.getElementById('bookingsPrevBtn')?.addEventListener('click', () => loadAppointments(Math.max(0, appointmentsPageOffset - ADMIN_PAGE_LIMIT)));
        document.getElementById('bookingsNextBtn')?.addEventListener('click', () => loadAppointments(appointmentsPageOffset + ADMIN_PAGE_LIMIT));
    }
}

function filterBookings(category, btn) {
    if (btn) {
        document.querySelectorAll('#bookings-tab .filter-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
    }
    renderAppointments(category);
}

async function updateAppointmentStatus(id, rawTable, statusText) {
    if (!confirm(`Update appointment status to "${statusText}"?`)) return;

    try {
        const { error } = await supabaseClient
            .from(rawTable)
            .update({ status: statusText })
            .eq('id', id);

        if (error) throw error;

        // Update local item
        const item = liveAppointments.find(a => a.id === id);
        if (item) item.status = statusText;

        renderAppointments('all');
        loadDashboardStats();
    } catch (err) {
        alert('Could not update appointment: ' + err.message);
    }
}

function openPostponeModal(id, rawTable) {
    activeTargetAppointment = { id, rawTable };
    document.getElementById('postpone-modal').classList.add('show');
}

function closePostponeModal() {
    document.getElementById('postpone-modal').classList.remove('show');
    activeTargetAppointment = null;
}

async function confirmPostpone() {
    const newDateVal = document.getElementById('new-postpone-date').value;
    if (!newDateVal) { alert('Please select a valid date.'); return; }
    if (!activeTargetAppointment) return;

    try {
        const formattedDate = newDateVal.split('T')[0];
        const formattedTime = newDateVal.split('T')[1] || '10:00 AM';

        const updatePayload = {
            status: 'Postponed'
        };

        if (activeTargetAppointment.rawTable === 'bookings') {
            updatePayload.appointment_date = formattedDate;
            updatePayload.appointment_time = formattedTime;
        } else {
            updatePayload.preferred_date = formattedDate;
            updatePayload.preferred_time = formattedTime;
        }

        const { error } = await supabaseClient
            .from(activeTargetAppointment.rawTable)
            .update(updatePayload)
            .eq('id', activeTargetAppointment.id);

        if (error) throw error;

        closePostponeModal();
        await loadAppointments();
        alert('Appointment postponed successfully!');
    } catch (err) {
        alert('Could not postpone: ' + err.message);
    }
}

// ==============================================================================
// 3. PRODUCTS & INVENTORY (WITH REAL-TIME PRICE & STOCK UPDATE)
// ==============================================================================
async function loadProducts() {
    const tbody = document.getElementById('inventory-table-body');
    const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) || (typeof getSupabase === 'function' ? getSupabase() : null);
    if (!sb) {
        if (tbody) {
            tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; color: var(--danger); padding: 16px;">Supabase client not initialized. Verify /api/config environment variables.</td></tr>`;
        }
        return;
    }

    try {
        const { data, error } = await sb
            .from('products')
            .select('*')
            .order('created_at', { ascending: false });

        if (error) throw error;

        liveProducts = data || [];
        renderInventoryTable();
        renderLiveShop('all');
        loadDashboardStats();
    } catch (err) {
        console.error('Error fetching products:', err);
        tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; color: var(--danger);">Failed to load products: ${err.message}</td></tr>`;
    }
}

function renderInventoryTable() {
    const tbody = document.getElementById('inventory-table-body');
    if (!tbody) return;
    tbody.innerHTML = '';

    const lowCount = liveProducts.filter(p => Number(p.stock ?? p.stock_quantity ?? 0) <= 5).length;
    const lowBadge = document.getElementById('adminLowStockCountBadge');
    if (lowBadge) {
        if (lowCount > 0) {
            lowBadge.style.display = 'inline-flex';
            lowBadge.innerHTML = `<i class="fa-solid fa-triangle-exclamation" style="margin-right: 4px;"></i> ${lowCount} Low / Out of Stock`;
        } else {
            lowBadge.style.display = 'none';
        }
    }

    populateTempBillProductSelect();
    if (typeof renderWalkinProductResults === 'function') renderWalkinProductResults();

    const searchQ = (document.getElementById('adminCatalogSearch')?.value || '').trim().toLowerCase();
    const catFilter = (document.getElementById('adminCatalogCategory')?.value || 'all').trim().toLowerCase();
    const stockFilter = (document.getElementById('adminCatalogStockFilter')?.value || 'all').trim();
    const sortMode = (document.getElementById('adminCatalogSort')?.value || 'default').trim();

    let rows = [...liveProducts];
    if (searchQ) {
        rows = rows.filter(item =>
            `${item.name || ''} ${item.sku || ''} ${item.brand || ''} ${item.category || ''}`.toLowerCase().includes(searchQ)
        );
    }
    if (catFilter && catFilter !== 'all') {
        rows = rows.filter(item => String(item.category || '').trim().toLowerCase() === catFilter);
    }
    if (stockFilter === 'low') {
        rows = rows.filter(item => Number(item.stock ?? item.stock_quantity ?? 0) <= 5);
    } else if (stockFilter === 'out') {
        rows = rows.filter(item => Number(item.stock ?? item.stock_quantity ?? 0) <= 0);
    } else if (stockFilter === 'in') {
        rows = rows.filter(item => Number(item.stock ?? item.stock_quantity ?? 0) > 5);
    }

    if (sortMode === 'stock-asc') {
        rows.sort((a, b) => Number(a.stock ?? a.stock_quantity ?? 0) - Number(b.stock ?? b.stock_quantity ?? 0));
    } else if (sortMode === 'price-asc') {
        rows.sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
    } else if (sortMode === 'price-desc') {
        rows.sort((a, b) => Number(b.price || 0) - Number(a.price || 0));
    } else if (sortMode === 'name-asc') {
        rows.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    }

    if (rows.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; color: var(--text-muted); padding: 24px;">No matching products found.</td></tr>`;
        return;
    }

    rows.forEach(item => {
        const stockVal = Number(item.stock ?? item.stock_quantity ?? 0);
        const isOut = stockVal <= 0;
        const isLow = stockVal > 0 && stockVal <= 5;
        const stockTag = isOut
            ? `<span style="display:inline-block;margin-top:3px;padding:2px 6px;border-radius:4px;background:#fee2e2;color:#b91c1c;font-size:0.68rem;font-weight:800;">OUT OF STOCK</span>`
            : (isLow
                ? `<span style="display:inline-block;margin-top:3px;padding:2px 6px;border-radius:4px;background:#fef3c7;color:#92400e;font-size:0.68rem;font-weight:800;">LOW STOCK</span>`
                : '');
        const tr = document.createElement('tr');
        if (isOut) tr.style.background = '#fff1f2';
        else if (isLow) tr.style.background = '#fffbeb';

        tr.innerHTML = `
            <td><code>${escapeHtml(item.sku || '-')}</code></td>
            <td>
                <strong>${escapeHtml(item.name)}</strong>${item.weight ? ` <small style="color:var(--primary-dark);font-weight:700;">(${escapeHtml(item.weight)})</small>` : ''}<br>
                ${item.brand ? `<small style="color: var(--text-muted);">${escapeHtml(item.brand)}</small>` : ''}
            </td>
            <td><span class="badge confirmed">${escapeHtml(item.category || 'General')}</span></td>
            <td>${escapeHtml(item.pet_category || item.pet_type || '-')}</td>
            <td>
                <span style="font-weight: bold; color: ${stockVal > 5 ? 'var(--primary-dark)' : 'var(--danger)'};">
                    ${stockVal} units
                </span><br>${stockTag}
            </td>
            <td><strong style="font-size: 1rem; color: #023047;">₹${Number(item.price).toFixed(2)}</strong></td>
            <td>${item.mrp ? `<span style="text-decoration: line-through; color: var(--text-muted);">₹${Number(item.mrp).toFixed(2)}</span>` : '<span style="color:var(--text-muted);">-</span>'}</td>
            <td>${item.badge ? `<span class="badge pending">${escapeHtml(item.badge)}</span>` : '<span style="color:var(--text-muted);">-</span>'}</td>
            <td style="white-space: nowrap;">
                <button class="btn-confirm" data-prod-action="edit" data-prod-id="${escapeHtml(item.id)}" title="Edit Selling Price & Stock" style="padding: 6px 10px; font-size: 0.78rem;">
                    <i class="fa-solid fa-pen-to-square"></i> Edit Price
                </button>
                <button type="button" data-prod-action="add-bill" data-prod-id="${escapeHtml(item.id)}" title="Add to Walk-in Temp Billing Center" style="margin-left: 4px; padding: 6px 9px; font-size: 0.78rem; border-radius: 6px; border: 1px solid #99f6e4; background: #f0fdfa; color: #0f766e; font-weight: 700; cursor: pointer;">
                    + Bill
                </button>
                <button class="btn-delete" data-prod-action="delete" data-prod-id="${escapeHtml(item.id)}" data-prod-name="${escapeHtml(item.name)}" title="Delete Product" style="margin-left: 4px;">
                    <i class="fa-solid fa-trash"></i>
                </button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

// High-fidelity SVG Fallback for Admin Product Previews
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

// Delegated Error Fallback for Admin Portal Images (CSP-safe, zero inline onerror handlers)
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

// Retrieve Admin Auth Token (Supabase JWT or stored admin key)
async function getAdminAuthToken() {
    const sb = typeof getSupabase === 'function' ? getSupabase() : (typeof supabaseClient !== 'undefined' ? supabaseClient : null);
    if (sb && sb.auth) {
        try {
            const { data } = await sb.auth.getSession();
            if (data?.session?.access_token) {
                return data.session.access_token;
            }
        } catch (e) {
            console.warn('[AUTH] Could not retrieve session access token:', e);
        }
    }
    if (typeof window !== 'undefined' && window.__ADMIN_AUTH_TOKEN__) {
        return window.__ADMIN_AUTH_TOKEN__;
    }
    const stored = localStorage.getItem('alphatails_admin_token') ||
                   localStorage.getItem('alphatails_admin_key') ||
                   sessionStorage.getItem('alphatails_admin_token');
    if (stored) return stored;

    return '';
}

// Modern Admin Toast Notification System
function showAdminToast(message, type = 'info', durationMs = 4500) {
    let container = document.getElementById('admin-toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'admin-toast-container';
        container.style.cssText = 'position: fixed; bottom: 24px; right: 24px; z-index: 999999; display: flex; flex-direction: column; gap: 10px; max-width: 420px; pointer-events: none;';
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.style.cssText = 'pointer-events: auto; display: flex; align-items: center; gap: 12px; padding: 12px 18px; border-radius: 12px; font-size: 0.85rem; font-weight: 600; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.2), 0 8px 10px -6px rgba(0,0,0,0.1); transition: all 0.25s ease; opacity: 0; transform: translateY(12px); border: 1px solid rgba(0,0,0,0.06);';

    let iconHtml = '<i class="fa-solid fa-circle-info"></i>';
    let bg = '#1e293b';
    let color = '#f8fafc';

    function setAppearance(curType, curMsg) {
        if (curType === 'success') {
            bg = '#0f766e';
            color = '#ffffff';
            iconHtml = '<i class="fa-solid fa-circle-check" style="font-size: 1.1rem;"></i>';
        } else if (curType === 'error') {
            bg = '#b91c1c';
            color = '#ffffff';
            iconHtml = '<i class="fa-solid fa-triangle-exclamation" style="font-size: 1.1rem;"></i>';
        } else if (curType === 'loading') {
            bg = '#0284c7';
            color = '#ffffff';
            iconHtml = '<i class="fa-solid fa-spinner fa-spin" style="font-size: 1.1rem;"></i>';
        } else if (curType === 'warning') {
            bg = '#d97706';
            color = '#ffffff';
            iconHtml = '<i class="fa-solid fa-circle-exclamation" style="font-size: 1.1rem;"></i>';
        } else {
            bg = '#1e293b';
            color = '#f8fafc';
            iconHtml = '<i class="fa-solid fa-circle-info" style="font-size: 1.1rem;"></i>';
        }
        toast.style.background = bg;
        toast.style.color = color;
        toast.innerHTML = `<span style="flex-shrink:0;">${iconHtml}</span><span style="flex:1; line-height: 1.35;">${escapeHtml(curMsg)}</span>`;
    }

    setAppearance(type, message);
    container.appendChild(toast);

    requestAnimationFrame(() => {
        toast.style.opacity = '1';
        toast.style.transform = 'translateY(0)';
    });

    let autoCloseTimer = null;
    function scheduleAutoClose(ms) {
        if (autoCloseTimer) clearTimeout(autoCloseTimer);
        autoCloseTimer = setTimeout(() => {
            close();
        }, ms);
    }

    function close() {
        if (autoCloseTimer) clearTimeout(autoCloseTimer);
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(8px)';
        setTimeout(() => {
            if (toast.parentNode) toast.parentNode.removeChild(toast);
        }, 300);
    }

    if (type !== 'loading') {
        scheduleAutoClose(durationMs);
    }

    return {
        update(newMessage, newType = 'info', newDuration = 4000) {
            setAppearance(newType, newMessage);
            if (newType !== 'loading') {
                scheduleAutoClose(newDuration);
            }
        },
        close
    };
}

// Convert a data URL (base64 or URL-encoded) into a binary Blob for multipart/form-data upload
function dataUrlToBlob(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
        throw new Error('Invalid data URL provided for Blob conversion.');
    }
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) {
        throw new Error('Malformed data URL payload.');
    }
    const header = dataUrl.slice(0, commaIdx);
    const payload = dataUrl.slice(commaIdx + 1);
    const mimeMatch = header.match(/^data:([^;,]+)/i);
    const mime = mimeMatch ? mimeMatch[1].toLowerCase() : 'image/jpeg';
    const isBase64 = /;base64/i.test(header);

    if (!isBase64) {
        const text = decodeURIComponent(payload);
        return new Blob([text], { type: mime });
    }

    let cleanB64 = payload.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = cleanB64.length % 4;
    if (pad) cleanB64 += '='.repeat(4 - pad);

    const binaryStr = atob(cleanB64);
    const len = binaryStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
}

// Upload Image to Cloudflare R2 using multipart/form-data with optional server-side Supabase auto-sync
async function uploadImageToCloudflareR2({ file = null, dataUrl = null, filename = null, folder = 'products', targetEntity = null, statusCallback = null }) {
    let fileOrBlob = file;
    if (!fileOrBlob && dataUrl && typeof dataUrl === 'string') {
        fileOrBlob = dataUrlToBlob(dataUrl);
    }
    if (!fileOrBlob || !(fileOrBlob instanceof Blob)) {
        throw new Error('No image file or data URL payload provided.');
    }

    if (statusCallback) statusCallback('Authenticating session...');
    const token = await getAdminAuthToken();

    const headers = {};
    if (token) {
        headers['Authorization'] = `Bearer ${token}`;
    }

    const mimeExtMap = {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
        'image/avif': 'avif'
    };
    const resolvedExt = mimeExtMap[(fileOrBlob.type || '').toLowerCase()] || 'jpg';
    const resolvedFilename = filename || (fileOrBlob instanceof File && fileOrBlob.name ? fileOrBlob.name : `upload.${resolvedExt}`);

    const formData = new FormData();
    formData.append('file', fileOrBlob, resolvedFilename);
    formData.append('folder', folder);

    if (targetEntity && targetEntity.table && targetEntity.recordId) {
        formData.append('table', targetEntity.table);
        formData.append('recordId', String(targetEntity.recordId));
        formData.append('column', targetEntity.column || 'image_url');
    }

    if (statusCallback) statusCallback('Uploading to Cloudflare R2...');

    // Do NOT set Content-Type header manually so the browser sets the multipart/form-data boundary
    const response = await fetch('/api/upload-image', {
        method: 'POST',
        headers,
        body: formData
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok || !result.ok) {
        const errorMsg = result.message || result.error || `Upload failed with status HTTP ${response.status}`;
        throw new Error(errorMsg);
    }

    return result;
}

// State for product image handling
let selectedProductImageFile = null;
let selectedProductImageDataUrl = null;
let currentImageSource = 'upload'; // 'upload' or 'url'

// Switch between Device Upload and Image URL
function switchImageSource(source) {
    currentImageSource = source;
    const tabUpload = document.getElementById('img-tab-upload');
    const tabUrl = document.getElementById('img-tab-url');
    const panelUpload = document.getElementById('image-upload-panel');
    const panelUrl = document.getElementById('image-url-panel');

    if (source === 'upload') {
        if (tabUpload) {
            tabUpload.style.border = '1.5px solid var(--primary)';
            tabUpload.style.background = '#e6f7f5';
            tabUpload.style.color = 'var(--primary-dark)';
            tabUpload.style.fontWeight = '700';
        }
        if (tabUrl) {
            tabUrl.style.border = '1.5px solid var(--border)';
            tabUrl.style.background = '#ffffff';
            tabUrl.style.color = 'var(--text-muted)';
            tabUrl.style.fontWeight = '600';
        }
        if (panelUpload) panelUpload.style.display = 'block';
        if (panelUrl) panelUrl.style.display = 'none';
    } else {
        if (tabUrl) {
            tabUrl.style.border = '1.5px solid var(--primary)';
            tabUrl.style.background = '#e6f7f5';
            tabUrl.style.color = 'var(--primary-dark)';
            tabUrl.style.fontWeight = '700';
        }
        if (tabUpload) {
            tabUpload.style.border = '1.5px solid var(--border)';
            tabUpload.style.background = '#ffffff';
            tabUpload.style.color = 'var(--text-muted)';
            tabUpload.style.fontWeight = '600';
        }
        if (panelUpload) panelUpload.style.display = 'none';
        if (panelUrl) panelUrl.style.display = 'block';
    }
}

// Client-side image processor: validates, resizes & compresses image
function processImageFile(file, maxWidth = 1400, maxHeight = 1400, quality = 0.92) {
    return new Promise((resolve, reject) => {
        // 1. Strict File Size Limit (Max 5MB)
        const MAX_FILE_SIZE = 5 * 1024 * 1024;
        if (file.size > MAX_FILE_SIZE) {
            return reject(new Error('File size exceeds the 5MB security limit.'));
        }

        // 2. Strict Content Type Allowlist (No SVG, HTML, or executable polyglots)
        const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
        if (!file.type || !ALLOWED_TYPES.includes(file.type)) {
            return reject(new Error('Invalid image type. Only JPG, PNG, WEBP, and AVIF images are permitted.'));
        }
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Failed to read image file'));
        reader.onload = (e) => {
            const rawDataUrl = e.target.result;
            const img = new Image();
            img.onerror = () => reject(new Error('Failed to load image format'));
            img.onload = () => {
                // Normalize every uploaded product image into a 1000x1000 white-padded square
                // so the full image is always shown cleanly (never zoomed or cropped).
                const targetSize = Math.min(maxWidth, maxHeight, 1000);
                const padding = Math.round(targetSize * 0.04); // 40px clean white margin
                const innerSize = targetSize - padding * 2;
                const srcW = img.naturalWidth || img.width;
                const srcH = img.naturalHeight || img.height;
                const scale = Math.min(innerSize / srcW, innerSize / srcH);
                const drawW = Math.round(srcW * scale);
                const drawH = Math.round(srcH * scale);
                const offsetX = Math.round((targetSize - drawW) / 2);
                const offsetY = Math.round((targetSize - drawH) / 2);

                const canvas = document.createElement('canvas');
                canvas.width = targetSize;
                canvas.height = targetSize;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, targetSize, targetSize);
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(img, offsetX, offsetY, drawW, drawH);

                const mime = file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
                const dataUrl = canvas.toDataURL(mime, quality);
                resolve({
                    dataUrl,
                    width: targetSize,
                    height: targetSize,
                    originalName: file.name,
                    sizeKb: Math.round(dataUrl.length * 0.75 / 1024)
                });
            };
            img.src = rawDataUrl;
        };
        reader.readAsDataURL(file);
    });
}

// Handle device file select in Add Product form
async function handleProductFileSelect(event) {
    const file = event.target.files && event.target.files[0];
    if (file) {
        await handleProductFile(file);
    }
}

async function handleProductFile(file) {
    try {
        const processed = await processImageFile(file);
        selectedProductImageFile = file;
        selectedProductImageDataUrl = processed.dataUrl;

        // Show preview
        const previewContainer = document.getElementById('prod-image-preview-container');
        const previewImg = document.getElementById('prod-image-preview');
        const filenameEl = document.getElementById('prod-image-filename');
        const metaEl = document.getElementById('prod-image-meta');

        if (previewImg) previewImg.src = processed.dataUrl;
        if (filenameEl) filenameEl.textContent = file.name;
        if (metaEl) metaEl.textContent = `Optimized (${processed.width}x${processed.height}px, ~${processed.sizeKb} KB) • Ready to publish`;
        if (previewContainer) previewContainer.style.display = 'flex';

        // Clear URL input
        const urlInput = document.getElementById('prod-image');
        if (urlInput) urlInput.value = '';
    } catch (err) {
        alert('Image error: ' + err.message);
    }
}

// Handle live URL preview
function handleUrlImagePreview(url) {
    const cleanUrl = url.trim();
    const previewContainer = document.getElementById('prod-image-preview-container');
    const previewImg = document.getElementById('prod-image-preview');
    const filenameEl = document.getElementById('prod-image-filename');
    const metaEl = document.getElementById('prod-image-meta');

    if (!cleanUrl) {
        if (previewContainer) previewContainer.style.display = 'none';
        return;
    }

    selectedProductImageFile = null;
    selectedProductImageDataUrl = cleanUrl;
    if (previewImg) previewImg.src = cleanUrl;
    if (filenameEl) filenameEl.textContent = cleanUrl.substring(cleanUrl.lastIndexOf('/') + 1) || 'External Web Image';
    if (metaEl) metaEl.textContent = 'Web URL Source • Ready to publish';
    if (previewContainer) previewContainer.style.display = 'flex';
}

function clearSelectedImage() {
    selectedProductImageFile = null;
    selectedProductImageDataUrl = null;
    const fileInput = document.getElementById('prod-image-file');
    if (fileInput) fileInput.value = '';
    const urlInput = document.getElementById('prod-image');
    if (urlInput) urlInput.value = '';
    const previewContainer = document.getElementById('prod-image-preview-container');
    if (previewContainer) previewContainer.style.display = 'none';
}

function rotateImageSource90(src) {
    return new Promise((resolve, reject) => {
        if (!src) return reject(new Error('No image loaded to rotate.'));
        const img = new Image();
        if (!src.startsWith('data:')) {
            img.crossOrigin = 'anonymous';
        }
        img.onerror = () => reject(new Error('Could not load image for rotation. If this is an external URL, please re-upload the photo from your device.'));
        img.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                canvas.width = img.naturalHeight || img.height;
                canvas.height = img.naturalWidth || img.width;
                const ctx = canvas.getContext('2d');
                ctx.translate(canvas.width / 2, canvas.height / 2);
                ctx.rotate(Math.PI / 2);
                ctx.drawImage(img, -(img.naturalWidth || img.width) / 2, -(img.naturalHeight || img.height) / 2);
                const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
                resolve({ dataUrl, width: canvas.width, height: canvas.height });
            } catch (e) {
                reject(new Error('Browser blocked rotating this external image (CORS). Please re-upload the photo from your device.'));
            }
        };
        img.src = src;
    });
}

async function handleRotateAddImage() {
    const previewImg = document.getElementById('prod-image-preview');
    const metaEl = document.getElementById('prod-image-meta');
    const src = selectedProductImageDataUrl || (previewImg ? previewImg.src : '');
    if (!src) return;
    try {
        const rotated = await rotateImageSource90(src);
        selectedProductImageFile = null;
        selectedProductImageDataUrl = rotated.dataUrl;
        if (previewImg) previewImg.src = rotated.dataUrl;
        if (metaEl) metaEl.textContent = `Rotated (${rotated.width}x${rotated.height}px) • Ready to publish`;
    } catch (err) {
        alert(err.message);
    }
}

async function handleRotateEditImage() {
    const editImgInput = document.getElementById('edit-prod-image');
    const thumb = document.getElementById('edit-prod-thumb');
    const statusEl = document.getElementById('edit-prod-upload-status');
    const productId = document.getElementById('edit-prod-id')?.value;
    const src = (thumb && thumb.src) || (editImgInput ? editImgInput.value.trim() : '');
    if (!src) return;
    try {
        if (statusEl) {
            statusEl.style.display = 'block';
            statusEl.style.background = '#e0f2fe';
            statusEl.style.color = '#0369a1';
            statusEl.textContent = 'Rotating & uploading to Cloudflare R2...';
        }
        const rotated = await rotateImageSource90(src);
        if (thumb) thumb.src = rotated.dataUrl;
        const uploadResult = await uploadImageToCloudflareR2({
            dataUrl: rotated.dataUrl,
            filename: 'rotated-product.jpg',
            folder: 'products',
            targetEntity: productId ? { table: 'products', recordId: productId, column: 'image_url' } : null
        });
        const publicUrl = uploadResult.url || uploadResult.publicUrl;
        if (editImgInput) editImgInput.value = publicUrl;
        if (thumb) thumb.src = publicUrl;
        if (statusEl) {
            statusEl.style.background = '#dcfce7';
            statusEl.style.color = '#166534';
            statusEl.textContent = 'Rotated & saved to Cloudflare R2!';
        }
    } catch (err) {
        if (statusEl) {
            statusEl.style.display = 'block';
            statusEl.style.background = '#fee2e2';
            statusEl.style.color = '#dc2626';
            statusEl.textContent = err.message;
        } else {
            alert(err.message);
        }
    }
}

// Upload file to Cloudflare R2 storage via /api/upload-image with atomic sync
async function resolveProductImageUrl(file, fallbackDataUrl, targetEntity = null) {
    // If already a valid HTTPS/HTTP URL (e.g. Unsplash or existing R2 URL) and no new file was provided, preserve it
    if ((!file || !(file instanceof Blob)) && typeof fallbackDataUrl === 'string' && (fallbackDataUrl.startsWith('http://') || fallbackDataUrl.startsWith('https://'))) {
        return fallbackDataUrl;
    }

    let dataUrl = fallbackDataUrl;
    let filename = null;

    if (file && (file instanceof Blob)) {
        filename = file.name || null;
        const processed = await processImageFile(file);
        dataUrl = processed.dataUrl;
    }

    if (!dataUrl || typeof dataUrl !== 'string') {
        throw new Error('No image data available to upload.');
    }

    const toast = showAdminToast('Uploading image to Cloudflare R2...', 'loading');

    try {
        const uploadResult = await uploadImageToCloudflareR2({
            dataUrl,
            filename,
            folder: 'products',
            targetEntity
        });

        const publicUrl = uploadResult.url || uploadResult.publicUrl;
        toast.update('Image uploaded to Cloudflare R2' + (uploadResult.synced ? ' & synced to database!' : '!'), 'success', 3500);
        return publicUrl;
    } catch (err) {
        toast.update('Cloudflare R2 upload failed: ' + err.message, 'error', 6000);
        throw err;
    }
}

// Handle image upload in Edit Product modal
async function handleEditFileSelect(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    const productId = document.getElementById('edit-prod-id').value;
    const thumb = document.getElementById('edit-prod-thumb');
    const editImgInput = document.getElementById('edit-prod-image');
    const statusEl = document.getElementById('edit-prod-upload-status');

    try {
        // Step 1: Client-side optimization and instant preview
        const processed = await processImageFile(file);
        if (thumb) thumb.src = processed.dataUrl;

        // Step 2: Show explicit loading indicator
        if (statusEl) {
            statusEl.style.display = 'block';
            statusEl.style.background = '#e6f7f5';
            statusEl.style.color = '#0f766e';
            statusEl.style.border = '1px solid #99f6e4';
            statusEl.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Uploading to Cloudflare R2 and syncing product...';
        }

        const toast = showAdminToast('Uploading image to Cloudflare R2...', 'loading');

        // Step 3: Atomic upload & sync to Supabase table
        const targetEntity = productId ? { table: 'products', recordId: productId, column: 'image_url' } : null;

        const uploadResult = await uploadImageToCloudflareR2({
            dataUrl: processed.dataUrl,
            filename: file.name,
            folder: 'products',
            targetEntity,
            statusCallback: (msg) => {
                if (statusEl) statusEl.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1"></i> ${escapeHtml(msg)}`;
            }
        });

        const finalUrl = uploadResult.url || uploadResult.publicUrl;
        if (editImgInput) editImgInput.value = finalUrl;
        if (thumb) thumb.src = finalUrl;

        // Step 4: Refresh local state and table view cleanly
        if (uploadResult.synced && productId) {
            const p = liveProducts.find(item => item.id === productId);
            if (p) p.image_url = finalUrl;
            renderInventoryTable();
            renderLiveShop('all');
        }

        if (statusEl) {
            statusEl.style.background = '#dcfce7';
            statusEl.style.color = '#15803d';
            statusEl.style.border = '1px solid #86efac';
            statusEl.innerHTML = '<i class="fa-solid fa-circle-check mr-1"></i> Stored in Cloudflare R2' + (uploadResult.synced ? ' & synced to database' : '') + '!';
            setTimeout(() => { if (statusEl) statusEl.style.display = 'none'; }, 4000);
        }

        toast.update('Product image updated and synced to Cloudflare R2!', 'success', 3500);
    } catch (err) {
        console.error('[IMAGE/UPLOAD_ERROR]', err);
        if (statusEl) {
            statusEl.style.display = 'block';
            statusEl.style.background = '#fee2e2';
            statusEl.style.color = '#b91c1c';
            statusEl.style.border = '1px solid #fca5a5';
            statusEl.innerHTML = `<i class="fa-solid fa-triangle-exclamation mr-1"></i> Upload failed: ${escapeHtml(err.message)}`;
        }
        showAdminToast('Could not upload image: ' + err.message, 'error', 6000);
    } finally {
        event.target.value = '';
    }
}

// Setup Drag and Drop on product upload box
function setupImageDragAndDrop() {
    const dropZone = document.getElementById('image-upload-panel');
    if (!dropZone) return;

    ['dragenter', 'dragover'].forEach(name => {
        dropZone.addEventListener(name, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropZone.style.borderColor = '#0f766e';
            dropZone.style.background = '#e6f7f5';
        });
    });

    ['dragleave', 'drop'].forEach(name => {
        dropZone.addEventListener(name, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropZone.style.borderColor = '#0d9488';
            dropZone.style.background = '#f8fbfb';
        });
    });

    dropZone.addEventListener('drop', (e) => {
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
            handleProductFile(e.dataTransfer.files[0]);
        }
    });
}

// Open Edit Product Modal
function openEditProductModal(id) {
    const product = liveProducts.find(p => p.id === id);
    if (!product) return;

    document.getElementById('edit-prod-id').value = product.id;
    document.getElementById('edit-prod-title').innerText = `Edit: ${product.name}`;
    document.getElementById('edit-prod-price').value = Number(product.price);
    document.getElementById('edit-prod-mrp').value = product.mrp ? Number(product.mrp) : '';
    document.getElementById('edit-prod-stock').value = product.stock !== undefined ? product.stock : (product.stock_quantity || 0);
    document.getElementById('edit-prod-badge').value = product.badge || '';
    const editWeightEl = document.getElementById('edit-prod-weight');
    const editMfdEl = document.getElementById('edit-prod-mfd');
    const editExpEl = document.getElementById('edit-prod-exp');
    if (editWeightEl) editWeightEl.value = product.weight || '';
    if (editMfdEl) editMfdEl.value = product.mfd_date ? String(product.mfd_date).slice(0, 10) : '';
    if (editExpEl) editExpEl.value = product.exp_date ? String(product.exp_date).slice(0, 10) : '';

    // Set current product image
    const currentImg = product.image_url || FALLBACK_PRODUCT_IMAGE_SVG;
    const editImgInput = document.getElementById('edit-prod-image');
    const editThumb = document.getElementById('edit-prod-thumb');
    if (editImgInput) editImgInput.value = product.image_url || '';
    if (editThumb) editThumb.src = currentImg;

    const statusEl = document.getElementById('edit-prod-upload-status');
    if (statusEl) statusEl.style.display = 'none';

    document.getElementById('edit-product-modal').classList.add('show');
}

function closeEditProductModal() {
    document.getElementById('edit-product-modal').classList.remove('show');
}

// Save Product Price Changes Directly to Supabase
async function saveProductPriceChanges() {
    const id = document.getElementById('edit-prod-id').value;
    const newPrice = parseFloat(document.getElementById('edit-prod-price').value);
    const mrpRaw = document.getElementById('edit-prod-mrp').value.trim();
    const newMrp = mrpRaw ? parseFloat(mrpRaw) : null;
    const newStock = parseInt(document.getElementById('edit-prod-stock').value, 10) || 0;
    const newBadge = document.getElementById('edit-prod-badge').value.trim() || null;
    const newWeight = document.getElementById('edit-prod-weight')?.value.trim() || null;
    const newMfd = document.getElementById('edit-prod-mfd')?.value || null;
    const newExp = document.getElementById('edit-prod-exp')?.value || null;
    const editImgInput = document.getElementById('edit-prod-image');
    let newImage = editImgInput ? editImgInput.value.trim() : '';

    if (isNaN(newPrice) || newPrice < 0) {
        showAdminToast('Please enter a valid price.', 'warning');
        return;
    }

    const saveBtn = document.getElementById('saveProductPriceChangesBtn');
    const originalBtnHtml = saveBtn ? saveBtn.innerHTML : '';
    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Saving...';
    }

    try {
        // If an unsynced base64 dataUrl was manually entered/retained in the image field, upload to R2 first
        if (newImage.startsWith('data:image/')) {
            const uploadResult = await uploadImageToCloudflareR2({
                dataUrl: newImage,
                folder: 'products',
                targetEntity: { table: 'products', recordId: id, column: 'image_url' }
            });
            newImage = uploadResult.url || uploadResult.publicUrl;
            if (editImgInput) editImgInput.value = newImage;
        }

        const updatePayload = {
            price: newPrice,
            mrp: isNaN(newMrp) ? newPrice : newMrp,
            stock: newStock,
            stock_quantity: newStock,
            badge: newBadge,
            weight: newWeight,
            mfd_date: newMfd,
            exp_date: newExp,
            updated_at: new Date().toISOString()
        };
        if (newImage) {
            updatePayload.image_url = newImage;
        }

        const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) || (typeof getSupabase === 'function' ? getSupabase() : null);
        if (!sb) {
            throw new Error('Supabase client is not initialized. Check /api/config.');
        }

        const token = await getAdminAuthToken();
        const updRes = await fetch('/api/products', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ action: 'update', id, payload: updatePayload })
        });
        const updData = await updRes.json().catch(() => ({}));
        if (!updRes.ok || !updData.ok) {
            throw new Error(updData.message || updData.error || 'Server product update failed.');
        }

        // Update local object
        const p = liveProducts.find(item => item.id === id);
        if (p) {
            p.price = newPrice;
            p.mrp = isNaN(newMrp) ? newPrice : newMrp;
            p.stock = newStock;
            p.stock_quantity = newStock;
            p.badge = newBadge;
            if (newImage) p.image_url = newImage;
        }

        closeEditProductModal();
        renderInventoryTable();
        renderLiveShop('all');
        showAdminToast('✅ Product price, inventory, and image updated! Customers will immediately see this new price.', 'success');
    } catch (err) {
        console.error('[PRODUCT/UPDATE_ERROR]', err);
        showAdminToast('Could not update product: ' + err.message, 'error', 6000);
    } finally {
        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.innerHTML = originalBtnHtml;
        }
    }
}

// Add New Product
async function handleInventorySubmit(event) {
    event.preventDefault();

    const name = document.getElementById('prod-name').value.trim();
    const sku = document.getElementById('prod-sku').value.trim() || null;
    const category = document.getElementById('main-category').value;
    const petCategory = document.getElementById('prod-pet-category').value;
    const priceRaw = document.getElementById('prod-price').value.trim();
    const price = parseFloat(priceRaw);
    const mrpRaw = document.getElementById('prod-mrp').value.trim();
    const mrp = mrpRaw ? parseFloat(mrpRaw) : null;
    const qtyRaw = document.getElementById('prod-qty').value.trim();
    const stock = parseInt(qtyRaw, 10);
    const badge = document.getElementById('prod-badge').value.trim() || null;
    const brand = document.getElementById('prod-brand').value.trim() || null;
    const weightValRaw = document.getElementById('prod-weight')?.value.trim() || '';
    const weightNum = parseFloat(weightValRaw);
    const weightUnit = document.getElementById('prod-weight-unit')?.value === 'g' ? 'g' : 'kg';
    const weight = Number.isFinite(weightNum) && weightNum > 0 ? `${weightNum} ${weightUnit}` : '';
    const mfdDate = document.getElementById('prod-mfd')?.value || '';
    const expDate = document.getElementById('prod-exp')?.value || '';
    const urlInput = document.getElementById('prod-image');
    const inputUrl = urlInput ? urlInput.value.trim() : '';
    const description = document.getElementById('prod-desc').value.trim() || null;

    const submitBtn = event.target.querySelector('button[type="submit"]');
    const originalSubmitHtml = submitBtn ? submitBtn.innerHTML : '';

    let errorBanner = document.getElementById('inventory-submit-error');
    if (errorBanner) errorBanner.style.display = 'none';

    if (!name) {
        showAdminToast('Product Name is mandatory.', 'warning');
        return;
    }
    if (!priceRaw || isNaN(price) || price < 0) {
        showAdminToast('Please enter a valid non-negative product price.', 'warning');
        return;
    }
    if (!qtyRaw || isNaN(stock) || stock < 0) {
        showAdminToast('Stock Quantity is mandatory.', 'warning');
        return;
    }
    if (!weight) {
        showAdminToast('Product Weight (in kg or g) is mandatory.', 'warning');
        return;
    }
    if (!mfdDate || !expDate) {
        showAdminToast('Both MFD Date and EXP Date are mandatory.', 'warning');
        return;
    }
    if (expDate < mfdDate) {
        showAdminToast('EXP Date cannot be earlier than MFD Date.', 'warning');
        return;
    }

    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Uploading to Cloudflare R2 & publishing...';
    }

    try {
        const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) || (typeof getSupabase === 'function' ? getSupabase() : null);
        if (!sb) {
            throw new Error('Supabase client is not initialized. Verify /api/config environment variables.');
        }

        // Determine final image URL
        let finalImageUrl = '';
        if (selectedProductImageDataUrl) {
            finalImageUrl = await resolveProductImageUrl(selectedProductImageFile, selectedProductImageDataUrl);
        } else if (inputUrl) {
            finalImageUrl = inputUrl;
        } else {
            finalImageUrl = FALLBACK_PRODUCT_IMAGE_SVG;
        }

        if (!finalImageUrl || typeof finalImageUrl !== 'string') {
            throw new Error('Image upload did not return a valid public URL.');
        }

        // Auto-generate clean slug
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '') + '-' + Date.now().toString().slice(-4);

        const payload = {
            name,
            sku,
            slug,
            category,
            pet_category: petCategory,
            pet_type: petCategory,
            price,
            mrp,
            stock,
            stock_quantity: stock,
            badge,
            brand,
            weight,
            mfd_date: mfdDate,
            exp_date: expDate,
            image_url: finalImageUrl,
            description,
            is_active: true
        };

        const token = await getAdminAuthToken();
        const insRes = await fetch('/api/products', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ action: 'create', payload })
        });
        const insData = await insRes.json().catch(() => ({}));
        if (!insRes.ok || !insData.ok) {
            throw new Error(insData.message || insData.error || 'Server product insert failed.');
        }
        const data = insData.data || [];

        if (!data || data.length === 0) {
            throw new Error('Product insert returned no rows. Check Supabase RLS policies on public.products and admin role.');
        }

        document.getElementById('inventory-form').reset();
        clearSelectedImage();
        await loadProducts();
        showAdminToast('✅ Product successfully added and published to the live customer shop!', 'success');
    } catch (err) {
        console.error('[INVENTORY/SUBMIT_ERROR]', err);
        const msg = err && err.message ? err.message : String(err);
        if (!errorBanner) {
            errorBanner = document.createElement('div');
            errorBanner.id = 'inventory-submit-error';
            errorBanner.setAttribute('role', 'alert');
            errorBanner.style.cssText = 'margin-top: 12px; padding: 10px 14px; border-radius: 8px; background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; font-size: 0.85rem; font-weight: 600;';
            event.target.appendChild(errorBanner);
        }
        errorBanner.textContent = `Failed to save product to Supabase: ${msg}`;
        errorBanner.style.display = 'block';
        showAdminToast('Could not add product: ' + msg, 'error', 7000);
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalSubmitHtml;
        }
    }
}

// Delete Product
async function deleteProduct(id, name) {
    if (!confirm(`Are you sure you want to delete "${name}" from store?`)) return;

    try {
        const token = await getAdminAuthToken();
        const delRes = await fetch('/api/products', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ action: 'delete', id })
        });
        const delData = await delRes.json().catch(() => ({}));
        if (!delRes.ok || !delData.ok) throw new Error(delData.message || delData.error || 'Delete failed.');

        liveProducts = liveProducts.filter(p => p.id !== id);
        renderInventoryTable();
        renderLiveShop('all');
        loadDashboardStats();
        alert('Product deleted successfully.');
    } catch (err) {
        alert('Could not delete product: ' + err.message);
    }
}

// Live Shop Rendering in Admin
function renderLiveShop(filterCategory) {
    const shopGrid = document.getElementById('live-shop-grid');
    if (!shopGrid) return;

    shopGrid.innerHTML = '';
    const normCat = (c) => String(c || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
    const targetNorm = normCat(filterCategory);
    const items = filterCategory === 'all'
        ? liveProducts
        : liveProducts.filter(i => normCat(i.category) === targetNorm);

    if (items.length === 0) {
        shopGrid.innerHTML = `<p style="grid-column: 1/-1; text-align: center; color: var(--text-muted); padding: 40px;">No products found in this category.</p>`;
        return;
    }

    items.forEach(item => {
        shopGrid.innerHTML += `
            <div class="product-card">
                <div class="product-thumb">
                    ${item.image_url ? `<img src="${item.image_url}" alt="${item.name}">` : '<i class="fa-solid fa-box-open"></i>'}
                </div>
                <div class="product-body">
                    <span class="product-category-tag">${item.category}</span>
                    <h3 class="product-title">${item.name}</h3>
                    <p class="product-meta">Target Pet: ${item.pet_category || 'All'}</p>
                    <p class="product-meta">Stock Available: <strong>${item.stock !== undefined ? item.stock : item.stock_quantity} units</strong></p>
                    <div class="product-price">₹${Number(item.price).toFixed(2)}</div>
                </div>
            </div>
        `;
    });
}

function filterShop(category, btn) {
    document.querySelectorAll('.shop-filter-bar .filter-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    renderLiveShop(category);
}

// ==============================================================================
// 4. CLINIC SERVICES & GROOMING PRICING
// ==============================================================================
async function loadServices() {
    const tbody = document.getElementById('services-table-body');
    if (typeof supabaseClient === 'undefined') return;

    try {
        const { data, error } = await supabaseClient
            .from('services')
            .select('*')
            .order('category', { ascending: true });

        if (error) throw error;

        liveServices = data || [];
        renderServicesTable();
        loadDashboardStats();
    } catch (err) {
        console.error('Error fetching services:', err);
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color: var(--danger);">Failed to load services: ${err.message}</td></tr>`;
    }
}

const pendingServiceEdits = new Map();
let isServicesEditMode = false;

function enterServicesEditMode() {
    isServicesEditMode = true;
    const editBtn = document.getElementById('toggleEditServicesBtn');
    const saveBtn = document.getElementById('saveAllServicesBtn');
    const cancelBtn = document.getElementById('cancelEditServicesBtn');
    if (editBtn) editBtn.style.display = 'none';
    if (saveBtn) saveBtn.style.display = 'inline-flex';
    if (cancelBtn) cancelBtn.style.display = 'inline-flex';
    renderServicesTable();
}

function cancelServicesEditMode() {
    isServicesEditMode = false;
    pendingServiceEdits.clear();
    const editBtn = document.getElementById('toggleEditServicesBtn');
    const saveBtn = document.getElementById('saveAllServicesBtn');
    const cancelBtn = document.getElementById('cancelEditServicesBtn');
    if (editBtn) editBtn.style.display = 'inline-flex';
    if (saveBtn) saveBtn.style.display = 'none';
    if (cancelBtn) cancelBtn.style.display = 'none';
    const statusEl = document.getElementById('services-save-all-status');
    if (statusEl) statusEl.textContent = '';
    renderServicesTable();
}

function trackInlineServiceEdit(id, tr) {
    if (!id || !tr) return;
    const orig = (liveServices || []).find(s => String(s.id) === String(id));
    if (!orig) return;
    const nameInput = tr.querySelector('.srv-inline-name');
    const priceInput = tr.querySelector('.srv-inline-price');
    const rawName = nameInput ? nameInput.value : String(orig.name || '');
    const newName = rawName.trim();
    const newPrice = priceInput ? parseFloat(priceInput.value) : Number(orig.price);

    // Ignore rows whose name was cleared to blank/empty spaces
    if (nameInput && !newName) {
        pendingServiceEdits.delete(String(id));
        tr.style.background = '';
        updateSaveAllServicesBadge();
        return;
    }

    const nameChanged = newName && newName !== String(orig.name || '').trim();
    const priceChanged = !isNaN(newPrice) && newPrice >= 0 && Math.abs(newPrice - Number(orig.price)) > 0.001;

    if (nameChanged || priceChanged) {
        pendingServiceEdits.set(String(id), {
            id: orig.id,
            name: String(orig.category || '').trim().toLowerCase() === 'diagnostics' ? newName.toUpperCase() : newName,
            price: isNaN(newPrice) ? Number(orig.price) : newPrice
        });
        tr.style.background = '#fffbeb';
    } else {
        pendingServiceEdits.delete(String(id));
        tr.style.background = '';
    }
    updateSaveAllServicesBadge();
}

function updateSaveAllServicesBadge() {
    const btn = document.getElementById('saveAllServicesBtn');
    if (!btn) return;
    const count = pendingServiceEdits.size;
    btn.innerHTML = count > 0
        ? `<i class="fa-solid fa-floppy-disk"></i> Save All (${count} edited)`
        : `<i class="fa-solid fa-floppy-disk"></i> Save All`;
}

function renderServicesTable() {
    const tbody = document.getElementById('services-table-body');
    const countLabel = document.getElementById('services-count-label');
    const searchVal = (document.getElementById('services-search-input')?.value || '').trim().toLowerCase();
    const catVal = (document.getElementById('services-category-filter')?.value || 'ALL').trim().toLowerCase();
    tbody.innerHTML = '';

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
    const JUNK_SERVICE_NAMES = new Set(['doomsday', 'aa', 'avengers']);

    const seenServiceKeys = new Set();
    const activeServices = (liveServices || []).filter(s => {
        if (s.is_active === false) return false;
        const cleanCat = String(s.category || '').trim();
        const cleanName = String(s.name || '').trim();
        if (!cleanCat || !cleanName) return false; // Ignore blank/whitespace-only services
        if (JUNK_SERVICE_NAMES.has(cleanName.toLowerCase())) return false;
        if (cleanCat.toLowerCase() === 'diagnostics' && !ALLOWED_DIAGNOSTICS_CAPS.has(cleanName.toUpperCase())) {
            return false;
        }
        const key = `${cleanCat.toLowerCase()}::${cleanName.toLowerCase()}`;
        if (seenServiceKeys.has(key)) return false;
        seenServiceKeys.add(key);
        return true;
    }).map(s => {
        if (String(s.category || '').trim().toLowerCase() === 'diagnostics') {
            return { ...s, name: String(s.name || '').trim().toUpperCase() };
        }
        return s;
    });
    const filtered = activeServices.filter(srv => {
        const srvCat = String(srv.category || 'General').toLowerCase();
        if (catVal !== 'all' && srvCat !== catVal) return false;
        if (!searchVal) return true;
        const haystack = `${srv.category || ''} ${srv.name || ''} ${srv.description || ''}`.toLowerCase();
        return searchVal.split(/\s+/).filter(Boolean).every(t => haystack.includes(t));
    });

    if (countLabel) {
        countLabel.textContent = `Showing ${filtered.length} of ${activeServices.length} services`;
    }

    if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 24px;">No matching services found.</td></tr>`;
        return;
    }

    filtered.forEach(srv => {
        const pending = pendingServiceEdits.get(String(srv.id));
        const displayName = pending ? pending.name : (srv.name || '');
        const displayPrice = pending ? Number(pending.price) : Number(srv.price);
        const tr = document.createElement('tr');
        if (isServicesEditMode && pending) tr.style.background = '#fffbeb';
        const deleteActionHtml = `
            <button type="button" class="btn-reject" data-srv-action="delete" data-srv-id="${escapeHtml(srv.id)}"
                style="padding: 5px 10px; font-size: 0.78rem; border-radius: 6px; white-space: nowrap;">
                <i class="fa-solid fa-trash"></i> Delete
            </button>
        `;

        if (isServicesEditMode) {
            tr.innerHTML = `
                <td><span class="badge confirmed">${srv.category || 'General'}</span></td>
                <td>
                    <input type="text" class="srv-inline-name" data-srv-id="${srv.id}" value="${displayName.replace(/"/g, '&quot;')}" style="width: 100%; min-width: 220px; padding: 6px 10px; border: 1px solid var(--border); border-radius: 6px; font-size: 0.88rem; font-weight: 700; color: var(--navy);">
                    <small style="color: var(--text-muted); display: block; margin-top: 2px;">${srv.description || ''}</small>
                </td>
                <td>${srv.duration_minutes || 30} mins</td>
                <td>
                    <input type="number" class="srv-inline-price" data-srv-id="${srv.id}" value="${Number(displayPrice).toFixed(2)}" step="0.01" min="0" style="width: 110px; padding: 6px 10px; border: 1px solid var(--border); border-radius: 6px; font-size: 0.92rem; font-weight: 700; color: #0f766e;">
                </td>
                <td><span class="badge ${srv.is_active ? 'confirmed' : 'rejected'}">${srv.is_active ? 'Active' : 'Inactive'}</span></td>
                <td>${deleteActionHtml}</td>
            `;
        } else {
            tr.innerHTML = `
                <td><span class="badge confirmed">${srv.category || 'General'}</span></td>
                <td><strong>${srv.name}</strong><br><small style="color: var(--text-muted);">${srv.description || ''}</small></td>
                <td>${srv.duration_minutes || 30} mins</td>
                <td><strong style="font-size: 1rem; color: #0f766e;">₹${Number(srv.price).toFixed(2)}</strong></td>
                <td><span class="badge ${srv.is_active ? 'confirmed' : 'rejected'}">${srv.is_active ? 'Active' : 'Inactive'}</span></td>
                <td>${deleteActionHtml}</td>
            `;
        }
        tbody.appendChild(tr);
    });
    updateSaveAllServicesBadge();
}

async function deleteAdminService(id) {
    const srv = (liveServices || []).find(s => String(s.id) === String(id));
    if (!srv) return;
    const srvLabel = String(srv.name || '').trim() || 'this service';
    if (!confirm(`Delete "${srvLabel}" (${srv.category || 'Service'})? It will be removed from customer booking.`)) {
        return;
    }

    const statusEl = document.getElementById('services-save-all-status');
    if (statusEl) {
        statusEl.style.color = 'var(--primary)';
        statusEl.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1"></i> Deleting "${escapeHtml(srvLabel)}"...`;
    }

    try {
        const token = await getAdminAuthToken();
        if (!token) throw new Error('Admin session token missing.');

        const res = await fetch('/api/services', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({ action: 'delete', id: srv.id })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
            throw new Error(data.message || data.error || `HTTP ${res.status}`);
        }

        srv.is_active = false;
        pendingServiceEdits.delete(String(id));
        renderServicesTable();
        loadDashboardStats();

        if (statusEl) {
            statusEl.style.color = 'var(--success)';
            statusEl.innerHTML = `<i class="fa-solid fa-check-circle mr-1"></i> Deleted "${escapeHtml(srvLabel)}".`;
            setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 3500);
        }
        if (typeof showAdminToast === 'function') {
            showAdminToast(`🗑️ Deleted "${srvLabel}"`, 'success', 3500);
        }
    } catch (err) {
        if (statusEl) {
            statusEl.style.color = 'var(--danger)';
            statusEl.textContent = `Delete failed: ${err.message}`;
        }
        alert('Could not delete service: ' + err.message);
    }
}

async function saveAllServicesChanges() {
    const statusEl = document.getElementById('services-save-all-status');
    document.querySelectorAll('#services-table-body tr').forEach(tr => {
        const id = tr.querySelector('.srv-inline-name')?.getAttribute('data-srv-id');
        if (id) trackInlineServiceEdit(id, tr);
    });

    const updates = Array.from(pendingServiceEdits.values()).filter(u => String(u?.name || '').trim().length > 0);
    if (updates.length === 0) {
        cancelServicesEditMode();
        if (statusEl) {
            statusEl.style.color = 'var(--text-muted)';
            statusEl.textContent = 'No changes were made.';
            setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 3000);
        }
        return;
    }

    if (statusEl) {
        statusEl.style.color = 'var(--primary)';
        statusEl.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1"></i> Saving ${updates.length} service(s)...`;
    }

    try {
        const token = await getAdminAuthToken();
        if (!token) throw new Error('Admin session token missing.');

        const res = await fetch('/api/services', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({ updates })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
            throw new Error(data.message || data.error || `HTTP ${res.status}`);
        }

        updates.forEach(u => {
            const srv = liveServices.find(s => String(s.id) === String(u.id));
            if (srv) {
                srv.name = u.name;
                srv.price = u.price;
                srv.base_price = u.price;
            }
        });
        cancelServicesEditMode();

        if (statusEl) {
            statusEl.style.color = 'var(--success)';
            statusEl.innerHTML = `<i class="fa-solid fa-check-circle mr-1"></i> Saved ${updates.length} service(s) successfully!`;
            setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 4000);
        }
        showAdminToast(`✅ Saved ${updates.length} service name/price update(s)!`, 'success', 4500);
    } catch (err) {
        if (statusEl) {
            statusEl.style.color = 'var(--danger)';
            statusEl.textContent = `Save failed: ${err.message}`;
        }
        alert('Could not save all service changes: ' + err.message);
    }
}

function openEditServiceModal(id) {
    const srv = liveServices.find(s => s.id === id);
    if (!srv) return;

    document.getElementById('edit-service-id').value = srv.id;
    document.getElementById('edit-service-title').innerText = `Edit: ${srv.name}`;
    const nameInput = document.getElementById('edit-service-name');
    if (nameInput) nameInput.value = srv.name || '';
    document.getElementById('edit-service-price').value = Number(srv.price);

    document.getElementById('edit-service-modal').classList.add('show');
}

function closeEditServiceModal() {
    document.getElementById('edit-service-modal').classList.remove('show');
}

async function saveServicePriceChanges() {
    const id = document.getElementById('edit-service-id').value;
    const nameInput = document.getElementById('edit-service-name');
    const newName = nameInput ? nameInput.value.trim() : '';
    const newPrice = parseFloat(document.getElementById('edit-service-price').value);

    if (nameInput && !newName) {
        alert('Please enter a service name.');
        return;
    }
    if (isNaN(newPrice) || newPrice < 0) {
        alert('Please enter a valid price.');
        return;
    }

    try {
        const token = await getAdminAuthToken();
        if (!token) throw new Error('Admin session token missing.');

        const payload = { id, price: newPrice };
        if (newName) payload.name = newName;

        const res = await fetch('/api/services', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
            throw new Error(data.message || data.error || `HTTP ${res.status}`);
        }

        const srv = liveServices.find(s => s.id === id);
        if (srv) {
            if (newName) srv.name = newName;
            srv.price = newPrice;
            srv.base_price = newPrice;
        }

        closeEditServiceModal();
        renderServicesTable();
        showAdminToast('✅ Service updated! Booking screens will now reflect the updated name & fee.', 'success', 4500);
    } catch (err) {
        alert('Could not update service: ' + err.message);
    }
}

// ==============================================================================
// 5. CUSTOMER SHOP ORDERS
// ==============================================================================
let ordersPageOffset = 0;
const ADMIN_PAGE_LIMIT = 50;

async function getAdminAuthToken() {
    const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) ||
        (typeof getSupabase === 'function' ? getSupabase() : null) ||
        (typeof supabaseClient !== 'undefined' ? supabaseClient : null);
    if (!sb?.auth) throw new Error('Supabase client is not initialized.');
    const { data } = await sb.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) throw new Error('Admin session expired. Please log in again.');
    return token;
}

async function loadOrders(offset = ordersPageOffset) {
    const tbody = document.getElementById('orders-table-body');
    if (typeof supabaseClient === 'undefined') return;
    ordersPageOffset = Math.max(0, offset);

    try {
        const token = await getAdminAuthToken();
        const res = await fetch(`/api/orders?limit=${ADMIN_PAGE_LIMIT}&offset=${ordersPageOffset}`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store'
        });
        const result = await res.json().catch(() => ({}));
        if (!res.ok || !result.ok) throw new Error(result.message || result.error || `HTTP ${res.status}`);

        liveOrders = result.orders || [];
        renderOrdersTable(result.hasMore, result.totalCount);
        loadDashboardStats();
    } catch (err) {
        console.error('Error fetching orders:', err);
        tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; color: var(--danger);">Failed to load orders: ${escapeHtml(err.message)}</td></tr>`;
    }
}

function renderOrdersTable(hasMore = false, totalCount = null) {
    const tbody = document.getElementById('orders-table-body');
    tbody.innerHTML = '';

    if (liveOrders.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; color: var(--text-muted); padding: 24px;">No customer orders placed yet.</td></tr>`;
        return;
    }

    liveOrders.forEach(o => {
        let itemsDesc = 'Items';
        if (Array.isArray(o.items)) {
            itemsDesc = o.items.map(i => `${i.name || 'Item'} (x${i.qty || 1})`).join(', ');
        }

        let badgeClass = 'pending';
        if (o.order_status === 'Delivered') badgeClass = 'confirmed';
        if (o.order_status === 'Dispatched') badgeClass = 'postponed';

        const safeOrderRef = escapeHtml(o.order_ref || 'ORD-' + o.id.slice(0, 6));
        const safeCustomerName = escapeHtml(o.customer_name || 'Customer');
        const safePhone = escapeHtml(maskPhoneNumber(o.phone));
        const rawAddr = String(o.delivery_address || o.city || 'Tirupati');
        const maskedAddr = (rawAddr.startsWith('In-Store') || rawAddr.startsWith('[Address masked') || rawAddr === 'Not Specified')
            ? rawAddr
            : `[Address masked — click Reveal] (${o.city || 'Tirupati'}${o.pincode ? ' ' + o.pincode : ''})`;
        const safeAddress = escapeHtml(maskedAddr);
        const safeItemsDesc = escapeHtml(itemsDesc);
        const safeTotal = Number(o.total_amount || 0).toFixed(2);
        const safePayment = escapeHtml(o.payment_status || 'Pending');
        const safeStatus = escapeHtml(o.order_status || 'Processing');
        const safeId = escapeHtml(o.id);

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><code>${safeOrderRef}</code></td>
            <td><strong>${safeCustomerName}</strong></td>
            <td><span data-pii-phone>${safePhone}</span></td>
            <td><span data-pii-address>${safeAddress}</span>${o.delivery_distance_km ? `<br><small style="color:var(--primary-dark); font-weight:700;"><i class="fa-solid fa-location-dot"></i> ${o.delivery_distance_km} km (Del: ₹${o.delivery_fee || 0})</small>` : ''}</td>
            <td><small>${safeItemsDesc}</small></td>
            <td><strong>₹${safeTotal}</strong>${o.delivery_fee ? `<br><small style="color:var(--text-muted); font-size:0.7rem;">Items: ₹${Number(o.items_subtotal || (o.total_amount - o.delivery_fee)).toFixed(0)} + Del: ₹${Number(o.delivery_fee).toFixed(0)}</small>` : ''}</td>
            <td><span class="badge ${o.payment_status === 'Paid' ? 'confirmed' : 'pending'}">${safePayment}</span></td>
            <td><span class="badge ${badgeClass}">${safeStatus}</span></td>
            <td>
                <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">
                    <select data-order-id="${safeId}" class="order-status-select" style="font-size: 0.8rem; padding: 4px 6px; border-radius: 6px; border: 1px solid var(--border);">
                        <option value="">Change Status...</option>
                        <option value="Processing">Processing</option>
                        <option value="Confirmed">Confirmed</option>
                        <option value="Dispatched">Dispatched</option>
                        <option value="Delivered">Delivered</option>
                        <option value="Cancelled">Cancelled</option>
                    </select>
                    <button type="button" class="btn-secondary" data-reveal-type="order" data-reveal-id="${safeId}" title="Reveal Contact &amp; Address (Audited)" style="font-size:0.7rem;padding:4px 7px;">Reveal</button>
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    });

    // Orders Pagination Bar
    const table = tbody.closest('table');
    if (table && table.parentElement) {
        let pager = document.getElementById('orders-pagination-bar');
        if (!pager) {
            pager = document.createElement('div');
            pager.id = 'orders-pagination-bar';
            pager.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:12px 4px;font-size:0.85rem;';
            table.parentElement.appendChild(pager);
        }
        const start = ordersPageOffset + 1;
        const end = ordersPageOffset + liveOrders.length;
        const totalLabel = Number.isFinite(totalCount) ? ` of ${totalCount}` : '';
        pager.innerHTML = `
            <span style="color:var(--text-muted);">Showing ${start}–${end}${totalLabel}</span>
            <div style="display:flex;gap:8px;">
                <button type="button" id="ordersPrevBtn" class="btn-secondary" ${ordersPageOffset === 0 ? 'disabled' : ''}>Prev</button>
                <button type="button" id="ordersNextBtn" class="btn-secondary" ${!hasMore ? 'disabled' : ''}>Next</button>
            </div>
        `;
        document.getElementById('ordersPrevBtn')?.addEventListener('click', () => loadOrders(Math.max(0, ordersPageOffset - ADMIN_PAGE_LIMIT)));
        document.getElementById('ordersNextBtn')?.addEventListener('click', () => loadOrders(ordersPageOffset + ADMIN_PAGE_LIMIT));
    }
}

async function updateOrderStatus(id, newStatus) {
    if (!newStatus) return;

    try {
        const { data: sessData } = await supabaseClient.auth.getSession();
        const token = sessData?.session?.access_token;
        if (!token) throw new Error('Admin session required.');

        const res = await fetch('/api/orders', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({ id, order_status: newStatus })
        });
        const result = await res.json().catch(() => ({}));
        if (!res.ok || !result.ok) throw new Error(result.message || result.error || `HTTP ${res.status}`);

        const order = liveOrders.find(o => o.id === id);
        if (order) order.order_status = newStatus;

        renderOrdersTable();
        alert(`Order status updated to "${newStatus}"!`);
    } catch (err) {
        alert('Could not update order status: ' + err.message);
    }
}

// ==============================================================================
// 6. GROOMING SLOTS & SCHEDULE BLOCKER CONTROLLER
// Manages daily grooming slots (default: 9am, 11am, 3pm, 5pm), timing adjustments,
// and date/slot blocking for emergencies or unavailable days.
// Guaranteed permanent persistence across page reloads.
// ==============================================================================

const DEFAULT_GROOMING_SLOTS = [
    { slot_time: '09:00', slot_label: '09:00 AM', is_active: true, sort_order: 1 },
    { slot_time: '11:00', slot_label: '11:00 AM', is_active: true, sort_order: 2 },
    { slot_time: '15:00', slot_label: '03:00 PM', is_active: true, sort_order: 3 },
    { slot_time: '17:00', slot_label: '05:00 PM', is_active: true, sort_order: 4 }
];

let activeGroomingSlots = [];
let activeSlotBlocks = [];

async function loadSlotManagementData() {
    const todayStr = new Date().toISOString().split('T')[0];
    const blockDateInput = document.getElementById('block-date-input');
    const inspectorDateInput = document.getElementById('inspector-date-input');

    if (blockDateInput) {
        blockDateInput.min = todayStr;
        if (!blockDateInput.value) blockDateInput.value = todayStr;
    }
    if (inspectorDateInput && !inspectorDateInput.value) {
        inspectorDateInput.value = todayStr;
    }

    const vaccInspectorDateInput = document.getElementById('vacc-inspector-date-input');
    if (vaccInspectorDateInput && !vaccInspectorDateInput.value) {
        vaccInspectorDateInput.value = todayStr;
    }

    // 1. Load active slots (reads localStorage first, ensuring customized slots are never lost on reload)
    await loadGroomingSlotsConfig();
    await loadVaccinationSlotsConfig();

    // 2. Load active schedule blocks
    await loadSlotBlocks();

    // 3. Render Inspectors for selected dates
    const dateToInspect = inspectorDateInput ? inspectorDateInput.value : todayStr;
    if (dateToInspect) {
        await renderDaySlotInspector(dateToInspect);
    }
    const vaccDateToInspect = vaccInspectorDateInput ? vaccInspectorDateInput.value : todayStr;
    if (vaccDateToInspect) {
        await renderVaccinationSlotInspector(vaccDateToInspect);
    }
}

async function loadGroomingSlotsConfig() {
    let slots = null;

    // 1. Fetch live slots from /api/slots first so admin edits & updates always reflect on reload
    try {
        const res = await fetch('/api/slots', { cache: 'no-store' });
        const payload = await res.json().catch(() => ({}));
        if (res.ok && payload.ok && Array.isArray(payload.slots) && payload.slots.length > 0) {
            slots = payload.slots;
            localStorage.setItem('alphatails_grooming_slots', JSON.stringify(slots));
        }
    } catch (err) {
        console.warn('Grooming slots API fetch warning:', err);
    }

    // 2. Fallback to direct Supabase query if API unavailable
    if (!slots && typeof supabaseClient !== 'undefined') {
        try {
            const { data, error } = await supabaseClient
                .from('grooming_slots')
                .select('*')
                .order('sort_order', { ascending: true });

            if (!error && data && data.length > 0) {
                slots = data;
                localStorage.setItem('alphatails_grooming_slots', JSON.stringify(slots));
            }
        } catch (err) {
            console.warn('Grooming slots fetch warning:', err);
        }
    }

    // 3. Fallback to LocalStorage when offline
    if (!slots) {
        const saved = localStorage.getItem('alphatails_grooming_slots');
        if (saved) {
            try {
                const parsed = JSON.parse(saved);
                if (Array.isArray(parsed) && parsed.length > 0) slots = parsed;
            } catch (_) {}
        }
    }

    // 4. Fallback to default 4 slots if nothing found
    if (!slots || slots.length === 0) {
        slots = JSON.parse(JSON.stringify(DEFAULT_GROOMING_SLOTS));
        localStorage.setItem('alphatails_grooming_slots', JSON.stringify(slots));
    }

    activeGroomingSlots = slots;
    renderSlotsConfigList();
    populateBlockSlotSelect();
}

function syncSlotsFromDOM() {
    const rows = document.querySelectorAll('#admin-slots-list .slot-config-row');
    if (rows.length === 0) return;

    const updated = [];
    rows.forEach((row, i) => {
        const timeInput = row.querySelector('.slot-time-input');
        const labelInput = row.querySelector('.slot-label-input');
        const activeCheck = row.querySelector('input[type="checkbox"]');
        const time = timeInput ? timeInput.value : '';
        let label = labelInput ? labelInput.value.trim() : '';

        if (!label && time) {
            const [h, m] = time.split(':').map(Number);
            const period = h >= 12 ? 'PM' : 'AM';
            const displayH = h % 12 || 12;
            label = `${String(displayH).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
        }

        if (time) {
            updated.push({
                slot_time: time,
                slot_label: label || time,
                is_active: activeCheck ? activeCheck.checked : true,
                sort_order: i + 1
            });
        }
    });

    if (updated.length > 0) {
        activeGroomingSlots = updated;
        localStorage.setItem('alphatails_grooming_slots', JSON.stringify(activeGroomingSlots));
    }
}

function renderSlotsConfigList() {
    const container = document.getElementById('admin-slots-list');
    if (!container) return;

    container.innerHTML = '';
    activeGroomingSlots.forEach((slot, index) => {
        const row = document.createElement('div');
        row.className = 'slot-config-row';
        row.style.cssText = "display: flex; align-items: center; gap: 8px; background: #f8fafc; padding: 8px 12px; border-radius: 8px; border: 1px solid var(--border);";
        row.innerHTML = `
            <span style="font-size: 0.8rem; font-weight: 700; color: var(--text-muted); width: 20px;">#${index + 1}</span>
            <input type="time" class="slot-time-input" data-slot-index="${index}" value="${slot.slot_time}" style="padding: 6px 10px; border: 1px solid var(--border); border-radius: 6px; font-size: 0.85rem; font-weight: 600;">
            <input type="text" class="slot-label-input" data-slot-index="${index}" value="${slot.slot_label}" placeholder="Label (e.g. 09:00 AM)" style="flex: 1; padding: 6px 10px; border: 1px solid var(--border); border-radius: 6px; font-size: 0.85rem; font-weight: 600;">
            <label style="display: flex; align-items: center; gap: 4px; font-size: 0.8rem; font-weight: 600; cursor: pointer;">
                <input type="checkbox" class="slot-active-checkbox" data-slot-index="${index}" ${slot.is_active !== false ? 'checked' : ''}>
                Active
            </label>
            ${activeGroomingSlots.length > 1 ? `
                <button type="button" data-slot-action="remove" data-slot-index="${index}" style="background: none; border: none; color: var(--danger); cursor: pointer; padding: 4px;" title="Remove this slot">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
            ` : ''}
        `;
        container.appendChild(row);
    });
}

function handleSlotTimeChange(index, newTime) {
    if (!newTime) return;
    const [h, m] = newTime.split(':').map(Number);
    const period = h >= 12 ? 'PM' : 'AM';
    const displayH = h % 12 || 12;
    const label = `${String(displayH).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
    
    const rows = document.querySelectorAll('#admin-slots-list .slot-config-row');
    if (rows[index]) {
        const labelInput = rows[index].querySelector('.slot-label-input');
        if (labelInput) labelInput.value = label;
    }
    handleSlotRowInput();
}

function handleSlotRowInput() {
    syncSlotsFromDOM();
    populateBlockSlotSelect();
    const inspectorDate = document.getElementById('inspector-date-input')?.value;
    if (inspectorDate) renderDaySlotInspector(inspectorDate);
}

function addNewSlotRow() {
    syncSlotsFromDOM();

    // Suggest a time not yet added (e.g. 13:00, 14:00, etc.)
    const existingTimes = activeGroomingSlots.map(s => s.slot_time);
    let nextHour = 13;
    while (existingTimes.includes(`${String(nextHour).padStart(2, '0')}:00`) && nextHour < 22) {
        nextHour++;
    }
    const newTime = `${String(nextHour).padStart(2, '0')}:00`;
    const period = nextHour >= 12 ? 'PM' : 'AM';
    const displayH = nextHour % 12 || 12;
    const newLabel = `${String(displayH).padStart(2, '0')}:00 ${period}`;

    activeGroomingSlots.push({
        slot_time: newTime,
        slot_label: newLabel,
        is_active: true,
        sort_order: activeGroomingSlots.length + 1
    });

    // Save to LocalStorage IMMEDIATELY so it is never lost on refresh
    localStorage.setItem('alphatails_grooming_slots', JSON.stringify(activeGroomingSlots));

    renderSlotsConfigList();
    populateBlockSlotSelect();

    // Re-render live inspector below immediately & auto-persist to server
    const inspectorDate = document.getElementById('inspector-date-input')?.value;
    if (inspectorDate) renderDaySlotInspector(inspectorDate);

    saveGroomingSlotsConfig();
}

function removeSlotRow(index) {
    syncSlotsFromDOM();
    const slotToRemove = activeGroomingSlots[index];
    if (confirm(`Remove slot #${index + 1} (${slotToRemove?.slot_label || ''})?`)) {
        activeGroomingSlots.splice(index, 1);
        localStorage.setItem('alphatails_grooming_slots', JSON.stringify(activeGroomingSlots));
        renderSlotsConfigList();
        populateBlockSlotSelect();

        const inspectorDate = document.getElementById('inspector-date-input')?.value;
        if (inspectorDate) renderDaySlotInspector(inspectorDate);
        saveGroomingSlotsConfig();
    }
}

function resetDefaultSlots() {
    if (confirm('Reset daily grooming slots back to the 4 standard times (9:00 AM, 11:00 AM, 3:00 PM, 5:00 PM)?')) {
        activeGroomingSlots = JSON.parse(JSON.stringify(DEFAULT_GROOMING_SLOTS));
        localStorage.setItem('alphatails_grooming_slots', JSON.stringify(activeGroomingSlots));
        renderSlotsConfigList();
        populateBlockSlotSelect();

        const inspectorDate = document.getElementById('inspector-date-input')?.value;
        if (inspectorDate) renderDaySlotInspector(inspectorDate);
        saveGroomingSlotsConfig();
    }
}

function populateBlockSlotSelect() {
    const select = document.getElementById('block-slot-select');
    if (!select) return;

    const previousVal = select.value;
    select.innerHTML = `<option value="ALL">Entire Day (All Slots Blocked)</option>`;
    activeGroomingSlots.forEach(slot => {
        const opt = document.createElement('option');
        opt.value = slot.slot_time;
        opt.textContent = `${slot.slot_label} Slot`;
        select.appendChild(opt);
    });

    if (previousVal && Array.from(select.options).some(o => o.value === previousVal)) {
        select.value = previousVal;
    }
}

async function saveGroomingSlotsConfig() {
    syncSlotsFromDOM();

    const statusEl = document.getElementById('slot-config-status');
    if (statusEl) {
        statusEl.style.color = 'var(--primary)';
        statusEl.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1"></i> Saving slot timings...`;
    }

    // 1. Save to LocalStorage immediately (always succeeds)
    localStorage.setItem('alphatails_grooming_slots', JSON.stringify(activeGroomingSlots));

    // 2. Save to Supabase (if online and table exists)
    let dbSuccess = true;
    if (typeof supabaseClient !== 'undefined') {
        try {
            const token = await getAdminAuthToken();
            const res = await fetch('/api/slots', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ action: 'upsert_slots', slots: activeGroomingSlots })
            });
            if (!res.ok) dbSuccess = false;
        } catch (err) {
            console.warn('Error saving slot config to server:', err);
            dbSuccess = false;
        }
    }

    if (statusEl) {
        statusEl.style.color = 'var(--success)';
        statusEl.innerHTML = dbSuccess 
            ? `<i class="fa-solid fa-circle-check mr-1"></i> ${activeGroomingSlots.length} daily slots saved successfully to database & local storage!`
            : `<i class="fa-solid fa-circle-check mr-1"></i> ${activeGroomingSlots.length} daily slots saved locally! (Run SQL migration to sync Supabase)`;
        setTimeout(() => { if (statusEl) statusEl.innerHTML = ''; }, 4000);
    }

    populateBlockSlotSelect();
    const inspectorDate = document.getElementById('inspector-date-input')?.value;
    if (inspectorDate) renderDaySlotInspector(inspectorDate);
}

// ==============================================================================
// SCHEDULE BLOCKS & EMERGENCY CLOSURES
// ==============================================================================

async function loadSlotBlocks() {
    let blocks = [];

    try {
        const res = await fetch('/api/slots?allBlocks=1', { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok && Array.isArray(data.blocks)) {
            blocks = data.blocks;
            localStorage.setItem('alphatails_slot_blocks', JSON.stringify(blocks));
            activeSlotBlocks = blocks;
            renderSlotBlocksTable();
            return;
        }
    } catch (err) {
        console.warn('API /api/slots blocks fetch warning:', err);
    }

    const saved = localStorage.getItem('alphatails_slot_blocks');
    if (saved) {
        try { blocks = JSON.parse(saved); } catch (e) {}
    }

    activeSlotBlocks = blocks;
    renderSlotBlocksTable();
}

function renderSlotBlocksTable() {
    const tbody = document.getElementById('slot-blocks-table-body');
    if (!tbody) return;

    if (activeSlotBlocks.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 20px; color: var(--text-muted);">No active schedule blocks. All slots are operating normally.</td></tr>`;
        return;
    }

    tbody.innerHTML = '';
    activeSlotBlocks.forEach(block => {
        const tr = document.createElement('tr');
        const catLabel = block.service_category && block.service_category !== 'ALL' ? escapeHtml(block.service_category) : 'All Services';
        const slotDesc = block.slot_time === 'ALL' 
            ? `<span class="badge" style="background: #fee2e2; color: #b91c1c; font-weight: 700;">Entire Day Blocked</span> <span style="font-size:0.74rem;color:#64748b;font-weight:700;">(${catLabel})</span>` 
            : `<span class="badge" style="background: #fef3c7; color: #92400e; font-weight: 700;">${getSlotLabel(block.slot_time)}</span> <span style="font-size:0.74rem;color:#64748b;font-weight:700;">(${catLabel})</span>`;

        tr.innerHTML = `
            <td><strong>${block.block_date}</strong></td>
            <td>${slotDesc}</td>
            <td style="color: #4b5563; font-size: 0.85rem;"><i class="fa-solid fa-triangle-exclamation mr-1 text-amber-500"></i> ${block.reason || 'Emergency / Unavailable'}</td>
            <td style="font-size: 0.8rem; color: var(--text-muted);">${block.created_at ? new Date(block.created_at).toLocaleDateString() : 'Active'}</td>
            <td>
                <button type="button" data-block-action="unblock" data-block-id="${block.id}" data-block-date="${block.block_date}" data-block-time="${block.slot_time}" class="btn-secondary" style="padding: 4px 10px; font-size: 0.78rem; color: var(--success); border-color: var(--success); font-weight: 600; cursor: pointer;">
                    <i class="fa-solid fa-unlock mr-1"></i> Unblock
                </button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

function getSlotLabel(slotTime) {
    if (slotTime === 'ALL') return 'Entire Day';
    const found = activeGroomingSlots.find(s => s.slot_time === slotTime);
    if (found) return found.slot_label;
    return slotTime;
}

async function handleBlockSlotSubmit(event) {
    event.preventDefault();
    const dateInput = document.getElementById('block-date-input');
    const categorySelect = document.getElementById('block-category-select');
    const slotSelect = document.getElementById('block-slot-select');
    const reasonInput = document.getElementById('block-reason-input');
    const statusEl = document.getElementById('block-form-status');
    const btn = document.getElementById('block-submit-btn');

    const blockDate = dateInput.value;
    const serviceCategory = categorySelect ? categorySelect.value : 'ALL';
    const slotTime = slotSelect.value;
    const reason = reasonInput.value.trim();

    if (!blockDate || !slotTime || !reason) {
        alert('Please fill in all required block fields.');
        return;
    }

    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1"></i> Blocking schedule...`;
    if (statusEl) statusEl.textContent = '';

    const newBlock = {
        id: 'block-' + Date.now(),
        block_date: blockDate,
        service_category: serviceCategory,
        slot_time: slotTime,
        reason: reason,
        created_at: new Date().toISOString()
    };

    // 1. ALWAYS SAVE TO LOCAL STORAGE FIRST so it NEVER fails on refresh!
    activeSlotBlocks.unshift(newBlock);
    localStorage.setItem('alphatails_slot_blocks', JSON.stringify(activeSlotBlocks));

    // 2. Save to Supabase via Admin /api/slots endpoint (bypasses browser RLS limits)
    let savedToServer = false;
    try {
        const token = await getAdminAuthToken();
        if (token) {
            const res = await fetch('/api/slots', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({
                    action: 'block',
                    block_date: blockDate,
                    service_category: serviceCategory,
                    slot_time: slotTime,
                    reason
                })
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.ok && data.block) {
                newBlock.id = data.block.id;
                savedToServer = true;
                localStorage.setItem('alphatails_slot_blocks', JSON.stringify(activeSlotBlocks));
            } else {
                showAdminToast('Failed saving block to server: ' + (data.message || data.error || `HTTP ${res.status}`), 'error', 6000);
            }
        }
    } catch (err) {
        console.warn('Admin /api/slots block exception:', err);
        showAdminToast('Block network error: ' + err.message, 'error', 6000);
    }

    // 3. Immediately update the Active Blocks table below
    renderSlotBlocksTable();

    // 4. Update the Inspector date to the blocked date and re-render live inspector below!
    const inspectorDateInput = document.getElementById('inspector-date-input');
    if (inspectorDateInput) {
        inspectorDateInput.value = blockDate;
    }
    await renderDaySlotInspector(blockDate);

    if (statusEl) {
        statusEl.style.color = 'var(--success)';
        statusEl.innerHTML = `<i class="fa-solid fa-circle-check mr-1"></i> Schedule blocked successfully for ${blockDate}! Updated in inspector below.`;
        setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 4000);
    }

    reasonInput.value = '';
    btn.disabled = false;
    btn.innerHTML = `<i class="fa-solid fa-shield-halved mr-1"></i> Block Selected Schedule`;
}

async function unblockSlot(blockId, blockDate, slotTime) {
    if (!confirm(`Are you sure you want to unblock ${slotTime === 'ALL' ? 'the entire day' : getSlotLabel(slotTime)} on ${blockDate}?`)) {
        return;
    }

    // 1. Remove from local array and localStorage immediately
    activeSlotBlocks = activeSlotBlocks.filter(b => b.id !== blockId && !(b.block_date === blockDate && b.slot_time === slotTime));
    localStorage.setItem('alphatails_slot_blocks', JSON.stringify(activeSlotBlocks));

    // 2. Remove from Supabase via /api/slots
    try {
        const token = await getAdminAuthToken();
        if (token) {
            await fetch('/api/slots', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({
                    action: 'unblock',
                    id: blockId,
                    block_date: blockDate,
                    slot_time: slotTime
                })
            });
        }
    } catch (err) {
        console.warn('Admin /api/slots unblock error:', err);
    }

    renderSlotBlocksTable();

    const inspectorDate = document.getElementById('inspector-date-input')?.value || blockDate;
    await renderDaySlotInspector(inspectorDate);
}

// ==============================================================================
// LIVE DAY SLOT INSPECTOR
// ==============================================================================

function setInspectorDateToday() {
    const today = new Date().toISOString().split('T')[0];
    const input = document.getElementById('inspector-date-input');
    if (input) {
        input.value = today;
        renderDaySlotInspector(today);
    }
}

function setInspectorDateTomorrow() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const tomorrow = d.toISOString().split('T')[0];
    const input = document.getElementById('inspector-date-input');
    if (input) {
        input.value = tomorrow;
        renderDaySlotInspector(tomorrow);
    }
}

async function renderDaySlotInspector(dateStr) {
    const grid = document.getElementById('inspector-slots-grid');
    if (!grid || !dateStr) return;

    grid.innerHTML = `<div style="text-align: center; color: var(--text-muted); padding: 15px; grid-column: 1 / -1;"><i class="fa-solid fa-spinner fa-spin mr-2"></i> Inspecting slots for ${dateStr}...</div>`;

    let dayBookings = [];
    if (typeof supabaseClient !== 'undefined') {
        try {
            const { data: sessData } = await supabaseClient.auth.getSession();
            const token = sessData?.session?.access_token;
            if (token) {
                const res = await fetch(`/api/bookings?date=${encodeURIComponent(dateStr)}`, {
                    headers: { Authorization: `Bearer ${token}` },
                    cache: 'no-store'
                });
                const payload = await res.json().catch(() => ({}));
                if (res.ok && payload.ok && Array.isArray(payload.bookings)) {
                    dayBookings = payload.bookings;
                }
            }
        } catch (e) {
            console.warn('Inspector bookings fetch error:', e);
        }
    }

    // Check backup localStorage bookings
    if (dayBookings.length === 0) {
        const local = JSON.parse(localStorage.getItem('alphatails_bookings') || '[]');
        dayBookings = local.filter(b => b.date === dateStr && b.status !== 'Cancelled');
    }

    // Check blocks & bookings strictly for Grooming
    const dayBlocks = activeSlotBlocks.filter(b => b.block_date === dateStr && (b.service_category === 'ALL' || b.service_category === 'Grooming'));
    const isAllDayBlocked = dayBlocks.find(b => b.slot_time === 'ALL');
    const groomingBookings = dayBookings.filter(b => {
        const cat = String(b.service_category || '').toLowerCase();
        const svc = String(b.service_type || b.service || '').toLowerCase();
        return cat === 'grooming' || (!cat && svc.includes('grooming'));
    });

    grid.innerHTML = '';

    if (isAllDayBlocked) {
        const alertBanner = document.createElement('div');
        alertBanner.style.cssText = "grid-column: 1 / -1; background: #fee2e2; border: 1px solid #f87171; color: #991b1b; padding: 12px 16px; border-radius: 8px; font-size: 0.85rem; font-weight: 700; display: flex; justify-content: space-between; align-items: center;";
        alertBanner.innerHTML = `
            <span><i class="fa-solid fa-triangle-exclamation mr-2"></i> Entire Day Blocked: ${isAllDayBlocked.reason || 'Emergency / Clinic Closed'}</span>
            <button type="button" data-block-action="unblock" data-block-id="${isAllDayBlocked.id}" data-block-date="${dateStr}" data-block-time="ALL" class="btn-secondary" style="font-size: 0.78rem; background: white; padding: 4px 10px; cursor: pointer;">Unblock Day</button>
        `;
        grid.appendChild(alertBanner);
    }

    activeGroomingSlots.forEach(slot => {
        const slotCard = document.createElement('div');
        slotCard.style.cssText = "background: white; border: 1.5px solid var(--border); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; justify-content: space-between; gap: 10px; box-shadow: var(--shadow);";

        const block = dayBlocks.find(b => b.slot_time === slot.slot_time);
        const booking = groomingBookings.find(b => {
            const bTime = (b.appointment_time || b.time || '').trim();
            return bTime === slot.slot_time || bTime === slot.slot_label;
        });

        if (isAllDayBlocked || block) {
            const reason = (block ? block.reason : isAllDayBlocked.reason) || 'Emergency / Closed';
            slotCard.style.borderColor = '#f87171';
            slotCard.style.background = '#fff5f5';
            slotCard.innerHTML = `
                <div>
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                        <span style="font-weight: 800; font-size: 1rem; color: #991b1b;"><i class="fa-solid fa-clock mr-1"></i> ${slot.slot_label}</span>
                        <span class="badge" style="background: #fee2e2; color: #991b1b;">BLOCKED</span>
                    </div>
                    <p style="font-size: 0.8rem; color: #7f1d1d; margin: 4px 0;"><i class="fa-solid fa-ban mr-1"></i> ${reason}</p>
                </div>
                ${block ? `
                    <button type="button" data-block-action="unblock" data-block-id="${block.id}" data-block-date="${dateStr}" data-block-time="${slot.slot_time}" class="btn-secondary" style="padding: 6px 10px; font-size: 0.8rem; color: var(--success); border-color: var(--success); cursor: pointer;">
                        <i class="fa-solid fa-unlock mr-1"></i> Unblock This Slot
                    </button>
                ` : `<span style="font-size: 0.75rem; color: #991b1b; font-style: italic;">Covered by all-day block</span>`}
            `;
        } else if (booking) {
            slotCard.style.borderColor = '#0284c7';
            slotCard.style.background = '#f0f9ff';
            const owner = booking.owner_name || booking.customerName || 'Customer';
            const phone = booking.phone || '';
            const service = booking.service_type || booking.service || 'Grooming';
            slotCard.innerHTML = `
                <div>
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                        <span style="font-weight: 800; font-size: 1rem; color: #0369a1;"><i class="fa-solid fa-clock mr-1"></i> ${slot.slot_label}</span>
                        <span class="badge" style="background: #e0f2fe; color: #0369a1;">BOOKED</span>
                    </div>
                    <p style="font-size: 0.85rem; font-weight: 700; color: #0c4a6e; margin-bottom: 2px;">${owner}</p>
                    <p style="font-size: 0.78rem; color: #0284c7;"><i class="fa-solid fa-phone mr-1"></i> ${phone}</p>
                    <p style="font-size: 0.78rem; color: #64748b; margin-top: 4px;">${service}</p>
                </div>
                <div style="font-size: 0.75rem; color: #0369a1; font-weight: 600; text-align: right;">
                    Ref: ${booking.booking_ref || booking.id || 'N/A'}
                </div>
            `;
        } else {
            slotCard.style.borderColor = '#10b981';
            slotCard.style.background = '#f0fdf4';
            slotCard.innerHTML = `
                <div>
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                        <span style="font-weight: 800; font-size: 1rem; color: #065f46;"><i class="fa-solid fa-clock mr-1"></i> ${slot.slot_label}</span>
                        <span class="badge" style="background: #d1fae5; color: #065f46;">AVAILABLE</span>
                    </div>
                    <p style="font-size: 0.8rem; color: #047857;">Ready for customer bookings</p>
                </div>
                <button type="button" data-block-action="quick-block" data-block-date="${dateStr}" data-block-time="${slot.slot_time}" class="btn-danger" style="padding: 6px 10px; font-size: 0.78rem; font-weight: 600; cursor: pointer;">
                    <i class="fa-solid fa-ban mr-1"></i> Block This Slot
                </button>
            `;
        }

        grid.appendChild(slotCard);
    });
}

// ==============================================================================
// VACCINATION TIME-RANGE SLOTS & LIVE SCHEDULE INSPECTOR
// ==============================================================================
const DEFAULT_VACCINATION_SLOTS = [
    { from_time: '10:00', to_time: '12:00', slot_time: '10:00-12:00', slot_label: '10:00 AM - 12:00 PM', is_active: true, sort_order: 1 },
    { from_time: '16:00', to_time: '18:00', slot_time: '16:00-18:00', slot_label: '04:00 PM - 06:00 PM', is_active: true, sort_order: 2 }
];
let activeVaccinationSlots = JSON.parse(JSON.stringify(DEFAULT_VACCINATION_SLOTS));

function formatVaccTimeRangeLabel(fromTime, toTime) {
    const fmt = (t) => {
        if (!t || !t.includes(':')) return t || '';
        const [h, m] = t.split(':').map(Number);
        const period = h >= 12 ? 'PM' : 'AM';
        const displayH = h % 12 || 12;
        return `${String(displayH).padStart(2, '0')}:${String(m || 0).padStart(2, '0')} ${period}`;
    };
    return fromTime && toTime ? `${fmt(fromTime)} - ${fmt(toTime)}` : (fromTime || toTime || '');
}

async function loadVaccinationSlotsConfig() {
    let slots = null;
    try {
        const res = await fetch('/api/slots', { cache: 'no-store' });
        const payload = await res.json().catch(() => ({}));
        if (res.ok && payload.ok && Array.isArray(payload.vaccinationSlots) && payload.vaccinationSlots.length > 0) {
            slots = payload.vaccinationSlots;
            localStorage.setItem('alphatails_vaccination_slots', JSON.stringify(slots));
        }
        const advInput = document.getElementById('admin-home-visit-advance');
        if (res.ok && payload.ok && payload.homeVisitAdvance !== undefined) {
            const adv = Number(payload.homeVisitAdvance);
            if (advInput && Number.isFinite(adv) && adv >= 0) advInput.value = adv;
            localStorage.setItem('alphatails_home_visit_advance', String(adv));
        }
    } catch (_) {}

    if (!slots) {
        const saved = localStorage.getItem('alphatails_vaccination_slots');
        if (saved) {
            try {
                const parsed = JSON.parse(saved);
                if (Array.isArray(parsed) && parsed.length > 0) slots = parsed;
            } catch (_) {}
        }
    }

    if (!slots || slots.length === 0) {
        slots = JSON.parse(JSON.stringify(DEFAULT_VACCINATION_SLOTS));
        localStorage.setItem('alphatails_vaccination_slots', JSON.stringify(slots));
    }

    activeVaccinationSlots = slots;
    renderVaccinationSlotsConfigList();
}

function syncVaccinationSlotsFromDOM() {
    const rows = document.querySelectorAll('#admin-vacc-slots-list .vacc-slot-config-row');
    if (rows.length === 0) return;

    const updated = [];
    rows.forEach((row, i) => {
        const fromTime = row.querySelector('.vacc-slot-from-input')?.value || '';
        const toTime = row.querySelector('.vacc-slot-to-input')?.value || '';
        const labelInput = row.querySelector('.vacc-slot-label-input');
        const activeCheck = row.querySelector('.vacc-slot-active-checkbox');
        if (fromTime && toTime) {
            const slotTime = `${fromTime}-${toTime}`;
            const customLabel = labelInput ? labelInput.value.trim() : '';
            const slotLabel = customLabel || formatVaccTimeRangeLabel(fromTime, toTime);
            if (labelInput && !customLabel) labelInput.value = slotLabel;
            updated.push({
                from_time: fromTime,
                to_time: toTime,
                slot_time: slotTime,
                slot_label: slotLabel,
                is_active: activeCheck ? activeCheck.checked : true,
                sort_order: i + 1
            });
        }
    });

    if (updated.length > 0) {
        activeVaccinationSlots = updated;
        localStorage.setItem('alphatails_vaccination_slots', JSON.stringify(activeVaccinationSlots));
    }
}

function renderVaccinationSlotsConfigList() {
    const container = document.getElementById('admin-vacc-slots-list');
    if (!container) return;

    container.innerHTML = '';
    activeVaccinationSlots.forEach((slot, index) => {
        const fromVal = slot.from_time || (slot.slot_time || '').split('-')[0] || '10:00';
        const toVal = slot.to_time || (slot.slot_time || '').split('-')[1] || '12:00';
        const label = slot.slot_label || formatVaccTimeRangeLabel(fromVal, toVal);

        const row = document.createElement('div');
        row.className = 'vacc-slot-config-row';
        row.style.cssText = "display: flex; align-items: center; flex-wrap: wrap; gap: 8px; background: #f8fafc; padding: 8px 12px; border-radius: 8px; border: 1px solid var(--border);";
        row.innerHTML = `
            <span style="font-size: 0.8rem; font-weight: 700; color: var(--text-muted); width: 22px;">#${index + 1}</span>
            <input type="time" class="vacc-slot-from-input" data-vacc-slot-index="${index}" value="${fromVal}" style="padding: 6px 8px; border: 1px solid var(--border); border-radius: 6px; font-size: 0.85rem; font-weight: 600;">
            <span style="font-size: 0.78rem; font-weight: 700; color: var(--text-muted);">to</span>
            <input type="time" class="vacc-slot-to-input" data-vacc-slot-index="${index}" value="${toVal}" style="padding: 6px 8px; border: 1px solid var(--border); border-radius: 6px; font-size: 0.85rem; font-weight: 600;">
            <input type="text" class="vacc-slot-label-input" data-vacc-slot-index="${index}" value="${label}" placeholder="Slot Name / Range" style="flex: 1; min-width: 140px; padding: 6px 10px; border: 1px solid var(--border); border-radius: 6px; font-size: 0.85rem; font-weight: 600; color: #0369a1;">
            <label style="display: flex; align-items: center; gap: 4px; font-size: 0.8rem; font-weight: 600; cursor: pointer;">
                <input type="checkbox" class="vacc-slot-active-checkbox" data-vacc-slot-index="${index}" ${slot.is_active !== false ? 'checked' : ''}>
                Active
            </label>
            ${activeVaccinationSlots.length > 1 ? `
                <button type="button" data-vacc-slot-action="remove" data-vacc-slot-index="${index}" style="background: none; border: none; color: var(--danger); cursor: pointer; padding: 4px;" title="Remove this vaccination slot">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
            ` : ''}
        `;
        container.appendChild(row);
    });
}

function handleVaccSlotTimeChange(index) {
    const rows = document.querySelectorAll('#admin-vacc-slots-list .vacc-slot-config-row');
    const row = rows[index];
    if (row) {
        const fromTime = row.querySelector('.vacc-slot-from-input')?.value || '';
        const toTime = row.querySelector('.vacc-slot-to-input')?.value || '';
        const labelInput = row.querySelector('.vacc-slot-label-input');
        if (fromTime && toTime && labelInput) {
            labelInput.value = formatVaccTimeRangeLabel(fromTime, toTime);
        }
    }
    handleVaccSlotRowInput();
}

function handleVaccSlotRowInput() {
    syncVaccinationSlotsFromDOM();
    const vaccInspectorDate = document.getElementById('vacc-inspector-date-input')?.value;
    if (vaccInspectorDate) renderVaccinationSlotInspector(vaccInspectorDate);
}

function addNewVaccSlotRow() {
    syncVaccinationSlotsFromDOM();
    const existingStarts = activeVaccinationSlots.map(s => s.from_time);
    let startHour = 12;
    while (existingStarts.includes(`${String(startHour).padStart(2, '0')}:00`) && startHour < 20) {
        startHour += 2;
    }
    const endHour = Math.min(22, startHour + 2);
    const fromTime = `${String(startHour).padStart(2, '0')}:00`;
    const toTime = `${String(endHour).padStart(2, '0')}:00`;
    const slotLabel = formatVaccTimeRangeLabel(fromTime, toTime);

    activeVaccinationSlots.push({
        from_time: fromTime,
        to_time: toTime,
        slot_time: `${fromTime}-${toTime}`,
        slot_label: slotLabel,
        is_active: true,
        sort_order: activeVaccinationSlots.length + 1
    });

    localStorage.setItem('alphatails_vaccination_slots', JSON.stringify(activeVaccinationSlots));
    renderVaccinationSlotsConfigList();

    const vaccInspectorDate = document.getElementById('vacc-inspector-date-input')?.value;
    if (vaccInspectorDate) renderVaccinationSlotInspector(vaccInspectorDate);
    saveVaccinationSlotsConfig();
}

function removeVaccSlotRow(index) {
    syncVaccinationSlotsFromDOM();
    const slotToRemove = activeVaccinationSlots[index];
    if (confirm(`Remove vaccination slot #${index + 1} (${slotToRemove?.slot_label || ''})?`)) {
        activeVaccinationSlots.splice(index, 1);
        localStorage.setItem('alphatails_vaccination_slots', JSON.stringify(activeVaccinationSlots));
        renderVaccinationSlotsConfigList();
        const vaccInspectorDate = document.getElementById('vacc-inspector-date-input')?.value;
        if (vaccInspectorDate) renderVaccinationSlotInspector(vaccInspectorDate);
        saveVaccinationSlotsConfig();
    }
}

function resetDefaultVaccSlots() {
    if (confirm('Reset vaccination slots back to default ranges (10:00 AM - 12:00 PM, 04:00 PM - 06:00 PM)?')) {
        activeVaccinationSlots = JSON.parse(JSON.stringify(DEFAULT_VACCINATION_SLOTS));
        localStorage.setItem('alphatails_vaccination_slots', JSON.stringify(activeVaccinationSlots));
        renderVaccinationSlotsConfigList();
        const vaccInspectorDate = document.getElementById('vacc-inspector-date-input')?.value;
        if (vaccInspectorDate) renderVaccinationSlotInspector(vaccInspectorDate);
        saveVaccinationSlotsConfig();
    }
}

async function saveVaccinationSlotsConfig() {
    syncVaccinationSlotsFromDOM();
    const statusEl = document.getElementById('vacc-slot-config-status');
    if (statusEl) {
        statusEl.style.color = '#0284c7';
        statusEl.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1"></i> Saving vaccination slots...`;
    }

    localStorage.setItem('alphatails_vaccination_slots', JSON.stringify(activeVaccinationSlots));
    const advInput = document.getElementById('admin-home-visit-advance');
    const homeVisitAdvance = advInput ? Math.max(0, Number(advInput.value) || 0) : 100;
    localStorage.setItem('alphatails_home_visit_advance', String(homeVisitAdvance));

    let dbSuccess = true;
    if (typeof supabaseClient !== 'undefined') {
        try {
            const token = await getAdminAuthToken();
            const res = await fetch('/api/slots', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({
                    action: 'upsert_vaccination_slots',
                    slots: activeVaccinationSlots,
                    homeVisitAdvance
                })
            });
            if (!res.ok) dbSuccess = false;
        } catch (err) {
            console.warn('Error saving vaccination slot config:', err);
            dbSuccess = false;
        }
    }

    if (statusEl) {
        if (dbSuccess) {
            statusEl.style.color = 'var(--success)';
            statusEl.innerHTML = `<i class="fa-solid fa-check-circle mr-1"></i> Vaccination slots saved & live!`;
        } else {
            statusEl.style.color = 'var(--warning)';
            statusEl.innerHTML = `<i class="fa-solid fa-triangle-exclamation mr-1"></i> Saved locally (Server sync failed).`;
        }
        setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 4000);
    }
}

async function saveAllSlotsConfig() {
    const statusEl = document.getElementById('save-all-slots-status');
    if (statusEl) {
        statusEl.style.color = 'var(--primary)';
        statusEl.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1"></i> Saving all slots...`;
    }
    await Promise.all([
        saveGroomingSlotsConfig(),
        saveVaccinationSlotsConfig()
    ]);
    const inspectorDate = document.getElementById('inspector-date-input')?.value;
    if (inspectorDate) renderDaySlotInspector(inspectorDate);
    const vaccDate = document.getElementById('vacc-inspector-date-input')?.value;
    if (vaccDate) renderVaccinationSlotInspector(vaccDate);

    if (statusEl) {
        statusEl.style.color = 'var(--success)';
        statusEl.innerHTML = `<i class="fa-solid fa-check-circle mr-1"></i> All Grooming & Vaccination slots saved!`;
        setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 4000);
    }
    showAdminToast('✅ All Grooming & Vaccination slots saved & synced!', 'success', 4000);
}

function setVaccInspectorDateToday() {
    const today = new Date().toISOString().split('T')[0];
    const input = document.getElementById('vacc-inspector-date-input');
    if (input) {
        input.value = today;
        renderVaccinationSlotInspector(today);
    }
}

function setVaccInspectorDateTomorrow() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const tomorrow = d.toISOString().split('T')[0];
    const input = document.getElementById('vacc-inspector-date-input');
    if (input) {
        input.value = tomorrow;
        renderVaccinationSlotInspector(tomorrow);
    }
}

async function renderVaccinationSlotInspector(dateStr) {
    const grid = document.getElementById('vacc-inspector-slots-grid');
    if (!grid || !dateStr) return;

    grid.innerHTML = `<div style="text-align: center; color: var(--text-muted); padding: 15px; grid-column: 1 / -1;"><i class="fa-solid fa-spinner fa-spin mr-2"></i> Inspecting vaccination slots for ${dateStr}...</div>`;

    let dayBookings = [];
    if (typeof supabaseClient !== 'undefined') {
        try {
            const { data: sessData } = await supabaseClient.auth.getSession();
            const token = sessData?.session?.access_token;
            if (token) {
                const res = await fetch(`/api/bookings?date=${encodeURIComponent(dateStr)}`, {
                    headers: { Authorization: `Bearer ${token}` },
                    cache: 'no-store'
                });
                const payload = await res.json().catch(() => ({}));
                if (res.ok && payload.ok && Array.isArray(payload.bookings)) {
                    dayBookings = payload.bookings;
                }
            }
        } catch (e) {
            console.warn('Vaccination inspector fetch error:', e);
        }
    }

    if (dayBookings.length === 0) {
        const local = JSON.parse(localStorage.getItem('alphatails_bookings') || '[]');
        dayBookings = local.filter(b => b.date === dateStr && b.status !== 'Cancelled');
    }

    const vaccBookings = dayBookings.filter(b => {
        const cat = String(b.service_category || '').toLowerCase();
        const svc = String(b.service_type || b.service || '').toLowerCase();
        return cat === 'vaccination' || svc.includes('vaccination');
    });

    const dayBlocks = activeSlotBlocks.filter(b => b.block_date === dateStr && (b.service_category === 'ALL' || b.service_category === 'Vaccination'));
    const isAllDayBlocked = dayBlocks.find(b => b.slot_time === 'ALL');

    grid.innerHTML = '';

    if (isAllDayBlocked) {
        const alertBanner = document.createElement('div');
        alertBanner.style.cssText = "grid-column: 1 / -1; background: #fee2e2; border: 1px solid #f87171; color: #991b1b; padding: 12px 16px; border-radius: 8px; font-size: 0.85rem; font-weight: 700; display: flex; justify-content: space-between; align-items: center;";
        alertBanner.innerHTML = `
            <span><i class="fa-solid fa-triangle-exclamation mr-2"></i> Vaccination Blocked: ${isAllDayBlocked.reason || 'Emergency / Clinic Closed'}</span>
            <button type="button" data-block-action="unblock" data-block-id="${isAllDayBlocked.id}" data-block-date="${dateStr}" data-block-time="ALL" class="btn-secondary" style="font-size: 0.78rem; background: white; padding: 4px 10px; cursor: pointer;">Unblock Day</button>
        `;
        grid.appendChild(alertBanner);
    }

    activeVaccinationSlots.forEach(slot => {
        const slotCard = document.createElement('div');
        slotCard.style.cssText = "background: white; border: 1.5px solid var(--border); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; justify-content: space-between; gap: 10px; box-shadow: var(--shadow);";

        const block = dayBlocks.find(b => b.slot_time === slot.slot_time);
        const matchingBookings = vaccBookings.filter(b => {
            const bTime = (b.appointment_time || b.time || '').trim();
            return bTime === slot.slot_time || bTime === slot.slot_label;
        });

        if (isAllDayBlocked || block) {
            const reason = (block ? block.reason : isAllDayBlocked.reason) || 'Emergency / Closed';
            slotCard.style.borderColor = '#f87171';
            slotCard.style.background = '#fff5f5';
            slotCard.innerHTML = `
                <div>
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                        <span style="font-weight: 800; font-size: 0.95rem; color: #991b1b;"><i class="fa-solid fa-syringe mr-1"></i> ${slot.slot_label}</span>
                        <span class="badge" style="background: #fee2e2; color: #991b1b;">BLOCKED</span>
                    </div>
                    <p style="font-size: 0.8rem; color: #7f1d1d;">${reason}</p>
                </div>
            `;
        } else if (matchingBookings.length > 0) {
            const first = matchingBookings[0];
            slotCard.style.borderColor = '#0284c7';
            slotCard.style.background = '#f0f9ff';
            slotCard.innerHTML = `
                <div>
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                        <span style="font-weight: 800; font-size: 0.95rem; color: #0369a1;"><i class="fa-solid fa-syringe mr-1"></i> ${slot.slot_label}</span>
                        <span class="badge" style="background: #e0f2fe; color: #0369a1;">BOOKED (${matchingBookings.length})</span>
                    </div>
                    <p style="font-size: 0.85rem; font-weight: 700; color: #0c4a6e; margin-bottom: 2px;">${escapeHtml(first.owner_name || first.customerName || 'Customer')}</p>
                    <p style="font-size: 0.78rem; color: #0284c7;"><i class="fa-solid fa-phone mr-1"></i> ${escapeHtml(maskPhoneNumber(first.phone))}</p>
                    <p style="font-size: 0.78rem; color: #64748b; margin-top: 4px;">${first.service_type || first.service || 'Vaccination'}</p>
                </div>
                <div style="font-size: 0.75rem; color: #0369a1; font-weight: 600; text-align: right;">
                    Ref: ${first.booking_ref || first.id || 'N/A'}
                </div>
            `;
        } else {
            slotCard.style.borderColor = '#10b981';
            slotCard.style.background = '#f0fdf4';
            slotCard.innerHTML = `
                <div>
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                        <span style="font-weight: 800; font-size: 0.95rem; color: #065f46;"><i class="fa-solid fa-syringe mr-1"></i> ${slot.slot_label}</span>
                        <span class="badge" style="background: #d1fae5; color: #065f46;">AVAILABLE</span>
                    </div>
                    <p style="font-size: 0.8rem; color: #047857;">Ready for vaccination bookings</p>
                </div>
            `;
        }

        grid.appendChild(slotCard);
    });
}

async function quickBlockSlot(dateStr, slotTime) {
    const reason = prompt(`Enter reason for blocking the ${getSlotLabel(slotTime)} slot on ${dateStr}:`, 'Emergency / Not Available');
    if (!reason) return;

    const newBlock = {
        id: 'block-' + Date.now(),
        block_date: dateStr,
        slot_time: slotTime,
        reason: reason,
        created_at: new Date().toISOString()
    };

    activeSlotBlocks.unshift(newBlock);
    localStorage.setItem('alphatails_slot_blocks', JSON.stringify(activeSlotBlocks));

    if (typeof supabaseClient !== 'undefined') {
        try {
            const token = await getAdminAuthToken();
            const res = await fetch('/api/slots', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ action: 'block', block_date: dateStr, slot_time: slotTime, reason })
            });
            const payload = await res.json().catch(() => ({}));
            if (res.ok && payload.block?.id) newBlock.id = payload.block.id;
        } catch (e) {
            console.warn('Server quick block warning:', e);
        }
    }

    renderSlotBlocksTable();
    await renderDaySlotInspector(dateStr);
}

async function quickBlockSlot(dateStr, slotTime) {
    const reason = prompt(`Enter reason for blocking the ${getSlotLabel(slotTime)} slot on ${dateStr}:`, 'Emergency / Not Available');
    if (!reason) return;

    try {
        const newBlock = {
            id: 'block-' + Date.now(),
            block_date: dateStr,
            slot_time: slotTime,
            reason: reason,
            created_at: new Date().toISOString()
        };

        if (typeof supabaseClient !== 'undefined') {
            const token = await getAdminAuthToken();
            const res = await fetch('/api/slots', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ action: 'block', block_date: dateStr, slot_time: slotTime, reason })
            });
            const payload = await res.json().catch(() => ({}));
            if (res.ok && payload.block?.id) newBlock.id = payload.block.id;
        }

        activeSlotBlocks.unshift(newBlock);
        localStorage.setItem('alphatails_slot_blocks', JSON.stringify(activeSlotBlocks));

        renderSlotBlocksTable();
        renderDaySlotInspector(dateStr);
    } catch (err) {
        alert('Could not block slot: ' + err.message);
    }
}

// ==============================================================================
// 10. DELIVERY & DISTANCE-BASED PRICING SETTINGS
// ==============================================================================
const DEFAULT_DELIVERY_SETTINGS = {
    ratePerKm: 15,          // ₹15 per km
    baseFee: 40,            // ₹40 minimum delivery charge
    freeThreshold: 0,       // 0 = Disabled by default (delivery fee is ALWAYS charged based on KM)
    storeLat: 13.6288,      // AlphaTails Pet Clinic, Tirupati (13.6288° N, 79.4192° E)
    storeLon: 79.4192,
    storeAddress: "Air Bypass Road, Near New Balaji Colony, Tirupati, Andhra Pradesh 517502",
    storeName: "AlphaTails Pet Clinic & Store (Tirupati)",
    maxRadiusKm: 50
};

let activeDeliverySettings = { ...DEFAULT_DELIVERY_SETTINGS };

function parseNonNegativeNum(val, fallback) {
    if (val === '' || val === null || val === undefined) return fallback;
    const n = parseFloat(val);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
}

async function loadDeliverySettings() {
    try {
        const res = await fetch('/api/delivery-config', { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok && data.config) {
            activeDeliverySettings = { ...DEFAULT_DELIVERY_SETTINGS, ...data.config };
            localStorage.setItem('alphatails_delivery_settings', JSON.stringify(activeDeliverySettings));
        } else {
            const saved = localStorage.getItem('alphatails_delivery_settings');
            activeDeliverySettings = saved
                ? { ...DEFAULT_DELIVERY_SETTINGS, ...JSON.parse(saved) }
                : { ...DEFAULT_DELIVERY_SETTINGS };
        }
    } catch (err) {
        console.warn('Error loading delivery settings:', err);
        const saved = localStorage.getItem('alphatails_delivery_settings');
        if (saved) {
            try { activeDeliverySettings = { ...DEFAULT_DELIVERY_SETTINGS, ...JSON.parse(saved) }; } catch (_) {}
        }
    }

    populateDeliverySettingsForm();
    updateDeliverySimulation();
}

function populateDeliverySettingsForm() {
    const s = activeDeliverySettings;
    const rateEl = document.getElementById('cfgRatePerKm');
    const baseEl = document.getElementById('cfgBaseFee');
    const freeEl = document.getElementById('cfgFreeThreshold');
    const storeNameEl = document.getElementById('cfgStoreName');
    const storeAddressEl = document.getElementById('cfgStoreAddress');
    const latEl = document.getElementById('cfgStoreLat');
    const lonEl = document.getElementById('cfgStoreLon');
    const maxRadiusEl = document.getElementById('cfgMaxRadiusKm');

    if (rateEl) rateEl.value = s.ratePerKm;
    if (baseEl) baseEl.value = s.baseFee;
    if (freeEl) freeEl.value = s.freeThreshold ?? 0;
    if (storeNameEl) storeNameEl.value = s.storeName || "AlphaTails Pet Clinic & Store (Tirupati)";
    if (storeAddressEl) storeAddressEl.value = s.storeAddress || "Air Bypass Road, Near New Balaji Colony, Tirupati, Andhra Pradesh 517502";
    if (latEl) latEl.value = s.storeLat;
    if (lonEl) lonEl.value = s.storeLon;
    if (maxRadiusEl) maxRadiusEl.value = s.maxRadiusKm || 50;
}

async function handleDeliverySettingsSubmit(e) {
    e.preventDefault();

    const ratePerKm = parseNonNegativeNum(document.getElementById('cfgRatePerKm')?.value, 15);
    const baseFee = parseNonNegativeNum(document.getElementById('cfgBaseFee')?.value, 40);
    const freeThreshold = parseNonNegativeNum(document.getElementById('cfgFreeThreshold')?.value, 0);
    const storeName = document.getElementById('cfgStoreName')?.value.trim() || "AlphaTails Pet Clinic & Store (Tirupati)";
    const storeAddress = document.getElementById('cfgStoreAddress')?.value.trim() || "Air Bypass Road, Near New Balaji Colony, Tirupati, Andhra Pradesh 517502";
    const storeLat = parseNonNegativeNum(document.getElementById('cfgStoreLat')?.value, 13.6288);
    const storeLon = parseNonNegativeNum(document.getElementById('cfgStoreLon')?.value, 79.4192);
    const maxRadiusKm = parseNonNegativeNum(document.getElementById('cfgMaxRadiusKm')?.value, 50);

    activeDeliverySettings = {
        ratePerKm,
        baseFee,
        freeThreshold,
        storeName,
        storeAddress,
        storeLat,
        storeLon,
        maxRadiusKm,
        updatedAt: new Date().toISOString()
    };

    localStorage.setItem('alphatails_delivery_settings', JSON.stringify(activeDeliverySettings));

    let syncedToServer = false;
    try {
        const token = await getAdminAuthToken();
        if (token) {
            const res = await fetch('/api/delivery-config', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify(activeDeliverySettings)
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.ok) {
                syncedToServer = true;
            } else {
                showAdminToast('Saved locally, but server sync failed: ' + (data.message || data.error || `HTTP ${res.status}`), 'error', 6000);
            }
        }
    } catch (err) {
        console.warn('Delivery config /api/delivery-config sync notice:', err);
    }

    const noticeEl = document.getElementById('deliverySettingsNotice');
    if (noticeEl) {
        noticeEl.innerHTML = `<span style="color: var(--primary-dark);"><i class="fa-solid fa-circle-check"></i> Delivery Pricing Saved${syncedToServer ? ' & Synced Live' : ''}! Rate: ₹${ratePerKm}/km, Min Fee: ₹${baseFee}</span>`;
        setTimeout(() => {
            if (noticeEl) noticeEl.innerHTML = '';
        }, 4000);
    }

    updateDeliverySimulation();
}

function adminUseCurrentLocation() {
    if (!navigator.geolocation) {
        alert("Geolocation is not supported by your browser.");
        return;
    }

    const btn = document.getElementById('adminUseCurrentLocationBtn');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Getting GPS...`;
    }

    navigator.geolocation.getCurrentPosition(
        pos => {
            const lat = Math.round(pos.coords.latitude * 1000000) / 1000000;
            const lon = Math.round(pos.coords.longitude * 1000000) / 1000000;

            const latEl = document.getElementById('cfgStoreLat');
            const lonEl = document.getElementById('cfgStoreLon');
            if (latEl) latEl.value = lat;
            if (lonEl) lonEl.value = lon;

            if (btn) {
                btn.disabled = false;
                btn.innerHTML = `<i class="fa-solid fa-check"></i> Updated to Device GPS (${lat}, ${lon})`;
            }
        },
        err => {
            alert("Could not access device GPS: " + err.message);
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = `<i class="fa-solid fa-location-crosshairs"></i> Detect & Use My Device Current GPS`;
            }
        },
        { enableHighAccuracy: true, timeout: 10000 }
    );
}

function updateDeliverySimulation() {
    const rate = parseNonNegativeNum(document.getElementById('cfgRatePerKm')?.value, activeDeliverySettings.ratePerKm ?? 15);
    const baseFee = parseNonNegativeNum(document.getElementById('cfgBaseFee')?.value, activeDeliverySettings.baseFee ?? 40);
    const freeThreshold = parseNonNegativeNum(document.getElementById('cfgFreeThreshold')?.value, activeDeliverySettings.freeThreshold ?? 0);

    const simKm = parseNonNegativeNum(document.getElementById('simDistance')?.value, 0);
    const simSubtotal = parseNonNegativeNum(document.getElementById('simSubtotal')?.value, 0);

    const feeEl = document.getElementById('simResultFee');
    const statusEl = document.getElementById('simResultStatus');
    const totalEl = document.getElementById('simResultTotal');

    if (!feeEl || !statusEl || !totalEl) return;

    if (freeThreshold > 0 && simSubtotal >= freeThreshold) {
        feeEl.textContent = '₹0';
        statusEl.textContent = `FREE Delivery (Order >= ₹${freeThreshold})`;
        statusEl.style.color = '#15803d';
        totalEl.textContent = `₹${simSubtotal.toLocaleString('en-IN')}`;
    } else {
        const calculated = Math.round(simKm * rate);
        const finalFee = Math.max(baseFee, calculated);
        feeEl.textContent = `₹${finalFee}`;
        if (calculated < baseFee) {
            statusEl.textContent = `Base Minimum Fee Applied (₹${baseFee})`;
            statusEl.style.color = '#d97706';
        } else {
            statusEl.textContent = `${simKm} km × ₹${rate}/km`;
            statusEl.style.color = '#0f766e';
        }
        totalEl.textContent = `₹${(simSubtotal + finalFee).toLocaleString('en-IN')}`;
    }
}

// ==============================================================================
// 11. MULTI-STORE DISPATCH LOCATIONS (UP TO 5 BRANCHES)
// ==============================================================================
const DEFAULT_DISPATCH_LOCATIONS = [
    {
        id: "loc_balaji_colony",
        name: "AlphaTails Main Clinic (Balaji Colony)",
        address: "Air Bypass Road, Near New Balaji Colony, Tirupati, Andhra Pradesh 517502",
        lat: 13.6288,
        lon: 79.4192,
        phone: "+91 98765 43210",
        isActive: true,
        active: true,
        isDefault: true,
        createdAt: "2026-01-01T00:00:00.000Z"
    },
    {
        id: "loc_renigunta_hub",
        name: "AlphaTails Renigunta Hub",
        address: "Station Road, Near Renigunta Junction, Tirupati, Andhra Pradesh 517520",
        lat: 13.6500,
        lon: 79.5160,
        phone: "+91 98765 43211",
        isActive: true,
        active: true,
        isDefault: false,
        createdAt: "2026-01-01T00:00:00.000Z"
    },
    {
        id: "loc_chandragiri_branch",
        name: "AlphaTails Chandragiri Branch",
        address: "Fort Road, Near Chandragiri Town Center, Tirupati, Andhra Pradesh 517101",
        lat: 13.5833,
        lon: 79.3167,
        phone: "+91 98765 43212",
        isActive: true,
        active: true,
        isDefault: false,
        createdAt: "2026-01-01T00:00:00.000Z"
    },
    {
        id: "loc_karakambadi_hub",
        name: "AlphaTails Karakambadi Road Hub",
        address: "Industrial Estate, Karakambadi Road, Tirupati, Andhra Pradesh 517507",
        lat: 13.6620,
        lon: 79.4480,
        phone: "+91 98765 43213",
        isActive: true,
        active: true,
        isDefault: false,
        createdAt: "2026-01-01T00:00:00.000Z"
    },
    {
        id: "loc_tirupati_central",
        name: "AlphaTails Tirupati Central Hub",
        address: "Bhavani Nagar Main Road, Near RTC Central Bus Station, Tirupati, Andhra Pradesh 517501",
        lat: 13.6255,
        lon: 79.4260,
        phone: "+91 98765 43214",
        isActive: true,
        active: true,
        isDefault: false,
        createdAt: "2026-01-01T00:00:00.000Z"
    }
];

let activeDispatchLocations = [];

async function loadDispatchLocations() {
    try {
        const saved = localStorage.getItem('alphatails_dispatch_locations');
        if (saved) {
            try {
                const parsed = JSON.parse(saved);
                if (Array.isArray(parsed) && parsed.length > 0) {
                    activeDispatchLocations = parsed.slice(0, 5);
                }
            } catch (e) {
                console.warn('Failed to parse cached dispatch locations:', e);
            }
        }

        // Try reading from Supabase clinic_settings if available
        if (typeof supabaseClient !== 'undefined') {
            try {
                const { data } = await supabaseClient
                    .from('clinic_settings')
                    .select('*')
                    .eq('setting_key', 'dispatch_locations')
                    .maybeSingle();

                if (data && data.setting_value && Array.isArray(data.setting_value) && data.setting_value.length > 0) {
                    activeDispatchLocations = data.setting_value.slice(0, 5);
                    localStorage.setItem('alphatails_dispatch_locations', JSON.stringify(activeDispatchLocations));
                }
            } catch (e) {
                // Ignore missing table / offline notice
            }
        }

        // If no locations configured yet, seed the 5 default Tirupati area branches
        if (!activeDispatchLocations || activeDispatchLocations.length === 0) {
            activeDispatchLocations = JSON.parse(JSON.stringify(DEFAULT_DISPATCH_LOCATIONS));
            localStorage.setItem('alphatails_dispatch_locations', JSON.stringify(activeDispatchLocations));

            if (typeof supabaseClient !== 'undefined') {
                try {
                    const token = await getAdminAuthToken();
                    await fetch('/api/delivery-config', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                        body: JSON.stringify({ action: 'save_dispatch_locations', locations: activeDispatchLocations })
                    });
                } catch (e) {
                    // Ignore offline notice
                }
            }
        }
    } catch (err) {
        console.warn('Error loading dispatch locations:', err);
        if (!activeDispatchLocations || activeDispatchLocations.length === 0) {
            activeDispatchLocations = JSON.parse(JSON.stringify(DEFAULT_DISPATCH_LOCATIONS));
        }
    }

    renderDispatchLocations();
}

function renderDispatchLocations() {
    const tbody = document.getElementById('dispatch-locations-table-body');
    const badge = document.getElementById('dispatch-count-badge');
    const addBtn = document.getElementById('openAddLocationModalBtn');

    if (badge) {
        const activeCount = activeDispatchLocations.filter(l => l.isActive !== false).length;
        badge.textContent = `${activeCount} / ${activeDispatchLocations.length} Active (${activeDispatchLocations.length}/5 Hubs)`;
        if (activeDispatchLocations.length >= 5) {
            badge.style.background = '#fef3c7';
            badge.style.color = '#92400e';
        } else {
            badge.style.background = '#e0f2fe';
            badge.style.color = '#0369a1';
        }
    }

    if (addBtn) {
        if (activeDispatchLocations.length >= 5) {
            addBtn.disabled = true;
            addBtn.title = 'Maximum 5 dispatch locations reached';
            addBtn.style.opacity = '0.6';
            addBtn.style.cursor = 'not-allowed';
        } else {
            addBtn.disabled = false;
            addBtn.title = 'Add a new dispatch branch';
            addBtn.style.opacity = '1';
            addBtn.style.cursor = 'pointer';
        }
    }

    if (!tbody) return;
    tbody.innerHTML = '';

    if (!activeDispatchLocations || activeDispatchLocations.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="6" style="text-align: center; padding: 28px; color: var(--text-muted);">
                    <i class="fa-solid fa-store-slash" style="font-size: 1.8rem; margin-bottom: 8px; display: block; opacity: 0.4;"></i>
                    No dispatch locations configured.
                    <div style="margin-top: 10px;">
                        <button type="button" class="btn-confirm" id="restoreDefaultLocationsBtn" style="padding: 6px 14px; font-size: 0.8rem;">
                            <i class="fa-solid fa-rotate-left"></i> Restore 5 Default Tirupati Hubs
                        </button>
                    </div>
                </td>
            </tr>
        `;
        const restoreBtn = document.getElementById('restoreDefaultLocationsBtn');
        if (restoreBtn) {
            restoreBtn.addEventListener('click', async () => {
                activeDispatchLocations = JSON.parse(JSON.stringify(DEFAULT_DISPATCH_LOCATIONS));
                await saveDispatchLocationsToStorageAndCloud();
                showDispatchNotice('Restored 5 default Tirupati area dispatch branches!', true);
            });
        }
        return;
    }

    activeDispatchLocations.forEach(loc => {
        const safeId = escapeHtml(loc.id);
        const safeName = escapeHtml(loc.name);
        const safeAddress = escapeHtml(loc.address);
        const safePhone = escapeHtml(loc.phone || 'N/A');
        const isActive = loc.isActive !== false;
        const lat = Number(loc.lat || 0).toFixed(4);
        const lon = Number(loc.lon || 0).toFixed(4);

        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid var(--border)';
        tr.innerHTML = `
            <td style="padding: 12px 14px;">
                <button type="button" data-loc-action="toggle-active" data-loc-id="${safeId}" class="badge ${isActive ? 'confirmed' : 'rejected'}" style="cursor: pointer; border: none; font-size: 0.75rem; padding: 4px 9px;" title="Click to toggle Active / Inactive">
                    ${isActive ? '<i class="fa-solid fa-circle-check"></i> Active' : '<i class="fa-solid fa-circle-xmark"></i> Inactive'}
                </button>
            </td>
            <td style="padding: 12px 14px;">
                <strong>${safeName}</strong>
                ${loc.isDefault ? '<span style="font-size: 0.68rem; background: #fef3c7; color: #92400e; padding: 2px 6px; border-radius: 4px; margin-left: 6px; font-weight: 700;">MAIN</span>' : ''}
            </td>
            <td style="padding: 12px 14px;">
                <span style="font-size: 0.82rem; color: #475569; display: block; max-width: 260px; line-height: 1.35;">${safeAddress}</span>
            </td>
            <td style="padding: 12px 14px;">
                <span style="font-size: 0.82rem; font-weight: 600; color: var(--navy); white-space: nowrap;">
                    <i class="fa-solid fa-phone" style="font-size: 0.72rem; color: var(--text-muted); margin-right: 4px;"></i>${safePhone}
                </span>
            </td>
            <td style="padding: 12px 14px;">
                <code style="font-size: 0.78rem; background: #f1f5f9; padding: 3px 6px; border-radius: 4px; color: var(--navy); white-space: nowrap;">${lat}, ${lon}</code>
            </td>
            <td style="padding: 12px 14px; text-align: right; white-space: nowrap;">
                <button type="button" class="btn-confirm" data-loc-action="detect-gps" data-loc-id="${safeId}" title="Detect device GPS on-site" style="padding: 5px 9px; font-size: 0.75rem; background: #e0f2fe; color: #0369a1; border: 1px solid #bae6fd;">
                    <i class="fa-solid fa-location-crosshairs"></i> GPS
                </button>
                <button type="button" class="btn-confirm" data-loc-action="edit" data-loc-id="${safeId}" title="Edit branch details" style="padding: 5px 9px; font-size: 0.75rem; margin-left: 4px;">
                    <i class="fa-solid fa-pen-to-square"></i> Edit
                </button>
                <button type="button" class="btn-reject" data-loc-action="delete" data-loc-id="${safeId}" data-loc-name="${safeName}" title="Delete branch" style="padding: 5px 9px; font-size: 0.75rem; margin-left: 4px;">
                    <i class="fa-solid fa-trash"></i>
                </button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

async function saveDispatchLocationsToStorageAndCloud() {
    if (activeDispatchLocations.length > 5) {
        activeDispatchLocations = activeDispatchLocations.slice(0, 5);
    }

    localStorage.setItem('alphatails_dispatch_locations', JSON.stringify(activeDispatchLocations));

    // Also attempt saving via /api/delivery-config
    if (typeof supabaseClient !== 'undefined') {
        try {
            const token = await getAdminAuthToken();
            await fetch('/api/delivery-config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ action: 'save_dispatch_locations', locations: activeDispatchLocations })
            });
        } catch (e) {
            console.warn('Server clinic_settings sync notice for dispatch locations:', e);
        }
    }

    renderDispatchLocations();
}

function showDispatchNotice(msg, isSuccess = true) {
    const noticeEl = document.getElementById('dispatchLocationsNotice');
    if (!noticeEl) return;
    const icon = isSuccess ? 'fa-circle-check' : 'fa-circle-exclamation';
    const color = isSuccess ? 'var(--primary-dark)' : 'var(--danger)';
    noticeEl.innerHTML = `<span style="color: ${color};"><i class="fa-solid ${icon}"></i> ${escapeHtml(msg)}</span>`;
    setTimeout(() => {
        if (noticeEl) noticeEl.innerHTML = '';
    }, 4000);
}

function openAddLocationModal() {
    if (activeDispatchLocations.length >= 5) {
        alert("Maximum limit of 5 dispatch locations reached. Please edit or delete an existing location to add a new one.");
        return;
    }

    const editIdInput = document.getElementById('loc-edit-id');
    const nameInput = document.getElementById('loc-name');
    const addressInput = document.getElementById('loc-address');
    const phoneInput = document.getElementById('loc-phone');
    const latInput = document.getElementById('loc-lat');
    const lonInput = document.getElementById('loc-lon');
    const activeInput = document.getElementById('loc-is-active');
    const noticeEl = document.getElementById('locModalNotice');
    const titleEl = document.getElementById('dispatch-modal-title');

    if (editIdInput) editIdInput.value = '';
    if (nameInput) nameInput.value = '';
    if (addressInput) addressInput.value = '';
    if (phoneInput) phoneInput.value = '';
    if (latInput) latInput.value = '';
    if (lonInput) lonInput.value = '';
    if (activeInput) activeInput.checked = true;
    if (noticeEl) noticeEl.innerHTML = '';
    if (titleEl) {
        titleEl.innerHTML = '<i class="fa-solid fa-plus" style="color: var(--primary);"></i> <span>Add Dispatch Branch</span>';
    }

    const modal = document.getElementById('dispatch-location-modal');
    if (modal) modal.classList.add('show');
}

function openEditLocationModal(id) {
    const loc = activeDispatchLocations.find(l => l.id === id);
    if (!loc) return;

    const editIdInput = document.getElementById('loc-edit-id');
    const nameInput = document.getElementById('loc-name');
    const addressInput = document.getElementById('loc-address');
    const phoneInput = document.getElementById('loc-phone');
    const latInput = document.getElementById('loc-lat');
    const lonInput = document.getElementById('loc-lon');
    const activeInput = document.getElementById('loc-is-active');
    const noticeEl = document.getElementById('locModalNotice');
    const titleEl = document.getElementById('dispatch-modal-title');

    if (editIdInput) editIdInput.value = loc.id;
    if (nameInput) nameInput.value = loc.name;
    if (addressInput) addressInput.value = loc.address;
    if (phoneInput) phoneInput.value = loc.phone || '';
    if (latInput) latInput.value = loc.lat;
    if (lonInput) lonInput.value = loc.lon;
    if (activeInput) activeInput.checked = loc.isActive !== false;
    if (noticeEl) noticeEl.innerHTML = '';
    if (titleEl) {
        titleEl.innerHTML = '<i class="fa-solid fa-pen-to-square" style="color: var(--primary);"></i> <span>Edit Dispatch Branch</span>';
    }

    const modal = document.getElementById('dispatch-location-modal');
    if (modal) modal.classList.add('show');
}

function closeLocationModal() {
    const modal = document.getElementById('dispatch-location-modal');
    if (modal) modal.classList.remove('show');
}

async function handleSaveLocation() {
    const editId = document.getElementById('loc-edit-id')?.value;
    const name = document.getElementById('loc-name')?.value.trim();
    const address = document.getElementById('loc-address')?.value.trim();
    const phone = document.getElementById('loc-phone')?.value.trim();
    const lat = parseFloat(document.getElementById('loc-lat')?.value);
    const lon = parseFloat(document.getElementById('loc-lon')?.value);
    const isActive = document.getElementById('loc-is-active')?.checked ?? true;
    const noticeEl = document.getElementById('locModalNotice');

    if (!name || !address || !phone) {
        if (noticeEl) {
            noticeEl.innerHTML = '<span style="color: var(--danger);">Please fill in Branch Name, Address, and Contact Phone.</span>';
        }
        return;
    }

    if (isNaN(lat) || isNaN(lon)) {
        if (noticeEl) {
            noticeEl.innerHTML = '<span style="color: var(--danger);">Please enter valid GPS coordinates (Latitude & Longitude).</span>';
        }
        return;
    }

    if (!editId && activeDispatchLocations.length >= 5) {
        alert("Maximum limit of 5 dispatch locations reached. Please edit or delete an existing branch.");
        return;
    }

    if (editId) {
        const loc = activeDispatchLocations.find(l => l.id === editId);
        if (loc) {
            loc.name = name;
            loc.address = address;
            loc.phone = phone;
            loc.lat = Math.round(lat * 1000000) / 1000000;
            loc.lon = Math.round(lon * 1000000) / 1000000;
            loc.isActive = isActive;
            loc.active = isActive;
            loc.updatedAt = new Date().toISOString();
        }
    } else {
        const newLoc = {
            id: 'loc_' + Date.now(),
            name,
            address,
            phone,
            lat: Math.round(lat * 1000000) / 1000000,
            lon: Math.round(lon * 1000000) / 1000000,
            isActive,
            active: isActive,
            isDefault: activeDispatchLocations.length === 0,
            createdAt: new Date().toISOString()
        };
        activeDispatchLocations.push(newLoc);
    }

    await saveDispatchLocationsToStorageAndCloud();
    closeLocationModal();
    showDispatchNotice(`Dispatch hub "${name}" saved successfully!`, true);
}

function handleDispatchTableClick(e) {
    const btn = e.target.closest('[data-loc-action]');
    if (!btn) return;

    const action = btn.dataset.locAction;
    const id = btn.dataset.locId;
    if (!id) return;

    if (action === 'toggle-active') {
        handleToggleLocationActive(id);
    } else if (action === 'detect-gps') {
        handleDetectLocationGps(id);
    } else if (action === 'edit') {
        openEditLocationModal(id);
    } else if (action === 'delete') {
        const name = btn.dataset.locName || 'this branch';
        handleDeleteLocation(id, name);
    }
}

async function handleToggleLocationActive(id) {
    const loc = activeDispatchLocations.find(l => l.id === id);
    if (!loc) return;

    loc.isActive = !loc.isActive;
    loc.active = loc.isActive;
    loc.updatedAt = new Date().toISOString();

    await saveDispatchLocationsToStorageAndCloud();
    showDispatchNotice(`Hub "${loc.name}" is now ${loc.isActive ? 'Active (available for orders)' : 'Inactive'}.`, true);
}

async function handleDeleteLocation(id, name) {
    if (!confirm(`Are you sure you want to remove dispatch hub "${name}"?`)) {
        return;
    }

    activeDispatchLocations = activeDispatchLocations.filter(l => l.id !== id);
    await saveDispatchLocationsToStorageAndCloud();
    showDispatchNotice(`Removed dispatch location "${name}".`, true);
}

async function handleDetectLocationGps(id) {
    const loc = activeDispatchLocations.find(l => l.id === id);
    if (!loc) return;

    if (!navigator.geolocation) {
        alert("Geolocation is not supported by your browser.");
        return;
    }

    const rowBtn = document.querySelector(`button[data-loc-action="detect-gps"][data-loc-id="${id}"]`);
    if (rowBtn) {
        rowBtn.disabled = true;
        rowBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Getting GPS...`;
    }

    navigator.geolocation.getCurrentPosition(
        async pos => {
            const lat = Math.round(pos.coords.latitude * 1000000) / 1000000;
            const lon = Math.round(pos.coords.longitude * 1000000) / 1000000;

            loc.lat = lat;
            loc.lon = lon;
            loc.updatedAt = new Date().toISOString();

            await saveDispatchLocationsToStorageAndCloud();
            showDispatchNotice(`Updated GPS coordinates for "${loc.name}" to (${lat}, ${lon})!`, true);
        },
        err => {
            alert("Could not access device GPS: " + err.message);
            if (rowBtn) {
                rowBtn.disabled = false;
                rowBtn.innerHTML = `<i class="fa-solid fa-location-crosshairs"></i> GPS`;
            }
        },
        { enableHighAccuracy: true, timeout: 10000 }
    );
}

function handleModalDetectGps() {
    if (!navigator.geolocation) {
        alert("Geolocation is not supported by your browser.");
        return;
    }

    const btn = document.getElementById('locModalDetectGpsBtn');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Detecting...`;
    }

    navigator.geolocation.getCurrentPosition(
        pos => {
            const lat = Math.round(pos.coords.latitude * 1000000) / 1000000;
            const lon = Math.round(pos.coords.longitude * 1000000) / 1000000;

            const latInput = document.getElementById('loc-lat');
            const lonInput = document.getElementById('loc-lon');
            if (latInput) latInput.value = lat;
            if (lonInput) lonInput.value = lon;

            if (btn) {
                btn.disabled = false;
                btn.innerHTML = `<i class="fa-solid fa-check"></i> GPS Detected (${lat}, ${lon})`;
                setTimeout(() => {
                    if (btn) btn.innerHTML = `<i class="fa-solid fa-location-crosshairs"></i> Detect GPS on-site`;
                }, 3000);
            }
        },
        err => {
            alert("Could not access device GPS: " + err.message);
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = `<i class="fa-solid fa-location-crosshairs"></i> Detect GPS on-site`;
            }
        },
        { enableHighAccuracy: true, timeout: 10000 }
    );
}

// Global Storefront Accessor Helper
window.getDispatchLocations = function(onlyActive = true) {
    try {
        const saved = localStorage.getItem('alphatails_dispatch_locations');
        const list = saved ? JSON.parse(saved) : (activeDispatchLocations && activeDispatchLocations.length > 0 ? activeDispatchLocations : DEFAULT_DISPATCH_LOCATIONS);
        if (Array.isArray(list) && list.length > 0) {
            return onlyActive ? list.filter(l => l.isActive !== false && l.active !== false) : list;
        }
    } catch (e) {
        console.warn('Error in getDispatchLocations:', e);
    }
    return onlyActive
        ? DEFAULT_DISPATCH_LOCATIONS.filter(l => l.isActive !== false && l.active !== false)
        : DEFAULT_DISPATCH_LOCATIONS;
};

window.getAllDispatchLocations = function() {
    return window.getDispatchLocations(false);
};

// ==============================================================================
// SYSTEM LOGS & ERROR MONITOR (Projected from /api/log -> public.app_logs)
// ==============================================================================
async function loadSystemLogs() {
    const tbody = document.getElementById('system-logs-table-body');
    const filterEl = document.getElementById('logsLevelFilter');
    if (!tbody) return;

    const level = filterEl ? filterEl.value : '';
    tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--text-muted); padding: 20px;"><i class="fa-solid fa-spinner fa-spin mr-1"></i> Loading system logs...</td></tr>`;

    try {
        const token = await getAdminAuthToken();
        if (!token) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--danger); padding: 20px;">Admin session token missing. Please sign in again.</td></tr>`;
            return;
        }

        const query = new URLSearchParams({ limit: '100' });
        if (level) query.set('level', level);

        const res = await fetch(`/api/log?${query.toString()}`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` }
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data.ok) {
            throw new Error(data.message || data.error || `HTTP ${res.status}`);
        }

        const logs = Array.isArray(data.logs) ? data.logs : [];
        if (logs.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--text-muted); padding: 24px;">No logs recorded yet.</td></tr>`;
            return;
        }

        tbody.innerHTML = logs.map((row) => {
            const safeTime = row.created_at
                ? new Date(row.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'short' })
                : '-';
            const lvl = String(row.level || 'info').toLowerCase();
            const badgeStyle = lvl === 'error'
                ? 'background:#fee2e2;color:#b91c1c;'
                : (lvl === 'warn' ? 'background:#fef3c7;color:#b45309;' : 'background:#e0f2fe;color:#0369a1;');
            const sourceRoute = escapeHtml([row.source, row.route || row.page_url].filter(Boolean).join(' • ') || '-');
            const eventName = escapeHtml(row.event || 'EVENT');
            const msg = escapeHtml(row.message || '');
            const metaText = escapeHtml(JSON.stringify(row.meta || {}));

            return `
                <tr style="border-bottom: 1px solid var(--border); font-size: 0.82rem;">
                    <td style="padding: 10px 14px; white-space: nowrap; color: var(--text-muted);">${escapeHtml(safeTime)}</td>
                    <td style="padding: 10px 14px;"><span style="padding: 3px 8px; border-radius: 6px; font-weight: 800; font-size: 0.72rem; text-transform: uppercase; ${badgeStyle}">${escapeHtml(lvl)}</span></td>
                    <td style="padding: 10px 14px; font-family: monospace; font-size: 0.76rem;">${sourceRoute}</td>
                    <td style="padding: 10px 14px;"><strong>${eventName}</strong><br><span style="color: var(--text-dark);">${msg}</span></td>
                    <td style="padding: 10px 14px; font-family: monospace; font-size: 0.72rem; color: var(--text-muted); max-width: 260px; word-break: break-word;">${metaText}</td>
                </tr>
            `;
        }).join('');
    } catch (err) {
        console.error('[SYSTEM_LOGS/LOAD_ERROR]', err);
        tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--danger); padding: 20px;">Could not load logs: ${escapeHtml(err.message)}</td></tr>`;
    }
}

// ==============================================================================
// BULK CSV PRODUCT IMPORT & PER-ROW (+) IMAGE UPLOAD
// ==============================================================================
let csvBulkRows = [];

function downloadCsvTemplate() {
    const headers = 'name,sku,category,pet_type,weight,mfd_date,exp_date,price,mrp,stock,badge,brand,description,image_url\n';
    const sample1 = '"Royal Canin Maxi Adult","DOG-FOOD-101","Dog Food","dog","4 kg","2026-10-01","2028-04-01",2450,2750,25,"Bestseller","Royal Canin","Complete nutrition for large breed adult dogs",""\n';
    const sample2 = '"Whiskas Tuna Adult Cat Treats","CAT-TRT-202","Cat Treats","cat","60 g","2026-11-01","2028-05-01",149,175,60,"New","Whiskas","Crunchy tuna-flavored treats for adult cats",""\n';
    const blob = new Blob([headers + sample1 + sample2], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'alphatails_products_template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function parseCsvLine(line) {
    const result = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') {
                current += '"';
                i++;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (ch === ',' && !inQuotes) {
            result.push(current.trim());
            current = '';
        } else {
            current += ch;
        }
    }
    result.push(current.trim());
    return result;
}

function normalizeCsvDate(val) {
    const raw = String(val || '').trim();
    if (!raw) return '';
    // Already YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    // DD/MM/YYYY or DD-MM-YYYY
    const dmy = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmy) {
        const dd = dmy[1].padStart(2, '0');
        const mm = dmy[2].padStart(2, '0');
        return `${dmy[3]}-${mm}-${dd}`;
    }
    return raw;
}

function handleCsvFileSelect(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
        const text = String(e.target.result || '').replace(/^\uFEFF/, '');
        const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
        if (lines.length < 2) {
            showAdminToast('CSV file must include a header row and at least 1 product row.', 'warning');
            return;
        }

        const headers = parseCsvLine(lines[0]).map(h =>
            h.trim().toLowerCase().replace(/\s+/g, '_')
        );
        csvBulkRows = [];

        for (let i = 1; i < lines.length; i++) {
            const cols = parseCsvLine(lines[i]);
            if (cols.length === 1 && !cols[0]) continue;
            const rowObj = {};
            headers.forEach((h, idx) => {
                rowObj[h] = cols[idx] !== undefined ? cols[idx] : '';
            });
            const pick = (...keys) => {
                for (const k of keys) {
                    if (rowObj[k] !== undefined && String(rowObj[k]).trim() !== '') {
                        return String(rowObj[k]).trim();
                    }
                }
                return '';
            };

            const name = pick('name', 'product_name', 'title');
            if (!name) continue;

            const priceNum = parseFloat(pick('price', 'customer_price_(₹)', 'customer_price_(rs)', 'customer_price').replace(/[^0-9.]/g, '')) || 0;
            const mrpStr = pick('mrp', 'mrp_(₹)', 'mrp_(rs)').replace(/[^0-9.]/g, '');
            const mrpNum = mrpStr ? (parseFloat(mrpStr) || null) : null;
            const stockNum = parseInt(pick('stock', 'stock_quantity', 'quantity').replace(/[^0-9-]/g, ''), 10) || 0;
            const imageUrl = pick('image_url', 'product_image', 'image');

            csvBulkRows.push({
                name,
                sku: pick('sku', 'product_sku') || null,
                category: pick('category') || 'Accessories',
                pet_type: pick('pet_type', 'pet_category') || null,
                weight: pick('weight', 'weight_/_size', 'weight_size', 'size'),
                mfd_date: normalizeCsvDate(pick('mfd_date', 'mfd', 'mfd_date_(manufactured)', 'mfd_date_manufactured')),
                exp_date: normalizeCsvDate(pick('exp_date', 'exp', 'exp_date_(expiry)', 'exp_date_expiry')),
                price: priceNum,
                mrp: mrpNum,
                stock: stockNum,
                badge: pick('badge', 'badge_/_offer_tag', 'badge_offer_tag', 'offer_tag') || null,
                brand: pick('brand', 'brand_name') || null,
                description: pick('description', 'product_description') || null,
                image_url: imageUrl,
                _file: null,
                _previewDataUrl: imageUrl
            });
        }

        if (csvBulkRows.length === 0) {
            showAdminToast('No valid product rows found in CSV.', 'warning');
            return;
        }

        renderCsvBulkPreview();
        const container = document.getElementById('csv-bulk-preview-container');
        if (container) container.style.display = 'block';
        const statusEl = document.getElementById('csv-bulk-status');
        if (statusEl) statusEl.textContent = `${csvBulkRows.length} products parsed from CSV. Click + on any row to attach an image.`;
    };
    reader.readAsText(file);
}

function renderCsvBulkPreview() {
    const tbody = document.getElementById('csv-bulk-preview-body');
    if (!tbody) return;
    tbody.innerHTML = '';

    csvBulkRows.forEach((row, index) => {
        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid var(--border)';
        const thumbSrc = row._previewDataUrl || FALLBACK_PRODUCT_IMAGE_SVG;

        tr.innerHTML = `
            <td style="padding: 10px 12px;">
                <div style="display: flex; align-items: center; gap: 8px;">
                    <img src="${escapeHtml(thumbSrc)}" alt="Preview" style="width: 42px; height: 42px; object-fit: contain; border-radius: 6px; border: 1px solid #e2e8f0; background: #ffffff;">
                    <button type="button" class="csv-add-img-btn" data-csv-index="${index}" title="Upload image for this product" style="width: 30px; height: 30px; border-radius: 8px; border: 1.5px dashed #0f766e; background: #e6f7f5; color: #0f766e; font-weight: 800; font-size: 16px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;">+</button>
                    <input type="file" accept="image/*" class="csv-row-file-input" data-csv-index="${index}" style="display: none;">
                </div>
            </td>
            <td style="padding: 10px 12px; font-weight: 700; font-size: 0.84rem;">${escapeHtml(row.name)}</td>
            <td style="padding: 10px 12px; font-size: 0.8rem;"><code>${escapeHtml(row.sku)}</code></td>
            <td style="padding: 10px 12px; font-size: 0.8rem;">${escapeHtml(row.category)}</td>
            <td style="padding: 10px 12px; font-size: 0.8rem;">${escapeHtml(row.weight || '-')}</td>
            <td style="padding: 10px 12px; font-size: 0.76rem; color: var(--text-muted);">${escapeHtml(row.mfd_date || '-')} / ${escapeHtml(row.exp_date || '-')}</td>
            <td style="padding: 10px 12px; font-size: 0.82rem; font-weight: 700;">₹${row.price} <span style="color:#94a3b8;font-weight:400;text-decoration:line-through;">₹${row.mrp}</span></td>
            <td style="padding: 10px 12px; font-size: 0.82rem;">${row.stock}</td>
        `;

        const addBtn = tr.querySelector('.csv-add-img-btn');
        const fileInput = tr.querySelector('.csv-row-file-input');
        if (addBtn && fileInput) {
            addBtn.addEventListener('click', () => fileInput.click());
            fileInput.addEventListener('change', async (ev) => {
                const picked = ev.target.files && ev.target.files[0];
                if (!picked) return;
                try {
                    const processed = await processImageFile(picked);
                    csvBulkRows[index]._file = picked;
                    csvBulkRows[index]._previewDataUrl = processed.dataUrl;
                    renderCsvBulkPreview();
                } catch (err) {
                    showAdminToast(`Image error on row ${index + 1}: ${err.message}`, 'error');
                }
            });
        }

        tbody.appendChild(tr);
    });
}

async function handleCsvBulkSave() {
    if (!Array.isArray(csvBulkRows) || csvBulkRows.length === 0) {
        showAdminToast('Please upload a CSV file first.', 'warning');
        return;
    }

    const saveBtn = document.getElementById('csv-bulk-save-btn');
    const statusEl = document.getElementById('csv-bulk-status');
    const originalHtml = saveBtn ? saveBtn.innerHTML : '';

    const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) || (typeof getSupabase === 'function' ? getSupabase() : null);
    if (!sb) {
        showAdminToast('Supabase client not initialized. Check /api/config.', 'error');
        return;
    }

    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Uploading & Saving...';
    }

    try {
        const payloads = [];
        for (let i = 0; i < csvBulkRows.length; i++) {
            const row = csvBulkRows[i];
            if (statusEl) statusEl.textContent = `Processing ${i + 1} of ${csvBulkRows.length}: ${row.name}...`;

            let finalUrl = row.image_url || FALLBACK_PRODUCT_IMAGE_SVG;
            if (row._file && row._previewDataUrl) {
                finalUrl = await resolveProductImageUrl(row._file, row._previewDataUrl);
            }

            const slug = row.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '') + '-' + Date.now().toString().slice(-4) + '-' + i;
            payloads.push({
                name: row.name,
                sku: row.sku,
                slug,
                category: row.category,
                pet_category: row.pet_type,
                pet_type: row.pet_type,
                weight: row.weight || null,
                mfd_date: row.mfd_date || null,
                exp_date: row.exp_date || null,
                price: row.price,
                mrp: row.mrp,
                stock: row.stock,
                stock_quantity: row.stock,
                badge: row.badge,
                brand: row.brand,
                image_url: finalUrl,
                description: row.description,
                is_active: true
            });
        }

        if (statusEl) statusEl.textContent = `Saving ${payloads.length} products via /api/products...`;
        const token = await getAdminAuthToken();
        const bulkRes = await fetch('/api/products', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ action: 'bulk_upsert', payloads })
        });
        const bulkData = await bulkRes.json().catch(() => ({}));
        if (!bulkRes.ok || !bulkData.ok) {
            throw new Error(bulkData.message || bulkData.error || 'Bulk insert failed.');
        }
        const data = bulkData.data || [];

        csvBulkRows = [];
        const fileInput = document.getElementById('csv-bulk-file');
        if (fileInput) fileInput.value = '';
        const container = document.getElementById('csv-bulk-preview-container');
        if (container) container.style.display = 'none';
        await loadProducts();
        showAdminToast(`✅ Successfully imported ${(data && data.length) || payloads.length} products!`, 'success');
    } catch (err) {
        console.error('[CSV/BULK_SAVE_ERROR]', err);
        if (statusEl) statusEl.textContent = `Error: ${err.message}`;
        showAdminToast('Bulk import failed: ' + err.message, 'error', 7000);
    } finally {
        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.innerHTML = originalHtml;
        }
    }
}

// ==========================================
// PAYMENT REFUNDS (ADMIN ONLY + CONFIRMATION)
// ==========================================
let pendingRefundPayload = null;

function syncRefundChannelFields() {
    const sourceType = document.getElementById('refund-source-type')?.value || 'shopping';
    const channel = document.getElementById('refund-channel')?.value || 'auto';
    const upiGroup = document.getElementById('refund-upi-group');
    const txnGroup = document.getElementById('refund-txn-group');
    const cfNote = document.getElementById('refund-cashfree-note');
    const upiInput = document.getElementById('refund-upi-id');

    const isCashfreeMode = channel === 'cashfree' || (channel === 'auto' && sourceType === 'shopping');

    if (upiGroup) upiGroup.style.display = isCashfreeMode ? 'none' : 'flex';
    if (txnGroup) txnGroup.style.display = isCashfreeMode ? 'none' : 'flex';
    if (cfNote) cfNote.style.display = isCashfreeMode ? 'block' : 'none';
    if (isCashfreeMode && upiInput) upiInput.value = '';
}

async function handleRefundLookup() {
    const typeEl = document.getElementById('refund-source-type');
    const idEl = document.getElementById('refund-source-id');
    const infoEl = document.getElementById('refund-lookup-info');
    const sourceType = typeEl ? typeEl.value : 'shopping';
    const sourceId = idEl ? idEl.value.trim() : '';

    if (!sourceId) {
        showAdminToast('Enter an Order, Booking, or Consultation ID first.', 'error');
        return;
    }

    try {
        const token = await getAdminAuthToken();
        if (!token) throw new Error('Admin session token missing.');

        if (infoEl) {
            infoEl.style.display = 'block';
            infoEl.style.background = '#e0f2fe';
            infoEl.style.color = '#0369a1';
            infoEl.textContent = 'Looking up record in Supabase...';
        }

        const res = await fetch(`/api/payments/refund?lookup=${encodeURIComponent(sourceId)}&type=${encodeURIComponent(sourceType)}`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.message || data.error || `HTTP ${res.status}`);

        if (!data.found || !data.record) {
            if (infoEl) {
                infoEl.style.background = '#fef3c7';
                infoEl.style.color = '#92400e';
                infoEl.textContent = `No matching ${sourceType} record found for "${sourceId}". You can still fill customer & UPI details manually to initialize a UPI refund.`;
            }
            return;
        }

        const r = data.record;
        const nameEl = document.getElementById('refund-customer-name');
        const phoneEl = document.getElementById('refund-customer-phone');
        const amountEl = document.getElementById('refund-amount');
        const channelEl = document.getElementById('refund-channel');

        if (nameEl && r.customerName) nameEl.value = r.customerName;
        if (phoneEl && r.customerPhone) phoneEl.value = r.customerPhone;
        if (amountEl && r.amount > 0) amountEl.value = r.amount;
        if (channelEl) {
            channelEl.value = (r.sourceType === 'shopping' && String(r.paymentMethod).toUpperCase() === 'ONLINE')
                ? 'cashfree'
                : 'upi';
        }
        syncRefundChannelFields();

        if (infoEl) {
            infoEl.style.background = '#dcfce7';
            infoEl.style.color = '#166534';
            infoEl.textContent = `Found ${r.sourceType.toUpperCase()} (${r.sourceId}) • ${r.customerName} • ₹${r.amount} • Method: ${r.paymentMethod} • Status: ${r.paymentStatus || r.status}`;
        }
    } catch (err) {
        if (infoEl) {
            infoEl.style.display = 'block';
            infoEl.style.background = '#fee2e2';
            infoEl.style.color = '#dc2626';
            infoEl.textContent = `Lookup failed: ${err.message}`;
        }
    }
}

function handleRefundFormSubmit(event) {
    event.preventDefault();

    const sourceType = document.getElementById('refund-source-type')?.value || 'shopping';
    const sourceId = document.getElementById('refund-source-id')?.value.trim() || '';
    const customerName = document.getElementById('refund-customer-name')?.value.trim() || '';
    const customerPhone = document.getElementById('refund-customer-phone')?.value.trim() || '';
    const refundAmount = Number(document.getElementById('refund-amount')?.value || 0);
    const refundChannel = document.getElementById('refund-channel')?.value || 'auto';
    const upiId = document.getElementById('refund-upi-id')?.value.trim() || '';
    const transactionRef = document.getElementById('refund-txn-ref')?.value.trim() || '';
    const reason = document.getElementById('refund-reason')?.value.trim() || '';

    if (!sourceId || !customerName || !Number.isFinite(refundAmount) || refundAmount <= 0 || !reason) {
        showAdminToast('Please fill ID, customer name, valid refund amount, and reason.', 'error');
        return;
    }

    if (refundChannel === 'upi' && !upiId) {
        showAdminToast('Please enter the customer UPI ID for a UPI account refund.', 'error');
        return;
    }

    pendingRefundPayload = {
        sourceType,
        sourceId,
        customerName,
        customerPhone,
        refundAmount,
        refundChannel,
        upiId,
        transactionRef,
        reason
    };

    const summaryEl = document.getElementById('refund-confirm-summary');
    if (summaryEl) {
        summaryEl.innerHTML = `
            <div><strong>Category:</strong> ${escapeHtml(sourceType.toUpperCase())}</div>
            <div><strong>ID / Reference:</strong> <code>${escapeHtml(sourceId)}</code></div>
            <div><strong>Customer:</strong> ${escapeHtml(customerName)} ${customerPhone ? `(${escapeHtml(customerPhone)})` : ''}</div>
            <div><strong>Refund Amount:</strong> <span style="color:#0f766e;font-weight:800;">₹${refundAmount.toLocaleString('en-IN')}</span></div>
            <div><strong>Channel:</strong> ${escapeHtml(refundChannel.toUpperCase())}${upiId ? ` • UPI: <code>${escapeHtml(upiId)}</code>` : ''}</div>
            ${transactionRef ? `<div><strong>Transaction / UTR Ref:</strong> <code>${escapeHtml(transactionRef)}</code></div>` : ''}
            <div><strong>Reason:</strong> ${escapeHtml(reason)}</div>
        `;
    }

    const modal = document.getElementById('refund-confirm-modal');
    if (modal) modal.style.display = 'flex';
}

function closeRefundConfirmModal() {
    const modal = document.getElementById('refund-confirm-modal');
    if (modal) modal.style.display = 'none';
}

async function executeConfirmedRefund() {
    if (!pendingRefundPayload) return;

    const btn = document.getElementById('confirmRefundSubmitBtn');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Initializing...';
    }

    try {
        const token = await getAdminAuthToken();
        if (!token) throw new Error('Admin session token missing.');

        const res = await fetch('/api/payments/refund', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({
                ...pendingRefundPayload,
                confirmed: true
            })
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
            throw new Error(data.message || data.error || `HTTP ${res.status}`);
        }

        closeRefundConfirmModal();
        pendingRefundPayload = null;
        document.getElementById('refund-form')?.reset();
        const infoEl = document.getElementById('refund-lookup-info');
        if (infoEl) infoEl.style.display = 'none';

        showAdminToast(`✅ Refund ${data.refund?.refund_ref || ''} initialized successfully!`, 'success', 5000);
        await loadRefundHistory();
    } catch (err) {
        console.error('[REFUND/INIT_ERROR]', err);
        showAdminToast('Refund failed: ' + err.message, 'error', 6500);
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = origHtml;
        }
    }
}

async function loadRefundHistory() {
    const tbody = document.getElementById('refunds-table-body');
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: var(--text-muted); padding: 20px;"><i class="fa-solid fa-spinner fa-spin mr-1"></i> Loading refund history...</td></tr>`;

    try {
        const token = await getAdminAuthToken();
        if (!token) throw new Error('Admin session token missing.');

        const res = await fetch('/api/payments/refund', {
            headers: { Authorization: `Bearer ${token}` }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.message || data.error || `HTTP ${res.status}`);

        const rows = Array.isArray(data.refunds) ? data.refunds : [];
        if (rows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: var(--text-muted); padding: 24px;">No refunds initialized yet.</td></tr>`;
            return;
        }

        tbody.innerHTML = rows.map((r) => {
            const dt = r.created_at
                ? new Date(r.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'short' })
                : '-';
            const gwInfo = r.gateway === 'cashfree'
                ? `Cashfree (${escapeHtml(r.gateway_refund_id || r.refund_ref)})`
                : `UPI: ${escapeHtml(r.upi_id || '-')}${r.transaction_ref ? `<br><small>UTR: ${escapeHtml(r.transaction_ref)}</small>` : ''}`;
            const statusColor = r.status === 'Completed'
                ? 'background:#dcfce7;color:#166534;'
                : 'background:#e0f2fe;color:#0369a1;';

            return `
                <tr style="border-bottom: 1px solid var(--border); font-size: 0.82rem;">
                    <td style="padding: 10px 12px; white-space: nowrap; color: var(--text-muted);">${escapeHtml(dt)}</td>
                    <td style="padding: 10px 12px; font-family: monospace; font-weight: 700;">${escapeHtml(r.refund_ref)}</td>
                    <td style="padding: 10px 12px;"><strong>${escapeHtml(String(r.source_type || '').toUpperCase())}</strong><br><code>${escapeHtml(r.source_id)}</code></td>
                    <td style="padding: 10px 12px;">${escapeHtml(r.customer_name || '-')}<br><small>${escapeHtml(r.customer_phone || '')}</small></td>
                    <td style="padding: 10px 12px; font-weight: 800; color: #0f766e;">₹${Number(r.refund_amount || 0).toLocaleString('en-IN')}</td>
                    <td style="padding: 10px 12px;">${gwInfo}</td>
                    <td style="padding: 10px 12px;"><span style="padding: 3px 8px; border-radius: 6px; font-weight: 700; font-size: 0.74rem; ${statusColor}">${escapeHtml(r.status || 'Initialized')}</span></td>
                </tr>
            `;
        }).join('');
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: var(--danger); padding: 20px;">Could not load refunds: ${escapeHtml(err.message)}</td></tr>`;
    }
}

function syncCouponFormFields() {
    const typeEl = document.getElementById('cpnDiscountType');
    const condEl = document.getElementById('cpnConditionType');
    const valWrap = document.getElementById('cpnDiscountValWrap');
    const sampleWrap = document.getElementById('cpnFreeSampleWrap');
    const minPriceWrap = document.getElementById('cpnMinPriceWrap');
    const minItemsWrap = document.getElementById('cpnMinItemsWrap');

    const dtype = typeEl ? typeEl.value : 'percent';
    if (valWrap) valWrap.style.display = dtype === 'free_sample' ? 'none' : 'block';
    if (sampleWrap) sampleWrap.style.display = dtype === 'free_sample' ? 'block' : 'none';

    const ctype = condEl ? condEl.value : 'none';
    if (minPriceWrap) minPriceWrap.style.display = (ctype === 'price' || ctype === 'both') ? 'block' : 'none';
    if (minItemsWrap) minItemsWrap.style.display = (ctype === 'items' || ctype === 'both') ? 'block' : 'none';
}

async function getAdminBearerHeaders() {
    const headers = { 'Content-Type': 'application/json' };
    const sb = (typeof getSupabase === 'function' ? getSupabase() : null) || window.supabaseClient;
    if (sb?.auth) {
        const { data } = await sb.auth.getSession().catch(() => ({ data: null }));
        if (data?.session?.access_token) {
            headers['Authorization'] = `Bearer ${data.session.access_token}`;
        }
    }
    return headers;
}

async function parseAdminJsonSafe(res) {
    const raw = await res.text();
    try {
        return JSON.parse(raw);
    } catch (_) {
        throw new Error(`Server returned non-JSON response (HTTP ${res.status})`);
    }
}

async function loadAdminCoupons() {
    const tbody = document.getElementById('coupons-table-body');
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="5" style="padding: 18px; text-align: center; color: var(--text-muted);">Loading coupons...</td></tr>`;
    try {
        const headers = await getAdminBearerHeaders();
        const res = await fetch('/api/coupons?all=1', { headers });
        const data = await parseAdminJsonSafe(res);
        if (!res.ok || !data.ok) throw new Error(data.message || 'Failed to load coupons');
        renderAdminCoupons(data.coupons || []);
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="5" style="padding: 18px; text-align: center; color: var(--danger);">${escapeHtml(err.message)}</td></tr>`;
    }
}

function renderAdminCoupons(coupons) {
    window.__adminCouponsCache = Array.isArray(coupons) ? coupons : [];
    const tbody = document.getElementById('coupons-table-body');
    if (!tbody) return;
    if (!Array.isArray(coupons) || coupons.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" style="padding: 20px; text-align: center; color: var(--text-muted);">No coupon codes created yet.</td></tr>`;
        return;
    }

    tbody.innerHTML = coupons.map((c) => {
        const reward = c.discount_type === 'free_sample'
            ? `🎁 Free Sample: ${escapeHtml(c.free_sample_name || 'Free Sample')}`
            : c.discount_type === 'flat'
                ? `₹${Number(c.discount_value || 0).toLocaleString('en-IN')} OFF`
                : `${Number(c.discount_value || 0)}% OFF`;

        const condParts = [];
        if ((c.condition_type === 'price' || c.condition_type === 'both') && Number(c.min_order_amount) > 0) {
            condParts.push(`Min ₹${Number(c.min_order_amount).toLocaleString('en-IN')}`);
        }
        if ((c.condition_type === 'items' || c.condition_type === 'both') && Number(c.min_item_count) > 0) {
            condParts.push(`Min ${Number(c.min_item_count)} items`);
        }
        const condText = condParts.length > 0 ? condParts.join(' & ') : 'All orders';
        const active = c.is_active !== false;

        return `
            <tr style="border-bottom: 1px solid var(--border);">
                <td style="padding: 10px 6px; font-family: monospace; font-weight: 800; color: var(--navy);">${escapeHtml(c.code)}</td>
                <td style="padding: 10px 6px; font-weight: 700; color: #0f766e;">${reward}</td>
                <td style="padding: 10px 6px; color: var(--text-muted);">${escapeHtml(condText)}</td>
                <td style="padding: 10px 6px;">
                    <span style="padding: 3px 8px; border-radius: 6px; font-size: 0.72rem; font-weight: 800; ${active ? 'background:#dcfce7;color:#166534;' : 'background:#f1f5f9;color:#64748b;'}">
                        ${active ? 'Active' : 'Paused'}
                    </span>
                </td>
                <td style="padding: 10px 6px; text-align: right; white-space: nowrap;">
                    <button type="button" data-coupon-edit="${escapeHtml(c.id)}" style="padding: 4px 8px; border-radius: 6px; border: 1px solid #bae6fd; background: #e0f2fe; color: #0369a1; font-size: 0.75rem; font-weight: 700; cursor: pointer; margin-right: 4px;">
                        Edit
                    </button>
                    <button type="button" data-coupon-toggle="${escapeHtml(c.id)}" style="padding: 4px 8px; border-radius: 6px; border: 1px solid var(--border); background: #fff; font-size: 0.75rem; font-weight: 700; cursor: pointer; margin-right: 4px;">
                        ${active ? 'Pause' : 'Enable'}
                    </button>
                    <button type="button" data-coupon-delete="${escapeHtml(c.id)}" data-coupon-code="${escapeHtml(c.code || '')}" style="padding: 4px 8px; border-radius: 6px; border: 1px solid #fecaca; background: #fee2e2; color: #dc2626; font-size: 0.75rem; font-weight: 700; cursor: pointer;">
                        <i class="fa-solid fa-trash"></i> Delete
                    </button>
                </td>
            </tr>
        `;
    }).join('');
}

function editAdminCoupon(couponId) {
    const list = Array.isArray(window.__adminCouponsCache) ? window.__adminCouponsCache : [];
    const c = list.find((item) => String(item.id) === String(couponId));
    if (!c) return;
    const editIdEl = document.getElementById('cpnEditId');
    const codeEl = document.getElementById('cpnCode');
    const typeEl = document.getElementById('cpnDiscountType');
    const valEl = document.getElementById('cpnDiscountValue');
    const sampleEl = document.getElementById('cpnFreeSampleName');
    const condEl = document.getElementById('cpnConditionType');
    const minPriceEl = document.getElementById('cpnMinPrice');
    const minItemsEl = document.getElementById('cpnMinItems');
    const deleteFormBtn = document.getElementById('deleteCouponFormBtn');
    if (editIdEl) editIdEl.value = c.id || '';
    if (codeEl) codeEl.value = c.code || '';
    if (typeEl) typeEl.value = c.discount_type || 'percent';
    if (valEl) valEl.value = c.discount_value || '';
    if (sampleEl) sampleEl.value = c.free_sample_name || '';
    if (condEl) condEl.value = c.condition_type || 'none';
    if (minPriceEl) minPriceEl.value = c.min_order_amount || 0;
    if (minItemsEl) minItemsEl.value = c.min_item_count || 1;
    if (deleteFormBtn) deleteFormBtn.style.display = 'inline-flex';
    syncCouponFormFields();
    codeEl?.focus();
}

async function saveAdminCoupon(e) {
    e.preventDefault();
    const notice = document.getElementById('couponAdminNotice');
    const editId = (document.getElementById('cpnEditId')?.value || '').trim();
    const code = (document.getElementById('cpnCode')?.value || '').trim().toUpperCase();
    const discount_type = document.getElementById('cpnDiscountType')?.value || 'percent';
    const discount_value = Number(document.getElementById('cpnDiscountValue')?.value || 0);
    const free_sample_name = (document.getElementById('cpnFreeSampleName')?.value || '').trim();
    const condition_type = document.getElementById('cpnConditionType')?.value || 'none';
    const min_order_amount = Number(document.getElementById('cpnMinPrice')?.value || 0);
    const min_item_count = Number(document.getElementById('cpnMinItems')?.value || 0);

    if (notice) {
        notice.style.color = '#64748b';
        notice.textContent = 'Saving coupon...';
    }

    try {
        const headers = await getAdminBearerHeaders();
        const res = await fetch('/api/coupons', {
            method: 'POST',
            headers,
            body: JSON.stringify({
                action: 'upsert',
                ...(editId ? { id: editId } : {}),
                code,
                discount_type,
                discount_value,
                free_sample_name,
                condition_type,
                min_order_amount,
                min_item_count,
                is_active: true
            })
        });
        const data = await parseAdminJsonSafe(res);
        if (!res.ok || !data.ok) throw new Error(data.message || 'Could not save coupon');
        if (notice) {
            notice.style.color = '#0f766e';
            notice.textContent = `Coupon ${code} saved!`;
        }
        const editIdEl = document.getElementById('cpnEditId');
        const deleteFormBtn = document.getElementById('deleteCouponFormBtn');
        if (editIdEl) editIdEl.value = '';
        if (deleteFormBtn) deleteFormBtn.style.display = 'none';
        document.getElementById('coupon-admin-form')?.reset();
        syncCouponFormFields();
        renderAdminCoupons(data.coupons || []);
    } catch (err) {
        if (notice) {
            notice.style.color = '#dc2626';
            notice.textContent = err.message;
        }
    }
}

function confirmAndDeleteCoupon(couponId, couponCode = '') {
    const label = couponCode || couponId || 'this coupon';
    if (!confirm(`Delete coupon "${label}" permanently?`)) return;
    return mutateAdminCoupon({
        action: 'delete',
        ...(couponId ? { id: couponId } : {}),
        ...(couponCode ? { code: couponCode } : {})
    });
}

async function mutateAdminCoupon(payload) {
    const notice = document.getElementById('couponAdminNotice');
    try {
        const headers = await getAdminBearerHeaders();
        const res = await fetch('/api/coupons', {
            method: 'POST',
            headers,
            body: JSON.stringify(payload)
        });
        const data = await parseAdminJsonSafe(res);
        if (!res.ok || !data.ok) {
            throw new Error(data.message || data.error || `HTTP ${res.status}`);
        }
        renderAdminCoupons(data.coupons || []);
        if (payload?.action === 'delete') {
            const editIdEl = document.getElementById('cpnEditId');
            const editingCode = (document.getElementById('cpnCode')?.value || '').trim().toUpperCase();
            if ((editIdEl && payload.id && editIdEl.value === String(payload.id)) || (editingCode && editingCode === String(payload.code || '').toUpperCase())) {
                editIdEl.value = '';
                document.getElementById('coupon-admin-form')?.reset();
                const deleteFormBtn = document.getElementById('deleteCouponFormBtn');
                if (deleteFormBtn) deleteFormBtn.style.display = 'none';
                syncCouponFormFields();
            }
            if (notice) {
                notice.style.color = '#0f766e';
                notice.textContent = `Coupon ${payload.code || ''} deleted.`.trim();
            }
            if (typeof showAdminToast === 'function') {
                showAdminToast(`🗑️ Coupon ${payload.code || ''} deleted`.trim(), 'success', 3500);
            }
        }
    } catch (err) {
        if (notice) {
            notice.style.color = '#dc2626';
            notice.textContent = err.message || 'Coupon action failed';
        }
        if (typeof showAdminToast === 'function') {
            showAdminToast(`Coupon update failed: ${err.message}`, 'error', 4000);
        }
    }
}

// ==============================================================================
// TEMP BILLING CENTER (WALK-IN POS & LIVE STOCK SYNC)
// ==============================================================================
let tempBillItems = [];

function populateTempBillProductSelect() {
    const sel = document.getElementById('tempBillProductSelect');
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = `<option value="">-- Choose a product from catalog --</option>`;
    liveProducts.forEach((p) => {
        const stockVal = Number(p.stock ?? p.stock_quantity ?? 0);
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = `${p.name} — ₹${Number(p.price || 0)} (${stockVal} in stock)`;
        if (stockVal <= 0) opt.disabled = true;
        sel.appendChild(opt);
    });
    if (prev) sel.value = prev;
}

function renderWalkinProductResults() {
    const box = document.getElementById('walkinProductResults');
    if (!box) return;

    const q = (document.getElementById('walkinCatalogSearch')?.value || '').trim().toLowerCase();
    const cat = (document.getElementById('walkinCatalogCategory')?.value || 'all').trim().toLowerCase();

    let rows = Array.isArray(liveProducts) ? [...liveProducts] : [];
    if (q) {
        rows = rows.filter(p => `${p.name || ''} ${p.sku || ''} ${p.brand || ''} ${p.category || ''}`.toLowerCase().includes(q));
    }
    if (cat && cat !== 'all') {
        rows = rows.filter(p => String(p.category || '').trim().toLowerCase() === cat);
    }

    if (rows.length === 0) {
        box.innerHTML = `<div style="padding: 18px; text-align: center; color: var(--text-muted); font-size: 0.84rem;">No matching products found.</div>`;
        return;
    }

    box.innerHTML = rows.map(p => {
        const stockVal = Number(p.stock ?? p.stock_quantity ?? 0);
        const disabled = stockVal <= 0;
        const stockColor = disabled ? '#dc2626' : (stockVal <= 5 ? '#b45309' : '#0f766e');
        return `
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; background: ${disabled ? '#fef2f2' : '#f8fafc'};">
                <div style="min-width: 0; flex: 1;">
                    <div style="font-weight: 800; font-size: 0.86rem; color: var(--navy);">${escapeHtml(p.name)}</div>
                    <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 2px;">
                        <span>${escapeHtml(p.category || 'Pet Product')}</span>
                        ${p.sku ? ` &middot; <code>${escapeHtml(p.sku)}</code>` : ''}
                        &middot; <strong style="color: ${stockColor};">${stockVal} in stock</strong>
                    </div>
                </div>
                <div style="display: flex; align-items: center; gap: 10px; shrink: 0;">
                    <strong style="font-size: 0.92rem; color: #023047;">₹${Number(p.price || 0).toLocaleString('en-IN')}</strong>
                    <button type="button" data-walkin-add="${escapeHtml(p.id)}" ${disabled ? 'disabled' : ''}
                        style="padding: 6px 12px; border-radius: 8px; border: none; background: ${disabled ? '#cbd5e1' : 'var(--primary)'}; color: #fff; font-size: 0.78rem; font-weight: 800; cursor: ${disabled ? 'not-allowed' : 'pointer'};">
                        ${disabled ? 'Out' : '+ Add'}
                    </button>
                </div>
            </div>
        `;
    }).join('');
}

function addTempBillItem(productId, qty = 1) {
    if (!productId) {
        showAdminToast('Please select a product to add to the bill.', 'warning');
        return;
    }
    const prod = liveProducts.find((p) => String(p.id) === String(productId));
    if (!prod) return;
    const maxStock = Number(prod.stock ?? prod.stock_quantity ?? 0);
    if (maxStock <= 0) {
        showAdminToast(`${prod.name} is out of stock.`, 'warning');
        return;
    }

    const existing = tempBillItems.find((b) => String(b.id) === String(prod.id));
    if (existing) {
        existing.qty = Math.min(maxStock, existing.qty + Math.max(1, qty));
    } else {
        tempBillItems.push({
            id: prod.id,
            name: prod.name,
            unitPrice: Number(prod.price || 0),
            qty: Math.min(maxStock, Math.max(1, qty)),
            maxStock
        });
    }
    renderTempBill();
}

function renderTempBill() {
    const tbody = document.getElementById('temp-bill-items-body');
    const totalEl = document.getElementById('tempBillGrandTotal');
    if (!tbody) return;

    if (tempBillItems.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" style="padding: 16px; text-align: center; color: var(--text-muted);">No items added yet. Select a product above or click "+ Bill" in the catalog.</td></tr>`;
        if (totalEl) totalEl.textContent = '₹0';
        return;
    }

    let grandTotal = 0;
    tbody.innerHTML = tempBillItems.map((item, idx) => {
        const lineTotal = (Number(item.unitPrice) || 0) * (Number(item.qty) || 1);
        grandTotal += lineTotal;
        return `
            <tr style="border-bottom: 1px solid var(--border);">
                <td style="padding: 8px 10px; font-weight: 700; color: var(--navy);">${escapeHtml(item.name)}</td>
                <td style="padding: 8px 10px; color: ${item.maxStock <= 5 ? '#b45309' : '#0f766e'}; font-weight: 700;">${item.maxStock} left</td>
                <td style="padding: 8px 10px;">
                    <input type="number" min="0" step="0.01" value="${Number(item.unitPrice)}" data-bill-price="${idx}"
                        style="width: 82px; padding: 4px 6px; border: 1px solid var(--border); border-radius: 6px; font-weight: 700;">
                </td>
                <td style="padding: 8px 10px;">
                    <input type="number" min="1" max="${item.maxStock}" value="${item.qty}" data-bill-qty="${idx}"
                        style="width: 64px; padding: 4px 6px; border: 1px solid var(--border); border-radius: 6px; font-weight: 700;">
                </td>
                <td style="padding: 8px 10px; font-weight: 800; color: #023047;">₹${lineTotal.toFixed(2)}</td>
                <td style="padding: 8px 10px; text-align: right;">
                    <button type="button" data-bill-remove="${idx}" style="padding: 4px 8px; border-radius: 6px; border: 1px solid #fecaca; background: #fee2e2; color: #dc2626; font-size: 0.74rem; font-weight: 700; cursor: pointer;">Remove</button>
                </td>
            </tr>
        `;
    }).join('');

    if (totalEl) totalEl.textContent = `₹${grandTotal.toLocaleString('en-IN')}`;
}

async function submitTempBill() {
    const notice = document.getElementById('tempBillNotice');
    const btn = document.getElementById('tempBillSubmitBtn');
    if (tempBillItems.length === 0) {
        showAdminToast('Add products to the bill before submitting.', 'warning');
        return;
    }

    const customer_name = (document.getElementById('tempBillCustomerName')?.value || '').trim() || 'Walk-in Customer';
    const customer_phone = (document.getElementById('tempBillCustomerPhone')?.value || '').trim() || '0000000000';
    const payment_method = document.getElementById('tempBillPaymentMode')?.value || 'Walk-in Cash';
    const transaction_id = (document.getElementById('tempBillTxnId')?.value || '').trim();

    if (btn) btn.disabled = true;
    if (notice) {
        notice.style.color = '#64748b';
        notice.textContent = 'Recording bill & syncing live database stock...';
    }

    try {
        const headers = await getAdminBearerHeaders();
        const res = await fetch('/api/products', {
            method: 'POST',
            headers,
            body: JSON.stringify({
                action: 'walkin_bill',
                customer_name,
                customer_phone,
                payment_method,
                transaction_id,
                items: tempBillItems.map(i => ({ id: i.id, qty: i.qty, unit_price: i.unitPrice }))
            })
        });
        const data = await parseAdminJsonSafe(res);
        if (!res.ok || !data.ok) {
            throw new Error(data.message || 'Could not complete walk-in bill.');
        }

        // Sync local liveProducts immediately & refresh catalog, walk-in counter + storefront preview
        if (Array.isArray(data.updated_products)) {
            data.updated_products.forEach((up) => {
                const idx = liveProducts.findIndex((p) => String(p.id) === String(up.id));
                if (idx >= 0) {
                    const syncedStock = up.stock ?? up.stock_quantity ?? liveProducts[idx].stock;
                    liveProducts[idx] = { ...liveProducts[idx], ...up, stock: syncedStock, stock_quantity: syncedStock };
                }
            });
        }
        tempBillItems = [];
        const txnInput = document.getElementById('tempBillTxnId');
        if (txnInput) txnInput.value = '';
        renderTempBill();
        renderInventoryTable();
        if (typeof populateTempBillProductSelect === 'function') populateTempBillProductSelect();
        if (typeof renderWalkinProductResults === 'function') renderWalkinProductResults();
        if (typeof renderLiveShop === 'function') renderLiveShop('all');
        if (typeof loadOrders === 'function') await loadOrders();
        if (document.getElementById('billing-tab')?.classList.contains('active')) {
            renderBillingLedger();
        }

        if (notice) {
            notice.style.color = '#0f766e';
            notice.textContent = `Bill ${data.order_ref} recorded (₹${Number(data.grand_total || 0).toLocaleString('en-IN')}). Live stock synced!`;
        }
        showAdminToast(`Walk-in bill ${data.order_ref} completed & live stock reduced.`, 'success');
    } catch (err) {
        if (notice) {
            notice.style.color = '#dc2626';
            notice.textContent = err.message;
        }
        showAdminToast(err.message, 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

// ==============================================================================
// UNIFIED BILLING & PAYMENTS LEDGER (ONLINE + OFFLINE + SERVICES)
// ==============================================================================
function maskPhoneNumber(phone) {
    const raw = String(phone || '').trim();
    const digits = raw.replace(/\D/g, '');
    if (!digits) return 'Not Provided';
    if (digits.length <= 4) return '****';
    const last4 = digits.slice(-4);
    const prefix = raw.startsWith('+91') ? '+91 ' : '';
    return `${prefix}${'*'.repeat(Math.max(4, Math.min(8, digits.length - 4)))}${last4}`;
}

async function loadAndRenderBillingLedger(forceRefresh = false) {
    const tbody = document.getElementById('billing-ledger-body');
    if (tbody && (forceRefresh || (liveOrders.length === 0 && rawBillingBookings.length === 0))) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; padding: 24px; color: var(--text-muted);">Loading online orders, walk-in bills, and clinic service records...</td></tr>`;
    }
    try {
        const token = typeof getAdminAuthToken === 'function' ? await getAdminAuthToken() : null;
        const sb = (typeof getSupabase === 'function' ? getSupabase() : null) || (typeof supabaseClient !== 'undefined' ? supabaseClient : null);

        const [ordersJson, bookingsJson, consultsRes] = await Promise.all([
            token
                ? fetch('/api/orders?limit=100&offset=0', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
                    .then(r => r.json())
                    .catch(() => ({ ok: false }))
                : Promise.resolve({ ok: false }),
            token
                ? fetch('/api/bookings?limit=100&offset=0', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
                    .then(r => r.json())
                    .catch(() => ({ ok: false }))
                : Promise.resolve({ ok: false }),
            token
                ? fetch('/api/consultations?limit=100&offset=0', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
                    .then(r => r.json())
                    .then(d => (d?.ok && Array.isArray(d.consultations) ? { data: d.consultations } : (sb ? sb.from('doctor_consultations').select('*').order('created_at', { ascending: false }).limit(100) : { data: [] })))
                    .catch(() => (sb ? sb.from('doctor_consultations').select('*').order('created_at', { ascending: false }).limit(100) : { data: [] }))
                : (sb ? sb.from('doctor_consultations').select('*').order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: [] }))
        ]);

        if (ordersJson?.ok && Array.isArray(ordersJson.orders)) {
            liveOrders = ordersJson.orders;
        }
        if (bookingsJson?.bookings && Array.isArray(bookingsJson.bookings)) {
            rawBillingBookings = bookingsJson.bookings;
        }
        if (consultsRes?.data && Array.isArray(consultsRes.data)) {
            rawBillingConsultations = consultsRes.data;
        }
    } catch (err) {
        console.warn('[BILLING_LEDGER_LOAD_WARN]', err);
    }

    try {
        renderBillingLedger();
    } catch (renderErr) {
        console.error('[BILLING_LEDGER_RENDER_ERR]', renderErr);
        if (tbody) {
            tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; padding: 24px; color: var(--danger);">Unable to render billing ledger: ${escapeHtml(renderErr.message)}</td></tr>`;
        }
    }
}

function buildUnifiedBillingEntries() {
    const entries = [];
    const prodMap = new Map((Array.isArray(liveProducts) ? liveProducts : []).map(p => [String(p.id), p]));

    // 1. Online Shop & Offline Walk-in Counter Orders (shop_orders)
    (Array.isArray(liveOrders) ? liveOrders : []).forEach(o => {
        const snap = o.raw_items_snapshot && typeof o.raw_items_snapshot === 'object' ? o.raw_items_snapshot : {};
        const itemsList = Array.isArray(o.items) ? o.items : (Array.isArray(snap.items) ? snap.items : []);
        const pm = String(o.payment_method || '');
        const isOffline = String(o.order_ref || '').startsWith('POS-') || pm.toLowerCase().includes('walk-in') || snap.source === 'admin_temp_billing_center';
        const channel = isOffline ? 'offline_pos' : 'online_shop';
        const channelLabel = isOffline ? 'Offline Walk-In' : 'Online Website';

        const enrichedItems = itemsList.map(it => {
            const prod = prodMap.get(String(it.id || ''));
            const qty = Math.max(1, parseInt(it.qty, 10) || 1);
            const price = Number(it.price ?? prod?.price ?? 0);
            const mrp = Number(it.mrp ?? prod?.mrp ?? price);
            const type = it.category || prod?.category || 'Pet Product';
            return {
                name: it.name || prod?.name || 'Pet Item',
                type,
                qty,
                price,
                mrp
            };
        });

        const totalQty = enrichedItems.reduce((s, i) => s + i.qty, 0);
        const typeSet = [...new Set(enrichedItems.map(i => i.type).filter(Boolean))];
        const computedMrp = snap.total_mrp
            ? Number(snap.total_mrp)
            : (enrichedItems.length > 0 ? enrichedItems.reduce((s, i) => s + i.mrp * i.qty, 0) : Number(o.total_amount || 0));

        const txnId = snap.transaction_id || o.cashfree_order_id || snap.cashfree_order_id || o.order_ref || o.id;
        const payStatus = String(o.payment_status || (isOffline ? 'Paid' : 'Pending'));

        entries.push({
            createdAt: o.created_at || new Date().toISOString(),
            channel,
            channelLabel,
            customerName: o.customer_name || 'Walk-in Customer',
            maskedPhone: maskPhoneNumber(o.phone),
            transactionId: String(txnId || '-'),
            orderRef: o.order_ref || '-',
            items: enrichedItems,
            totalQty: totalQty || 1,
            typesLabel: typeSet.length ? typeSet.join(', ') : 'Shop Order',
            serviceDetailText: enrichedItems.length
                ? enrichedItems.map(i => `${i.name} [${i.type}] × ${i.qty}`).join(' | ')
                : `Order ${o.order_ref || ''}`,
            mrpAmount: Math.round(computedMrp * 100) / 100,
            paidAmount: Number(o.total_amount || 0),
            paymentMethod: pm || (isOffline ? 'Walk-in Cash' : 'Cashfree PG'),
            paymentStatus: payStatus,
            couponNote: snap.coupon_code ? `Coupon ${snap.coupon_code} (-₹${Number(snap.coupon_discount || 0)})` : ''
        });
    });

    // 2. Grooming, Boarding, Vaccination, Deworming, Diagnostics (bookings)
    const bookingsSource = Array.isArray(rawBillingBookings) && rawBillingBookings.length > 0
        ? rawBillingBookings
        : (Array.isArray(liveAppointments) ? liveAppointments.filter(a => a.rawTable === 'bookings') : []);

    bookingsSource.forEach(b => {
        const paid = Number(b.total_amount ?? b.service_price ?? 0);
        const txnId = b.cashfree_order_id || b.booking_ref || b.ref || b.id || '-';
        const payStatus = String(b.payment_status || (b.status === 'Confirmed' ? 'Paid' : 'Pending'));
        const serviceName = b.service_type || b.service || 'Clinic Service';
        const svcLower = String(serviceName).toLowerCase();
        const svcCategory = b.service_category || (svcLower.includes('groom') ? 'Grooming'
            : (svcLower.includes('board') ? 'Boarding'
            : (svcLower.includes('vacc') ? 'Vaccination'
            : (svcLower.includes('deworm') ? 'Deworming'
            : (svcLower.includes('consult') ? 'Consultation' : 'Clinic Session')))));
        const apptMeta = [b.pet_name || b.petName ? `Pet: ${b.pet_name || b.petName}` : '', b.appointment_date || b.date || '', b.appointment_time || b.time || '']
            .filter(Boolean)
            .join(' · ');

        entries.push({
            createdAt: b.created_at || `${b.appointment_date || b.date || ''}T00:00:00Z`,
            channel: 'services',
            channelLabel: svcCategory,
            customerName: b.owner_name || b.parentName || b.customer_name || 'Guest',
            maskedPhone: maskPhoneNumber(b.phone),
            transactionId: String(txnId),
            orderRef: String(b.booking_ref || b.ref || b.id || '-'),
            items: [{ name: serviceName, type: svcCategory, qty: 1, price: paid, mrp: paid }],
            totalQty: 1,
            typesLabel: svcCategory,
            serviceDetailText: `${serviceName}${apptMeta ? ` (${apptMeta})` : ''}`,
            mrpAmount: paid,
            paidAmount: paid,
            paymentMethod: b.payment_method || (payStatus === 'Paid' ? 'Cashfree PG' : 'Clinic / Pending'),
            paymentStatus: payStatus,
            couponNote: ''
        });
    });

    // 3. Doctor Consultations
    const consultsSource = Array.isArray(rawBillingConsultations) ? rawBillingConsultations : [];
    consultsSource.forEach(c => {
        const paid = Number(c.consultation_fee ?? c.fee ?? c.total_amount ?? 0);
        const txnId = c.cashfree_order_id || c.consultation_ref || c.id || '-';
        const payStatus = String(c.payment_status || (c.status === 'Confirmed' ? 'Paid' : 'Pending'));
        const svcName = `${c.doctor_name || 'Vet'} (${c.consultation_mode || 'Clinic'})`;
        const apptMeta = [c.pet_name ? `Pet: ${c.pet_name}` : '', c.preferred_date || '', c.preferred_time || ''].filter(Boolean).join(' · ');

        entries.push({
            createdAt: c.created_at || `${c.preferred_date || ''}T00:00:00Z`,
            channel: 'services',
            channelLabel: 'Consultation',
            customerName: c.owner_name || 'Guest',
            maskedPhone: maskPhoneNumber(c.phone),
            transactionId: String(txnId),
            orderRef: String(c.consultation_ref || c.id || '-'),
            items: [{ name: svcName, type: 'Consultation', qty: 1, price: paid, mrp: paid }],
            totalQty: 1,
            typesLabel: 'Consultation',
            serviceDetailText: `${svcName}${apptMeta ? ` (${apptMeta})` : ''}`,
            mrpAmount: paid,
            paidAmount: paid,
            paymentMethod: c.payment_method || (payStatus === 'Paid' ? 'Cashfree PG' : 'Clinic / Pending'),
            paymentStatus: payStatus,
            couponNote: ''
        });
    });

    entries.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return entries;
}

function toLocalDateStr(d) {
    const dt = d instanceof Date ? d : new Date(d);
    if (Number.isNaN(dt.getTime())) return '';
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function applyBillingPeriodPreset(period) {
    const fromEl = document.getElementById('billingDateFrom');
    const toEl = document.getElementById('billingDateTo');
    if (!fromEl || !toEl) return;

    const now = new Date();
    const todayStr = toLocalDateStr(now);
    let start = null;

    if (period === 'all') {
        fromEl.value = '';
        toEl.value = '';
        return;
    }
    if (period === 'custom') return;

    if (period === 'today') {
        start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    } else if (period === 'week') {
        start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    } else if (period === 'month') {
        start = new Date(now.getFullYear(), now.getMonth(), 1);
    } else if (period === 'quarter') {
        const qStartMonth = Math.floor(now.getMonth() / 3) * 3;
        start = new Date(now.getFullYear(), qStartMonth, 1);
    } else if (period === 'half_yearly') {
        const hStartMonth = now.getMonth() < 6 ? 0 : 6;
        start = new Date(now.getFullYear(), hStartMonth, 1);
    } else if (period === 'yearly') {
        start = new Date(now.getFullYear(), 0, 1);
    }

    if (start) {
        fromEl.value = toLocalDateStr(start);
        toEl.value = todayStr;
    }
}

function getFilteredBillingEntries() {
    const all = buildUnifiedBillingEntries();
    const searchQ = (document.getElementById('billingSearchInput')?.value || '').trim().toLowerCase();
    const chFilter = document.getElementById('billingChannelFilter')?.value || 'all';
    const stFilter = document.getElementById('billingStatusFilter')?.value || 'all';
    const fromStr = (document.getElementById('billingDateFrom')?.value || '').trim();
    const toStr = (document.getElementById('billingDateTo')?.value || '').trim();

    const dateFiltered = all.filter(row => {
        if (!fromStr && !toStr) return true;
        const rowDateStr = toLocalDateStr(row.createdAt);
        if (!rowDateStr) return false;
        if (fromStr && rowDateStr < fromStr) return false;
        if (toStr && rowDateStr > toStr) return false;
        return true;
    });

    return {
        all: dateFiltered,
        filtered: dateFiltered.filter(row => {
            if (chFilter !== 'all' && row.channel !== chFilter) return false;
            if (stFilter !== 'all' && row.paymentStatus.toLowerCase() !== stFilter.toLowerCase()) return false;
            if (searchQ) {
                const hay = `${row.customerName} ${row.maskedPhone} ${row.transactionId} ${row.orderRef} ${row.serviceDetailText} ${row.typesLabel} ${row.paymentMethod}`.toLowerCase();
                if (!hay.includes(searchQ)) return false;
            }
            return true;
        })
    };
}

function renderBillingLedger() {
    const tbody = document.getElementById('billing-ledger-body');
    if (!tbody) return;

    const { all, filtered } = getFilteredBillingEntries();

    const paidSum = (fn) => all.filter(fn).reduce((s, r) => s + (Number(r.paidAmount) || 0), 0);
    const totalRev = paidSum(() => true);
    const onlineRev = paidSum(r => r.channel === 'online_shop');
    const offlineRev = paidSum(r => r.channel === 'offline_pos');
    const svcRev = paidSum(r => r.channel === 'services');

    const kpiMap = {
        billTotalRevenueKpi: totalRev,
        billOnlineShopKpi: onlineRev,
        billOfflinePosKpi: offlineRev,
        billServicesKpi: svcRev
    };
    Object.entries(kpiMap).forEach(([id, val]) => {
        const el = document.getElementById(id);
        if (el) el.textContent = `₹${Math.round(val).toLocaleString('en-IN')}`;
    });

    if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; padding: 24px; color: var(--text-muted);">No matching billing records found.</td></tr>`;
        return;
    }

    tbody.innerHTML = filtered.map(row => {
        const dt = row.createdAt
            ? new Date(row.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'short' })
            : '-';
        const chBadgeStyle = row.channel === 'online_shop'
            ? 'background:#e0f2fe;color:#0369a1;'
            : (row.channel === 'offline_pos'
                ? 'background:#ede9fe;color:#6d28d9;'
                : 'background:#fef3c7;color:#92400e;');
        const stBadgeStyle = row.paymentStatus.toLowerCase() === 'paid'
            ? 'background:#dcfce7;color:#166534;'
            : 'background:#f1f5f9;color:#475569;';

        const itemsHtml = row.items.length > 0
            ? row.items.map(i => `<div><strong>${escapeHtml(i.name)}</strong> <span style="font-size:0.72rem;background:#f1f5f9;color:#0f766e;padding:1px 6px;border-radius:4px;font-weight:700;">${escapeHtml(i.type)}</span> × <strong>${i.qty}</strong></div>`).join('')
            : `<div>${escapeHtml(row.serviceDetailText)}</div>`;

        return `
            <tr style="border-bottom: 1px solid var(--border); font-size: 0.82rem;">
                <td style="white-space: nowrap; color: var(--text-muted);">${escapeHtml(dt)}</td>
                <td><span style="padding: 3px 8px; border-radius: 6px; font-weight: 800; font-size: 0.72rem; ${chBadgeStyle}">${escapeHtml(row.channelLabel)}</span></td>
                <td>
                    <strong>${escapeHtml(row.customerName)}</strong><br>
                    <small style="font-family: monospace; color: var(--text-muted);">${escapeHtml(row.maskedPhone)}</small>
                </td>
                <td>
                    <code style="font-weight: 700; color: var(--navy);">${escapeHtml(row.transactionId)}</code>
                    ${row.orderRef && row.orderRef !== row.transactionId ? `<br><small style="color:var(--text-muted);">Ref: ${escapeHtml(row.orderRef)}</small>` : ''}
                </td>
                <td>
                    ${itemsHtml}
                    <small style="color: var(--text-muted);">Types: ${escapeHtml(row.typesLabel)} &middot; Total Qty: ${row.totalQty}</small>
                </td>
                <td style="color: var(--text-muted); font-weight: 700;">₹${Number(row.mrpAmount || 0).toLocaleString('en-IN')}</td>
                <td>
                    <strong style="color: #0f766e; font-size: 0.92rem;">₹${Number(row.paidAmount || 0).toLocaleString('en-IN')}</strong>
                    ${row.couponNote ? `<br><small style="color:#0369a1;">${escapeHtml(row.couponNote)}</small>` : ''}
                </td>
                <td>
                    <span style="padding: 3px 8px; border-radius: 6px; font-weight: 800; font-size: 0.72rem; ${stBadgeStyle}">${escapeHtml(row.paymentStatus)}</span><br>
                    <small style="color: var(--text-muted);">${escapeHtml(row.paymentMethod)}</small>
                </td>
            </tr>
        `;
    }).join('');
}

function logAdminClientAudit(action, resourceType, resourceId, reason, meta = {}) {
    try {
        getAdminAuthToken().then((token) => {
            if (!token) return;
            fetch('/api/privacy/audit', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                keepalive: true,
                body: JSON.stringify({ action, resourceType, resourceId, reason, meta })
            }).catch(() => {});
        }).catch(() => {});
    } catch (_) {}
}

async function handleRevealPiiClick(btn) {
    const resourceType = btn.getAttribute('data-reveal-type');
    const resourceId = btn.getAttribute('data-reveal-id');
    const rowEl = btn.closest('tr');
    if (!resourceType || !resourceId || !rowEl) return;

    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '...';
    try {
        const token = await getAdminAuthToken();
        const res = await fetch('/api/privacy/reveal', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({
                resourceType,
                resourceId,
                reason: 'Admin fulfillment / customer coordination'
            })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok || !data.revealed) {
            throw new Error(data.message || 'Unable to reveal contact details.');
        }

        const phoneEl = rowEl.querySelector('[data-pii-phone]');
        if (phoneEl) {
            phoneEl.textContent = data.revealed.phone || 'N/A';
        }
        const addrEl = rowEl.querySelector('[data-pii-address]');
        if (addrEl && data.revealed.delivery_address) {
            const extra = [data.revealed.city, data.revealed.pincode].filter(Boolean).join(' ');
            addrEl.textContent = `${data.revealed.delivery_address}${extra ? ` (${extra})` : ''}`;
        }
        btn.textContent = 'Revealed';
        if (typeof showAdminToast === 'function') {
            showAdminToast('Contact details revealed (logged to audit trail).', 'info');
        }
    } catch (err) {
        btn.disabled = false;
        btn.textContent = origText || 'Reveal';
        if (typeof showAdminToast === 'function') {
            showAdminToast(err.message || 'Reveal failed.', 'warning');
        }
    }
}

function exportBillingLedgerCsv() {
    const { filtered } = getFilteredBillingEntries();
    if (!filtered.length) {
        showAdminToast('No billing rows to export.', 'warning');
        return;
    }
    logAdminClientAudit('ADMIN_EXPORT_CSV', 'billing_ledger', 'csv_export', 'Admin Billing Ledger CSV download', {
        rowCount: filtered.length
    });
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const headers = 'Date,Source,Customer Name,Masked Phone,Transaction ID,Products / Services,Product Types,Total Qty,MRP Amount,Price Paid,Payment Method,Payment Status\n';
    const lines = filtered.map(r => [
        q(r.createdAt),
        q(r.channelLabel),
        q(r.customerName),
        q(r.maskedPhone),
        q(r.transactionId),
        q(r.serviceDetailText),
        q(r.typesLabel),
        r.totalQty,
        r.mrpAmount,
        r.paidAmount,
        q(r.paymentMethod),
        q(r.paymentStatus)
    ].join(',')).join('\n');

    const blob = new Blob([headers + lines], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `alphatails_billing_ledger_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

const BANNER_SLOTS = [
    { key: 'vet', suffix: 'Vet' },
    { key: 'grooming', suffix: 'Grooming' },
    { key: 'store', suffix: 'Store' }
];

function initHomeBannersAdmin() {
    BANNER_SLOTS.forEach(({ suffix }) => {
        const fileInput = document.getElementById(`bannerFile${suffix}`);
        const urlInput = document.getElementById(`bannerUrl${suffix}`);
        const previewImg = document.getElementById(`bannerPreview${suffix}`);
        const statusEl = document.getElementById(`bannerUploadStatus${suffix}`);

        if (urlInput && previewImg) {
            urlInput.addEventListener('input', () => {
                const v = urlInput.value.trim();
                if (v) previewImg.src = v;
            });
        }

        if (fileInput) {
            fileInput.addEventListener('change', async () => {
                const file = fileInput.files?.[0];
                if (!file) return;
                try {
                    const uploadResult = await uploadImageToCloudflareR2({
                        file,
                        folder: 'banners',
                        statusCallback: (msg) => {
                            if (statusEl) statusEl.textContent = msg;
                        }
                    });
                    const uploadedUrl = typeof uploadResult === 'string'
                        ? uploadResult
                        : (uploadResult?.publicUrl || uploadResult?.url || '');
                    if (!uploadedUrl) {
                        throw new Error('Upload succeeded but no public URL was returned.');
                    }
                    if (urlInput) urlInput.value = uploadedUrl;
                    if (previewImg) previewImg.src = uploadedUrl;
                    if (statusEl) statusEl.textContent = 'Uploaded to R2! Saving banner...';
                    await saveAdminHomeBanners();
                    if (statusEl) statusEl.textContent = 'Uploaded & live on Home page!';
                } catch (err) {
                    if (statusEl) statusEl.textContent = err.message || 'Upload failed.';
                    if (typeof showAdminToast === 'function') showAdminToast(err.message || 'Banner upload failed.', 'warning');
                } finally {
                    fileInput.value = '';
                }
            });
        }
    });

    document.querySelectorAll('[data-banner-upload]').forEach(btn => {
        btn.addEventListener('click', () => {
            const key = btn.getAttribute('data-banner-upload');
            const slot = BANNER_SLOTS.find(s => s.key === key);
            if (!slot) return;
            document.getElementById(`bannerFile${slot.suffix}`)?.click();
        });
    });

    document.getElementById('saveHomeBannersBtn')?.addEventListener('click', saveAdminHomeBanners);
}

async function loadAdminHomeBanners() {
    const statusEl = document.getElementById('home-banners-status');
    if (statusEl) {
        statusEl.style.color = 'var(--text-muted)';
        statusEl.textContent = 'Loading banners...';
    }
    try {
        const res = await fetch('/api/home-banners', { cache: 'no-store' });
        const data = await parseAdminJsonSafe(res);
        if (!res.ok || !data.ok) throw new Error(data.message || 'Failed to load banners.');
        const banners = data.banners || {};

        BANNER_SLOTS.forEach(({ key, suffix }) => {
            const item = banners[key] || {};
            const previewImg = document.getElementById(`bannerPreview${suffix}`);
            const urlInput = document.getElementById(`bannerUrl${suffix}`);
            const titleInput = document.getElementById(`bannerTitle${suffix}`);
            const subInput = document.getElementById(`bannerSub${suffix}`);
            if (previewImg && item.image_url) previewImg.src = item.image_url;
            if (urlInput) urlInput.value = item.image_url || '';
            if (titleInput) titleInput.value = item.title || '';
            if (subInput) subInput.value = item.subtitle || '';
        });

        if (statusEl) statusEl.textContent = '';
    } catch (err) {
        if (statusEl) {
            statusEl.style.color = 'var(--danger)';
            statusEl.textContent = err.message || 'Unable to load banners.';
        }
    }
}

async function saveAdminHomeBanners() {
    const btn = document.getElementById('saveHomeBannersBtn');
    const statusEl = document.getElementById('home-banners-status');
    if (btn) btn.disabled = true;
    if (statusEl) {
        statusEl.style.color = 'var(--primary)';
        statusEl.textContent = 'Saving banners...';
    }

    try {
        const banners = {};
        BANNER_SLOTS.forEach(({ key, suffix }) => {
            banners[key] = {
                image_url: document.getElementById(`bannerUrl${suffix}`)?.value.trim() || '',
                title: document.getElementById(`bannerTitle${suffix}`)?.value.trim() || '',
                subtitle: document.getElementById(`bannerSub${suffix}`)?.value.trim() || ''
            };
        });

        const headers = {
            ...(await getAdminBearerHeaders()),
            'Content-Type': 'application/json'
        };
        const res = await fetch('/api/home-banners', {
            method: 'POST',
            headers,
            body: JSON.stringify({ banners })
        });
        const data = await parseAdminJsonSafe(res);
        if (!res.ok || !data.ok) throw new Error(data.message || 'Failed to save banners.');

        if (statusEl) {
            statusEl.style.color = '#0f766e';
            statusEl.textContent = 'Home banners saved and live across desktop & mobile!';
        }
        if (typeof showAdminToast === 'function') {
            showAdminToast('Home banners updated successfully!', 'success');
        }
    } catch (err) {
        if (statusEl) {
            statusEl.style.color = 'var(--danger)';
            statusEl.textContent = err.message || 'Failed to save banners.';
        }
        if (typeof showAdminToast === 'function') {
            showAdminToast(err.message || 'Failed to save banners.', 'warning');
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}


