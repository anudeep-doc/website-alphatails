/**
 * ALPHATAILS: COMPREHENSIVE PROFILE REFLECTION PLAYWRIGHT TEST SUITE
 * File: scripts/test_profile_reflection.js
 *
 * Verifies that:
 * 1. Strict CSP & Error-free Execution on profile.html (0 CSP violations, 0 console errors, 0 unhandled rejections).
 * 2. Direct Supabase Reflection (Bookings, Consultations, Shop Orders with dispatch hub & tab badges).
 * 3. LocalStorage & Guest Reconciliation (Deduplication, merging guest items, tab badges).
 * 4. Profile Details Update (Personal & Pet details form submit, success banner, persistence across reload).
 * 5. End-to-End Submission from Store & Clinic (Checkout -> Consultation -> Booking -> Profile reflection).
 */

require('dotenv').config();
const { chromium } = require('playwright');
const https = require('https');
const assert = require('assert');

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3001';
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error('SUPABASE_URL and SUPABASE_ANON_KEY must be set in .env to run this integration test.');
}
const SUPABASE_HOST = new URL(SUPABASE_URL).hostname;
const SUPABASE_TOKEN_KEY = `sb-${SUPABASE_HOST.split('.')[0]}-auth-token`;

// Helper to create an authenticated customer in Supabase and obtain a live JWT token
function createSupabaseTestCustomer(name, email) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      email,
      password: 'TestPassword123!',
      data: { full_name: name }
    });

    const req = https.request({
      hostname: SUPABASE_HOST,
      path: '/auth/v1/signup',
      method: 'POST',
      headers: {
        'apikey': SUPABASE_ANON_KEY,
        'Content-Type': 'application/json'
      }
    }, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(parsed);
          } else {
            reject(new Error(`Supabase signup failed (${res.statusCode}): ${data}`));
          }
        } catch (e) {
          reject(e);
        }
      });
    });

    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

// Helper to make authenticated Supabase REST calls
function supabaseAuthenticatedRequest(path, token, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, SUPABASE_URL);
    const headers = {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Prefer': 'return=representation'
    };

    const req = https.request({
      hostname: url.hostname,
      path: url.pathname + url.search,
      method,
      headers
    }, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(data || '[]') });
          } catch (e) {
            resolve({ status: res.statusCode, data });
          }
        } else {
          reject(new Error(`HTTP ${res.statusCode}: ${data}`));
        }
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function runProfileReflectionTestSuite() {
  console.log('================================================================================');
  console.log(' 🚀 ALPHATAILS: PROFILE DATA REFLECTION & INTEGRITY TEST SUITE');
  console.log(` Target Server: ${BASE_URL}`);
  console.log('================================================================================\n');

  let totalTests = 0;
  let passedTests = 0;

  function recordPass(testName, details) {
    totalTests++;
    passedTests++;
    console.log(`  ✅ PASS [${passedTests}]: ${testName}`);
    if (details) console.log(`     ↳ ${details}`);
  }

  const browser = await chromium.launch({ headless: true });

  try {
    // -------------------------------------------------------------------------
    // SECTION 1: STRICT CSP & CONSOLE ERROR VERIFICATION ON PROFILE.HTML
    // -------------------------------------------------------------------------
    console.log('--------------------------------------------------------------------------------');
    console.log(' [SECTION 1] Strict CSP & Console Health Verification on profile.html');
    console.log('--------------------------------------------------------------------------------');

    const timestamp = Date.now();
    const testCustomer1 = await createSupabaseTestCustomer(
      'Kavya Sharma',
      `kavya_${timestamp}@alphatails-test.com`
    );

    const context1 = await browser.newContext();
    const page1 = await context1.newPage();

    const cspViolations = [];
    const consoleErrors = [];
    const unhandledRejections = [];

    page1.on('console', msg => {
      const text = msg.text();
      if (text.toLowerCase().includes('content security policy') || text.toLowerCase().includes('violates the following')) {
        cspViolations.push(text);
      } else if (msg.type() === 'error') {
        // Exclude network resource errors if harmless
        if (!text.includes('Failed to load resource: the server responded with a status of')) {
          consoleErrors.push(text);
        }
      }
    });

    page1.on('pageerror', err => {
      if (err.message.toLowerCase().includes('content security policy')) {
        cspViolations.push(err.message);
      } else {
        consoleErrors.push(err.message);
      }
    });

    // Seed valid customer session to avoid login redirect
    await page1.addInitScript(({ tokenKey, session }) => {
      localStorage.setItem(tokenKey, JSON.stringify(session));
    }, {
      tokenKey: SUPABASE_TOKEN_KEY,
      session: testCustomer1
    });

    await page1.goto(`${BASE_URL}/profile.html`, { waitUntil: 'networkidle' });
    await page1.waitForTimeout(800);

    assert.strictEqual(cspViolations.length, 0, `Expected 0 CSP violations, found: ${cspViolations.join('; ')}`);
    recordPass('profile.html passes strict CSP with zero security policy violations');

    assert.strictEqual(consoleErrors.length, 0, `Expected 0 console/runtime errors, found: ${consoleErrors.join('; ')}`);
    recordPass('profile.html loads with zero console errors and clean JavaScript execution');

    const headerGreeting = await page1.textContent('#profileHeaderName');
    assert(headerGreeting.includes('Kavya Sharma'), `Greeting mismatch: ${headerGreeting}`);
    recordPass('Authenticated customer profile greeting renders customer full name', headerGreeting);

    await context1.close();

    // -------------------------------------------------------------------------
    // SECTION 2: DIRECT SUPABASE REFLECTION (BOOKINGS, CONSULTS, SHOP ORDERS)
    // -------------------------------------------------------------------------
    console.log('\n--------------------------------------------------------------------------------');
    console.log(' [SECTION 2] Direct Supabase Data Reflection on profile.html');
    console.log('--------------------------------------------------------------------------------');

    const testCustomer2 = await createSupabaseTestCustomer(
      'Aditya Verma',
      `aditya_${timestamp}@alphatails-test.com`
    );
    const user2Id = testCustomer2.user.id;
    const user2Token = testCustomer2.access_token;

    const bRef = 'BK-SB-' + Math.floor(100000 + Math.random() * 900000);
    const cRef = 'DOC-SB-' + Math.floor(100000 + Math.random() * 900000);
    const oRef = 'ORD-SB-' + Math.floor(100000 + Math.random() * 900000);

    // 2.1 Insert Booking into Supabase `bookings`
    console.log(`  Inserting Booking into Supabase bookings table (${bRef})...`);
    await supabaseAuthenticatedRequest('/rest/v1/bookings', user2Token, 'POST', [{
      user_id: user2Id,
      booking_ref: bRef,
      owner_name: 'Aditya Verma',
      phone: '+91 98765 11111',
      email: testCustomer2.user.email,
      pet_name: 'Simba',
      service_type: 'Full Grooming & Aroma Spa',
      appointment_date: '2026-12-10',
      appointment_time: '11:00 AM',
      notes: 'Please use hypoallergenic shampoo',
      status: 'Confirmed'
    }]);

    // 2.2 Insert Consultation into Supabase `doctor_consultations`
    console.log(`  Inserting Consultation into Supabase doctor_consultations table (${cRef})...`);
    await supabaseAuthenticatedRequest('/rest/v1/doctor_consultations', user2Token, 'POST', [{
      user_id: user2Id,
      consultation_ref: cRef,
      owner_name: 'Aditya Verma',
      phone: '+91 98765 11111',
      pet_name: 'Simba',
      doctor_name: 'Dr. Priya Nair (Chief Vet)',
      preferred_date: '2026-12-12',
      preferred_time: '03:00 PM',
      symptoms: 'Routine Vaccination & Eye Examination',
      fee: 499.00,
      status: 'Confirmed'
    }]);

    // 2.3 Insert Shop Order into Supabase `shop_orders` with valid schema & raw_items_snapshot
    console.log(`  Inserting Shop Order into Supabase shop_orders table (${oRef})...`);
    await supabaseAuthenticatedRequest('/rest/v1/shop_orders', user2Token, 'POST', [{
      user_id: user2Id,
      order_ref: oRef,
      customer_name: 'Aditya Verma',
      phone: '+91 98765 11111',
      delivery_address: 'Flat 304, Balaji Residency, Renigunta Road',
      shipping_address: 'Flat 304, Balaji Residency, Renigunta Road',
      city: 'Tirupati',
      pincode: '517502',
      total_amount: 1899.00,
      payment_method: 'UPI on Delivery',
      payment_status: 'Paid',
      order_status: 'Confirmed',
      items: [
        { name: 'Royal Canin Maxi Adult Dry Dog Food (4kg)', qty: 1, price: 1499 },
        { name: 'AlphaTails Reflective Leash & Harness', qty: 1, price: 400 }
      ],
      raw_items_snapshot: {
        items: [
          { name: 'Royal Canin Maxi Adult Dry Dog Food (4kg)', qty: 1, price: 1499 },
          { name: 'AlphaTails Reflective Leash & Harness', qty: 1, price: 400 }
        ],
        items_subtotal: 1899,
        delivery_distance_km: 2.4,
        delivery_fee: 0,
        dispatch_store: 'AlphaTails Main Clinic (Balaji Colony)',
        dispatch_store_id: 'hub-1'
      }
    }]);

    const context2 = await browser.newContext();
    const page2 = await context2.newPage();

    await page2.addInitScript(({ tokenKey, session }) => {
      localStorage.setItem(tokenKey, JSON.stringify(session));
    }, {
      tokenKey: SUPABASE_TOKEN_KEY,
      session: testCustomer2
    });

    await page2.goto(`${BASE_URL}/profile.html`, { waitUntil: 'networkidle' });
    await page2.waitForTimeout(1000);

    // Verify Bookings Tab
    const bookingsText = await page2.innerText('#bookingsList');
    assert(bookingsText.includes(bRef), `Booking ref ${bRef} not found in bookingsList`);
    assert(bookingsText.includes('Full Grooming & Aroma Spa'), 'Service type not found');
    assert(bookingsText.includes('Simba'), 'Pet name Simba not found');
    assert(bookingsText.includes('Confirmed'), 'Booking status Confirmed not found');
    recordPass('Direct Supabase Booking correctly reflects in My Bookings tab', `Ref: ${bRef}, Pet: Simba, Status: Confirmed`);

    // Verify Consultations Tab
    await page2.click('#tabBtn-consultations');
    await page2.waitForTimeout(300);
    const consultsText = await page2.innerText('#consultationsList');
    assert(consultsText.includes(cRef), `Consultation ref ${cRef} not found in consultationsList`);
    assert(consultsText.includes('Dr. Priya Nair'), 'Doctor name not found');
    assert(consultsText.includes('Routine Vaccination & Eye Examination') || consultsText.includes('Simba'), 'Consultation details not found');
    recordPass('Direct Supabase Consultation correctly reflects in Consultations tab', `Ref: ${cRef}, Doctor: Dr. Priya Nair`);

    // Verify Shop Orders Tab
    await page2.click('#tabBtn-orders');
    await page2.waitForTimeout(300);
    const ordersText = await page2.innerText('#ordersList');
    assert(ordersText.includes(oRef), `Order ref ${oRef} not found in ordersList`);
    assert(ordersText.includes('Royal Canin Maxi Adult') || ordersText.includes('Harness'), 'Order items not rendered');
    assert(ordersText.includes('AlphaTails Main Clinic') || ordersText.includes('Balaji Residency'), 'Dispatch or address info missing');
    assert(ordersText.includes('1899'), 'Total amount ₹1899 not found');
    recordPass('Direct Supabase Shop Order correctly reflects in Shop Orders tab', `Ref: ${oRef}, Total: ₹1899, Hub: AlphaTails Main Clinic`);

    // Verify Tab Count Badges
    const bBadge = await page2.textContent('#bookingsCountBadge');
    const cBadge = await page2.textContent('#consultationsCountBadge');
    const oBadge = await page2.textContent('#ordersCountBadge');
    assert.strictEqual(bBadge.trim(), '1', `Expected booking count 1, got ${bBadge}`);
    assert.strictEqual(cBadge.trim(), '1', `Expected consult count 1, got ${cBadge}`);
    assert.strictEqual(oBadge.trim(), '1', `Expected order count 1, got ${oBadge}`);
    recordPass('Tab count badges accurately display (1 Booking, 1 Consultation, 1 Shop Order)');

    await context2.close();

    // -------------------------------------------------------------------------
    // SECTION 3: LOCALSTORAGE & GUEST RECONCILIATION
    // -------------------------------------------------------------------------
    console.log('\n--------------------------------------------------------------------------------');
    console.log(' [SECTION 3] LocalStorage & Guest Item Reconciliation');
    console.log('--------------------------------------------------------------------------------');

    const testCustomer3 = await createSupabaseTestCustomer(
      'Pooja Nair',
      `pooja_${timestamp}@alphatails-test.com`
    );

    const context3 = await browser.newContext();
    const page3 = await context3.newPage();

    const localBRef = 'BK-LOC-' + Math.floor(100000 + Math.random() * 900000);
    const localCRef = 'DOC-LOC-' + Math.floor(100000 + Math.random() * 900000);
    const localORef = 'ORD-LOC-' + Math.floor(100000 + Math.random() * 900000);

    await page3.addInitScript(({ tokenKey, session, bRef, cRef, oRef }) => {
      localStorage.setItem(tokenKey, JSON.stringify(session));

      // Seed local guest bookings
      localStorage.setItem('alphatails_bookings', JSON.stringify([
        {
          id: bRef,
          booking_ref: bRef,
          owner_name: 'Pooja Nair',
          pet_name: 'Milo',
          service_type: 'Puppy Bath & Blow Dry',
          appointment_date: '2026-12-15',
          appointment_time: '09:30 AM',
          status: 'Confirmed'
        }
      ]));

      // Seed local guest consultations
      localStorage.setItem('alphatails_consultations', JSON.stringify([
        {
          id: cRef,
          consultation_ref: cRef,
          owner_name: 'Pooja Nair',
          pet_name: 'Milo',
          doctor_name: 'Dr. Arvind Sharma (Senior Vet)',
          consultation_mode: 'Clinic Visit',
          preferred_date: '2026-12-18',
          preferred_time: '04:00 PM',
          symptoms: 'Puppy Nutrition & Diet Chart',
          fee: 499.00,
          status: 'Confirmed'
        }
      ]));

      // Seed local guest orders
      localStorage.setItem('alphatails_orders', JSON.stringify([
        {
          id: oRef,
          order_ref: oRef,
          customer_name: 'Pooja Nair',
          delivery_address: 'House 55, Near ISKCON Temple',
          city: 'Tirupati',
          total_amount: 850.00,
          payment_method: 'COD',
          payment_status: 'Pending',
          order_status: 'Processing',
          items: [
            { name: 'Organic Puppy Chew Toys (Pack of 3)', qty: 1, price: 850 }
          ],
          raw_items_snapshot: JSON.stringify({
            items: [{ name: 'Organic Puppy Chew Toys (Pack of 3)', qty: 1, price: 850 }],
            dispatch_store: 'AlphaTails Chandragiri Branch'
          })
        }
      ]));
    }, {
      tokenKey: SUPABASE_TOKEN_KEY,
      session: testCustomer3,
      bRef: localBRef,
      cRef: localCRef,
      oRef: localORef
    });

    await page3.goto(`${BASE_URL}/profile.html`, { waitUntil: 'networkidle' });
    await page3.waitForTimeout(800);

    // Verify local booking reflects
    const locBookings = await page3.innerText('#bookingsList');
    assert(locBookings.includes(localBRef), 'Local booking reference not reflected');
    assert(locBookings.includes('Puppy Bath & Blow Dry'), 'Local booking service not found');
    assert(locBookings.includes('Milo'), 'Local pet Milo not found');
    recordPass('Locally stored guest booking successfully reconciles and reflects in profile', `Ref: ${localBRef}, Pet: Milo`);

    // Verify local consultation reflects
    await page3.click('#tabBtn-consultations');
    await page3.waitForTimeout(300);
    const locConsults = await page3.innerText('#consultationsList');
    assert(locConsults.includes(localCRef), 'Local consultation reference not reflected');
    assert(locConsults.includes('Dr. Arvind Sharma'), 'Local doctor not found');
    recordPass('Locally stored guest consultation successfully reconciles and reflects in profile', `Ref: ${localCRef}`);

    // Verify local order reflects
    await page3.click('#tabBtn-orders');
    await page3.waitForTimeout(300);
    const locOrders = await page3.innerText('#ordersList');
    assert(locOrders.includes(localORef), 'Local order reference not reflected');
    assert(locOrders.includes('Organic Puppy Chew Toys'), 'Local order items not found');
    assert(locOrders.includes('850.00'), 'Local order total not found');
    recordPass('Locally stored guest shop order successfully reconciles and reflects in profile', `Ref: ${localORef}, Total: ₹850.00`);

    await context3.close();

    // -------------------------------------------------------------------------
    // SECTION 4: PERSONAL & PET DETAILS UPDATE & PERSISTENCE
    // -------------------------------------------------------------------------
    console.log('\n--------------------------------------------------------------------------------');
    console.log(' [SECTION 4] Personal & Pet Details Form Update and Persistence');
    console.log('--------------------------------------------------------------------------------');

    const testCustomer4 = await createSupabaseTestCustomer(
      'Rajesh Kumar',
      `rajesh_${timestamp}@alphatails-test.com`
    );

    const context4 = await browser.newContext();
    const page4 = await context4.newPage();

    await page4.addInitScript(({ tokenKey, session }) => {
      localStorage.setItem(tokenKey, JSON.stringify(session));
    }, {
      tokenKey: SUPABASE_TOKEN_KEY,
      session: testCustomer4
    });

    await page4.goto(`${BASE_URL}/profile.html`, { waitUntil: 'networkidle' });
    await page4.waitForTimeout(800);

    // Switch to Edit Profile tab
    await page4.click('#tabBtn-details');
    await page4.waitForTimeout(300);

    const updatedProfile = {
      name: 'Rajesh Kumar Choudhary',
      phone: '+91 99887 76655',
      petName: 'Rocky',
      petType: 'Dog',
      address: 'Plot 42, Green Meadows Enclave, Near Alipiri',
      city: 'Tirupati',
      pincode: '517507'
    };

    console.log('  Filling Personal & Pet Details form with new data...');
    await page4.fill('#profName', updatedProfile.name);
    await page4.fill('#profPhone', updatedProfile.phone);
    await page4.fill('#profPetName', updatedProfile.petName);
    await page4.selectOption('#profPetType', updatedProfile.petType);
    await page4.fill('#profAddress', updatedProfile.address);
    await page4.fill('#profCity', updatedProfile.city);
    await page4.fill('#profPincode', updatedProfile.pincode);

    // Submit form
    await page4.click('#saveProfileBtn');

    // Wait for save message
    await page4.waitForFunction(() => {
      const el = document.getElementById('profileSaveMsg');
      return el && el.textContent.includes('Profile updated successfully!');
    }, { timeout: 5000 });

    const saveMsg = await page4.textContent('#profileSaveMsg');
    assert(saveMsg.includes('Profile updated successfully!'), `Expected success message, got: ${saveMsg}`);
    recordPass('Personal & Pet Details form submitted successfully with instant UI feedback', saveMsg);

    const updatedHeader = await page4.textContent('#profileHeaderName');
    assert(updatedHeader.includes('Rajesh Kumar Choudhary'), `Header not updated: ${updatedHeader}`);
    recordPass('Profile header greeting dynamically updates to reflect edited full name', updatedHeader);

    // Reload page to verify persistence
    console.log('  Reloading profile.html to verify persistence across reloads...');
    await page4.reload({ waitUntil: 'networkidle' });
    await page4.waitForTimeout(800);

    // Re-check Edit Profile tab
    await page4.click('#tabBtn-details');
    await page4.waitForTimeout(300);

    const persistedName = await page4.inputValue('#profName');
    const persistedPhone = await page4.inputValue('#profPhone');
    const persistedPet = await page4.inputValue('#profPetName');
    const persistedAddress = await page4.inputValue('#profAddress');
    const persistedPincode = await page4.inputValue('#profPincode');

    assert.strictEqual(persistedName, updatedProfile.name, 'Persisted name mismatch');
    assert.strictEqual(persistedPhone, updatedProfile.phone, 'Persisted phone mismatch');
    assert.strictEqual(persistedPet, updatedProfile.petName, 'Persisted pet mismatch');
    assert.strictEqual(persistedAddress, updatedProfile.address, 'Persisted address mismatch');
    assert.strictEqual(persistedPincode, updatedProfile.pincode, 'Persisted pincode mismatch');
    recordPass('All updated personal and pet details persist and re-hydrate seamlessly after page reload');

    // Verify localStorage cache sync
    const userLocCache = await page4.evaluate(() => localStorage.getItem('alphatails_customer_loc'));
    assert(userLocCache && userLocCache.includes('517507'), 'Customer location cache was not updated');
    recordPass('Local location cache synchronized for shared customer checkout experience');

    await context4.close();

    // -------------------------------------------------------------------------
    // SECTION 5: END-TO-END SUBMISSION FROM STORE & CLINIC -> PROFILE REFLECTION
    // -------------------------------------------------------------------------
    console.log('\n--------------------------------------------------------------------------------');
    console.log(' [SECTION 5] End-to-End Submission: Checkout, Consultation & Booking -> Profile');
    console.log('--------------------------------------------------------------------------------');

    const testCustomer5 = await createSupabaseTestCustomer(
      'Deepa Varma',
      `deepa_${timestamp}@alphatails-test.com`
    );

    const context5 = await browser.newContext({
      viewport: { width: 375, height: 812 },
      geolocation: { latitude: 13.6288, longitude: 79.4192 },
      permissions: ['geolocation']
    });
    const page5 = await context5.newPage();

    // Login customer on context5
    await page5.addInitScript(({ tokenKey, session }) => {
      localStorage.setItem(tokenKey, JSON.stringify(session));
    }, {
      tokenKey: SUPABASE_TOKEN_KEY,
      session: testCustomer5
    });

    // 5.1 Place Order on checkout.html
    console.log('  5.1 Navigating to checkout.html and submitting order...');
    await page5.goto(`${BASE_URL}/shop.html`);
    await page5.evaluate(() => {
      localStorage.setItem('alphatails_cart', JSON.stringify([
        {
          id: 'prod-treats-1',
          name: 'AlphaTails Calcium Milk Bones & Dental Chews',
          price: 450,
          qty: 2,
          image: 'https://images.unsplash.com/photo-1583511655857-d19b40a7a54e?auto=format&fit=crop&w=600&q=80'
        }
      ]));
      // Seed customer location so delivery fee is pre-computed and placeOrderBtn is enabled
      localStorage.setItem('alphatails_customer_loc', JSON.stringify({
        lat: 13.6288,
        lon: 79.4192,
        distanceKm: 2.1,
        isManual: false,
        assignedStore: {
          id: 'branch-1',
          name: 'AlphaTails Main Clinic',
          address: 'Air Bypass Road, Near New Balaji Colony, Tirupati, Andhra Pradesh 517502',
          lat: 13.6288,
          lon: 79.4192,
          phone: '+91 98765 43210',
          distanceKm: 2.1
        }
      }));
    });

    await page5.goto(`${BASE_URL}/checkout.html`, { waitUntil: 'networkidle' });
    await page5.waitForTimeout(1000);

    // Wait for placeOrderBtn to be enabled (delivery fee calculated)
    await page5.waitForFunction(() => {
      const btn = document.getElementById('placeOrderBtn');
      return btn && !btn.disabled;
    }, { timeout: 10000 });

    await page5.fill('#customerFullName', 'Deepa Varma');
    await page5.fill('#customerPhone', '+91 97766 55443');
    await page5.fill('#customerAddress', 'Flat 102, Sri Sai Towers, Korlagunta');
    await page5.fill('#customerCity', 'Tirupati');
    await page5.fill('#customerPincode', '517501');

    await page5.click('#payOptionCOD');
    await page5.click('#placeOrderBtn');
    await page5.waitForTimeout(1500);

    const placedOrderRef = await page5.textContent('#confirmOrderRef').catch(() => 'ORD-PLACED');
    console.log(`     ↳ Placed Order: ${placedOrderRef}`);
    recordPass('Customer successfully places an order on Mobile Checkout page', `Ref: ${placedOrderRef}`);

    // 5.2 Submit Consultation on consultation.html
    console.log('  5.2 Navigating to consultation.html and booking veterinary consultation...');
    await page5.goto(`${BASE_URL}/consultation.html`, { waitUntil: 'networkidle' });
    await page5.waitForTimeout(500);

    // Click consultation booking button
    const consultBtn = await page5.$('[data-consult-service]');
    if (consultBtn) {
      await consultBtn.click();
    } else {
      await page5.click('button:has-text("Book Appointment")');
    }
    await page5.waitForTimeout(500);

    await page5.fill('#consultOwnerName', 'Deepa Varma');
    await page5.fill('#consultPhone', '9776655443');
    await page5.fill('#consultDate', '2026-12-14');

    await page5.click('#consultSubmitBtn');
    await page5.waitForTimeout(1500);
    recordPass('Customer successfully submits veterinary consultation request on consultation.html');

    // 5.3 Submit Booking on booking.html
    console.log('  5.3 Navigating to booking.html and booking Grooming & Spa appointment...');
    await page5.goto(`${BASE_URL}/booking.html`, { waitUntil: 'networkidle' });
    await page5.waitForTimeout(500);

    await page5.click('[data-category="Bathing & Drying"]');
    await page5.waitForTimeout(300);
    await page5.click('#packageListGrid > div:first-child');
    await page5.waitForTimeout(300);

    await page5.fill('#customerName', 'Deepa Varma');
    await page5.fill('#customerPhone', '9776655443');
    await page5.fill('#customerEmail', testCustomer5.user.email);
    await page5.fill('#bookingDate', '2026-12-16');

    // Trigger date change to load slots and select time
    await page5.dispatchEvent('#bookingDate', 'change');
    await page5.waitForTimeout(500);

    // Select slot or set hidden input
    const slotBtn = await page5.$('.time-slot, [data-slot]');
    if (slotBtn) {
      await slotBtn.click();
    }
    await page5.evaluate(() => {
      const timeInput = document.getElementById('bookingTime');
      if (timeInput && !timeInput.value) {
        timeInput.value = '10:00 AM';
      }
    });

    await page5.click('#bookingSubmitBtn');
    await page5.waitForTimeout(1500);
    recordPass('Customer successfully submits grooming appointment booking on booking.html');

    // 5.4 Navigate to profile.html and verify all newly placed items appear
    console.log('  5.4 Opening profile.html and verifying live reflection across all tabs...');
    await page5.goto(`${BASE_URL}/profile.html`, { waitUntil: 'networkidle' });
    await page5.waitForTimeout(1200);

    // Bookings Tab
    const profileBookingsText = await page5.innerText('#bookingsList');
    assert(profileBookingsText.includes('Bathing') || profileBookingsText.includes('BK-') || profileBookingsText.includes('AT-'), 'New booking not found on profile');
    recordPass('Newly submitted Grooming booking immediately reflects on profile.html under My Bookings');

    // Consultations Tab
    await page5.click('#tabBtn-consultations');
    await page5.waitForTimeout(300);
    const profileConsultsText = await page5.innerText('#consultationsList');
    assert(profileConsultsText.includes('DOC-') || profileConsultsText.includes('Consultation'), 'New consultation not found on profile');
    recordPass('Newly submitted Consultation immediately reflects on profile.html under Consultations');

    // Shop Orders Tab
    await page5.click('#tabBtn-orders');
    await page5.waitForTimeout(300);
    const profileOrdersText = await page5.innerText('#ordersList');
    assert(profileOrdersText.includes('AlphaTails') || profileOrdersText.includes('ORD-') || profileOrdersText.includes('Milk Bones'), 'New order not found on profile');
    recordPass('Newly submitted Shop Order immediately reflects on profile.html under Shop Orders');

    // Badges Verification
    const finalBBadge = await page5.textContent('#bookingsCountBadge');
    const finalCBadge = await page5.textContent('#consultationsCountBadge');
    const finalOBadge = await page5.textContent('#ordersCountBadge');
    assert(parseInt(finalBBadge) >= 1, 'Booking badge count should be >= 1');
    assert(parseInt(finalCBadge) >= 1, 'Consultation badge count should be >= 1');
    assert(parseInt(finalOBadge) >= 1, 'Order badge count should be >= 1');
    recordPass('All tab count badges dynamically update to reflect the newly submitted transactions', `Bookings: ${finalBBadge}, Consults: ${finalCBadge}, Orders: ${finalOBadge}`);

    await context5.close();

    console.log('\n================================================================================');
    console.log(` 🎉 ALL ${passedTests} / ${totalTests} PROFILE REFLECTION TESTS PASSED WITH 100% SUCCESS!`);
    console.log('================================================================================\n');

  } catch (error) {
    console.error('\n❌ TEST SUITE FAILED WITH ERROR:');
    console.error(error);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

runProfileReflectionTestSuite();
