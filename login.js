// login.js - Authentication Page Controller (Externalized for Strict CSP)

let mode = 'login'; // 'login' | 'signup' | 'otp'
let otpStep = 'request'; // 'request' | 'verify'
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
    const tabOtp = document.getElementById('tabOtp');
    const resendOtpBtn = document.getElementById('resendOtpBtn');
    if (tabLogin) tabLogin.addEventListener('click', () => switchTab('login'));
    if (tabSignup) tabSignup.addEventListener('click', () => switchTab('signup'));
    if (tabOtp) tabOtp.addEventListener('click', () => switchTab('otp'));
    if (resendOtpBtn) resendOtpBtn.addEventListener('click', () => requestMobileOtp(true));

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
    otpStep = 'request';
    if (otpResendTimer) {
        clearInterval(otpResendTimer);
        otpResendTimer = null;
    }

    const nameField = document.getElementById('nameField');
    const nameOptionalTag = document.getElementById('nameOptionalTag');
    const emailField = document.getElementById('emailField');
    const passwordField = document.getElementById('passwordField');
    const phoneField = document.getElementById('phoneField');
    const otpCodeField = document.getElementById('otpCodeField');
    const submitBtn = document.getElementById('authSubmitBtn');
    const tabLogin = document.getElementById('tabLogin');
    const tabSignup = document.getElementById('tabSignup');
    const tabOtp = document.getElementById('tabOtp');
    const authMessage = document.getElementById('authMessage');
    const authName = document.getElementById('authName');
    const authEmail = document.getElementById('authEmail');
    const authPassword = document.getElementById('authPassword');
    const authPhone = document.getElementById('authPhone');
    const authOtpCode = document.getElementById('authOtpCode');

    if (authMessage) authMessage.textContent = '';

    const activeCls = "py-2.5 text-xs sm:text-sm font-bold rounded-lg bg-white text-[#0f766e] shadow-sm transition";
    const idleCls = "py-2.5 text-xs sm:text-sm font-bold rounded-lg text-slate-500 hover:text-[#023047] transition";

    if (tabLogin) tabLogin.className = mode === 'login' ? activeCls : idleCls;
    if (tabSignup) tabSignup.className = mode === 'signup' ? activeCls : idleCls;
    if (tabOtp) tabOtp.className = mode === 'otp' ? activeCls : idleCls;

    if (mode === 'otp') {
        if (nameField) nameField.classList.remove('hidden');
        if (nameOptionalTag) nameOptionalTag.classList.remove('hidden');
        if (emailField) emailField.classList.add('hidden');
        if (passwordField) passwordField.classList.add('hidden');
        if (phoneField) phoneField.classList.remove('hidden');
        if (otpCodeField) otpCodeField.classList.add('hidden');
        if (authName) authName.required = false;
        if (authEmail) authEmail.required = false;
        if (authPassword) authPassword.required = false;
        if (authPhone) authPhone.required = true;
        if (authOtpCode) {
            authOtpCode.required = false;
            authOtpCode.value = '';
        }
        if (submitBtn) submitBtn.innerHTML = `<i class="fa-solid fa-mobile-screen-button mr-1.5"></i> Send Mobile OTP`;
    } else if (mode === 'signup') {
        if (nameField) nameField.classList.remove('hidden');
        if (nameOptionalTag) nameOptionalTag.classList.add('hidden');
        if (emailField) emailField.classList.remove('hidden');
        if (passwordField) passwordField.classList.remove('hidden');
        if (phoneField) phoneField.classList.add('hidden');
        if (otpCodeField) otpCodeField.classList.add('hidden');
        if (authName) authName.required = true;
        if (authEmail) authEmail.required = true;
        if (authPassword) authPassword.required = true;
        if (authPhone) authPhone.required = false;
        if (authOtpCode) authOtpCode.required = false;
        if (submitBtn) submitBtn.textContent = 'Create Account';
    } else {
        if (nameField) nameField.classList.add('hidden');
        if (nameOptionalTag) nameOptionalTag.classList.add('hidden');
        if (emailField) emailField.classList.remove('hidden');
        if (passwordField) passwordField.classList.remove('hidden');
        if (phoneField) phoneField.classList.add('hidden');
        if (otpCodeField) otpCodeField.classList.add('hidden');
        if (authName) authName.required = false;
        if (authEmail) authEmail.required = true;
        if (authPassword) authPassword.required = true;
        if (authPhone) authPhone.required = false;
        if (authOtpCode) authOtpCode.required = false;
        if (submitBtn) submitBtn.textContent = 'Login to AlphaTails';
    }
}

async function requestMobileOtp(isResend = false) {
    const rawPhone = document.getElementById('authPhone')?.value.trim() || '';
    const fullName = document.getElementById('authName')?.value.trim() || '';
    const msgEl = document.getElementById('authMessage');
    const btn = document.getElementById('authSubmitBtn');
    const otpCodeField = document.getElementById('otpCodeField');
    const authOtpCode = document.getElementById('authOtpCode');

    const normalizedPhone = normalizeIndianPhoneE164(rawPhone);
    if (!normalizedPhone) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = "Please enter a valid 10-digit Indian mobile number (e.g. 9876543210).";
        }
        return;
    }

    const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) || window.supabaseClient || getSupabase();
    if (!sb) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = "Authentication service unavailable. Please check your network.";
        }
        return;
    }

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-2"></i> ${isResend ? 'Resending OTP...' : 'Sending OTP...'}`;
    }
    if (msgEl) msgEl.textContent = '';

    try {
        const otpOptions = fullName ? { data: { full_name: fullName } } : undefined;
        const { error } = await sb.auth.signInWithOtp({
            phone: normalizedPhone,
            ...(otpOptions ? { options: otpOptions } : {})
        });
        if (error) throw error;

        otpStep = 'verify';
        if (otpCodeField) otpCodeField.classList.remove('hidden');
        if (authOtpCode) {
            authOtpCode.required = true;
            authOtpCode.focus();
        }
        startOtpResendCountdown();

        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-teal-700 mt-2";
            msgEl.textContent = `OTP sent to ${normalizedPhone}. Enter the 6-digit code below.`;
        }
        if (btn) {
            btn.innerHTML = `<i class="fa-solid fa-shield-check mr-1.5"></i> Verify OTP & Continue`;
        }
    } catch (err) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = err.message || 'Unable to send OTP. Ensure Phone Auth is enabled in Supabase.';
        }
        if (btn && otpStep === 'request') {
            btn.innerHTML = `<i class="fa-solid fa-mobile-screen-button mr-1.5"></i> Send Mobile OTP`;
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function verifyMobileOtp() {
    const rawPhone = document.getElementById('authPhone')?.value.trim() || '';
    const fullName = document.getElementById('authName')?.value.trim() || '';
    const token = document.getElementById('authOtpCode')?.value.trim() || '';
    const msgEl = document.getElementById('authMessage');
    const btn = document.getElementById('authSubmitBtn');

    const normalizedPhone = normalizeIndianPhoneE164(rawPhone);
    if (!normalizedPhone) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = "Invalid mobile number.";
        }
        return;
    }
    if (!/^\d{6}$/.test(token)) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = "Please enter the 6-digit OTP code.";
        }
        return;
    }

    const sb = (typeof window.ensureSupabaseClient === 'function' ? await window.ensureSupabaseClient() : null) || window.supabaseClient || getSupabase();
    if (!sb) return;

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-2"></i> Verifying OTP...`;
    }

    try {
        const { data, error } = await sb.auth.verifyOtp({
            phone: normalizedPhone,
            token,
            type: 'sms'
        });
        if (error) throw error;

        const user = data?.user || data?.session?.user;
        if (user) {
            const profilePayload = {
                id: user.id,
                phone: normalizedPhone,
                updated_at: new Date().toISOString()
            };
            if (fullName) {
                profilePayload.full_name = fullName;
            }
            const { error: profileErr } = await sb
                .from('customer_profiles')
                .upsert([profilePayload], { onConflict: 'id' });
            if (profileErr) {
                console.warn('[OTP/PROFILE_UPSERT_NOTICE]', profileErr.message);
            }
        }

        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-teal-700 mt-2";
            msgEl.innerHTML = `<i class="fa-solid fa-circle-check mr-1"></i> Mobile verified! Redirecting...`;
        }

        const safeTarget = getSafeRedirect(urlParams.get('redirect') || '');
        let target = safeTarget && safeTarget !== '/login' ? safeTarget : '/profile';
        if (target.includes('/booking') && !target.includes('resumed=')) {
            target += (target.includes('?') ? '&' : '?') + 'resumed=1';
        }
        setTimeout(() => { window.location.href = target; }, 700);
    } catch (err) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = err.message || 'Invalid or expired OTP code.';
        }
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = `<i class="fa-solid fa-shield-check mr-1.5"></i> Verify OTP & Continue`;
        }
    }
}

async function handleAuth(event) {
    event.preventDefault();
    if (mode === 'otp') {
        if (otpStep === 'verify') {
            return verifyMobileOtp();
        }
        return requestMobileOtp(false);
    }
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
