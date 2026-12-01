/**
 * ALPHATAILS: BI-DIRECTIONAL ADMIN-CUSTOMER SYNC TEST SUITE
 * Tests:
 * 1. Admin Product Price & Stock Update -> Customer Shop Reflects Changes
 * 2. Customer Booking Submission -> Admin Dashboard Receives & Admin Updates Status
 * 3. Customer Doctor Consultation -> Admin Dashboard Receives & Admin Updates Status
 * 4. Admin Service Pricing Update -> Customer Booking Package Hydration Reflects Changes
 */

require('dotenv').config();
const https = require('https');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error('SUPABASE_URL and SUPABASE_ANON_KEY must be set in .env to run this integration test.');
}

function supabaseRequest(path, method = 'GET', body = null) {
    return new Promise((resolve, reject) => {
        const url = new URL(path, SUPABASE_URL);
        const headers = {
            'apikey': SUPABASE_ANON_KEY,
            'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
            'Content-Type': 'application/json',
            'Prefer': 'return=representation'
        };

        const options = {
            hostname: url.hostname,
            path: url.pathname + url.search,
            method: method,
            headers: headers
        };

        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    try {
                        resolve({ status: res.statusCode, data: JSON.parse(data || '[]') });
                    } catch (e) {
                        resolve({ status: res.statusCode, data: data });
                    }
                } else {
                    reject(new Error(`HTTP ${res.statusCode}: ${data}`));
                }
            });
        });

        req.on('error', reject);
        if (body) {
            req.write(JSON.stringify(body));
        }
        req.end();
    });
}

async function runTests() {
    console.log('================================================================');
    console.log('🧪 ALPHATAILS: BI-DIRECTIONAL ADMIN <-> CUSTOMER SYNC TEST SUITE');
    console.log('================================================================\n');

    let totalTests = 0;
    let passedTests = 0;

    // -------------------------------------------------------------------------
    // TEST 1: Admin Changes Product Price & Stock -> Customer Shop Reflects It
    // -------------------------------------------------------------------------
    totalTests++;
    try {
        console.log('--- TEST 1: Admin Product Price & Stock Update -> Customer Shop ---');
        // 1. Fetch target product (e.g. Royal Canin)
        const { data: prods } = await supabaseRequest('/rest/v1/products?slug=eq.royal-canin-maxi-adult-dry-dog-food-4kg');
        if (!prods || prods.length === 0) throw new Error('Product not found in Supabase');
        const prod = prods[0];
        console.log(`[Before Edit] ${prod.name} | Price: ₹${prod.price} | Stock: ${prod.stock} | Badge: "${prod.badge}"`);

        // 2. Admin performs price & stock edit
        const testPrice = 2899.00;
        const testStock = 18;
        const testBadge = 'Special Offer (Admin Edit)';
        console.log(`[Admin Action] Updating Price to ₹${testPrice}, Stock to ${testStock}, Badge to "${testBadge}"...`);

        const { data: updated } = await supabaseRequest(
            `/rest/v1/products?id=eq.${prod.id}`,
            'PATCH',
            { price: testPrice, stock: testStock, stock_quantity: testStock, badge: testBadge }
        );
        console.log(`[Supabase Response] Product ID ${updated[0].id} updated successfully.`);

        // 3. Customer opens Shop page (shop.js fetchProductsFromSupabase())
        const { data: customerShopView } = await supabaseRequest('/rest/v1/products?select=id,name,price,mrp,stock,badge&is_active=eq.true');
        const customerItem = customerShopView.find(p => p.id === prod.id);

        if (!customerItem) throw new Error('Product missing from customer shop view');
        if (Number(customerItem.price) !== testPrice) throw new Error(`Price mismatch: expected ${testPrice}, got ${customerItem.price}`);
        if (Number(customerItem.stock) !== testStock) throw new Error(`Stock mismatch: expected ${testStock}, got ${customerItem.stock}`);
        if (customerItem.badge !== testBadge) throw new Error(`Badge mismatch: expected ${testBadge}, got ${customerItem.badge}`);

        console.log(`[Customer Verification] Shop page displays: Price ₹${customerItem.price}, Stock ${customerItem.stock}, Badge "${customerItem.badge}"`);
        console.log('✅ TEST 1 PASSED: Admin product update immediately reflects on customer shop!\n');
        passedTests++;
    } catch (err) {
        console.error('❌ TEST 1 FAILED:', err.message, '\n');
    }

    // -------------------------------------------------------------------------
    // TEST 2: Customer Books Grooming -> Admin Receives & Updates Status
    // -------------------------------------------------------------------------
    totalTests++;
    try {
        console.log('--- TEST 2: Customer Grooming Booking -> Admin Dashboard Status Update ---');
        const testRef = 'BOOK-TEST-' + Math.floor(100000 + Math.random() * 900000);
        const bookingPayload = {
            booking_ref: testRef,
            owner_name: 'Ananya Sharma',
            phone: '+91 9876543210',
            email: 'ananya@example.com',
            pet_name: 'Leo',
            pet_type: 'Golden Retriever',
            service_type: 'Grooming (Medium Breed - Full Pet Grooming)',
            appointment_date: '2026-12-05',
            appointment_time: '02:00 PM',
            status: 'Pending',
            notes: 'First time grooming'
        };

        console.log(`[Customer Action] Leo's parent books appointment: ${testRef}...`);
        const { data: createdBooking } = await supabaseRequest('/rest/v1/bookings', 'POST', bookingPayload);
        const bookingId = createdBooking[0].id;
        console.log(`[Supabase Insert] Created booking ID: ${bookingId} with status: "${createdBooking[0].status}"`);

        // Admin loads appointments (admin.js loadAppointments())
        const { data: adminBookings } = await supabaseRequest(`/rest/v1/bookings?id=eq.${bookingId}`);
        if (!adminBookings || adminBookings.length === 0) throw new Error('Booking not visible in Admin dashboard');
        console.log(`[Admin Portal View] Received appointment: ${adminBookings[0].owner_name} (${adminBookings[0].pet_name}) | Status: ${adminBookings[0].status}`);

        // Admin clicks "Confirm Appointment"
        console.log(`[Admin Action] Admin clicks "Confirm" -> updating status to "Confirmed"...`);
        const { data: confirmedBooking } = await supabaseRequest(
            `/rest/v1/bookings?id=eq.${bookingId}`,
            'PATCH',
            { status: 'Confirmed' }
        );

        if (confirmedBooking[0].status !== 'Confirmed') throw new Error('Status was not updated to Confirmed');
        console.log(`[Verification] Booking ${testRef} status is now: "${confirmedBooking[0].status}"`);
        console.log('✅ TEST 2 PASSED: Customer booking synced to Admin and Admin status confirmed!\n');
        passedTests++;
    } catch (err) {
        console.error('❌ TEST 2 FAILED:', err.message, '\n');
    }

    // -------------------------------------------------------------------------
    // TEST 3: Customer Books Doctor Consultation -> Admin Receives & Reschedules
    // -------------------------------------------------------------------------
    totalTests++;
    try {
        console.log('--- TEST 3: Customer Doctor Consultation -> Admin Reschedule Sync ---');
        const docRef = 'DOC-TEST-' + Math.floor(100000 + Math.random() * 900000);
        const consultPayload = {
            consultation_ref: docRef,
            owner_name: 'Vikram Mehta',
            phone: '+91 9123456789',
            pet_name: 'Bella',
            doctor_name: 'Dr. Priya Nair (Veterinary Surgeon)',
            preferred_date: '2026-12-02',
            preferred_time: '11:00 AM',
            symptoms: 'Limping left leg',
            fee: 499.00,
            status: 'Pending'
        };

        console.log(`[Customer Action] Vikram books doctor consultation: ${docRef}...`);
        const { data: createdConsult } = await supabaseRequest('/rest/v1/doctor_consultations', 'POST', consultPayload);
        const consultId = createdConsult[0].id;
        console.log(`[Supabase Insert] Created consultation ID: ${consultId}`);

        // Admin loads consults in admin dashboard
        const { data: adminConsults } = await supabaseRequest(`/rest/v1/doctor_consultations?id=eq.${consultId}`);
        if (!adminConsults || adminConsults.length === 0) throw new Error('Consultation not visible in Admin dashboard');
        console.log(`[Admin Portal View] Received doctor visit: ${adminConsults[0].owner_name} for Dr. ${adminConsults[0].doctor_name}`);

        // Admin reschedules via Postpone Modal (admin.js confirmPostpone())
        const newDate = '2026-12-04';
        const newTime = '04:00 PM';
        console.log(`[Admin Action] Admin reschedules visit to ${newDate} at ${newTime} (Status: Postponed)...`);
        const { data: rescheduled } = await supabaseRequest(
            `/rest/v1/doctor_consultations?id=eq.${consultId}`,
            'PATCH',
            {
                preferred_date: newDate,
                preferred_time: newTime,
                status: 'Postponed'
            }
        );

        if (rescheduled[0].status !== 'Postponed' || rescheduled[0].preferred_date !== newDate) {
            throw new Error('Reschedule values failed to persist');
        }
        console.log(`[Verification] Consultation ${docRef} rescheduled to ${rescheduled[0].preferred_date} (${rescheduled[0].status})`);
        console.log('✅ TEST 3 PASSED: Customer doctor consultation synced to Admin and postponed!\n');
        passedTests++;
    } catch (err) {
        console.error('❌ TEST 3 FAILED:', err.message, '\n');
    }

    // -------------------------------------------------------------------------
    // TEST 4: Admin Updates Clinic Service Price -> Customer Booking Package Sync
    // -------------------------------------------------------------------------
    totalTests++;
    try {
        console.log('--- TEST 4: Admin Service Pricing Update -> Customer Booking Page Sync ---');
        // Fetch Hygiene service
        const { data: srvList } = await supabaseRequest('/rest/v1/services?category=eq.Hygiene');
        if (!srvList || srvList.length === 0) throw new Error('Hygiene service not found in Supabase');
        const srv = srvList[0];
        console.log(`[Before Edit] ${srv.name} | Category: ${srv.category} | Current Price: ₹${srv.price}`);

        // Admin updates service price in admin.html
        const newServicePrice = 399.00;
        console.log(`[Admin Action] Admin changes ${srv.name} price to ₹${newServicePrice}...`);
        const { data: updatedSrv } = await supabaseRequest(
            `/rest/v1/services?id=eq.${srv.id}`,
            'PATCH',
            { price: newServicePrice, base_price: newServicePrice }
        );
        console.log(`[Supabase Response] Service updated: ₹${updatedSrv[0].price}`);

        // Customer opens booking.html which runs syncServicePricesFromSupabase()
        const { data: activeServices } = await supabaseRequest('/rest/v1/services?is_active=eq.true');
        const matchedSrv = activeServices.find(s => s.id === srv.id);
        if (!matchedSrv || Number(matchedSrv.price) !== newServicePrice) {
            throw new Error(`Customer package hydration received wrong price: ${matchedSrv?.price}`);
        }

        console.log(`[Customer Verification] booking.js syncServicePricesFromSupabase() extracts: ₹${matchedSrv.price}`);
        console.log('✅ TEST 4 PASSED: Admin service price changes sync to customer booking packages!\n');
        passedTests++;
    } catch (err) {
        console.error('❌ TEST 4 FAILED:', err.message, '\n');
    }

    // -------------------------------------------------------------------------
    // SUMMARY
    // -------------------------------------------------------------------------
    console.log('================================================================');
    console.log(`📊 TEST RESULTS: ${passedTests}/${totalTests} TESTS PASSED (${Math.round((passedTests/totalTests)*100)}%)`);
    console.log('================================================================');

    if (passedTests === totalTests) {
        process.exit(0);
    } else {
        process.exit(1);
    }
}

runTests().catch(err => {
    console.error('Test execution fatal error:', err);
    process.exit(1);
});
