/**
 * AUTOMATED CONTRACT SUITE: CLOUDFLARE PAGES CASHFREE PAYMENT FUNCTIONS
 * Tests functions/api/payments/{config,create-order,verify-order,webhook}.js
 */

const assert = require("assert");
const path = require("path");
const { pathToFileURL } = require("url");

async function run() {
  console.log("==================================================================");
  console.log("  AUTOMATED VERIFICATION: CLOUDFLARE PAGES CASHFREE FUNCTIONS     ");
  console.log("==================================================================");

  const configMod = await import(
    pathToFileURL(path.resolve(__dirname, "../functions/api/payments/config.js")).href
  );
  const createOrderMod = await import(
    pathToFileURL(path.resolve(__dirname, "../functions/api/payments/create-order.js")).href
  );
  const verifyOrderMod = await import(
    pathToFileURL(path.resolve(__dirname, "../functions/api/payments/verify-order.js")).href
  );
  const webhookMod = await import(
    pathToFileURL(path.resolve(__dirname, "../functions/api/payments/webhook.js")).href
  );
  const bookingsMod = await import(
    pathToFileURL(path.resolve(__dirname, "../functions/api/bookings.js")).href
  );

  let passed = 0;
  let total = 0;
  let failed = 0;
  async function test(name, fn) {
    total++;
    try {
      await fn();
      console.log(`  ✓ ${name}`);
      passed++;
    } catch (err) {
      failed++;
      throw err;
    }
  }

  const originalFetch = global.fetch;

  try {
    // --- 1. config.js ---
    console.log("\n[Group 1: /api/payments/config]");
    await test("Reports configured: false and mode: unconfigured when keys are missing", async () => {
      const res = await configMod.onRequestGet({ env: {} });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, false);
      assert.strictEqual(data.configured, false);
      assert.strictEqual(data.mode, "unconfigured");
      assert.strictEqual(data.reason, "CASHFREE_NOT_CONFIGURED");
    });

    await test("Reports configured: true and active env when keys are present", async () => {
      const res = await configMod.onRequestGet({
        env: {
          CASHFREE_APP_ID: "CF_TEST_APP",
          CASHFREE_SECRET_KEY: "cfsk_test_secret",
          CASHFREE_ENV: "production",
          CASHFREE_API_VERSION: "2023-08-01"
        }
      });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.configured, true);
      assert.strictEqual(data.mode, "production");
      assert.strictEqual(data.currency, "INR");
    });

    // --- 2. create-order.js ---
    console.log("\n[Group 2: /api/payments/create-order]");
    await test("Rejects missing Cashfree credentials with 503 CASHFREE_NOT_CONFIGURED (Zero-Fake)", async () => {
      const req = new Request("https://alphatails.in/api/payments/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: "ORD-1001",
          order_amount: 499,
          customer_name: "Aarav",
          customer_phone: "9876543210"
        })
      });
      const res = await createOrderMod.onRequestPost({ request: req, env: {} });
      assert.strictEqual(res.status, 503);
      const data = await res.json();
      assert.strictEqual(data.ok, false);
      assert.strictEqual(data.error, "CASHFREE_NOT_CONFIGURED");
    });

    await test("Rejects invalid order_amount <= 0 with 400 VALIDATION_ERROR", async () => {
      const req = new Request("https://alphatails.in/api/payments/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: "ORD-1002",
          order_amount: -10,
          customer_name: "Aarav",
          customer_phone: "9876543210"
        })
      });
      const res = await createOrderMod.onRequestPost({
        request: req,
        env: { CASHFREE_APP_ID: "CF_APP", CASHFREE_SECRET_KEY: "CF_SECRET" }
      });
      assert.strictEqual(res.status, 400);
      const data = await res.json();
      assert.strictEqual(data.error, "VALIDATION_ERROR");
    });

    await test("Calls Cashfree /pg/orders with headers and returns payment_session_id", async () => {
      let capturedUrl = "";
      let capturedOpts = null;
      global.fetch = async (url, opts) => {
        capturedUrl = url;
        capturedOpts = opts;
        return new Response(
          JSON.stringify({
            cf_order_id: 987654,
            order_id: "ORD-1003",
            order_status: "ACTIVE",
            payment_session_id: "session_live_123"
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      };

      const req = new Request("https://alphatails.in/api/payments/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: "ORD-1003",
          order_amount: 1299,
          customer_name: "Priya",
          customer_phone: "+919876543210"
        })
      });

      const res = await createOrderMod.onRequestPost({
        request: req,
        env: {
          CASHFREE_APP_ID: "CF_APP_ID",
          CASHFREE_SECRET_KEY: "CF_SECRET_KEY",
          CASHFREE_ENV: "sandbox"
        }
      });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(capturedUrl, "https://sandbox.cashfree.com/pg/orders");
      assert.strictEqual(capturedOpts.headers["x-client-id"], "CF_APP_ID");
      assert.strictEqual(capturedOpts.headers["x-client-secret"], "CF_SECRET_KEY");
      const sentBody = JSON.parse(capturedOpts.body);
      assert.strictEqual(sentBody.order_meta.notify_url, "https://alphatails.in/api/payments/webhook");

      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.payment_session_id, "session_live_123");
    });

    await test("Overrides tampered client order_amount with server-computed cart total from Supabase", async () => {
      let sentAmount = null;
      let insertedOrder = null;
      global.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes("/rest/v1/products")) {
          return new Response(JSON.stringify([{ id: "p1", name: "Pet Food", price: 600, is_active: true }]), { status: 200 });
        }
        if (u.includes("/rest/v1/clinic_settings")) {
          return new Response(JSON.stringify([{ setting_value: { baseFee: 40, ratePerKm: 15, freeThreshold: 0 } }]), { status: 200 });
        }
        if (u.includes("sandbox.cashfree.com/pg/orders")) {
          sentAmount = JSON.parse(opts.body).order_amount;
          return new Response(
            JSON.stringify({ cf_order_id: 111, order_id: "ORD-TAMPER", order_status: "ACTIVE", payment_session_id: "sess_1" }),
            { status: 200 }
          );
        }
        if (u.includes("/rest/v1/shop_orders") && opts.method === "POST") {
          insertedOrder = JSON.parse(opts.body);
          return new Response(null, { status: 201 });
        }
        throw new Error(`Unexpected fetch: ${u}`);
      };

      const res = await createOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: "ORD-TAMPER",
            order_amount: 1, // Tampered client amount
            items: [{ id: "p1", qty: 2 }],
            distanceKm: 1,
            pincode: "517501",
            customer_name: "Priya",
            customer_phone: "9876543210"
          })
        }),
        env: {
          CASHFREE_APP_ID: "CF_APP",
          CASHFREE_SECRET_KEY: "CF_SEC",
          CASHFREE_ENV: "sandbox",
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
        }
      });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(sentAmount, 1240); // 600*2 + 40 baseFee
      assert.ok(insertedOrder, "Expected server-side shop_orders insert");
      assert.notStrictEqual(insertedOrder.order_ref, "ORD-TAMPER", "order_id must be server-generated");
      assert.strictEqual(insertedOrder.total_amount, 1240);
      assert.strictEqual(insertedOrder.payment_status, "Pending");
      assert.strictEqual(insertedOrder.order_status, "Pending Payment");
      assert.strictEqual(insertedOrder.cashfree_order_id, "111");
      assert.strictEqual(insertedOrder.order_sms_sent, false);
      assert.strictEqual(insertedOrder.items[0].price, 600);
    });

    await test("Does not return payment_session_id if shop_orders insert fails and rejects >50 items", async () => {
      const env = {
        CASHFREE_APP_ID: "CF_APP",
        CASHFREE_SECRET_KEY: "CF_SEC",
        CASHFREE_ENV: "sandbox",
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
      };
      const tooMany = Array.from({ length: 51 }, (_, i) => ({ id: `p${i}`, qty: 1 }));
      const res51 = await createOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ order_id: "ORD-51", items: tooMany, customer_name: "Priya", customer_phone: "9876543210" })
        }),
        env
      });
      assert.strictEqual(res51.status, 400);
      assert.strictEqual((await res51.json()).error, "TOO_MANY_ITEMS");

      global.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes("/rest/v1/products")) {
          return new Response(JSON.stringify([{ id: "p1", name: "Pet Food", price: 600, is_active: true }]), { status: 200 });
        }
        if (u.includes("/rest/v1/clinic_settings")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (u.includes("sandbox.cashfree.com/pg/orders")) {
          return new Response(JSON.stringify({ cf_order_id: 999, order_id: "ORD-S", order_status: "ACTIVE", payment_session_id: "secret_sess_do_not_leak" }), { status: 200 });
        }
        if (u.includes("/rest/v1/shop_orders") && opts.method === "POST") {
          return new Response("DB insert failed", { status: 500 });
        }
        throw new Error(`Unexpected fetch: ${u}`);
      };
      const resFail = await createOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ order_id: "ORD-FAIL", items: [{ id: "p1", qty: 1 }], customer_name: "Priya", customer_phone: "9876543210" })
        }),
        env
      });
      assert.strictEqual(resFail.status, 502);
      const failData = await resFail.json();
      assert.strictEqual(failData.error, "ORDER_PERSIST_FAILED");
      assert.strictEqual(failData.payment_session_id, undefined);
    });

    await test("Client code cannot insert shop_orders directly and RLS revokes anon/authenticated writes", async () => {
      const fs = require("fs");
      const shopSrc = fs.readFileSync(path.resolve(__dirname, "../shop.js"), "utf8");
      const checkoutSrc = fs.readFileSync(path.resolve(__dirname, "../checkout.js"), "utf8");
      const rlsSql = fs.readFileSync(
        path.resolve(__dirname, "../supabase/migrations/20261205000500_lock_shop_orders_rls.sql"),
        "utf8"
      );
      assert.ok(!/\.from\(['"]shop_orders['"]\)\s*\.insert/i.test(shopSrc), "shop.js must not insert shop_orders");
      assert.ok(!/\.from\(['"]shop_orders['"]\)\s*\.insert/i.test(checkoutSrc), "checkout.js must not insert shop_orders");
      assert.ok(
        /REVOKE INSERT, UPDATE, DELETE ON public\.shop_orders FROM anon, authenticated;/i.test(rlsSql),
        "RLS migration must revoke INSERT/UPDATE/DELETE from anon and authenticated"
      );
    });

    await test("Overrides tampered client order_amount for booking and rejects missing items/booking", async () => {
      let sentAmount = null;
      let sentExpiry = null;
      global.fetch = async (url, opts = {}) => {
        const u = String(url);
        const method = (opts.method || "GET").toUpperCase();
        if (u.includes("/rest/v1/services")) {
          return new Response(JSON.stringify([{ id: "s1", name: "Adult Dog / Cat Broad-Spectrum Deworming", category: "Deworming", price: 199 }]), { status: 200 });
        }
        if (u.includes("/rest/v1/grooming_slots")) {
          return new Response(JSON.stringify([{ slot_time: "09:00", slot_label: "09:00 AM" }]), { status: 200 });
        }
        if (u.includes("/rest/v1/slot_blocks")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (u.includes("/rest/v1/bookings") && method === "GET") {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (u.includes("sandbox.cashfree.com/pg/orders")) {
          const parsed = JSON.parse(opts.body);
          sentAmount = parsed.order_amount;
          sentExpiry = parsed.order_expiry_time;
          return new Response(
            JSON.stringify({ cf_order_id: 222, order_id: "AT-123456", order_status: "ACTIVE", payment_session_id: "sess_2" }),
            { status: 200 }
          );
        }
        if (u.includes("/rest/v1/bookings") && method === "POST") {
          return new Response(null, { status: 201 });
        }
        throw new Error(`Unexpected fetch: ${u}`);
      };

      const env = {
        CASHFREE_APP_ID: "CF_APP",
        CASHFREE_SECRET_KEY: "CF_SEC",
        CASHFREE_ENV: "sandbox",
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
      };

      const resBooking = await createOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: "AT-123456",
            order_amount: 1, // Tampered
            booking: {
              serviceName: "Dog Deworming (Adult Dog Deworming)",
              paymentMode: "full_online",
              days: 1,
              appointment_date: "2026-12-20",
              appointment_time: "09:00 AM"
            },
            customer_name: "Priya",
            customer_phone: "9876543210"
          })
        }),
        env
      });
      assert.strictEqual(resBooking.status, 200);
      assert.strictEqual(sentAmount, 199);
      assert.ok(sentExpiry && !Number.isNaN(Date.parse(sentExpiry)), "order_expiry_time must be set on create");

      const resInvalidSlot = await createOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: "AT-BADSLOT",
            order_amount: 199,
            booking: {
              serviceName: "Dog Deworming (Adult Dog Deworming)",
              paymentMode: "full_online",
              days: 1,
              appointment_date: "2026-12-20",
              appointment_time: "99:99 PM"
            },
            customer_name: "Priya",
            customer_phone: "9876543210"
          })
        }),
        env
      });
      assert.strictEqual(resInvalidSlot.status, 400);
      assert.strictEqual((await resInvalidSlot.json()).error, "INVALID_APPOINTMENT_SLOT");

      const resMissing = await createOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: "ORD-NO-ITEMS",
            order_amount: 1,
            customer_name: "Priya",
            customer_phone: "9876543210"
          })
        }),
        env
      });
      assert.strictEqual(resMissing.status, 400);
      assert.strictEqual((await resMissing.json()).error, "ITEMS_OR_BOOKING_REQUIRED");
    });

    await test("Fails closed (503 PRICING_SERVICE_UNAVAILABLE) in production when Supabase is unconfigured", async () => {
      const res = await createOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: "ORD-PROD-NOSB",
            order_amount: 500,
            items: [{ id: "p1", qty: 1 }],
            customer_name: "Priya",
            customer_phone: "9876543210"
          })
        }),
        env: { CASHFREE_APP_ID: "CF_APP", CASHFREE_SECRET_KEY: "CF_SEC", CASHFREE_ENV: "production" }
      });
      assert.strictEqual(res.status, 503);
      assert.strictEqual((await res.json()).error, "PRICING_SERVICE_UNAVAILABLE");
    });

    await test("Rejects negative/zero/fractional/huge quantities, duplicate overflow, and inactive products", async () => {
      const env = {
        CASHFREE_APP_ID: "CF_APP",
        CASHFREE_SECRET_KEY: "CF_SEC",
        CASHFREE_ENV: "sandbox",
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
      };

      for (const badQty of [-2, 0, 1.5, 1000]) {
        const res = await createOrderMod.onRequestPost({
          request: new Request("https://alphatails.in/api/payments/create-order", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              order_id: "ORD-BAD-QTY",
              items: [{ id: "p1", qty: badQty }],
              customer_name: "Priya",
              customer_phone: "9876543210"
            })
          }),
          env
        });
        assert.strictEqual(res.status, 400, `Expected 400 for qty=${badQty}`);
        assert.strictEqual((await res.json()).error, "INVALID_CART_ITEMS");
      }

      // Duplicate product IDs exceeding 99 combined
      const resDupOverflow = await createOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: "ORD-DUP-OVER",
            items: [{ id: "p1", qty: 60 }, { id: "p1", qty: 50 }],
            customer_name: "Priya",
            customer_phone: "9876543210"
          })
        }),
        env
      });
      assert.strictEqual(resDupOverflow.status, 400);
      assert.strictEqual((await resDupOverflow.json()).error, "INVALID_CART_ITEMS");

      // Valid duplicate product IDs aggregated + inactive product rejection
      let sentAmount = null;
      global.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes("/rest/v1/products")) {
          if (u.includes("p_inactive")) {
            return new Response(JSON.stringify([{ id: "p_inactive", price: 500, is_active: false }]), { status: 200 });
          }
          return new Response(JSON.stringify([{ id: "p1", price: 600, is_active: true }]), { status: 200 });
        }
        if (u.includes("/rest/v1/clinic_settings")) {
          return new Response(JSON.stringify([{ setting_value: { baseFee: 40, ratePerKm: 15, freeThreshold: 0 } }]), { status: 200 });
        }
        if (u.includes("sandbox.cashfree.com/pg/orders")) {
          sentAmount = JSON.parse(opts.body).order_amount;
          return new Response(JSON.stringify({ cf_order_id: 333, order_id: "ORD-DUP-OK", order_status: "ACTIVE", payment_session_id: "s3" }), { status: 200 });
        }
        if (u.includes("/rest/v1/shop_orders") && opts.method === "POST") {
          return new Response(null, { status: 201 });
        }
        throw new Error(`Unexpected fetch: ${u}`);
      };

      const resDupOk = await createOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: "ORD-DUP-OK",
            items: [{ id: "p1", qty: 2 }, { id: "p1", qty: 3 }],
            distanceKm: 1,
            pincode: "517501",
            customer_name: "Priya",
            customer_phone: "9876543210"
          })
        }),
        env
      });
      assert.strictEqual(resDupOk.status, 200);
      assert.strictEqual(sentAmount, 3040); // (2+3)*600 + 40

      const resInactive = await createOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: "ORD-INACT",
            items: [{ id: "p_inactive", qty: 1 }],
            customer_name: "Priya",
            customer_phone: "9876543210"
          })
        }),
        env
      });
      assert.strictEqual(resInactive.status, 400);
      assert.strictEqual((await resInactive.json()).error, "INVALID_CART_ITEM");
    });

    await test("Booking security: clinic_advance daily cap (429), reused paid order (409), wrong amount (409), double-booked slot (409)", async () => {
      const env = {
        CASHFREE_APP_ID: "CF_APP",
        CASHFREE_SECRET_KEY: "CF_SEC",
        CASHFREE_ENV: "sandbox",
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
      };

      // 1. clinic_advance daily cap (>= 3 bookings today for user_id -> 429 CLINIC_ADVANCE_DAILY_LIMIT)
      global.fetch = async (url) => {
        const u = String(url);
        if (u.includes("/auth/v1/user")) {
          return new Response(JSON.stringify({ id: "u1" }), { status: 200 });
        }
        if (u.includes("/rest/v1/services")) {
          return new Response(JSON.stringify([{ id: "s1", name: "Adult Dog / Cat Broad-Spectrum Deworming", category: "Deworming", price: 199 }]), { status: 200 });
        }
        if (u.includes("/rest/v1/grooming_slots")) {
          return new Response(JSON.stringify([{ slot_time: "09:00", slot_label: "09:00 AM" }]), { status: 200 });
        }
        if (u.includes("/rest/v1/slot_blocks")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (u.includes("/rest/v1/bookings?appointment_date=")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (u.includes("/rest/v1/bookings?user_id=eq.u1")) {
          return new Response(JSON.stringify([{ id: "1" }, { id: "2" }, { id: "3" }]), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${u}`);
      };
      const resCap = await createOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer tok" },
          body: JSON.stringify({
            order_id: "AT-CAP",
            booking: {
              serviceName: "Adult Dog Deworming",
              paymentMode: "clinic_advance",
              appointment_date: "2026-12-20",
              appointment_time: "09:00 AM"
            },
            customer_name: "Priya",
            customer_phone: "9876543210"
          })
        }),
        env
      });
      assert.strictEqual(resCap.status, 429);
      assert.strictEqual((await resCap.json()).error, "CLINIC_ADVANCE_DAILY_LIMIT");

      // 1b. clinic_advance unauthenticated rejection (401 LOGIN_REQUIRED)
      const resUnauth = await createOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: "AT-UNAUTH",
            booking: {
              serviceName: "Adult Dog Deworming",
              paymentMode: "clinic_advance",
              appointment_date: "2026-12-20",
              appointment_time: "09:00 AM"
            },
            customer_name: "Priya",
            customer_phone: "9876543210"
          })
        }),
        env
      });
      assert.strictEqual(resUnauth.status, 401);
      assert.strictEqual((await resUnauth.json()).error, "LOGIN_REQUIRED");

      // 1c. slot_blocks rejection (409 SLOT_BLOCKED)
      global.fetch = async (url) => {
        const u = String(url);
        if (u.includes("/rest/v1/services")) {
          return new Response(JSON.stringify([{ id: "s1", name: "Adult Dog / Cat Broad-Spectrum Deworming", category: "Deworming", price: 199 }]), { status: 200 });
        }
        if (u.includes("/rest/v1/grooming_slots")) {
          return new Response(JSON.stringify([{ slot_time: "09:00", slot_label: "09:00 AM" }]), { status: 200 });
        }
        if (u.includes("/rest/v1/slot_blocks")) {
          return new Response(JSON.stringify([{ slot_time: "09:00 AM", service_category: "ALL", reason: "Clinic holiday" }]), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${u}`);
      };
      const resBlocked = await createOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: "AT-BLK",
            booking: {
              serviceName: "Adult Dog Deworming",
              paymentMode: "full_online",
              appointment_date: "2026-12-20",
              appointment_time: "09:00 AM"
            },
            customer_name: "Priya",
            customer_phone: "9876543210"
          })
        }),
        env
      });
      assert.strictEqual(resBlocked.status, 409);
      assert.strictEqual((await resBlocked.json()).error, "SLOT_BLOCKED");

      // 1d. boarding_capacity cap rejection (409 BOARDING_CAPACITY_REACHED)
      global.fetch = async (url) => {
        const u = String(url);
        if (u.includes("/rest/v1/services")) {
          return new Response(JSON.stringify([{ id: "b1", name: "Dog Boarding - Small Breed (Per Day)", category: "Boarding", price: 599 }]), { status: 200 });
        }
        if (u.includes("/rest/v1/slot_blocks")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (u.includes("/rest/v1/clinic_settings")) {
          return new Response(JSON.stringify([{ setting_value: { max_per_day: 2 } }]), { status: 200 });
        }
        if (u.includes("/rest/v1/bookings?appointment_date=")) {
          return new Response(JSON.stringify([{ id: "bk1" }, { id: "bk2" }]), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${u}`);
      };
      const resBoardCap = await createOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: "AT-BCAP",
            booking: {
              serviceName: "Dog Boarding - Small Breed (Per Day)",
              paymentMode: "full_online",
              days: 2,
              appointment_date: "2026-12-20",
              appointment_time: "Boarding (2026-12-20 to 2026-12-22)"
            },
            customer_name: "Priya",
            customer_phone: "9876543210"
          })
        }),
        env
      });
      assert.strictEqual(resBoardCap.status, 409);
      assert.strictEqual((await resBoardCap.json()).error, "BOARDING_CAPACITY_REACHED");

      // 2. Reused paid order (already Confirmed -> 409 ORDER_ALREADY_USED)
      global.fetch = async (url) => {
        const u = String(url);
        if (u.includes("/auth/v1/user")) return new Response(JSON.stringify({ id: "u1" }), { status: 200 });
        if (u.includes("/rest/v1/bookings?booking_ref=eq.AT-USED")) {
          return new Response(JSON.stringify([{ booking_ref: "AT-USED", user_id: "u1", status: "Confirmed", service_price: 199, payment_mode: "full_online" }]), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${u}`);
      };
      const resUsed = await bookingsMod.onRequestPost({
        request: new Request("https://alphatails.in/api/bookings", {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8", Authorization: "Bearer tok" },
          body: JSON.stringify({ booking_ref: "AT-USED" })
        }),
        env
      });
      assert.strictEqual(resUsed.status, 409);
      assert.strictEqual((await resUsed.json()).error, "ORDER_ALREADY_USED");

      // 3. Wrong paid amount (paid 100 for 199 full_online -> 409 AMOUNT_MISMATCH)
      global.fetch = async (url) => {
        const u = String(url);
        if (u.includes("/auth/v1/user")) return new Response(JSON.stringify({ id: "u1" }), { status: 200 });
        if (u.includes("/rest/v1/bookings?booking_ref=eq.AT-WRONG")) {
          return new Response(JSON.stringify([{ booking_ref: "AT-WRONG", user_id: "u1", status: "Pending Payment", service_price: 199, payment_mode: "full_online" }]), { status: 200 });
        }
        if (u.includes("sandbox.cashfree.com/pg/orders/AT-WRONG")) {
          return new Response(JSON.stringify({ order_id: "AT-WRONG", order_status: "PAID", order_amount: 100 }), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${u}`);
      };
      const resWrong = await bookingsMod.onRequestPost({
        request: new Request("https://alphatails.in/api/bookings", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer tok" },
          body: JSON.stringify({ booking_ref: "AT-WRONG" })
        }),
        env
      });
      assert.strictEqual(resWrong.status, 409);
      assert.strictEqual((await resWrong.json()).error, "AMOUNT_MISMATCH");

      // 4. Double-booked slot (PATCH returns 409 / 23505 -> 409 SLOT_ALREADY_BOOKED)
      global.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes("/auth/v1/user")) return new Response(JSON.stringify({ id: "u1" }), { status: 200 });
        if (u.includes("/rest/v1/bookings?booking_ref=eq.AT-DUP-SLOT") && opts.method === "GET") {
          return new Response(JSON.stringify([{ booking_ref: "AT-DUP-SLOT", user_id: "u1", status: "Pending Payment", service_price: 199, payment_mode: "full_online" }]), { status: 200 });
        }
        if (u.includes("sandbox.cashfree.com/pg/orders/AT-DUP-SLOT")) {
          return new Response(JSON.stringify({ order_id: "AT-DUP-SLOT", order_status: "PAID", order_amount: 199 }), { status: 200 });
        }
        if (u.includes("/rest/v1/bookings") && opts.method === "PATCH") {
          return new Response(JSON.stringify({ code: "23505", message: "duplicate key value violates unique constraint \"idx_bookings_slot_capacity_unique\"" }), { status: 409 });
        }
        throw new Error(`Unexpected fetch: ${opts.method} ${u}`);
      };
      const resDupSlot = await bookingsMod.onRequestPost({
        request: new Request("https://alphatails.in/api/bookings", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer tok" },
          body: JSON.stringify({ booking_ref: "AT-DUP-SLOT" })
        }),
        env
      });
      assert.strictEqual(resDupSlot.status, 409);
      assert.strictEqual((await resDupSlot.json()).error, "SLOT_ALREADY_BOOKED");

      // 5. Webhook confirms Pending Payment AT- booking directly & auto-refunds on slot conflict
      const secret = "cf_webhook_secret_real";
      const ts = String(Date.now());
      const bkBody = JSON.stringify({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        data: {
          order: { order_id: "AT-WH-1", order_status: "PAID", order_amount: 199 },
          payment: { cf_payment_id: "778899", payment_status: "SUCCESS", payment_amount: 199 }
        }
      });
      const bkSig = await webhookMod.computeCashfreeSignature(secret, ts, bkBody);
      let refundCalled = false;
      let flaggedRefundRequired = false;
      global.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes("/rest/v1/webhook_events") && opts.method === "POST") {
          return new Response(JSON.stringify([{ idempotency_key: "wh-bk-1" }]), { status: 201 });
        }
        if (u.includes("/rest/v1/bookings?booking_ref=eq.AT-WH-1&limit=1") && opts.method === "GET") {
          return new Response(JSON.stringify([{ booking_ref: "AT-WH-1", status: "Pending Payment", service_price: 199, payment_mode: "full_online", notes: "" }]), { status: 200 });
        }
        if (u.includes("/rest/v1/bookings?booking_ref=eq.AT-WH-1&status=neq.Confirmed") && opts.method === "PATCH") {
          return new Response(JSON.stringify({ code: "23505", message: "duplicate key violates idx_bookings_slot_capacity_unique" }), { status: 409 });
        }
        if (u.includes("/orders/AT-WH-1/refunds") && opts.method === "POST") {
          refundCalled = true;
          return new Response(JSON.stringify({ refund_status: "PENDING" }), { status: 200 });
        }
        if (u.includes("/rest/v1/bookings?booking_ref=eq.AT-WH-1") && opts.method === "PATCH") {
          const b = JSON.parse(opts.body);
          if (b.status === "Auto-Refund Initiated" || b.status === "Refund Required") flaggedRefundRequired = true;
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected fetch: ${opts.method} ${u}`);
      };
      const whBkRes = await webhookMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/webhook", {
          method: "POST",
          headers: { "x-webhook-timestamp": ts, "x-webhook-signature": bkSig, "x-idempotency-header": "wh-bk-1" },
          body: bkBody
        }),
        env: { ...env, CASHFREE_SECRET_KEY: secret }
      });
      assert.strictEqual(whBkRes.status, 200);
      assert.strictEqual(refundCalled, true);
      assert.strictEqual(flaggedRefundRequired, true);
    });

    // --- 3. verify-order.js ---
    console.log("\n[Group 3: /api/payments/verify-order]");
    await test("Rejects missing credentials on verify-order with 503 CASHFREE_NOT_CONFIGURED", async () => {
      const req = new Request("https://alphatails.in/api/payments/verify-order?order_id=ORD-1003", {
        method: "GET"
      });
      const res = await verifyOrderMod.onRequestGet({ request: req, env: {} });
      assert.strictEqual(res.status, 503);
      const data = await res.json();
      assert.strictEqual(data.error, "CASHFREE_NOT_CONFIGURED");
    });

    await test("Verifies PAID order via GET and PATCHes Supabase shop_orders", async () => {
      const calls = [];
      global.fetch = async (url, opts) => {
        calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body });
        if (url.includes("cashfree.com/pg/orders/")) {
          return new Response(
            JSON.stringify({
              cf_order_id: 987654,
              order_id: "ORD-1003",
              order_status: "PAID",
              order_amount: 1299,
              order_currency: "INR"
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(null, { status: 204 });
      };

      const req = new Request("https://alphatails.in/api/payments/verify-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: "ORD-1003" })
      });

      const res = await verifyOrderMod.onRequestPost({
        request: req,
        env: {
          CASHFREE_APP_ID: "CF_APP",
          CASHFREE_SECRET_KEY: "CF_SECRET",
          CASHFREE_ENV: "production",
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
        }
      });

      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.is_paid, true);
      assert.strictEqual(data.payment_status, "Paid");
      assert.strictEqual(calls.length, 4);
      assert.strictEqual(calls[0].url, "https://api.cashfree.com/pg/orders/ORD-1003");
      assert.strictEqual(calls[1].method, "PATCH");
      assert(calls[1].url.includes("/rest/v1/shop_orders?order_ref=eq.ORD-1003"));
      assert.strictEqual(calls[2].method, "PATCH");
      assert(calls[2].url.includes("order_sms_sent=eq.false"));
      assert.strictEqual(calls[3].method, "GET");
      assert(calls[3].url.includes("/rest/v1/shop_orders?order_ref=eq.ORD-1003"));
    });

    // --- 4. webhook.js ---
    console.log("\n[Group 4: /api/payments/webhook (HMAC-SHA256)]");
    await test("Responds 200 OK to GET, HEAD, and empty unsigned dashboard Test pings", async () => {
      const getRes = await webhookMod.onRequestGet();
      assert.strictEqual(getRes.status, 200);
      const headRes = await webhookMod.onRequestHead();
      assert.strictEqual(headRes.status, 200);
      const pingRes = await webhookMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/webhook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}"
        }),
        env: {}
      });
      assert.strictEqual(pingRes.status, 200);
      const pingData = await pingRes.json();
      assert.strictEqual(pingData.test, true);
    });

    await test("Rejects missing signature headers with 401 MISSING_WEBHOOK_SIGNATURE", async () => {
      const req = new Request("https://alphatails.in/api/payments/webhook", {
        method: "POST",
        body: JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK" })
      });
      const res = await webhookMod.onRequestPost({
        request: req,
        env: { CASHFREE_APP_ID: "CF_APP", CASHFREE_SECRET_KEY: "cf_webhook_secret" }
      });
      assert.strictEqual(res.status, 401);
      const data = await res.json();
      assert.strictEqual(data.error, "MISSING_WEBHOOK_SIGNATURE");
    });

    await test("Rejects tampered/invalid HMAC-SHA256 signature with 401 INVALID_WEBHOOK_SIGNATURE", async () => {
      const rawBody = JSON.stringify({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        data: { order: { order_id: "ORD-1004", order_status: "PAID" } }
      });
      const req = new Request("https://alphatails.in/api/payments/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-webhook-timestamp": "1733000000",
          "x-webhook-signature": "invalid_signature_base64=="
        },
        body: rawBody
      });
      const res = await webhookMod.onRequestPost({
        request: req,
        env: { CASHFREE_APP_ID: "CF_APP", CASHFREE_SECRET_KEY: "cf_webhook_secret" }
      });
      assert.strictEqual(res.status, 401);
      const data = await res.json();
      assert.strictEqual(data.error, "INVALID_WEBHOOK_SIGNATURE");
    });

    await test("Accepts valid Web Crypto HMAC-SHA256 signature and updates Supabase order", async () => {
      let supabasePatched = false;
      global.fetch = async (url, opts) => {
        if (url.includes("/rest/v1/webhook_events")) {
          return new Response(JSON.stringify([{ idempotency_key: "k1" }]), { status: 201 });
        }
        if (url.includes("/rest/v1/shop_orders?order_ref=eq.ORD-1005") && opts.method === "PATCH") {
          supabasePatched = true;
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      const secret = "cf_webhook_secret_real";
      const timestamp = String(Date.now());
      const rawBody = JSON.stringify({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        data: {
          order: { order_id: "ORD-1005", order_status: "PAID" },
          payment: { payment_status: "SUCCESS", cf_payment_id: "555111" }
        }
      });

      const validSig = await webhookMod.computeCashfreeSignature(secret, timestamp, rawBody);

      const req = new Request("https://alphatails.in/api/payments/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-webhook-timestamp": timestamp,
          "x-webhook-signature": validSig
        },
        body: rawBody
      });

      const res = await webhookMod.onRequestPost({
        request: req,
        env: {
          CASHFREE_APP_ID: "CF_APP",
          CASHFREE_SECRET_KEY: secret,
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
        }
      });

      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.processed, true);
      assert.strictEqual(data.synced, true);
      assert.strictEqual(supabasePatched, true);
    });

    await test("Deduplicates repeated x-idempotency-header and handles FAILED / REFUND events", async () => {
      const secret = "cf_webhook_secret_real";
      const timestamp = String(Date.now());
      const patched = [];
      global.fetch = async (url, opts) => {
        if (String(url).includes("/rest/v1/webhook_events")) {
          return new Response(JSON.stringify([{ idempotency_key: "k" }]), { status: 201 });
        }
        patched.push({ url: String(url), method: opts.method, body: opts.body });
        return new Response(null, { status: 204 });
      };

      const failedBody = JSON.stringify({
        type: "PAYMENT_FAILED_WEBHOOK",
        data: { order: { order_id: "ORD-FAIL-1" }, payment: { payment_status: "FAILED" } }
      });
      const failedSig = await webhookMod.computeCashfreeSignature(secret, timestamp, failedBody);

      const res1 = await webhookMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/webhook", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-webhook-timestamp": timestamp,
            "x-webhook-signature": failedSig,
            "x-idempotency-header": "idem-key-001"
          },
          body: failedBody
        }),
        env: {
          CASHFREE_APP_ID: "CF_APP",
          CASHFREE_SECRET_KEY: secret,
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
        }
      });
      assert.strictEqual(res1.status, 200);
      assert.strictEqual((await res1.json()).synced, true);

      const resDup = await webhookMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/webhook", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-webhook-timestamp": timestamp,
            "x-webhook-signature": failedSig,
            "x-idempotency-header": "idem-key-001"
          },
          body: failedBody
        }),
        env: {
          CASHFREE_APP_ID: "CF_APP",
          CASHFREE_SECRET_KEY: secret,
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
        }
      });
      assert.strictEqual(resDup.status, 200);
      assert.strictEqual((await resDup.json()).duplicate, true);
      assert.strictEqual(patched.length, 1);

      const refundBody = JSON.stringify({
        type: "REFUND_STATUS_WEBHOOK",
        data: { refund: { refund_id: "RFD-100", refund_status: "SUCCESS" } }
      });
      const refundSig = await webhookMod.computeCashfreeSignature(secret, timestamp, refundBody);
      const resRef = await webhookMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/webhook", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-webhook-timestamp": timestamp,
            "x-webhook-signature": refundSig
          },
          body: refundBody
        }),
        env: {
          CASHFREE_APP_ID: "CF_APP",
          CASHFREE_SECRET_KEY: secret,
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
        }
      });
      assert.strictEqual(resRef.status, 200);
      assert.strictEqual((await resRef.json()).synced, true);
      assert.ok(patched.some((p) => p.url.includes("/rest/v1/refunds?refund_ref=eq.RFD-100")));
    });

    await test("Rejects stale x-webhook-timestamp (>24h) with 401 STALE_WEBHOOK_TIMESTAMP", async () => {
      const secret = "cf_webhook_secret_real";
      const staleTs = String(Date.now() - 25 * 60 * 60 * 1000);
      const rawBody = JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: "ORD-STALE" } } });
      const sig = await webhookMod.computeCashfreeSignature(secret, staleTs, rawBody);
      const res = await webhookMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/webhook", {
          method: "POST",
          headers: { "x-webhook-timestamp": staleTs, "x-webhook-signature": sig },
          body: rawBody
        }),
        env: { CASHFREE_APP_ID: "CF_APP", CASHFREE_SECRET_KEY: secret }
      });
      assert.strictEqual(res.status, 401);
      assert.strictEqual((await res.json()).error, "STALE_WEBHOOK_TIMESTAMP");
    });

    await test("Deduplicates cross-isolate retries via durable Supabase webhook_events table", async () => {
      const secret = "cf_webhook_secret_real";
      const ts = String(Date.now());
      const rawBody = JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: "ORD-DB-DUP" } } });
      const sig = await webhookMod.computeCashfreeSignature(secret, ts, rawBody);
      global.fetch = async (url) => {
        if (String(url).includes("/rest/v1/webhook_events")) {
          // Empty array indicates ON CONFLICT DO NOTHING skipped insert (already processed)
          return new Response(JSON.stringify([]), { status: 200 });
        }
        throw new Error(`Should not mutate shop_orders on duplicate: ${url}`);
      };
      const res = await webhookMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/webhook", {
          method: "POST",
          headers: {
            "x-webhook-timestamp": ts,
            "x-webhook-signature": sig,
            "x-idempotency-header": "cross-isolate-dup-key"
          },
          body: rawBody
        }),
        env: {
          CASHFREE_APP_ID: "CF_APP",
          CASHFREE_SECRET_KEY: secret,
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
        }
      });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.duplicate, true);
      assert.strictEqual(data.synced, false);
    });

    await test("Returns 500 IDEMPOTENCY_CLAIM_FAILED when claimWebhookIdempotency store errors", async () => {
      const secret = "cf_webhook_secret_real";
      const ts = String(Date.now());
      const rawBody = JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: "ORD-CLAIM-ERR" } } });
      const sig = await webhookMod.computeCashfreeSignature(secret, ts, rawBody);
      global.fetch = async (url) => {
        if (String(url).includes("/rest/v1/webhook_events")) {
          return new Response("DB overloaded", { status: 503 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };
      const res = await webhookMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/webhook", {
          method: "POST",
          headers: {
            "x-webhook-timestamp": ts,
            "x-webhook-signature": sig,
            "x-idempotency-header": "claim-err-key"
          },
          body: rawBody
        }),
        env: {
          CASHFREE_APP_ID: "CF_APP",
          CASHFREE_SECRET_KEY: secret,
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
        }
      });
      assert.strictEqual(res.status, 500);
      assert.strictEqual((await res.json()).error, "IDEMPOTENCY_CLAIM_FAILED");
    });

    await test("Releases webhook_events claim and returns 500 when processing fails after claim", async () => {
      const secret = "cf_webhook_secret_real";
      const ts = String(Date.now());
      const rawBody = JSON.stringify({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        data: { order: { order_id: "ORD-PROC-FAIL", order_status: "PAID" } }
      });
      const sig = await webhookMod.computeCashfreeSignature(secret, ts, rawBody);
      let released = false;
      global.fetch = async (url, opts) => {
        if (String(url).includes("/rest/v1/webhook_events") && opts.method === "POST") {
          return new Response(JSON.stringify([{ idempotency_key: "proc-fail-key" }]), { status: 201 });
        }
        if (String(url).includes("/rest/v1/shop_orders") && opts.method === "PATCH") {
          return new Response("Internal DB Error", { status: 500 });
        }
        if (String(url).includes("/rest/v1/webhook_events?idempotency_key=eq.proc-fail-key") && opts.method === "DELETE") {
          released = true;
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected fetch: ${opts.method} ${url}`);
      };
      const res = await webhookMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/webhook", {
          method: "POST",
          headers: {
            "x-webhook-timestamp": ts,
            "x-webhook-signature": sig,
            "x-idempotency-header": "proc-fail-key"
          },
          body: rawBody
        }),
        env: {
          CASHFREE_APP_ID: "CF_APP",
          CASHFREE_SECRET_KEY: secret,
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
        }
      });
      assert.strictEqual(res.status, 500);
      assert.strictEqual((await res.json()).error, "WEBHOOK_PROCESSING_FAILED");
      assert.strictEqual(released, true);
    });

    await test("Returns 500 in production when webhook_events returns 404 (no in-memory fallback) and includes cf_payment_id in key", async () => {
      const secret = "cf_webhook_secret_real";
      const ts = String(Date.now());
      const rawBody = JSON.stringify({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        data: { order: { order_id: "ORD-404-PROD" }, payment: { cf_payment_id: "998877", payment_status: "SUCCESS" } }
      });
      const sig = await webhookMod.computeCashfreeSignature(secret, ts, rawBody);
      let capturedKey = null;
      global.fetch = async (url, opts) => {
        if (String(url).includes("/rest/v1/webhook_events")) {
          capturedKey = JSON.parse(opts.body).idempotency_key;
          return new Response("Not Found", { status: 404 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };
      const res = await webhookMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/webhook", {
          method: "POST",
          headers: { "x-webhook-timestamp": ts, "x-webhook-signature": sig },
          body: rawBody
        }),
        env: {
          CASHFREE_APP_ID: "CF_APP",
          CASHFREE_SECRET_KEY: secret,
          CASHFREE_ENV: "production",
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
        }
      });
      assert.strictEqual(res.status, 500);
      assert.strictEqual((await res.json()).error, "IDEMPOTENCY_CLAIM_FAILED");
      assert.strictEqual(capturedKey, "PAYMENT_SUCCESS_WEBHOOK:ORD-404-PROD:998877");
    });

    await test("Both webhook and verify-order succeed on already-Paid order (zero-row PATCH) and claim order_sms_sent once", async () => {
      const secret = "cf_webhook_secret_real";
      const ts = String(Date.now());
      const orderId = "ORD-BOTH-PAID";
      const rawBody = JSON.stringify({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        data: { order: { order_id: orderId, order_status: "PAID" }, payment: { cf_payment_id: "556677", payment_status: "SUCCESS" } }
      });
      const sig = await webhookMod.computeCashfreeSignature(secret, ts, rawBody);

      let smsClaimCount = 0;
      global.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes("/rest/v1/webhook_events") && opts.method === "POST") {
          return new Response(JSON.stringify([{ idempotency_key: "both-key" }]), { status: 201 });
        }
        if (u.includes("cashfree.com/pg/orders/")) {
          return new Response(JSON.stringify({ cf_order_id: 556677, order_id: orderId, order_status: "PAID", order_amount: 999 }), { status: 200 });
        }
        if (u.includes("order_sms_sent=eq.false") && opts.method === "PATCH") {
          smsClaimCount++;
          // First caller claims? Return empty array simulating already Paid & SMS already sent
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (u.includes("/rest/v1/shop_orders") && opts.method === "PATCH") {
          // Zero-row PATCH when already Paid returns 204 No Content
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected fetch: ${opts.method} ${u}`);
      };

      const env = {
        CASHFREE_APP_ID: "CF_APP",
        CASHFREE_SECRET_KEY: secret,
        CASHFREE_ENV: "production",
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "sb_service_key"
      };

      const whRes = await webhookMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/webhook", {
          method: "POST",
          headers: { "x-webhook-timestamp": ts, "x-webhook-signature": sig, "x-idempotency-header": "both-key" },
          body: rawBody
        }),
        env
      });
      assert.strictEqual(whRes.status, 200);
      assert.strictEqual((await whRes.json()).synced, true);

      const voRes = await verifyOrderMod.onRequestPost({
        request: new Request("https://alphatails.in/api/payments/verify-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ order_id: orderId })
        }),
        env
      });
      assert.strictEqual(voRes.status, 200);
      assert.strictEqual((await voRes.json()).is_paid, true);
      assert.strictEqual(smsClaimCount, 2);
    });
  } finally {
    global.fetch = originalFetch;
  }

  console.log("\n------------------------------------------------------------------");
  console.log(`Results: ${passed}/${total} tests passed (${failed} failed)`);
  console.log("------------------------------------------------------------------");
}

run().catch((err) => {
  console.error("CASHFREE TEST SUITE FAILED:", err);
  process.exit(1);
});
