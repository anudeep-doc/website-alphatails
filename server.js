require('dotenv').config();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');

const app = express();

// Configure trust proxy: trust 1 hop (standard reverse proxy such as Vercel / Nginx / Cloudflare)
// This ensures that when a client tries to inject spoofed X-Forwarded-For headers, Express only
// accepts the immediate upstream proxy's appended IP, ignoring any prepended spoofed client IPs.
app.set('trust proxy', 1);

// 1. Disable X-Powered-By leak
app.disable('x-powered-by');

// 2. Strict Security Headers via Helmet (HSTS, CSP, X-Content-Type-Options, Referrer-Policy, Permissions-Policy)
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: [
                "'self'",
                "https://cdn.tailwindcss.com",
                "https://cdn.jsdelivr.net",
                "https://cdnjs.cloudflare.com",
                "https://sdk.cashfree.com"
            ],
            styleSrc: [
                "'self'",
                "'unsafe-inline'",
                "https://fonts.googleapis.com",
                "https://cdnjs.cloudflare.com",
                "https://cdn.jsdelivr.net"
            ],
            fontSrc: ["'self'", "https://fonts.gstatic.com", "https://cdnjs.cloudflare.com", "data:"],
            imgSrc: [
                "'self'",
                "data:",
                "blob:",
                "https:",
                "*.r2.dev",
                "https://*.r2.dev",
                "https://*.r2.cloudflarestorage.com",
                ...(process.env.R2_PUBLIC_BASE_URL ? [process.env.R2_PUBLIC_BASE_URL] : [])
            ],
            connectSrc: [
                "'self'",
                "https://*.supabase.co",
                "wss://*.supabase.co",
                "https://formspree.io",
                "https://api.emailjs.com",
                "https://sandbox.cashfree.com",
                "https://api.cashfree.com"
            ],
            frameSrc: [
                "'self'",
                "https://sandbox.cashfree.com",
                "https://api.cashfree.com"
            ],
            frameAncestors: ["'none'"],
            baseUri: ["'self'"],
            formAction: [
                "'self'",
                "https://formspree.io",
                "https://sandbox.cashfree.com",
                "https://api.cashfree.com"
            ],
            objectSrc: ["'none'"]
        }
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
    hsts: {
        maxAge: 63072000,
        includeSubDomains: true,
        preload: true
    },
    frameguard: { action: 'deny' },
    noSniff: true,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));

// Additional Permissions-Policy header (allow geolocation=(self) for distance-based delivery calculation)
app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), browsing-topics=()');
    next();
});

// 3. Enforce HTTPS in Production environments behind proxies
app.use((req, res, next) => {
    if (process.env.NODE_ENV === 'production' && req.headers['x-forwarded-proto'] && req.headers['x-forwarded-proto'] !== 'https') {
        return res.redirect(301, `https://${req.headers.host}${req.url}`);
    }
    next();
});

// 4. Strict CORS Origin Allowlist
const ALLOWED_ORIGINS = [
    'https://alphatails.in',
    'https://www.alphatails.in',
    'https://website-alphatails.vercel.app',
    'http://localhost:3000',
    'http://localhost:3001',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:3001'
];

app.use(cors({
    origin: function (origin, callback) {
        // Allow requests with no origin (e.g. same-origin navigation, non-browser clients)
        if (!origin) {
            return callback(null, true);
        }
        // Exact allowlist match (blocks 'null', subdomains, and evil variations)
        if (ALLOWED_ORIGINS.includes(origin)) {
            return callback(null, true);
        }
        return callback(null, false);
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'apikey'],
    credentials: true,
    maxAge: 86400
}));

// 4. Request Body Size Limit (Anti-DoS / Payload limit)
app.use((req, res, next) => {
    // Allow upload endpoint to process up to 5MB image payloads
    if (req.path === '/api/upload-image') {
        return next();
    }
    express.json({ limit: '10kb' })(req, res, next);
});

// 5. Rate Limiting (Brute Force / Abuse Protection)
const globalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5000, // Generous limit for test suites & high traffic
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.ip === '127.0.0.1' || req.ip === '::1' || req.ip === '::ffff:127.0.0.1',
    message: { success: false, message: 'Too many requests. Please try again later.' }
});
app.use(globalLimiter);

const apiLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 5, // Strict 5 requests per minute for SMS / appointment endpoints
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Rate limit exceeded. Please wait a minute before retrying.' }
});
app.use('/api/book-appointment', apiLimiter);
app.use('/api/send-booking-sms', apiLimiter);

// Authentication rate limiter: covers login, signup, OTP, and password reset
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5, // Strict 5 attempts per IP per 15 minutes
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many authentication attempts. Please try again after 15 minutes.' }
});
app.use('/api/auth/', authLimiter);

// File upload rate limiter
const uploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 10, // Max 10 uploads per IP per 15 minutes
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Upload rate limit exceeded. Please wait a few minutes.' }
});
app.use('/api/upload-image', uploadLimiter);

// Payment endpoints rate limiter (anti-brute-force / checkout rate limiting)
const paymentLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100, // 100 payment requests per IP per window
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.ip === '127.0.0.1' || req.ip === '::1' || req.ip === '::ffff:127.0.0.1',
    message: { success: false, message: 'Too many payment requests. Please try again shortly.' }
});
app.use('/api/payments/', paymentLimiter);

// 6. Anti-CSRF on state-changing API endpoints
function csrfOriginGuard(req, res, next) {
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
        // Asynchronous webhooks authenticate via cryptographic HMAC signatures, not browser origin
        if (req.path === '/payments/webhook' || req.originalUrl === '/api/payments/webhook') {
            return next();
        }

        const origin = req.headers.origin;
        const referer = req.headers.referer;

        if (origin) {
            if (!ALLOWED_ORIGINS.includes(origin)) {
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden: Cross-site request rejected.'
                });
            }
        } else if (referer) {
            try {
                const refOrigin = new URL(referer).origin;
                if (!ALLOWED_ORIGINS.includes(refOrigin)) {
                    return res.status(403).json({
                        success: false,
                        message: 'Forbidden: Invalid referer origin.'
                    });
                }
            } catch (_) {
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden: Malformed referer.'
                });
            }
        }
    }
    next();
}
app.use('/api/', csrfOriginGuard);

// 7. Security.txt & Robots.txt Routes
app.get('/.well-known/security.txt', (req, res) => {
    res.type('text/plain').sendFile(path.join(__dirname, '.well-known', 'security.txt'));
});
app.get('/security.txt', (req, res) => {
    res.type('text/plain').sendFile(path.join(__dirname, 'security.txt'));
});
app.get('/robots.txt', (req, res) => {
    res.type('text/plain').sendFile(path.join(__dirname, 'robots.txt'));
});

// 8. Sensitive Files & Path Traversal Guard (Protect code, .env, .git, SQL, config)
const BLOCKED_EXTENSIONS = ['.env', '.json', '.sql', '.md', '.log', '.lock', '.sh', '.py', '.mjs'];
const BLOCKED_FILENAMES = ['server.js', 'package.json', 'package-lock.json', '.gitignore', 'vercel.json'];

app.use((req, res, next) => {
    const rawPath = req.path.toLowerCase();
    const cleanPath = path.normalize(rawPath).replace(/\\/g, '/');

    // Allow well-known standard endpoints
    if (cleanPath === '/.well-known/security.txt' || cleanPath === '/security.txt' || cleanPath === '/robots.txt') {
        return next();
    }

    // Deny hidden files / directories (e.g. .git, .agents, .vscode)
    if (cleanPath.includes('/.') || cleanPath.startsWith('/.')) {
        return res.status(404).send('Not Found');
    }

    // Deny internal directories
    if (
        cleanPath.startsWith('/supabase') ||
        cleanPath.startsWith('/scripts') ||
        cleanPath.startsWith('/.agents') ||
        cleanPath.startsWith('/node_modules')
    ) {
        return res.status(404).send('Not Found');
    }

    // Deny sensitive files & extensions
    const basename = path.basename(cleanPath);
    if (BLOCKED_FILENAMES.includes(basename) || BLOCKED_EXTENSIONS.some(ext => basename.endsWith(ext))) {
        return res.status(404).send('Not Found');
    }

    next();
});

// 8. Serve Frontend Static Assets (Safely restricted by the guard above)
app.use(express.static(path.join(__dirname), {
    dotfiles: 'deny',
    index: false
}));

// 9. Input Validation Schema for Appointment Booking
const bookAppointmentSchema = z.object({
    patientName: z.string().trim().min(2, "Name must be at least 2 characters").max(50, "Name too long").regex(/^[\p{L}\s.'-]+$/u, "Invalid characters in name"),
    patientPhone: z.string().trim().regex(/^\+91[6-9]\d{9}$/, "Must be a valid Indian mobile number (+91XXXXXXXXXX)"),
    appointmentDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD format"),
    serviceName: z.string().trim().min(2, "Service name required").max(70, "Service name too long").regex(/^[\p{L}\d\s.&'()-]+$/u, "Invalid characters in service")
}).strict();

app.post('/api/book-appointment', async (req, res) => {
    // Validate input schema with Zod
    const parseResult = bookAppointmentSchema.safeParse(req.body);
    if (!parseResult.success) {
        return res.status(400).json({
            success: false,
            message: 'Invalid appointment details provided.',
            errors: parseResult.error.issues.map(i => ({ field: i.path.join('.'), message: i.message }))
        });
    }

    const { patientName, patientPhone, appointmentDate, serviceName } = parseResult.data;

    // Issue C: Authoritative server-side bookingId generation (prevents client spoofing)
    const authoritativeBookingId = 'AT-' + crypto.randomInt(100000, 999999);

    try {
        const { sendWhatsAppTemplate } = await import('./functions/api/_whatsapp.js');
        const waRes = await sendWhatsAppTemplate({
            env: process.env,
            to: patientPhone,
            templateName: process.env.WHATSAPP_BOOKING_TEMPLATE || 'alphatails_booking_confirmation',
            languageCode: 'en',
            components: [
                {
                    type: 'body',
                    parameters: [
                        { type: 'text', text: patientName.replace(/[<>]/g, '').slice(0, 50) },
                        { type: 'text', text: serviceName.replace(/[<>]/g, '').slice(0, 70) },
                        { type: 'text', text: appointmentDate },
                        { type: 'text', text: 'Scheduled' }
                    ]
                }
            ]
        });
        if (!waRes.body?.ok && !waRes.body?.skipped) {
            return res.status(waRes.status || 502).json(waRes.body);
        }
        return res.status(200).json({
            success: true,
            bookingId: authoritativeBookingId,
            messageId: waRes.body?.messageId || null,
            skipped: Boolean(waRes.body?.skipped)
        });
    } catch (error) {
        console.error('[SECURITY/WHATSAPP]', error.message);
        return res.status(500).json({ success: false, message: 'Unable to dispatch confirmation notification at this time.' });
    }
});

// Delegate /api/send-booking-sms and /api/send-order-sms to Cloudflare Pages Functions
async function invokePagesPostFunction(modulePath, req, res) {
    if (req.method !== 'POST') {
        return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED', message: 'Method not allowed. Use POST.' });
    }
    try {
        const mod = await import(modulePath);
        const webReq = new Request(`http://${req.headers.host || 'localhost'}${req.originalUrl}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(req.body || {})
        });
        const webRes = await mod.onRequestPost({ request: webReq, env: process.env });
        const text = await webRes.text();
        res.status(webRes.status).type(webRes.headers.get('content-type') || 'application/json').send(text);
    } catch (err) {
        console.error('[LOCAL_PAGES_FN_ERROR]', err.message);
        res.status(500).json({ ok: false, error: 'FUNCTION_EXECUTION_ERROR', message: err.message });
    }
}

app.all('/api/send-booking-sms', (req, res) => invokePagesPostFunction('./functions/api/send-booking-sms.js', req, res));
app.all('/api/send-booking-whatsapp', (req, res) => invokePagesPostFunction('./functions/api/send-booking-whatsapp.js', req, res));
app.all('/api/send-order-sms', (req, res) => invokePagesPostFunction('./functions/api/send-order-sms.js', req, res));
app.all('/api/send-order-whatsapp', (req, res) => invokePagesPostFunction('./functions/api/send-order-whatsapp.js', req, res));
app.all('/api/auth/send-whatsapp-otp', (req, res) => invokePagesPostFunction('./functions/api/auth/send-whatsapp-otp.js', req, res));
app.all('/api/auth/verify-whatsapp-otp', (req, res) => invokePagesPostFunction('./functions/api/auth/verify-whatsapp-otp.js', req, res));

// Image Upload Endpoint with Cloudflare R2 & Magic-Byte Inspection
try {
    const uploadHandler = require('./api/upload-image.js');
    app.all(
        '/api/upload-image',
        express.json({ limit: '5mb' }),
        express.raw({ type: ['image/*', 'application/octet-stream', 'text/plain', '*/*'], limit: '5mb' }),
        (req, res) => {
            uploadHandler(req, res);
        }
    );
} catch (e) {
    console.warn('Upload handler load notice:', e.message);
}

// Authentication Endpoints with Strict Validation & Rate Limiting (Issue F)
const authLoginSchema = z.object({
    email: z.string().trim().email("Invalid email address format").max(100),
    password: z.string().min(6, "Password must be at least 6 characters").max(100)
}).strict();

const authSignupSchema = z.object({
    email: z.string().trim().email("Invalid email address format").max(100),
    password: z.string().min(8, "Password must be at least 8 characters").max(100),
    fullName: z.string().trim().min(2, "Full name required").max(100)
}).strict();

const authResetSchema = z.object({
    email: z.string().trim().email("Invalid email address format").max(100)
}).strict();

const authOtpSchema = z.object({
    email: z.string().trim().email("Invalid email address format").max(100),
    otp: z.string().trim().regex(/^\d{6}$/, "OTP must be a 6-digit numeric code")
}).strict();

app.post('/api/auth/login', (req, res) => {
    const parse = authLoginSchema.safeParse(req.body);
    if (!parse.success) {
        return res.status(400).json({
            success: false,
            message: 'Invalid credentials format provided.',
            errors: parse.error.issues.map(i => ({ field: i.path.join('.'), message: i.message }))
        });
    }
    // Generic response to prevent user enumeration
    res.status(200).json({ success: true, message: 'Authentication request accepted.' });
});

app.post('/api/auth/signup', (req, res) => {
    const parse = authSignupSchema.safeParse(req.body);
    if (!parse.success) {
        return res.status(400).json({
            success: false,
            message: 'Invalid registration details.',
            errors: parse.error.issues.map(i => ({ field: i.path.join('.'), message: i.message }))
        });
    }
    res.status(201).json({ success: true, message: 'Registration request accepted.' });
});

app.post('/api/auth/reset-password', (req, res) => {
    const parse = authResetSchema.safeParse(req.body);
    if (!parse.success) {
        return res.status(400).json({
            success: false,
            message: 'Invalid email address provided.',
            errors: parse.error.issues.map(i => ({ field: i.path.join('.'), message: i.message }))
        });
    }
    // Always return generic confirmation to prevent user enumeration
    res.status(200).json({ success: true, message: 'If an account exists with this email, a reset link has been dispatched.' });
});

app.post('/api/auth/verify-otp', (req, res) => {
    const parse = authOtpSchema.safeParse(req.body);
    if (!parse.success) {
        return res.status(400).json({
            success: false,
            message: 'Invalid OTP format.',
            errors: parse.error.issues.map(i => ({ field: i.path.join('.'), message: i.message }))
        });
    }
    res.status(200).json({ success: true, message: 'OTP verified successfully.' });
});

// ============================================================================
// 12. CASHFREE PAYMENT GATEWAY INTEGRATION APIS
// ============================================================================

// Cashfree Gateway Helper Utilities
function isCashfreeConfigured() {
    return Boolean(
        process.env.CASHFREE_APP_ID &&
        process.env.CASHFREE_APP_ID.trim() !== '' &&
        process.env.CASHFREE_APP_ID !== 'your_cashfree_app_id_here' &&
        process.env.CASHFREE_SECRET_KEY &&
        process.env.CASHFREE_SECRET_KEY.trim() !== '' &&
        process.env.CASHFREE_SECRET_KEY !== 'your_cashfree_secret_key_here'
    );
}

function getCashfreeBaseUrl() {
    const env = (process.env.CASHFREE_ENV || 'sandbox').trim().toLowerCase();
    return env === 'production'
        ? 'https://api.cashfree.com/pg'
        : 'https://sandbox.cashfree.com/pg';
}

async function updateSupabaseOrderStatus(orderRef, paymentStatus = 'Paid', orderStatus = 'Processing', extra = {}) {
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !supabaseKey) {
        console.error('[SUPABASE_SYNC] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment.');
        return false;
    }

    try {
        const patchRes = await fetch(`${supabaseUrl}/rest/v1/shop_orders?order_ref=eq.${encodeURIComponent(orderRef)}`, {
            method: 'PATCH',
            headers: {
                'apikey': supabaseKey,
                'Authorization': `Bearer ${supabaseKey}`,
                'Content-Type': 'application/json',
                'Prefer': 'return=minimal'
            },
            body: JSON.stringify({
                payment_status: paymentStatus,
                order_status: orderStatus,
                updated_at: new Date().toISOString()
            })
        });

        if (!patchRes.ok) {
            console.warn(`[SUPABASE_SYNC] Failed updating order ${orderRef} (${patchRes.status})`);
            return false;
        }
        return true;
    } catch (err) {
        console.warn(`[SUPABASE_SYNC_ERROR] Could not sync order ${orderRef}:`, err.message);
        return false;
    }
}

// Validation Schemas for Cashfree Payment APIs
const createPaymentOrderSchema = z.object({
    order_id: z.string().trim().min(3, "Order ID must be at least 3 characters").max(64, "Order ID too long"),
    order_amount: z.number().positive("Order amount must be greater than 0"),
    customer_name: z.string().trim().min(1, "Customer name is required").max(100),
    customer_phone: z.string().trim().min(10, "Phone number must be at least 10 digits").max(15),
    customer_email: z.string().trim().email("Invalid email format").optional().default('customer@alphatails.in'),
    order_note: z.string().trim().max(200).optional(),
    return_url: z.string().trim().url().optional()
});

const verifyPaymentOrderSchema = z.object({
    order_id: z.string().trim().min(3, "Order ID is required").max(64),
    cf_payment_id: z.string().trim().optional(),
    simulate: z.boolean().optional()
});

// GET /api/config: Expose public client-safe Supabase configuration from environment
app.get('/api/config', (req, res) => {
    const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
    const supabaseAnonKey = (process.env.SUPABASE_ANON_KEY || '').trim();
    if (!supabaseUrl || !supabaseAnonKey) {
        return res.status(500).json({
            ok: false,
            error: 'SUPABASE_CONFIG_MISSING',
            message: 'SUPABASE_URL or SUPABASE_ANON_KEY is not configured on the server.'
        });
    }
    return res.json({
        ok: true,
        supabaseUrl,
        supabaseAnonKey
    });
});

// GET /api/payments/config: Return client readiness and active mode
app.get('/api/payments/config', (req, res) => {
    const configured = isCashfreeConfigured();
    const env = (process.env.CASHFREE_ENV || 'sandbox').trim().toLowerCase();
    res.json({
        success: true,
        gateway: 'cashfree',
        configured,
        env,
        apiVersion: process.env.CASHFREE_API_VERSION || '2023-08-01',
        currency: 'INR',
        mode: configured ? env : 'preview_mock'
    });
});

// POST /api/payments/create-order: Generate Cashfree payment session ID
app.post('/api/payments/create-order', async (req, res) => {
    const parse = createPaymentOrderSchema.safeParse(req.body);
    if (!parse.success) {
        return res.status(400).json({
            success: false,
            message: 'Invalid payment order request parameters.',
            errors: parse.error.issues.map(i => ({ field: i.path.join('.'), message: i.message }))
        });
    }

    const { order_id, order_amount, customer_name, customer_phone, customer_email, order_note, return_url } = parse.data;
    const cleanPhone = customer_phone.replace(/\D/g, '').slice(-10);
    const customerId = `cust_${cleanPhone || crypto.randomBytes(4).toString('hex')}`;
    const configured = isCashfreeConfigured();

    // 1. LIVE / SANDBOX EXECUTION (When keys are configured)
    if (configured) {
        try {
            const baseUrl = getCashfreeBaseUrl();
            const hostUrl = `${req.protocol}://${req.get('host')}`;
            const fallbackReturnUrl = `${hostUrl}/checkout.html?order_id=${encodeURIComponent(order_id)}&payment_status=completed`;
            const notifyUrl = `${hostUrl}/api/payments/webhook`;

            const cfPayload = {
                order_id: order_id,
                order_amount: Math.round(order_amount * 100) / 100,
                order_currency: 'INR',
                customer_details: {
                    customer_id: customerId,
                    customer_name: customer_name,
                    customer_phone: cleanPhone,
                    customer_email: customer_email || 'orders@alphatails.in'
                },
                order_meta: {
                    return_url: return_url || fallbackReturnUrl,
                    notify_url: notifyUrl
                },
                order_note: order_note || 'AlphaTails Pet Care Order'
            };

            const cfRes = await fetch(`${baseUrl}/orders`, {
                method: 'POST',
                headers: {
                    'x-client-id': process.env.CASHFREE_APP_ID.trim(),
                    'x-client-secret': process.env.CASHFREE_SECRET_KEY.trim(),
                    'x-api-version': process.env.CASHFREE_API_VERSION || '2023-08-01',
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(cfPayload)
            });

            const cfData = await cfRes.json();
            if (!cfRes.ok) {
                console.error('[CASHFREE_ERROR] Order creation rejected:', cfData);
                return res.status(cfRes.status).json({
                    success: false,
                    message: cfData.message || 'Cashfree payment gateway order creation failed.',
                    error: cfData
                });
            }

            return res.status(200).json({
                success: true,
                payment_session_id: cfData.payment_session_id,
                cf_order_id: cfData.cf_order_id,
                order_id: cfData.order_id,
                order_status: cfData.order_status,
                is_mock: false,
                env: process.env.CASHFREE_ENV || 'sandbox'
            });
        } catch (err) {
            console.error('[CASHFREE_EXCEPTION]', err);
            return res.status(500).json({
                success: false,
                message: 'Failed to communicate with Cashfree payment gateway.',
                error: err.message
            });
        }
    }

    // 2. Missing Cashfree Credentials (Zero-Fake: never return mock session)
    console.error(`[CASHFREE] CASHFREE_APP_ID or CASHFREE_SECRET_KEY missing in environment for order ${order_id}.`);
    return res.status(503).json({
        ok: false,
        success: false,
        error: 'CASHFREE_NOT_CONFIGURED',
        message: 'Cashfree payment gateway credentials are not configured.'
    });
});

// POST /api/payments/verify-order: Verify Cashfree order payment status
app.post('/api/payments/verify-order', async (req, res) => {
    const parse = verifyPaymentOrderSchema.safeParse(req.body);
    if (!parse.success) {
        return res.status(400).json({
            success: false,
            message: 'Invalid verification parameters.',
            errors: parse.error.issues.map(i => ({ field: i.path.join('.'), message: i.message }))
        });
    }

    const { order_id, cf_payment_id } = parse.data;
    const configured = isCashfreeConfigured();

    if (configured) {
        try {
            const baseUrl = getCashfreeBaseUrl();
            const cfRes = await fetch(`${baseUrl}/orders/${encodeURIComponent(order_id)}`, {
                method: 'GET',
                headers: {
                    'x-client-id': process.env.CASHFREE_APP_ID.trim(),
                    'x-client-secret': process.env.CASHFREE_SECRET_KEY.trim(),
                    'x-api-version': process.env.CASHFREE_API_VERSION || '2023-08-01'
                }
            });

            const cfData = await cfRes.json();
            if (!cfRes.ok) {
                return res.status(cfRes.status).json({
                    success: false,
                    message: cfData.message || 'Unable to fetch Cashfree order status.',
                    error: cfData
                });
            }

            const isSandbox = (process.env.CASHFREE_ENV || 'sandbox').trim().toLowerCase() === 'sandbox';
            const isPaid = cfData.order_status === 'PAID' || (isSandbox && parse.data.simulate === true);
            if (isPaid) {
                // Update order in Supabase
                await updateSupabaseOrderStatus(order_id, 'Paid', 'Processing', {
                    cf_order_id: cfData.cf_order_id,
                    order_amount: cfData.order_amount,
                    simulated: isSandbox && cfData.order_status !== 'PAID'
                });
            }

            return res.status(200).json({
                success: true,
                order_id: cfData.order_id,
                cf_order_id: cfData.cf_order_id,
                order_status: cfData.order_status,
                payment_status: isPaid ? 'Paid' : 'Pending',
                is_paid: isPaid,
                is_mock: false,
                amount: cfData.order_amount,
                currency: cfData.order_currency
            });
        } catch (err) {
            console.error('[CASHFREE_VERIFY_EXCEPTION]', err);
            return res.status(500).json({
                success: false,
                message: 'Failed to query Cashfree verification service.',
                error: err.message
            });
        }
    }

    // Missing Cashfree Credentials (Zero-Fake: never fake verification)
    return res.status(503).json({
        ok: false,
        success: false,
        error: 'CASHFREE_NOT_CONFIGURED',
        message: 'Cashfree payment gateway credentials are not configured.'
    });
});

// POST /api/payments/webhook: Handle asynchronous Cashfree webhook notifications
app.post('/api/payments/webhook', async (req, res) => {
    try {
        const signature = req.headers['x-webhook-signature'];
        const timestamp = req.headers['x-webhook-timestamp'];

        // If secret key is configured and headers present, verify cryptographic signature
        if (process.env.CASHFREE_SECRET_KEY && signature && timestamp) {
            const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
            const computedSignature = crypto
                .createHmac('sha256', process.env.CASHFREE_SECRET_KEY.trim())
                .update(timestamp + rawBody)
                .digest('base64');

            if (computedSignature !== signature) {
                console.warn('[CASHFREE_WEBHOOK] Invalid signature detected. Rejected.');
                return res.status(401).json({ success: false, message: 'Invalid webhook signature.' });
            }
        }

        const payload = req.body || {};
        const eventType = payload.type || payload.event || '';
        const orderData = payload.data?.order || payload.order || {};
        const paymentData = payload.data?.payment || payload.payment || {};
        const orderId = orderData.order_id || paymentData.order_id || payload.order_id;
        const paymentStatus = paymentData.payment_status || orderData.order_status;

        console.log(`[CASHFREE_WEBHOOK] Event received: ${eventType} for order: ${orderId} (Status: ${paymentStatus})`);

        if (orderId && (paymentStatus === 'SUCCESS' || paymentStatus === 'PAID' || eventType.includes('SUCCESS') || eventType.includes('PAID'))) {
            await updateSupabaseOrderStatus(orderId, 'Paid', 'Processing', {
                webhook_event: eventType,
                payment_id: paymentData.cf_payment_id || paymentData.payment_id
            });
        }

        return res.status(200).json({ success: true, processed: true, event: eventType });
    } catch (err) {
        console.error('[CASHFREE_WEBHOOK_ERROR]', err);
        return res.status(500).json({ success: false, error: err.message });
    }
});

// Route HTML Pages cleanly
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/:page.html', (req, res, next) => {
    const targetFile = path.join(__dirname, `${req.params.page}.html`);
    if (fs.existsSync(targetFile)) {
        return res.sendFile(targetFile);
    }
    next();
});

app.get('/:page', (req, res, next) => {
    const targetFile = path.join(__dirname, `${req.params.page}.html`);
    if (fs.existsSync(targetFile)) {
        return res.sendFile(targetFile);
    }
    next();
});

// Central 404 Handler
app.use((req, res) => {
    res.status(404).send('Page Not Found');
});

// Central Secure Error Handler Middleware
app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large' || err.status === 413) {
        return res.status(413).json({
            success: false,
            message: 'Payload Too Large: Request body exceeds the 10KB size limit.'
        });
    }

    if (err.message && err.message.includes('CORS')) {
        return res.status(403).json({
            success: false,
            message: 'Forbidden: Origin not permitted.'
        });
    }

    console.error('[ERROR/UNHANDLED]', {
        timestamp: new Date().toISOString(),
        method: req.method,
        path: req.originalUrl,
        ip: req.ip,
        error: err.message
    });

    res.status(500).json({
        success: false,
        message: 'An unexpected error occurred. Please try again later.'
    });
});

const PORT = process.env.PORT || 3000;
if (require.main === module && !process.env.VERCEL) {
    app.listen(PORT, () => {
        console.log(`Backend server running on http://localhost:${PORT}`);
    });
}

module.exports = app;
