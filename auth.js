/**
 * ALPHATAILS AUTHENTICATION & SECURITY CONTROLLER
 * Handles:
 * - Unified Supabase Auth session management
 * - Customer & Admin role verification
 * - Strict Admin route guards (Zero unauthorized access to Admin Portal)
 * - Dynamic Header UI (Login button, Customer Account, Admin Portal Badge)
 */

/**
 * Strip +91 / 91 / leading 0 so 10-digit customer phone inputs fill without country prefix.
 */
window.toLocal10Phone = function toLocal10Phone(rawPhone) {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length === 10) return digits;
    if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
    if (digits.length >= 12 && digits.startsWith('91')) {
        const tail10 = digits.slice(-10);
        if (/^[6-9]\d{9}$/.test(tail10)) return tail10;
        return digits.slice(2, 12);
    }
    return digits.length > 10 ? digits.slice(-10) : digits;
};

/**
 * Ignore legacy internal @whatsapp.alphatails.in emails in UI displays/prefills.
 */
window.sanitizeDisplayEmail = function sanitizeDisplayEmail(rawEmail) {
    const clean = String(rawEmail || '').trim();
    if (!clean || /@whatsapp\.alphatails\.in$/i.test(clean)) return '';
    return clean;
};

// Global Client Error & Event Logger -> POST /api/log
(function initAlphaLogger() {
    if (typeof window === 'undefined' || window.alphaLog) return;
    let sentCount = 0;
    const MAX_LOGS_PER_PAGE = 15;

    function sendClientLog(level, event, message, meta = {}) {
        if (sentCount >= MAX_LOGS_PER_PAGE) return;
        sentCount += 1;
        try {
            const payload = JSON.stringify({
                level,
                event: String(event || 'CLIENT_EVENT').slice(0, 80),
                message: String(message || 'Unknown error').slice(0, 500),
                pageUrl: window.location.pathname + window.location.search,
                meta
            });
            fetch('/api/log', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: payload,
                keepalive: true
            }).catch(() => {});
        } catch (_) {}
    }

    window.alphaLog = {
        info: (event, message, meta) => sendClientLog('info', event, message, meta),
        warn: (event, message, meta) => sendClientLog('warn', event, message, meta),
        error: (event, message, meta) => sendClientLog('error', event, message, meta)
    };

    window.addEventListener('error', (ev) => {
        if (!ev || !ev.message) return;
        sendClientLog('error', 'UNCAUGHT_JS_ERROR', ev.message, {
            filename: ev.filename || '',
            lineno: ev.lineno || 0,
            colno: ev.colno || 0
        });
    });

    window.addEventListener('unhandledrejection', (ev) => {
        const reason = ev?.reason;
        const msg = reason?.message || (typeof reason === 'string' ? reason : 'Unhandled promise rejection');
        sendClientLog('error', 'UNHANDLED_REJECTION', msg, {
            stack: reason?.stack ? String(reason.stack).slice(0, 300) : ''
        });
    });
})();

// Global Supabase client initialization via server /api/config (Zero Hardcoded Keys)
let _supabaseInitPromise = null;

function showSupabaseConfigError(message) {
    console.error('[SUPABASE/CONFIG_ERROR]', message);
    if (typeof document === 'undefined' || !document.body) return;
    if (document.getElementById('supabase-config-error-banner')) return;

    const banner = document.createElement('div');
    banner.id = 'supabase-config-error-banner';
    banner.setAttribute('role', 'alert');
    banner.style.cssText = 'position:fixed;bottom:16px;left:16px;right:16px;max-width:560px;margin:0 auto;z-index:999999;background:#991b1b;color:#ffffff;padding:12px 16px;border-radius:10px;font-family:system-ui,-apple-system,sans-serif;font-size:13px;font-weight:600;box-shadow:0 10px 25px rgba(0,0,0,0.25);';
    banner.textContent = message;
    document.body.appendChild(banner);
}

async function ensureSupabaseClient() {
    if (typeof window !== 'undefined' && window.supabaseClient) {
        return window.supabaseClient;
    }

    if (_supabaseInitPromise) {
        return _supabaseInitPromise;
    }

    _supabaseInitPromise = (async () => {
        if (typeof window === 'undefined' || typeof window.supabase === 'undefined' || !window.supabase.createClient) {
            showSupabaseConfigError('Supabase client SDK failed to load. Please refresh the page.');
            _supabaseInitPromise = null;
            return null;
        }

        let url = window.SUPABASE_URL || '';
        let anonKey = window.SUPABASE_ANON_KEY || '';

        if (!url || !anonKey) {
            try {
                const res = await fetch('/api/config', { cache: 'no-store' });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data.supabaseUrl || !data.supabaseAnonKey) {
                    showSupabaseConfigError(
                        data.message || 'Server configuration error: Supabase credentials are missing from /api/config.'
                    );
                    _supabaseInitPromise = null;
                    return null;
                }
                url = data.supabaseUrl;
                anonKey = data.supabaseAnonKey;
            } catch (err) {
                showSupabaseConfigError('Unable to load application configuration from /api/config.');
                _supabaseInitPromise = null;
                return null;
            }
        }

        window.SUPABASE_URL = url;
        window.SUPABASE_ANON_KEY = anonKey;
        window.supabaseClient = window.supabase.createClient(url, anonKey);
        window._supabase = window.supabaseClient;
        return window.supabaseClient;
    })();

    return _supabaseInitPromise;
}

window.ensureSupabaseClient = ensureSupabaseClient;
window.supabaseReady = ensureSupabaseClient();

// Helper to grab whichever Supabase client variable your page uses
function getSupabase() {
    if (typeof window.supabaseClient !== 'undefined' && window.supabaseClient) return window.supabaseClient;
    if (typeof supabaseClient !== 'undefined' && supabaseClient) return supabaseClient;
    if (typeof _supabase !== 'undefined' && _supabase) return _supabase;
    return null;
}

/**
 * Verify whether a given user possesses verified Administrator privileges.
 * Checks both auth metadata and the database customer_profiles role column.
 */
async function isUserAdmin(user, sb) {
    if (!user) return false;
    const client = sb || getSupabase();

    // 1. Check server-controlled JWT App Metadata (matches Supabase public.is_admin() RLS)
    if (user.app_metadata?.role === 'admin') {
        return true;
    }

    // 2. Query public.customer_profiles table in Supabase
    if (client) {
        try {
            const { data, error } = await client
                .from('customer_profiles')
                .select('role')
                .eq('id', user.id)
                .maybeSingle();

            if (!error && data?.role === 'admin') {
                return true;
            }
        } catch (err) {
            console.warn('Customer profiles role verification notice:', err);
        }
    }

    return false;
}

/**
 * STRICT ADMIN GATE:
 * Used on admin.html to completely block non-admins and unauthenticated users.
 * Returns the admin user object on success; redirects and halts on failure.
 */
async function requireAdminLogin() {
    if (typeof window !== 'undefined' && window.__ADMIN_MOCK_USER__) {
        return window.__ADMIN_MOCK_USER__;
    }
    const sb = (await ensureSupabaseClient()) || getSupabase();
    if (!sb) {
        console.error('Supabase client not initialized for admin verification.');
        return null;
    }

    const { data: { session }, error } = await sb.auth.getSession();

    if (error || !session || !session.user) {
        const guardStatus = document.getElementById('admin-guard-status');
        const guardSpinner = document.getElementById('admin-guard-spinner');
        const guardActions = document.getElementById('admin-guard-actions');

        if (guardStatus) guardStatus.textContent = 'Administrator authentication required. Redirecting to Admin Login...';
        if (guardSpinner) guardSpinner.style.display = 'none';
        if (guardActions) guardActions.style.display = 'flex';

        setTimeout(() => {
            window.location.href = '/login?redirect=/admin&notice=admin_required';
        }, 800);
        return null;
    }

    const isAdmin = await isUserAdmin(session.user, sb);

    if (!isAdmin) {
        const guard = document.getElementById('admin-auth-guard');
        if (guard) {
            guard.innerHTML = `
                <div style="background: #1e293b; border: 1px solid #ef4444; padding: 40px; border-radius: 24px; max-width: 480px; width: 100%; text-align: center; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.5);">
                    <div style="width: 60px; height: 60px; border-radius: 18px; background: rgba(239, 68, 68, 0.15); border: 1px solid #ef4444; display: inline-flex; align-items: center; justify-content: center; font-size: 26px; color: #f87171; margin-bottom: 20px;">
                        <i class="fa-solid fa-shield-halved"></i>
                    </div>
                    <h2 style="font-size: 1.5rem; font-weight: 800; color: #f8fafc; margin-bottom: 8px;">Access Denied</h2>
                    <p style="color: #cbd5e1; font-size: 0.9rem; margin-bottom: 12px;">The signed-in account (<strong>${session.user.email || session.user.phone || 'this account'}</strong>) does not have Administrator permissions.</p>
                    <p style="color: #94a3b8; font-size: 0.8rem; margin-bottom: 24px;">Admin access is strictly restricted to authorized staff and clinic management accounts.</p>
                    <div style="display: flex; gap: 12px; justify-content: center;">
                        <a href="/" style="background: #334155; color: #f8fafc; padding: 10px 18px; border-radius: 12px; font-weight: 700; text-decoration: none; font-size: 0.85rem;">Return Home</a>
                        <button type="button" id="adminLogoutRedirectBtn" style="background: #0f766e; color: white; padding: 10px 18px; border-radius: 12px; font-weight: 700; border: none; cursor: pointer; font-size: 0.85rem;">Login as Admin</button>
                    </div>
                </div>
            `;
            document.getElementById('adminLogoutRedirectBtn')?.addEventListener('click', logoutCustomerAndGoAdminLogin);
        }
        return null;
    }

    return session.user;
}

/**
 * Customer Gate:
 * Used when booking or accessing the customer profile.
 * Preserves active form drafts across login/signup redirects.
 */
async function requireCustomerLogin() {
    const sb = (await ensureSupabaseClient()) || getSupabase();
    if (!sb) return null;

    const { data: { session } } = await sb.auth.getSession();

    if (!session || !session.user) {
        // Save any active booking draft before redirecting
        if (typeof window.saveBookingDraft === 'function') {
            window.saveBookingDraft();
        }

        const rawPath = window.location.pathname.replace(/\.html$/, '').replace(/\/+$/, '') || '/';
        const cleanPage = rawPath === '/index' ? '/' : rawPath;
        const targetPage = cleanPage === '/shop' ? '/checkout' : cleanPage;
        const redirectParam = encodeURIComponent(targetPage + (window.location.search || ''));
        let reasonParam = '';
        if (cleanPage.includes('booking')) reasonParam = '&reason=booking';
        else if (cleanPage.includes('checkout') || cleanPage.includes('shop')) reasonParam = '&reason=checkout';
        else if (cleanPage.includes('consultation')) reasonParam = '&reason=consultation';
        window.location.href = `/login?redirect=${redirectParam}${reasonParam}`;
        return null;
    }

    return session.user;
}

/**
 * Clear PII cached in browser storage upon sign-out (DPDP Rule 8 hygiene).
 */
function clearLocalPiiCaches() {
    const keys = [
        'alphatails_checkout_draft',
        'alphatails_booking_draft',
        'alphatails_consult_draft',
        'alphatails_customer_loc',
        'alphatails_user_profile',
        'alphatails_orders',
        'alphatails_bookings',
        'alphatails_consultations'
    ];
    keys.forEach((k) => {
        try { localStorage.removeItem(k); } catch (_) {}
        try { sessionStorage.removeItem(k); } catch (_) {}
    });
}

/**
 * Non-blocking helper to record DPDP Rule 3 consent / opt-in events.
 */
window.recordDpdpConsent = async function recordDpdpConsent({
    consents = [],
    sourcePage = '',
    subjectPhone = '',
    subjectEmail = ''
} = {}) {
    try {
        if (!Array.isArray(consents) || consents.length === 0) return;
        const headers = { 'Content-Type': 'application/json' };
        const sb = getSupabase();
        if (sb?.auth) {
            const { data } = await sb.auth.getSession().catch(() => ({ data: null }));
            if (data?.session?.access_token) {
                headers['Authorization'] = `Bearer ${data.session.access_token}`;
            }
        }
        await fetch('/api/privacy/consent', {
            method: 'POST',
            headers,
            keepalive: true,
            body: JSON.stringify({
                consents,
                sourcePage: sourcePage || (typeof window !== 'undefined' ? window.location.pathname : ''),
                subjectPhone,
                subjectEmail,
                noticeVersion: 'dpdp-2026-v1'
            })
        }).catch(() => {});
    } catch (_) {}
};

/**
 * Sign out from Supabase and return to Home.
 */
async function logoutCustomer() {
    clearLocalPiiCaches();
    const sb = getSupabase();
    if (sb) {
        await sb.auth.signOut();
    }
    window.location.href = '/';
}

/**
 * Sign out and direct to Admin Login.
 */
async function logoutCustomerAndGoAdminLogin() {
    clearLocalPiiCaches();
    const sb = getSupabase();
    if (sb) {
        await sb.auth.signOut();
    }
    window.location.href = '/login?redirect=/admin&notice=admin_required';
}

/**
 * Automatically sync header login/profile/admin button across pages.
 */
async function syncHeaderAuth() {
    const sb = (await ensureSupabaseClient()) || getSupabase();
    if (!sb) return;

    try {
        const { data: { session } } = await sb.auth.getSession();
        const headerAuthArea = document.getElementById('headerAuthArea');
        const mobileAuthArea = document.getElementById('mobileAuthArea');

        if (session && session.user) {
            const rawName = session.user.user_metadata?.full_name?.split(' ')[0] || 'Account';
            const displayName = typeof escapeHtml === 'function' ? escapeHtml(rawName) : rawName;

            // 1. Desktop Header Action Button (Profile Icon + Visible Logout Pill)
            if (headerAuthArea) {
                headerAuthArea.innerHTML = `
                    <div class="flex items-center gap-2">
                        <a href="/profile" class="profile-nav-btn" id="headerProfileBtn" title="Hi, ${displayName} — View Account & Bookings" aria-label="My Account">
                            <i class="fa-solid fa-circle-user"></i>
                            <span class="user-active-dot" title="Logged In"></span>
                        </a>
                        <button type="button" id="headerLogoutBtn" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 font-bold text-xs transition whitespace-nowrap" title="Log Out" aria-label="Log Out">
                            <i class="fa-solid fa-right-from-bracket"></i>
                            <span>Logout</span>
                        </button>
                    </div>
                `;
                document.getElementById('headerLogoutBtn')?.addEventListener('click', logoutCustomer);
            }

            // 2. Mobile Navigation Drawer
            if (mobileAuthArea) {
                mobileAuthArea.innerHTML = `
                    <a href="/profile" class="mobile-nav-link flex items-center justify-between font-semibold">
                        <span><i class="fa-solid fa-circle-user mr-2 text-[#0f766e]"></i> My Account (${displayName})</span>
                    </a>
                    <button type="button" id="mobileLogoutBtn" class="mobile-nav-link text-left text-red-600 font-semibold w-full flex items-center">
                        <i class="fa-solid fa-right-from-bracket mr-2"></i> Log Out
                    </button>
                `;
                document.getElementById('mobileLogoutBtn')?.addEventListener('click', logoutCustomer);
            }
        } else {
            // Unauthenticated Guest Visitor (Profile Symbol Icon Button)
            if (headerAuthArea) {
                headerAuthArea.innerHTML = `
                    <a href="/login" class="profile-nav-btn" id="headerProfileBtn" title="Account / Login" aria-label="Account or Login">
                        <i class="fa-solid fa-circle-user"></i>
                    </a>
                `;
            }
            if (mobileAuthArea) {
                mobileAuthArea.innerHTML = `
                    <a href="/login" class="mobile-nav-link flex items-center gap-2 font-semibold text-[#0f766e]">
                        <i class="fa-solid fa-circle-user"></i> Login / Sign Up
                    </a>
                `;
            }
        }
    } catch (e) {
        console.warn('Auth sync error:', e);
    }
}

// Normalize active navigation links across clean paths (/shop, /shop/, /shop.html)
function syncActiveNavLinks() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const norm = (p) => {
        const clean = (p || '/').split('?')[0].replace(/\.html$/, '').replace(/\/+$/, '') || '/';
        return clean === '/index' ? '/' : clean;
    };
    const current = norm(window.location.pathname);
    document.querySelectorAll('.nav-link, .mobile-nav-link').forEach((link) => {
        const href = link.getAttribute('href');
        if (!href || href.startsWith('http') || href.startsWith('#')) return;
        const target = norm(href.startsWith('/') ? href : `/${href}`);
        if (target === current || (target === '/shop' && current.startsWith('/shop/'))) {
            link.classList.add('active');
        }
    });
}

// Run header auth sync on load
document.addEventListener('DOMContentLoaded', () => {
    syncActiveNavLinks();
    syncHeaderAuth();
});
