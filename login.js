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

    if (tabLogin) tabLogin.addEventListener('click', () => switchTab('login'));
    if (tabSignup) tabSignup.addEventListener('click', () => switchTab('signup'));
    if (getOtpBtn) getOtpBtn.addEventListener('click', () => requestSignupOtp(false));
    if (resendOtpBtn) resendOtpBtn.addEventListener('click', () => requestSignupOtp(true));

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
        }

        if (bookingDraft) {
            const idInput = document.getElementById('authIdentifier');
            const nameInput = document.getElementById('authName');
            const phoneInput = document.getElementById('authPhone');
            const emailInput = document.getElementById('authEmail');
            if (idInput && !idInput.value && (bookingDraft.phone || bookingDraft.email)) {
                idInput.value = bookingDraft.phone || bookingDraft.email;
            }
            if (nameInput && !nameInput.value && bookingDraft.name) {
                nameInput.value = bookingDraft.name;
            }
            if (phoneInput && !phoneInput.value && bookingDraft.phone) {
                phoneInput.value = bookingDraft.phone;
            }
            if (emailInput && !emailInput.value && bookingDraft.email) {
                emailInput.value = bookingDraft.email;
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
    const submitBtn = document.getElementById('authSubmitBtn');
    const tabLogin = document.getElementById('tabLogin');
    const tabSignup = document.getElementById('tabSignup');
    const authMessage = document.getElementById('authMessage');

    const authName = document.getElementById('authName');
    const authIdentifier = document.getElementById('authIdentifier');
    const authPhone = document.getElementById('authPhone');
    const authEmail = document.getElementById('authEmail');
    const authPassword = document.getElementById('authPassword');
    const authOtpCode = document.getElementById('authOtpCode');

    if (authMessage) authMessage.textContent = '';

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

        if (authName) authName.required = true;
        if (authIdentifier) authIdentifier.required = false;
        if (authPhone) authPhone.required = true;
        if (authEmail) authEmail.required = false;
        if (authPassword) authPassword.required = true;
        if (authOtpCode) {
            authOtpCode.required = false;
            authOtpCode.value = '';
        }
        if (submitBtn) submitBtn.textContent = 'Get OTP & Create Account';
    } else {
        if (nameField) nameField.classList.add('hidden');
        if (loginIdentifierField) loginIdentifierField.classList.remove('hidden');
        if (phoneField) phoneField.classList.add('hidden');
        if (emailField) emailField.classList.add('hidden');
        if (otpCodeField) otpCodeField.classList.add('hidden');

        if (authName) authName.required = false;
        if (authIdentifier) authIdentifier.required = true;
        if (authPhone) authPhone.required = false;
        if (authEmail) authEmail.required = false;
        if (authPassword) authPassword.required = true;
        if (authOtpCode) {
            authOtpCode.required = false;
            authOtpCode.value = '';
        }
        if (submitBtn) submitBtn.textContent = 'Login to AlphaTails';
    }
}

function showAlreadyExistsMessage(msgEl) {
    if (!msgEl) return;
    msgEl.className = "text-xs text-center font-bold text-amber-800 mt-2";
    msgEl.innerHTML = `
        <div class="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-1.5">
            <p>Mobile number already exists. Please login.</p>
            <button type="button" data-switch-login="true" class="text-xs font-extrabold text-[#0f766e] underline">
                Switch to Login &rarr;
            </button>
        </div>
    `;
}

async function requestSignupOtp(isResend = false) {
    const fullName = document.getElementById('authName')?.value.trim() || '';
    const rawPhone = document.getElementById('authPhone')?.value.trim() || '';
    const optionalEmail = document.getElementById('authEmail')?.value.trim() || '';
    const password = document.getElementById('authPassword')?.value || '';
    const msgEl = document.getElementById('authMessage');
    const getOtpBtn = document.getElementById('getOtpBtn');
    const submitBtn = document.getElementById('authSubmitBtn');
    const otpCodeField = document.getElementById('otpCodeField');
    const authOtpCode = document.getElementById('authOtpCode');

    if (!fullName || fullName.length < 2) {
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
            msgEl.textContent = "Please enter a valid 10-digit Indian mobile number (e.g. 9876543210).";
        }
        return;
    }

    if (!password || password.length < 6) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = "Password is mandatory and must be at least 6 characters.";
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

    if (getOtpBtn) {
        getOtpBtn.disabled = true;
        getOtpBtn.textContent = isResend ? 'Resending...' : 'Sending...';
    }
    if (submitBtn) submitBtn.disabled = true;
    if (msgEl) msgEl.textContent = '';

    try {
        if (isResend && signupOtpSent) {
            const { error: resendErr } = await sb.auth.resend({
                type: 'sms',
                phone: normalizedPhone
            });
            if (resendErr) throw resendErr;
        } else {
            const userData = { full_name: fullName, role: 'customer' };
            if (optionalEmail) userData.email = optionalEmail;

            const { data, error } = await sb.auth.signUp({
                phone: normalizedPhone,
                password,
                options: { data: userData }
            });

            if (error) {
                const lower = (error.message || '').toLowerCase();
                if (lower.includes('already registered') || lower.includes('already exists') || lower.includes('duplicate')) {
                    showAlreadyExistsMessage(msgEl);
                    return;
                }
                throw error;
            }

            // Supabase returns empty identities[] when phone/email already exists
            if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
                showAlreadyExistsMessage(msgEl);
                return;
            }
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
            msgEl.textContent = `OTP sent to ${normalizedPhone}. Enter the 6-digit code once to complete signup.`;
        }
        if (submitBtn) submitBtn.textContent = 'Verify OTP & Create Account';
    } catch (err) {
        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-red-600 mt-2";
            msgEl.textContent = err.message || 'Unable to send OTP. Ensure Phone Auth is enabled in Supabase.';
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
    const fullName = document.getElementById('authName')?.value.trim() || '';
    const rawPhone = document.getElementById('authPhone')?.value.trim() || '';
    const optionalEmail = document.getElementById('authEmail')?.value.trim() || '';
    const token = document.getElementById('authOtpCode')?.value.trim() || '';
    const msgEl = document.getElementById('authMessage');
    const submitBtn = document.getElementById('authSubmitBtn');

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

    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-2"></i> Verifying OTP...`;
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
                full_name: fullName,
                updated_at: new Date().toISOString()
            };
            if (optionalEmail) profilePayload.email = optionalEmail;

            const { error: profileErr } = await sb
                .from('customer_profiles')
                .upsert([profilePayload], { onConflict: 'id' });
            if (profileErr) {
                console.warn('[SIGNUP/PROFILE_UPSERT_NOTICE]', profileErr.message);
            }
        }

        if (msgEl) {
            msgEl.className = "text-xs text-center font-bold text-teal-700 mt-2";
            msgEl.innerHTML = `<i class="fa-solid fa-circle-check mr-1"></i> Account verified! Redirecting...`;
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
            submitBtn.textContent = 'Verify OTP & Create Account';
        }
    }
}

async function handleAuth(event) {
    event.preventDefault();

    if (mode === 'signup') {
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
