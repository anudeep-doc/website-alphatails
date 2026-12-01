// login.js - Authentication Page Controller (Externalized for Strict CSP)

let mode = 'login';
const urlParams = new URLSearchParams(window.location.search);

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// Strict Open-Redirect Defense: only permit approved relative paths
function getSafeRedirect(rawTarget) {
    if (!rawTarget) return '/profile';
    // Disallow protocol-relative, javascript:, data:, or any absolute URL
    if (rawTarget.startsWith('//') || /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(rawTarget) || rawTarget.includes('\\')) {
        return '/profile';
    }
    const allowedPages = [
        '', 'index', 'booking', 'consultation', 'shop',
        'about', 'contact', 'profile', 'admin', 'checkout', 'security'
    ];
    const [rawPath, query] = rawTarget.split('?');
    const normalizedSlug = rawPath.replace(/^\/+/, '').replace(/\.html$/, '').replace(/\/+$/, '');
    if (allowedPages.includes(normalizedSlug) || normalizedSlug.startsWith('shop/')) {
        const cleanPath = (normalizedSlug === '' || normalizedSlug === 'index') ? '/' : `/${normalizedSlug}`;
        return query ? `${cleanPath}?${query}` : cleanPath;
    }
    return '/profile';
}

const rawRedirectParam = urlParams.get('redirect') || '';
const redirectTarget = getSafeRedirect(rawRedirectParam);
const redirectReason = urlParams.get('reason') || '';
const isAdminRequested = redirectTarget === '/admin' || urlParams.get('notice') === 'admin_required';

document.addEventListener('DOMContentLoaded', async () => {
    if (typeof window.ensureSupabaseClient === 'function') {
        await window.ensureSupabaseClient();
    }
    // 1. Tab switching event listeners
    const tabLogin = document.getElementById('tabLogin');
    const tabSignup = document.getElementById('tabSignup');
    if (tabLogin) tabLogin.addEventListener('click', () => switchTab('login'));
    if (tabSignup) tabSignup.addEventListener('click', () => switchTab('signup'));

    // 2. Form submission listener
    const authForm = document.getElementById('authForm');
    if (authForm) authForm.addEventListener('submit', handleAuth);

    // 3. Resend email click listener (event delegation on authMessage)
    const authMessage = document.getElementById('authMessage');
    if (authMessage) {
        authMessage.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-resend-email]');
            if (btn) {
                const email = btn.getAttribute('data-resend-email');
                resendConfirmation(email);
            }
        });
    }

    // 4. Check for saved booking draft
    let bookingDraft = null;
    try {
        const draftRaw = sessionStorage.getItem('alphatails_booking_draft') || localStorage.getItem('alphatails_booking_draft');
        if (draftRaw) bookingDraft = JSON.parse(draftRaw);
    } catch (e) {}

    if (isAdminRequested) {
        // Configure UI specifically for Administrator Login
        const adminNoticeBanner = document.getElementById('adminNoticeBanner');
        const authSubtitle = document.getElementById('authSubtitle');
        const authSubmitBtn = document.getElementById('authSubmitBtn');
        const authTabsContainer = document.getElementById('authTabsContainer');
        const adminToggleLink = document.getElementById('adminToggleLink');

        if (adminNoticeBanner) adminNoticeBanner.classList.remove('hidden');
        if (authSubtitle) authSubtitle.textContent = 'Administrator Security Verification';
        if (authSubmitBtn) authSubmitBtn.innerHTML = `<i class="fa-solid fa-shield-halved mr-1.5"></i> Authenticate as Admin`;
        if (authTabsContainer) authTabsContainer.classList.add('hidden');
        if (adminToggleLink) {
            adminToggleLink.href = '/login';
            adminToggleLink.innerHTML = `<i class="fa-solid fa-user"></i> Customer Login`;
        }
    } else if (redirectTarget || redirectReason) {
        const noticeBanner = document.getElementById('customerNoticeBanner');
        const noticeTitle = document.getElementById('customerNoticeTitle');
        const noticeText = document.getElementById('customerNoticeText');
        if (noticeBanner) noticeBanner.classList.remove('hidden');

        if (redirectReason === 'booking' || redirectTarget.includes('/booking')) {
            if (noticeTitle) noticeTitle.textContent = 'Appointment Details Saved!';
            if (noticeText) {
                const serviceName = bookingDraft?.service ? ` for "${escapeHtml(bookingDraft.service)}"` : '';
                noticeText.textContent = `Please sign in or create an account to confirm your appointment${serviceName}. We've preserved your filled details so you can continue immediately.`;
            }
        }

        // Pre-fill email or name if saved in draft
        if (bookingDraft) {
            const emailInput = document.getElementById('authEmail');
            const nameInput = document.getElementById('authName');
            if (emailInput && !emailInput.value && bookingDraft.email) {
                emailInput.value = bookingDraft.email;
            }
            if (nameInput && !nameInput.value && bookingDraft.name) {
                nameInput.value = bookingDraft.name;
            }
        }

        // If user was prompted for signup
        if (urlParams.get('mode') === 'signup') {
            switchTab('signup');
        }
    }
});

function switchTab(selectedMode) {
    mode = selectedMode;
    const nameField = document.getElementById('nameField');
    const submitBtn = document.getElementById('authSubmitBtn');
    const tabLogin = document.getElementById('tabLogin');
    const tabSignup = document.getElementById('tabSignup');
    const authMessage = document.getElementById('authMessage');
    const authName = document.getElementById('authName');
    if (authMessage) authMessage.textContent = '';

    if (mode === 'signup') {
        if (nameField) nameField.classList.remove('hidden');
        if (authName) authName.required = true;
        if (submitBtn) submitBtn.textContent = 'Create Account';
        if (tabSignup) tabSignup.className = "py-2.5 text-xs sm:text-sm font-bold rounded-lg bg-white text-[#0f766e] shadow-sm transition";
        if (tabLogin) tabLogin.className = "py-2.5 text-xs sm:text-sm font-bold rounded-lg text-slate-500 hover:text-[#023047] transition";
    } else {
        if (nameField) nameField.classList.add('hidden');
        if (authName) authName.required = false;
        if (submitBtn) submitBtn.textContent = 'Login to AlphaTails';
        if (tabLogin) tabLogin.className = "py-2.5 text-xs sm:text-sm font-bold rounded-lg bg-white text-[#0f766e] shadow-sm transition";
        if (tabSignup) tabSignup.className = "py-2.5 text-xs sm:text-sm font-bold rounded-lg text-slate-500 hover:text-[#023047] transition";
    }
}

async function handleAuth(event) {
    event.preventDefault();
    const email = document.getElementById('authEmail').value.trim();
    const password = document.getElementById('authPassword').value;
    const fullName = document.getElementById('authName').value.trim();
    const msgEl = document.getElementById('authMessage');
    const btn = document.getElementById('authSubmitBtn');
    const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) || window.supabaseClient || getSupabase();

    btn.disabled = true;
    btn.innerHTML = isAdminRequested 
        ? `<i class="fa-solid fa-spinner fa-spin mr-2"></i> Verifying credentials...` 
        : (mode === 'signup' 
            ? `<i class="fa-solid fa-spinner fa-spin mr-2"></i> Creating your account...` 
            : `<i class="fa-solid fa-spinner fa-spin mr-2"></i> Signing you in...`);
    msgEl.textContent = '';

    try {
        if (!sb) throw new Error('Authentication service unavailable. Please check your network.');

        let result;
        if (mode === 'signup') {
            result = await sb.auth.signUp({
                email,
                password,
                options: { data: { full_name: fullName, role: 'customer' } }
            });

            if (result.error) throw result.error;

            if (!result.data?.session) {
                msgEl.className = "text-xs text-center font-bold text-teal-700 mt-2";
                msgEl.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1"></i> Preparing your account...`;
                
                const signInRes = await sb.auth.signInWithPassword({ email, password });
                if (!signInRes.error && signInRes.data?.session) {
                    result = signInRes;
                } else if (signInRes.error) {
                    console.warn("Post-signup sign in attempt:", signInRes.error);
                    if (signInRes.error.message?.toLowerCase().includes('email not confirmed')) {
                        throw signInRes.error;
                    }
                }
            }
        } else {
            result = await sb.auth.signInWithPassword({ email, password });
        }

        if (result.error) throw result.error;

        const user = result.data.user;
        const isAdmin = await isUserAdmin(user, sb);

        // 1. If user is trying to access the Admin Portal
        if (isAdminRequested) {
            if (isAdmin) {
                msgEl.className = "text-xs text-center font-bold text-teal-700 mt-2";
                msgEl.innerHTML = `<i class="fa-solid fa-circle-check mr-1"></i> Admin verified! Redirecting to Portal...`;
                setTimeout(() => { window.location.href = '/admin'; }, 800);
                return;
            } else {
                await sb.auth.signOut();
                throw new Error('Access Denied: This account is not registered as an Administrator.');
            }
        }

        // 2. Regular Login (Customer or Admin)
        if (isAdmin) {
            msgEl.className = "text-xs text-center font-bold text-teal-700 mt-2";
            msgEl.innerHTML = `<i class="fa-solid fa-shield-halved mr-1"></i> Welcome Admin! Redirecting to Admin Portal...`;
            setTimeout(() => { window.location.href = '/admin'; }, 800);
        } else {
            msgEl.className = "text-xs text-center font-bold text-teal-700 mt-2";
            const isBookingResume = redirectTarget && redirectTarget.includes('/booking');
            msgEl.innerHTML = mode === 'signup' 
                ? (isBookingResume 
                    ? '<i class="fa-solid fa-circle-check mr-1"></i> Account created! Returning to your booking...' 
                    : '<i class="fa-solid fa-circle-check mr-1"></i> Account created! Welcome to AlphaTails.') 
                : (isBookingResume 
                    ? '<i class="fa-solid fa-circle-check mr-1"></i> Welcome back! Returning to your booking...' 
                    : '<i class="fa-solid fa-circle-check mr-1"></i> Welcome back! Signing you in...');

            let target = redirectTarget && redirectTarget !== '/login' ? redirectTarget : '/profile';
            if (target.includes('/booking') && !target.includes('resumed=')) {
                target += (target.includes('?') ? '&' : '?') + 'resumed=1';
            }
            setTimeout(() => { window.location.href = target; }, 800);
        }

    } catch (err) {
        msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
        if (err.message && err.message.toLowerCase().includes('email not confirmed')) {
            const safeEmail = escapeHtml(email);
            msgEl.innerHTML = `
                <div class="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 text-left mt-2 space-y-1.5">
                    <div class="font-bold flex items-center gap-1.5 text-amber-800">
                        <i class="fa-solid fa-envelope-open-text"></i> Email Verification Needed
                    </div>
                    <p class="text-xs text-amber-700 leading-relaxed">
                        Please check your email inbox (and spam folder) for a verification link to activate your account.
                    </p>
                    <button type="button" data-resend-email="${safeEmail}" class="text-xs font-bold text-[#0f766e] hover:text-[#0b534d] underline mt-1 inline-flex items-center gap-1">
                        <i class="fa-solid fa-paper-plane"></i> Resend verification email
                    </button>
                </div>
            `;
        } else {
            let friendlyError = err.message || 'Unable to sign in. Please verify your credentials.';
            const errLower = friendlyError.toLowerCase();
            if (errLower.includes('invalid login credentials')) {
                friendlyError = 'Incorrect email or password. Please try again.';
            } else if (errLower.includes('user already registered')) {
                friendlyError = 'An account with this email already exists. Please log in.';
            } else if (errLower.includes('password should be at least')) {
                friendlyError = 'Password must be at least 6 characters.';
            }
            msgEl.textContent = friendlyError;
        }
        btn.disabled = false;
        btn.innerHTML = isAdminRequested 
            ? `<i class="fa-solid fa-shield-halved mr-1.5"></i> Authenticate as Admin` 
            : (mode === 'signup' ? 'Create Account' : 'Login to AlphaTails');
    }
}

async function resendConfirmation(email) {
    if (!email) return;
    const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) || window.supabaseClient || getSupabase();
    if (!sb) return;
    try {
        const { error } = await sb.auth.resend({ type: 'signup', email });
        if (error) throw error;
        alert('Verification email has been resent to ' + email + '! Please check your inbox and spam folder.');
    } catch (e) {
        alert('Unable to resend verification email right now. Please try again in a few moments.');
    }
}
