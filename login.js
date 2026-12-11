// login.js - Authentication Page Controller (Externalized for Strict CSP)

let mode = 'login'; // 'login' | 'signup'
let signupOtpSent = false;
let otpResendTimer = null;
const urlParams = new URLSearchParams(window.location.search);

function normalizeIndianPhoneE164(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const cleaned = raw.replace(/[\s().-]/g, '');
    if (/^\+[1-9]\d{6,14}$/.test(cleaned)) return cleaned;
    if (/^[6-9]\d{9}$/.test(cleaned)) return `+91${cleaned}`;
    if (/^0[6-9]\d{9}$/.test(cleaned)) return `+91${cleaned.slice(1)}`;
    if (/^91[6-9]\d{9}$/.test(cleaned)) return `+${cleaned}`;
    return null;
}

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
    const getOtpBtn = document.getElementById('getOtpBtn');
    const resendOtpBtn = document.getElementById('resendOtpBtn');
    const forgotPasswordBtn = document.getElementById('forgotPasswordBtn');
    const backToLoginBtn = document.getElementById('backToLoginBtn');

    if (tabLogin) tabLogin.addEventListener('click', () => switchTab('login'));
    if (tabSignup) tabSignup.addEventListener('click', () => switchTab('signup'));
    if (getOtpBtn) getOtpBtn.addEventListener('click', () => requestSignupOtp(false));
    if (resendOtpBtn) resendOtpBtn.addEventListener('click', () => requestSignupOtp(true));
    if (forgotPasswordBtn) {
        forgotPasswordBtn.addEventListener('click', () => {
            const idVal = document.getElementById('authIdentifier')?.value.trim() || '';
            switchTab('reset');
            const phoneInput = document.getElementById('authPhone');
            if (phoneInput && idVal && !idVal.includes('@')) {
                phoneInput.value = typeof window.toLocal10Phone === 'function' ? window.toLocal10Phone(idVal) : idVal.replace(/\D/g, '').slice(-10);
            }
        });
    }
    if (backToLoginBtn) backToLoginBtn.addEventListener('click', () => switchTab('login'));

    // 2. Form submission listener
    const authForm = document.getElementById('authForm');
    if (authForm) authForm.addEventListener('submit', handleAuth);

    // 3. Delegated click listeners on authMessage (Resend email / Switch to Login)
    const authMessage = document.getElementById('authMessage');
    if (authMessage) {
        authMessage.addEventListener('click', (e) => {
            const resendBtn = e.target.closest('[data-resend-email]');
            if (resendBtn) {
                resendConfirmation(resendBtn.getAttribute('data-resend-email'));
                return;
            }
            const switchLoginBtn = e.target.closest('[data-switch-login]');
            if (switchLoginBtn) {
                switchTab('login');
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
        } else if (redirectReason === 'checkout' || redirectTarget.includes('/checkout') || redirectTarget.includes('/shop')) {
            if (noticeTitle) noticeTitle.textContent = 'Order Details Saved!';
            if (noticeText) {
                noticeText.textContent = 'Please sign in or create an account to complete your order. Your cart and delivery details are preserved.';
            }
        } else if (redirectReason === 'consultation' || redirectTarget.includes('/consultation')) {
            if (noticeTitle) noticeTitle.textContent = 'Consultation Details Saved!';
            if (noticeText) {
                noticeText.textContent = 'Please sign in or create an account to confirm your vet consultation. Your filled details are preserved.';
            }
        }

        let activeDraft = bookingDraft;
        if (!activeDraft && (redirectReason === 'checkout' || redirectTarget.includes('/checkout'))) {
            try {
                const raw = localStorage.getItem('alphatails_checkout_draft');
                if (raw) activeDraft = JSON.parse(raw);
            } catch (_) {}
        } else if (!activeDraft && (redirectReason === 'consultation' || redirectTarget.includes('/consultation'))) {
            try {
                const raw = localStorage.getItem('alphatails_consult_draft');
                if (raw) {
                    const c = JSON.parse(raw);
                    activeDraft = { name: c.ownerName, phone: c.phone };
                }
            } catch (_) {}
        }

        if (activeDraft) {
            const idInput = document.getElementById('authIdentifier');
            const nameInput = document.getElementById('authName');
            const phoneInput = document.getElementById('authPhone');
            const emailInput = document.getElementById('authEmail');
            if (idInput && !idInput.value && (activeDraft.phone || activeDraft.email)) {
                const draftPhone = typeof window.toLocal10Phone === 'function'
                    ? window.toLocal10Phone(activeDraft.phone)
                    : String(activeDraft.phone || '').replace(/\D/g, '').slice(-10);
                const draftEmail = typeof window.sanitizeDisplayEmail === 'function'
                    ? window.sanitizeDisplayEmail(activeDraft.email)
                    : activeDraft.email;
                idInput.value = draftPhone || draftEmail || '';
            }
            if (nameInput && !nameInput.value && activeDraft.name) {
                nameInput.value = activeDraft.name;
            }
            if (phoneInput && !phoneInput.value && activeDraft.phone) {
                phoneInput.value = typeof window.toLocal10Phone === 'function'
                    ? window.toLocal10Phone(activeDraft.phone)
                    : String(activeDraft.phone || '').replace(/\D/g, '').slice(-10);
            }
            if (emailInput && !emailInput.value && activeDraft.email) {
                const cleanDraftEmail = typeof window.sanitizeDisplayEmail === 'function'
                    ? window.sanitizeDisplayEmail(activeDraft.email)
                    : activeDraft.email;
                if (cleanDraftEmail) emailInput.value = cleanDraftEmail;
            }
        }

        if (urlParams.get('mode') === 'signup') {
            switchTab('signup');
        }
    }
});

function startOtpResendCountdown() {
    const resendBtn = document.getElementById('resendOtpBtn');
    if (!resendBtn) return;
    if (otpResendTimer) clearInterval(otpResendTimer);
    let remaining = 30;
    resendBtn.disabled = true;
    resendBtn.textContent = `Resend OTP (${remaining}s)`;
    otpResendTimer = setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
            clearInterval(otpResendTimer);
            otpResendTimer = null;
            resendBtn.disabled = false;
            resendBtn.textContent = 'Resend OTP';
        } else {
            resendBtn.textContent = `Resend OTP (${remaining}s)`;
        }
    }, 1000);
}

function switchTab(selectedMode) {
    mode = selectedMode;
    signupOtpSent = false;
    if (otpResendTimer) {
        clearInterval(otpResendTimer);
        otpResendTimer = null;
    }

    const nameField = document.getElementById('nameField');
    const loginIdentifierField = document.getElementById('loginIdentifierField');
    const phoneField = document.getElementById('phoneField');
    const emailField = document.getElementById('emailField');
    const otpCodeField = document.getElementById('otpCodeField');
    const signupConsentBox = document.getElementById('signupConsentBox');
    const authAgeConfirm = document.getElementById('authAgeConfirm');
    const authMarketingOptIn = document.getElementById('authMarketingOptIn');
    const submitBtn = document.getElementById('authSubmitBtn');
    const tabLogin = document.getElementById('tabLogin');
    const tabSignup = document.getElementById('tabSignup');
    const authMessage = document.getElementById('authMessage');

    const authName = document.getElementById('authName');
    const authIdentifier = document.getElementById('authIdentifier');
    const authPhone = document.getElementById('authPhone');
    const authEmail = document.getElementById('authEmail');
    const authPassword = document.getElementById('authPassword');
    const authPasswordLabel = document.getElementById('authPasswordLabel');
    const forgotPasswordBtn = document.getElementById('forgotPasswordBtn');
    const backToLoginBtn = document.getElementById('backToLoginBtn');
    const getOtpBtn = document.getElementById('getOtpBtn');
    const authOtpCode = document.getElementById('authOtpCode');

    if (authMessage) authMessage.textContent = '';
    if (getOtpBtn) {
        getOtpBtn.disabled = false;
        getOtpBtn.textContent = 'Get OTP';
    }

    const activeCls = "py-2.5 text-xs sm:text-sm font-bold rounded-lg bg-white text-[#0f766e] shadow-sm transition";
    const idleCls = "py-2.5 text-xs sm:text-sm font-bold rounded-lg text-slate-500 hover:text-[#023047] transition";

    if (tabLogin) tabLogin.className = mode === 'login' ? activeCls : idleCls;
    if (tabSignup) tabSignup.className = mode === 'signup' ? activeCls : idleCls;

    if (mode === 'signup') {
        if (nameField) nameField.classList.remove('hidden');
        if (loginIdentifierField) loginIdentifierField.classList.add('hidden');
        if (phoneField) phoneField.classList.remove('hidden');
        if (emailField) emailField.classList.remove('hidden');
        if (otpCodeField) otpCodeField.classList.add('hidden');
        if (signupConsentBox) signupConsentBox.classList.remove('hidden');
        if (forgotPasswordBtn) forgotPasswordBtn.classList.add('hidden');
        if (backToLoginBtn) backToLoginBtn.classList.add('hidden');

        if (authName) authName.required = true;
        if (authIdentifier) authIdentifier.required = false;
        if (authPhone) authPhone.required = true;
        if (authEmail) authEmail.required = false;
        if (authPassword) {
            authPassword.required = true;
            authPassword.placeholder = 'Minimum 6 characters';
        }
        if (authPasswordLabel) authPasswordLabel.innerHTML = 'Password <span class="text-red-500">*</span>';
        if (authAgeConfirm) authAgeConfirm.checked = false;
        if (authMarketingOptIn) authMarketingOptIn.checked = false;
        if (authOtpCode) {
            authOtpCode.required = false;
            authOtpCode.value = '';
        }
        if (submitBtn) submitBtn.textContent = 'Create Account';
    } else if (mode === 'reset') {
        if (nameField) nameField.classList.add('hidden');
        if (loginIdentifierField) loginIdentifierField.classList.add('hidden');
        if (phoneField) phoneField.classList.remove('hidden');
        if (emailField) emailField.classList.add('hidden');
        if (otpCodeField) otpCodeField.classList.add('hidden');
        if (signupConsentBox) signupConsentBox.classList.add('hidden');
        if (forgotPasswordBtn) forgotPasswordBtn.classList.add('hidden');
        if (backToLoginBtn) backToLoginBtn.classList.remove('hidden');

        if (authName) authName.required = false;
        if (authIdentifier) authIdentifier.required = false;
        if (authPhone) authPhone.required = true;
        if (authEmail) authEmail.required = false;
        if (authPassword) {
            authPassword.required = true;
            authPassword.value = '';
            authPassword.placeholder = 'Enter new password (min 6 chars)';
        }
        if (authPasswordLabel) authPasswordLabel.innerHTML = 'New Password <span class="text-red-500">*</span>';
        if (authOtpCode) {
            authOtpCode.required = false;
            authOtpCode.value = '';
        }
        if (submitBtn) submitBtn.textContent = 'Reset Password & Login';
    } else {
        if (nameField) nameField.classList.add('hidden');
        if (loginIdentifierField) loginIdentifierField.classList.remove('hidden');
        if (phoneField) phoneField.classList.add('hidden');
        if (emailField) emailField.classList.add('hidden');
        if (otpCodeField) otpCodeField.classList.add('hidden');
        if (signupConsentBox) signupConsentBox.classList.add('hidden');
        if (forgotPasswordBtn) forgotPasswordBtn.classList.toggle('hidden', isAdminRequested);
        if (backToLoginBtn) backToLoginBtn.classList.add('hidden');

        if (authName) authName.required = false;
        if (authIdentifier) authIdentifier.required = true;
        if (authPhone) authPhone.required = false;
        if (authEmail) authEmail.required = false;
        if (authPassword) {
            authPassword.required = true;
            authPassword.placeholder = 'Minimum 6 characters';
        }
        if (authPasswordLabel) authPasswordLabel.innerHTML = 'Password <span class="text-red-500">*</span>';
        if (authOtpCode) {
            authOtpCode.required = false;
            authOtpCode.value = '';
        }
        if (submitBtn) submitBtn.textContent = 'Login to AlphaTails';
    }
}

function redirectExistingCustomerToLogin(rawPhone, msgEl) {
    const local10 = typeof window.toLocal10Phone === 'function'
        ? window.toLocal10Phone(rawPhone)
        : String(rawPhone || '').replace(/\D/g, '').slice(-10);
    switchTab('login');
    const idInput = document.getElementById('authIdentifier');
    const pwInput = document.getElementById('authPassword');
    if (idInput && local10) idInput.value = local10;
    if (pwInput) pwInput.focus();
    if (msgEl) {
        msgEl.className = "text-xs text-center font-bold text-amber-800 mt-2";
        msgEl.innerHTML = `
            <div class="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-1">
                <p>Account already exists for this WhatsApp number. Please log in (or use Forgot Password).</p>
            </div>
        `;
    }
}

async function requestSignupOtp(isResend = false) {
    const isReset = mode === 'reset';
    const fullName = document.getElementById('authName')?.value.trim() || '';
    const rawPhone = document.getElementById('authPhone')?.value.trim() || '';
    const optionalEmail = document.getElementById('authEmail')?.value.trim() || '';
    const password = document.getElementById('authPassword')?.value || '';
    const msgEl = document.getElementById('authMessage');
    const getOtpBtn = document.getElementById('getOtpBtn');
    const submitBtn = document.getElementById('authSubmitBtn');
    const otpCodeField = document.getElementById('otpCodeField');
    const authOtpCode = document.getElementById('authOtpCode');

    if (!isReset && (!fullName || fullName.length < 2)) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = "Please enter your full name.";
        }
        return;
    }

    const normalizedPhone = normalizeIndianPhoneE164(rawPhone);
    if (!normalizedPhone) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = "Please enter a valid 10-digit WhatsApp mobile number (e.g. 9876543210).";
        }
        return;
    }

    if (!password || password.length < 6) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = isReset
                ? "Please enter a new password of at least 6 characters."
                : "Password is mandatory and must be at least 6 characters.";
        }
        return;
    }

    if (!isReset) {
        const ageChecked = Boolean(document.getElementById('authAgeConfirm')?.checked);
        if (!ageChecked) {
            if (msgEl) {
                msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
                msgEl.textContent = "Please confirm that you are 18 years or older to create an account.";
            }
            return;
        }
    }

    const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) || window.supabaseClient || getSupabase();
    if (!sb) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = "Authentication service unavailable. Please check your network.";
        }
        return;
    }

    if (getOtpBtn) {
        getOtpBtn.disabled = true;
        getOtpBtn.textContent = isResend ? 'Resending...' : 'Sending...';
    }
    if (submitBtn) submitBtn.disabled = true;
    if (msgEl) msgEl.textContent = '';

    try {
        const otpMode = isReset ? 'reset' : (isResend && signupOtpSent ? 'resend' : 'signup');
        const res = await fetch('/api/auth/send-whatsapp-otp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                phone: normalizedPhone,
                fullName: isReset ? '' : fullName,
                email: isReset ? '' : optionalEmail,
                mode: otpMode
            })
        });
        const data = await res.json().catch(() => ({}));

        if (!isReset && (res.status === 409 || data.error === 'PHONE_ALREADY_EXISTS')) {
            redirectExistingCustomerToLogin(rawPhone, msgEl);
            return;
        }

        if (!res.ok || !data.ok) {
            throw new Error(data.message || data.reason || 'Unable to send WhatsApp OTP.');
        }

        signupOtpSent = true;
        if (otpCodeField) otpCodeField.classList.remove('hidden');
        if (authOtpCode) {
            authOtpCode.required = true;
            authOtpCode.focus();
        }
        startOtpResendCountdown();

        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-teal-700 mt-2";
            msgEl.textContent = isReset
                ? `WhatsApp reset OTP sent to ${normalizedPhone}. Enter the 6-digit code to reset your password.`
                : `WhatsApp OTP sent to ${normalizedPhone}. Enter the 6-digit code once to complete signup.`;
        }
        if (submitBtn) submitBtn.textContent = isReset ? 'Reset Password & Login' : 'Create Account';
    } catch (err) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = err.message || 'Unable to send WhatsApp OTP.';
        }
    } finally {
        if (getOtpBtn) {
            getOtpBtn.disabled = false;
            getOtpBtn.textContent = signupOtpSent ? 'OTP Sent' : 'Get OTP';
        }
        if (submitBtn) submitBtn.disabled = false;
    }
}

async function verifySignupOtp() {
    const isReset = mode === 'reset';
    const fullName = document.getElementById('authName')?.value.trim() || '';
    const rawPhone = document.getElementById('authPhone')?.value.trim() || '';
    const optionalEmail = document.getElementById('authEmail')?.value.trim() || '';
    const password = document.getElementById('authPassword')?.value || '';
    const token = document.getElementById('authOtpCode')?.value.trim() || '';
    const msgEl = document.getElementById('authMessage');
    const submitBtn = document.getElementById('authSubmitBtn');

    const normalizedPhone = normalizeIndianPhoneE164(rawPhone);
    if (!normalizedPhone) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = "Invalid WhatsApp mobile number.";
        }
        return;
    }
    if (!/^\d{6}$/.test(token)) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = "Please enter the 6-digit WhatsApp OTP code.";
        }
        return;
    }

    if (!isReset) {
        const ageChecked = Boolean(document.getElementById('authAgeConfirm')?.checked);
        if (!ageChecked) {
            if (msgEl) {
                msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
                msgEl.textContent = "Please confirm that you are 18 years or older to create an account.";
            }
            return;
        }
    }

    const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) || window.supabaseClient || getSupabase();
    if (!sb) return;

    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-2"></i> Verifying WhatsApp OTP...`;
    }

    try {
        const verifyRes = await fetch('/api/auth/verify-whatsapp-otp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                phone: normalizedPhone,
                token,
                password,
                fullName: isReset ? '' : fullName,
                email: isReset ? '' : optionalEmail,
                mode: isReset ? 'reset' : 'signup'
            })
        });
        const verifyData = await verifyRes.json().catch(() => ({}));
        if (!isReset && (verifyRes.status === 409 || verifyData.error === 'PHONE_ALREADY_EXISTS')) {
            redirectExistingCustomerToLogin(rawPhone, msgEl);
            return;
        }
        const hasSessionPayload =
            Boolean(verifyData.token_hash) ||
            Boolean(verifyData.access_token && verifyData.refresh_token) ||
            verifyData.auth_mode === 'phone_password';
        if (!verifyRes.ok || !verifyData.ok || !hasSessionPayload) {
            throw new Error(verifyData.message || 'Invalid or expired WhatsApp OTP code.');
        }

        let sessionErr = null;
        if (verifyData.access_token && verifyData.refresh_token) {
            const res = await sb.auth.setSession({
                access_token: verifyData.access_token,
                refresh_token: verifyData.refresh_token
            });
            sessionErr = res.error;
        } else if ((verifyData.auth_phone || verifyData.phone) && password) {
            const loginPhone = verifyData.auth_phone || normalizeIndianPhoneE164(verifyData.phone);
            const res = await sb.auth.signInWithPassword({
                phone: loginPhone,
                password
            });
            sessionErr = res.error;
        } else {
            const res = await sb.auth.verifyOtp({
                token_hash: verifyData.token_hash,
                type: 'magiclink'
            });
            sessionErr = res.error;
        }
        if (sessionErr) throw sessionErr;

        if (!isReset && typeof window.recordDpdpConsent === 'function') {
            const mktOptIn = Boolean(document.getElementById('authMarketingOptIn')?.checked);
            await window.recordDpdpConsent({
                consents: [
                    { purpose: 'signup_age_18_plus', consented: true },
                    { purpose: 'marketing_whatsapp', consented: mktOptIn }
                ],
                sourcePage: '/login',
                subjectPhone: normalizedPhone,
                subjectEmail: optionalEmail
            });
        }

        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-teal-700 mt-2";
            msgEl.innerHTML = isReset
                ? `<i class="fa-solid fa-circle-check mr-1"></i> Password updated! Signing you in...`
                : `<i class="fa-solid fa-circle-check mr-1"></i> WhatsApp verified! Redirecting...`;
        }

        let target = redirectTarget && redirectTarget !== '/login' ? redirectTarget : '/profile';
        if (target.includes('/booking') && !target.includes('resumed=')) {
            target += (target.includes('?') ? '&' : '?') + 'resumed=1';
        }
        setTimeout(() => { window.location.href = target; }, 700);
    } catch (err) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = err.message || 'Invalid or expired OTP code.';
        }
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = isReset ? 'Reset Password & Login' : 'Create Account';
        }
    }
}

async function handleAuth(event) {
    event.preventDefault();

    if (mode === 'signup' || mode === 'reset') {
        if (!signupOtpSent) {
            return requestSignupOtp(false);
        }
        return verifySignupOtp();
    }

    const identifier = document.getElementById('authIdentifier')?.value.trim() || '';
    const password = document.getElementById('authPassword')?.value || '';
    const msgEl = document.getElementById('authMessage');
    const btn = document.getElementById('authSubmitBtn');
    const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) || window.supabaseClient || getSupabase();

    btn.disabled = true;
    btn.innerHTML = isAdminRequested
        ? `<i class="fa-solid fa-spinner fa-spin mr-2"></i> Verifying credentials...`
        : `<i class="fa-solid fa-spinner fa-spin mr-2"></i> Signing you in...`;
    msgEl.textContent = '';

    try {
        if (!sb) throw new Error('Authentication service unavailable. Please check your network.');

        let result;
        const normalizedPhone = !identifier.includes('@') ? normalizeIndianPhoneE164(identifier) : null;
        if (normalizedPhone) {
            result = await sb.auth.signInWithPassword({ phone: normalizedPhone, password });
        } else {
            result = await sb.auth.signInWithPassword({ email: identifier, password });
        }

        if (result.error) throw result.error;

        const user = result.data.user;
        const isAdmin = await isUserAdmin(user, sb);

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

        if (isAdmin) {
            msgEl.className = "text-xs text-center font-bold text-teal-700 mt-2";
            msgEl.innerHTML = `<i class="fa-solid fa-shield-halved mr-1"></i> Welcome Admin! Redirecting to Admin Portal...`;
            setTimeout(() => { window.location.href = '/admin'; }, 800);
        } else {
            msgEl.className = "text-xs text-center font-bold text-teal-700 mt-2";
            const isBookingResume = redirectTarget && redirectTarget.includes('/booking');
            msgEl.innerHTML = isBookingResume
                ? '<i class="fa-solid fa-circle-check mr-1"></i> Welcome back! Returning to your booking...'
                : '<i class="fa-solid fa-circle-check mr-1"></i> Welcome back! Signing you in...';

            let target = redirectTarget && redirectTarget !== '/login' ? redirectTarget : '/profile';
            if (target.includes('/booking') && !target.includes('resumed=')) {
                target += (target.includes('?') ? '&' : '?') + 'resumed=1';
            }
            setTimeout(() => { window.location.href = target; }, 800);
        }
    } catch (err) {
        msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
        if (err.message && err.message.toLowerCase().includes('email not confirmed')) {
            const safeEmail = escapeHtml(identifier);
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
                friendlyError = 'Incorrect mobile/email or password. Please try again.';
            } else if (errLower.includes('password should be at least')) {
                friendlyError = 'Password must be at least 6 characters.';
            }
            msgEl.textContent = friendlyError;
        }
        btn.disabled = false;
        btn.innerHTML = isAdminRequested
            ? `<i class="fa-solid fa-shield-halved mr-1.5"></i> Authenticate as Admin`
            : `<span>Login to AlphaTails</span>`;
    }
}

async function resendConfirmation(email) {
    const msgEl = document.getElementById('authMessage');
    try {
        const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) || window.supabaseClient || getSupabase();
        if (!sb) throw new Error('Supabase client unavailable.');
        const { error } = await sb.auth.resend({
            type: 'signup',
            email: email
        });
        if (error) throw error;
        msgEl.className = "text-xs text-center font-bold text-teal-700 mt-2";
        msgEl.innerHTML = `<i class="fa-solid fa-circle-check mr-1"></i> Confirmation email re-sent! Please check your inbox.`;
    } catch (e) {
        msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
        msgEl.textContent = e.message || 'Failed to resend confirmation email.';
    }
}
