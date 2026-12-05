#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const DIST_DIR = path.resolve('dist');
const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2'
};

function startServer() {
    const server = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        let fp = path.join(DIST_DIR, u.pathname === '/' ? 'index.html' : u.pathname);
        if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
            if (fs.existsSync(fp + '.html')) fp += '.html';
            else { res.writeHead(404); res.end('Not found'); return; }
        }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
        fs.createReadStream(fp).pipe(res);
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function run() {
    if (!fs.existsSync(DIST_DIR)) {
        throw new Error('dist/ not found. Run npm run build:pages first.');
    }
    const server = await startServer();
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch({ headless: true });

    const servicesCatalog = [
        { id: 's1', category: 'Diagnostics', name: 'CBC', price: 350, is_active: true },
        { id: 's2', category: 'Diagnostics', name: 'LFT', price: 500, is_active: true },
        { id: 's3', category: 'Diagnostics', name: 'KFT', price: 500, is_active: true },
        { id: 's4', category: 'Diagnostics', name: 'LP', price: 500, is_active: true },
        { id: 's5', category: 'Diagnostics', name: 'TOTAL PROFILE', price: 1500, is_active: true },
        { id: 's6', category: 'Diagnostics', name: 'ULTRA SONOGRAPHY', price: 1200, is_active: true },
        { id: 's7', category: 'Diagnostics', name: 'X-RAY', price: 800, is_active: true },
        { id: 's8', category: 'Deworming', name: 'Dog Deworming - Puppy Deworming', price: 149, is_active: true },
        { id: 's9', category: 'Deworming', name: 'Dog Deworming - Adult Dog Deworming', price: 199, is_active: true },
        { id: 's10', category: 'Deworming', name: 'Cat Deworming - Kitten Deworming', price: 149, is_active: true },
        { id: 's11', category: 'Deworming', name: 'Cat Deworming - Adult Cat Deworming', price: 199, is_active: true },
        { id: 's12', category: 'Vaccination', name: 'Dog Vaccination - Anti-Rabies (ARV)', price: 499, is_active: true },
        { id: 's13', category: 'Vaccination', name: 'Dog Vaccination - DHPPI+RL(Combined Vaccine)', price: 1499, is_active: true },
        { id: 's14', category: 'Vaccination', name: 'Cat Vaccination - Tricat / FVRCP (Cat)', price: 1199, is_active: true },
        { id: 's15', category: 'Grooming', name: 'Small Breed - Zero cut + bathing', price: 2000, is_active: true },
        { id: 's16', category: 'Grooming', name: 'Small Breed - Teddy Bear haircut + Bathing', price: 2500, is_active: true },
        { id: 's17', category: 'Bathing & Drying', name: 'Small (>10 kg)', price: 499, is_active: true },
        { id: 's18', category: 'Premium & Medicated Bathing', name: 'Premium Bathing - Small', price: 699, is_active: true },
        { id: 's19', category: 'Spa', name: 'Nail cutting & Filling', price: 300, is_active: true },
        { id: 's20', category: 'Boarding', name: 'Dog Boarding - Small Breed (Per Day)', price: 599, is_active: true },
        { id: 's21', category: 'Boarding', name: 'Dog Boarding - Large Breed (Per Day)', price: 799, is_active: true },
        { id: 's22', category: 'Boarding', name: 'Cat Boarding (Per Day)', price: 499, is_active: true },
        { id: 's23', category: 'Vet at Home', name: 'Vet at Home Visit', price: 450, is_active: true }
    ];

    try {
        console.log('\n==================================================================');
        console.log('   PLAYWRIGHT E2E TEST: GROOMING & BOARDING BOOKING FLOW          ');
        console.log('==================================================================');

        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        // Seed authenticated Supabase session + mock Cashfree SDK
        await context.addInitScript(() => {
            window.localStorage.setItem('sb-mock-auth-token', JSON.stringify({
                access_token: 'mock-access-token',
                token_type: 'bearer',
                expires_in: 3600,
                expires_at: Math.floor(Date.now() / 1000) + 3600,
                refresh_token: 'mock-refresh-token',
                user: {
                    id: '00000000-0000-0000-0000-000000000099',
                    email: 'e2e@alphatails.in',
                    user_metadata: { full_name: 'E2E Tester', phone: '9876543210' }
                }
            }));
            window.__cashfreeCalls = [];
            window.Cashfree = function (opts) {
                return {
                    checkout: async (cfg) => {
                        window.__cashfreeCalls.push({ mode: opts?.mode, paymentSessionId: cfg?.paymentSessionId });
                        return { paymentDetails: { paymentMessage: 'Success' } };
                    }
                };
            };
        });

        const page = await context.newPage();
        const pageErrors = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));
        page.on('dialog', (d) => {
            console.log('  [dialog]', d.message());
            d.accept();
        });
        const bookingErrors = [];
        page.on('console', (msg) => {
            if (msg.type() === 'error') {
                const txt = msg.text();
                if (txt.includes('Booking submission error')) bookingErrors.push(txt);
                if (!txt.includes('WebSocket connection')) console.log('  [console.error]', txt);
            }
        });
        page.on('response', (res) => {
            if (res.status() >= 400) console.log('  [HTTP ' + res.status() + ']', res.url());
        });

        const createOrderPayloads = [];
        const verifyOrderPayloads = [];

        await page.route('https://sdk.cashfree.com/**', (r) => r.fulfill({
            status: 200,
            contentType: 'application/javascript',
            body: `
                window.__cashfreeCalls = window.__cashfreeCalls || [];
                window.Cashfree = function(opts) {
                    return {
                        checkout: async function(cfg) {
                            window.__cashfreeCalls.push({ mode: opts && opts.mode, paymentSessionId: cfg && cfg.paymentSessionId });
                            return { paymentDetails: { paymentMessage: 'Success' } };
                        }
                    };
                };
            `
        }));
        await page.route('**/api/config', (r) => r.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ supabaseUrl: 'https://mock.supabase.co', supabaseAnonKey: 'mock-anon' })
        }));
        await page.route('https://mock.supabase.co/auth/v1/**', (r) => r.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                access_token: 'mock-access-token',
                token_type: 'bearer',
                expires_in: 3600,
                refresh_token: 'mock-refresh-token',
                user: {
                    id: '00000000-0000-0000-0000-000000000099',
                    email: 'e2e@alphatails.in',
                    user_metadata: { full_name: 'E2E Tester', phone: '9876543210' }
                }
            })
        }));
        await page.route('https://mock.supabase.co/rest/v1/customer_profiles*', (r) => r.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify([{
                id: '00000000-0000-0000-0000-000000000099',
                full_name: 'E2E Tester',
                phone: '9876543210',
                email: 'e2e@alphatails.in'
            }])
        }));
        await page.route('https://mock.supabase.co/rest/v1/services*', (r) => r.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(servicesCatalog)
        }));
        await page.route('https://mock.supabase.co/rest/v1/clinic_settings*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
        await page.route('https://mock.supabase.co/rest/v1/grooming_slots*', (r) => r.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify([{ slot_time: '09:00', slot_label: '09:00 AM', is_active: true }])
        }));
        await page.route('https://mock.supabase.co/rest/v1/slot_blocks*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
        await page.route('https://mock.supabase.co/rest/v1/bookings*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));

        await page.route('**/api/slots*', (r) => r.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                ok: true,
                slots: [{ slot_time: '09:00', slot_label: '09:00 AM', is_active: true }],
                vaccinationSlots: [
                    { from_time: '10:00', to_time: '12:00', slot_time: '10:00-12:00', slot_label: '10:00 AM - 12:00 PM', is_active: true },
                    { from_time: '16:00', to_time: '18:00', slot_time: '16:00-18:00', slot_label: '04:00 PM - 06:00 PM', is_active: true }
                ],
                homeVisitAdvance: 150,
                blocks: [],
                bookedTimes: [],
                bookedGroomingTimes: [],
                bookedVaccinationTimes: []
            })
        }));

        await page.route('**/api/payments/create-order', async (r) => {
            const body = JSON.parse(r.request().postData() || '{}');
            createOrderPayloads.push(body);
            await r.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    ok: true,
                    success: true,
                    payment_session_id: `sess_${createOrderPayloads.length}`,
                    order_id: body.order_id,
                    order_amount: body.order_amount,
                    env: 'sandbox'
                })
            });
        });

        await page.route('**/api/payments/verify-order', async (r) => {
            const body = JSON.parse(r.request().postData() || '{}');
            verifyOrderPayloads.push(body);
            await r.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ ok: true, is_paid: true, order_status: 'PAID', payment_status: 'Paid' })
            });
        });

        await page.route('**/api/bookings*', (r) => r.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, booking: { id: 'bk-e2e-1', booking_ref: 'AT-E2E', status: 'Confirmed' } })
        }));
        await page.route('**/api/send-booking-sms*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
        await page.route('https://api.emailjs.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/plain', body: 'OK' }));
        await page.route('**/api/send-sms', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));

        // 1. Home page -> Vet at Home redirect
        await page.goto(`${base}/index.html`, { waitUntil: 'networkidle' });
        await Promise.all([
            page.waitForURL('**/booking?category=Vet%20at%20Home'),
            page.locator('section', { hasText: 'Explore All Services & Treatments' }).locator('a', { hasText: 'Vet at Home' }).click()
        ]);
        await page.waitForTimeout(300);
        if ((await page.locator('#finalSelectedPrice').innerText()) !== '₹450/-') {
            throw new Error('Vet at Home Admin price not auto-selected from Home link');
        }
        console.log('  ✓ Home -> Vet at Home navigation & Admin price sync (₹450/-)');

        // 2. Search filter & Diagnostics E2E Checkout
        await page.fill('#serviceSearchInput', 'CBC');
        await page.locator('#packageListGrid .sub-item', { hasText: 'CBC' }).click();
        await page.fill('#customerName', 'E2E Tester');
        await page.fill('#customerPhone', '9876543210');
        await page.fill('#bookingDate', '2099-12-20');
        await page.waitForTimeout(200);
        await page.locator('#groomingSlotsGrid .grooming-slot-btn').first().click();
        await page.click('#bookingSubmitBtn');
        await page.waitForFunction(() => window.__cashfreeCalls.length === 1);
        await page.waitForFunction(() => document.getElementById('bookingStatus')?.innerText?.includes('Appointment booked successfully!'));
        if (createOrderPayloads[0]?.booking?.serviceName !== 'Diagnostics - CBC' || createOrderPayloads[0]?.order_amount !== 350) {
            throw new Error('Diagnostics CBC checkout payload mismatch');
        }
        console.log('  ✓ Search filter + Diagnostics (CBC) E2E Cashfree checkout');

        // 3. Vaccination (DHPPI+RL) At Home + Pay at Home ₹150 Advance E2E
        await page.fill('#serviceSearchInput', '');
        await page.click('[data-category="Vaccination"]');
        await page.locator('#packageListGrid .sub-item', { hasText: 'Dog Vaccination' }).click();
        await page.locator('#packageListGrid .sub-item', { hasText: 'DHPPI+RL(Combined Vaccine)' }).click();
        await page.check('input[name="visitLocationMode"][value="at_home"]');
        await page.check('input[name="bookingPaymentMode"][value="clinic_advance"]');
        if ((await page.locator('#finalSelectedPrice').innerText()) !== '₹1949/-') {
            throw new Error('Vaccination At Home total mismatch (expected ₹1949/-)');
        }
        await page.fill('#customerName', 'E2E Tester');
        await page.fill('#customerPhone', '9876543210');
        await page.fill('#customerEmail', 'e2e@alphatails.in');
        await page.fill('#bookingDate', '2099-12-21');
        await page.waitForTimeout(200);
        await page.locator('#groomingSlotsGrid .grooming-slot-btn', { hasText: '10:00 AM - 12:00 PM' }).click();
        await page.click('#bookingSubmitBtn');
        await page.waitForFunction(() => window.__cashfreeCalls.length === 2);
        await page.waitForFunction(() => document.getElementById('bookingStatus')?.innerText?.includes('Appointment booked successfully!'));
        const vaccOrder = createOrderPayloads[1];
        if (vaccOrder?.booking?.visitMode !== 'at_home' || vaccOrder?.booking?.paymentMode !== 'clinic_advance' || vaccOrder?.order_amount !== 150) {
            throw new Error('Vaccination At Home advance payload mismatch: ' + JSON.stringify(vaccOrder));
        }
        console.log('  ✓ Vaccination (DHPPI+RL) At Home + ₹150 Advance + Vaccination slot E2E');

        // 4. Grooming E2E Checkout
        await page.click('[data-category="Grooming"]');
        await page.locator('#packageListGrid .sub-item', { hasText: 'Small Breed' }).click();
        await page.locator('#packageListGrid .sub-item', { hasText: 'Zero cut + bathing' }).click();
        await page.check('input[name="bookingPaymentMode"][value="full_online"]');
        await page.fill('#customerName', 'E2E Tester');
        await page.fill('#customerPhone', '9876543210');
        await page.fill('#customerEmail', 'e2e@alphatails.in');
        await page.fill('#bookingDate', '2099-12-22');
        await page.waitForTimeout(200);
        await page.locator('#groomingSlotsGrid .grooming-slot-btn', { hasText: '09:00 AM' }).click();
        await page.click('#bookingSubmitBtn');
        await page.waitForFunction(() => window.__cashfreeCalls.length === 3);
        await page.waitForFunction(() => document.getElementById('bookingStatus')?.innerText?.includes('Appointment booked successfully!'));
        if (createOrderPayloads[2]?.order_amount !== 2000) {
            throw new Error('Grooming checkout amount mismatch');
        }
        console.log('  ✓ Grooming (Small Breed - Zero cut + bathing) E2E Cashfree checkout');

        // 5. Boarding (Large Breed, 2 Days) E2E Checkout
        await page.click('[data-category="Boarding"]');
        await page.locator('#packageListGrid .sub-item', { hasText: 'Large Breed' }).click();
        await page.fill('#customerName', 'E2E Tester');
        await page.fill('#customerPhone', '9876543210');
        await page.fill('#customerEmail', 'e2e@alphatails.in');
        await page.fill('#boardingFromDate', '2099-12-23');
        await page.fill('#boardingToDate', '2099-12-25');
        await page.dispatchEvent('#boardingToDate', 'change');
        if ((await page.locator('#finalSelectedPrice').innerText()) !== '₹1,598/-') {
            throw new Error('Boarding 2-day price mismatch');
        }
        await page.click('#bookingSubmitBtn');
        await page.waitForFunction(() => window.__cashfreeCalls.length === 4);
        await page.waitForFunction(() => document.getElementById('bookingStatus')?.innerText?.includes('Appointment booked successfully!'));
        const brdOrder = createOrderPayloads[3];
        if (brdOrder?.booking?.days !== 2 || brdOrder?.order_amount !== 1598) {
            throw new Error('Boarding E2E payload mismatch: ' + JSON.stringify(brdOrder));
        }
        console.log('  ✓ Boarding (Large Breed, 2 days = ₹1,598/-) E2E Cashfree checkout');

        if (verifyOrderPayloads.length !== 4) {
            throw new Error(`Expected 4 verify-order calls, got ${verifyOrderPayloads.length}`);
        }
        if (bookingErrors.length > 0) {
            throw new Error(`Booking submission errors occurred: ${bookingErrors.join(' | ')}`);
        }
        if (pageErrors.length > 0) {
            throw new Error(`Uncaught page errors: ${pageErrors.join(' | ')}`);
        }

        console.log('\nALL GROOMING & BOARDING E2E TESTS PASSED (4/4 checkouts, 0 page errors)\n');
    } finally {
        await browser.close();
        server.close();
    }
}

run().catch((err) => {
    console.error('\n❌ E2E FAILED:', err);
    process.exit(1);
});
