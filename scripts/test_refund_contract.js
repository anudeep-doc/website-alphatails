const assert = require("assert");
const path = require("path");
const { pathToFileURL } = require("url");

async function runRefundContractTests() {
  const refundMod = await import(
    pathToFileURL(path.join(__dirname, "../functions/api/payments/refund.js")).href
  );
  const { onRequestGet, onRequestPost } = refundMod;

  const originalFetch = global.fetch;
  const baseEnv = {
    ADMIN_API_KEY: "test-admin-secret",
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role",
    CASHFREE_APP_ID: "cf-app-id",
    CASHFREE_SECRET_KEY: "cf-secret-key",
    CASHFREE_ENV: "sandbox"
  };

  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  }

  console.log("\n==================================================================");
  console.log("   AUTOMATED VERIFICATION: PAYMENT REFUND CONTRACT SUITE          ");
  console.log("==================================================================");

  try {
    await test("Rejects unauthenticated GET /api/payments/refund with 401", async () => {
      const res = await onRequestGet({
        request: new Request("https://alphatails.in/api/payments/refund"),
        env: baseEnv
      });
      assert.strictEqual(res.status, 401);
    });

    await test("Rejects POST /api/payments/refund without confirmed:true with 400 CONFIRMATION_REQUIRED", async () => {
      const res = await onRequestPost({
        request: new Request("https://alphatails.in/api/payments/refund", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-admin-key": "test-admin-secret" },
          body: JSON.stringify({
            sourceType: "grooming",
            sourceId: "123",
            refundAmount: 500,
            reason: "Cancelled"
          })
        }),
        env: baseEnv,
        waitUntil: () => {}
      });
      assert.strictEqual(res.status, 400);
      const data = await res.json();
      assert.strictEqual(data.error, "CONFIRMATION_REQUIRED");
    });

    await test("Rejects UPI refund with invalid UPI ID with 400 INVALID_UPI_ID", async () => {
      global.fetch = async () => new Response(JSON.stringify([]), { status: 200 });
      const res = await onRequestPost({
        request: new Request("https://alphatails.in/api/payments/refund", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-admin-key": "test-admin-secret" },
          body: JSON.stringify({
            sourceType: "consultation",
            sourceId: "DOC-123456",
            refundAmount: 499,
            upiId: "not-a-valid-upi",
            reason: "Slot unavailable",
            confirmed: true
          })
        }),
        env: baseEnv,
        waitUntil: () => {}
      });
      assert.strictEqual(res.status, 400);
      const data = await res.json();
      assert.strictEqual(data.error, "INVALID_UPI_ID");
    });

    await test("Initializes UPI refund for grooming booking & marks booking Refunded", async () => {
      const calls = [];
      global.fetch = async (url, init = {}) => {
        calls.push({ url: String(url), method: init.method || "GET", body: init.body });
        if (String(url).includes("/bookings?id=eq.42")) {
          return new Response(
            JSON.stringify([{ id: 42, customer_name: "Anu", phone: "9876543210", price: 699, status: "Confirmed" }]),
            { status: 200 }
          );
        }
        if (String(url).endsWith("/refunds") && init.method === "POST") {
          const parsed = JSON.parse(init.body);
          return new Response(JSON.stringify([parsed]), { status: 201 });
        }
        return new Response(null, { status: 204 });
      };

      const res = await onRequestPost({
        request: new Request("https://alphatails.in/api/payments/refund", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-admin-key": "test-admin-secret" },
          body: JSON.stringify({
            sourceType: "grooming",
            sourceId: "42",
            refundAmount: 699,
            upiId: "anu@okaxis",
            transactionRef: "UTR998877",
            reason: "Customer cancelled",
            confirmed: true
          })
        }),
        env: baseEnv,
        waitUntil: () => {}
      });

      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.refund.gateway, "manual_upi");
      assert.strictEqual(data.refund.upi_id, "anu@okaxis");
      assert.ok(calls.some((c) => c.url.includes("/bookings?id=eq.42") && c.method === "PATCH"));
    });

    await test("Initializes Cashfree PG refund for ONLINE shopping order", async () => {
      const calls = [];
      global.fetch = async (url, init = {}) => {
        calls.push({ url: String(url), method: init.method || "GET", body: init.body });
        if (String(url).includes("/shop_orders?order_ref=eq.ORD-555111")) {
          return new Response(
            JSON.stringify([
              {
                id: "uuid-1",
                order_ref: "ORD-555111",
                customer_name: "Ravi",
                phone: "9876543210",
                total_amount: 1200,
                payment_method: "ONLINE",
                payment_status: "Paid",
                order_status: "Processing"
              }
            ]),
            { status: 200 }
          );
        }
        if (String(url).includes("sandbox.cashfree.com/pg/orders/ORD-555111/refunds")) {
          return new Response(
            JSON.stringify({ cf_refund_id: 9876543, refund_status: "PENDING" }),
            { status: 200 }
          );
        }
        if (String(url).endsWith("/refunds") && init.method === "POST") {
          return new Response(JSON.stringify([JSON.parse(init.body)]), { status: 201 });
        }
        return new Response(null, { status: 204 });
      };

      const res = await onRequestPost({
        request: new Request("https://alphatails.in/api/payments/refund", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-admin-key": "test-admin-secret" },
          body: JSON.stringify({
            sourceType: "shopping",
            sourceId: "ORD-555111",
            refundAmount: 1200,
            reason: "Out of stock",
            confirmed: true
          })
        }),
        env: baseEnv,
        waitUntil: () => {}
      });

      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.refund.gateway, "cashfree");
      assert.strictEqual(data.refund.gateway_refund_id, "9876543");
      assert.strictEqual(data.refund.refund_ref, "RFD-SHOP-ORD-555111-1");
      assert.ok(data.refund.refund_ref.length <= 40, "Cashfree refund_id must be <= 40 chars");
      assert.ok(calls.some((c) => c.url.includes("sandbox.cashfree.com/pg/orders/ORD-555111/refunds")));
    });

    await test("Supports sequential partial refunds (RFD-<type>-<ref>-1, -2) and rejects over-refund", async () => {
      const storedRefunds = [
        { refund_ref: "RFD-SHOP-ORD-PART1-1", source_type: "shopping", source_id: "ORD-PART1", refund_amount: 400, status: "Completed", gateway: "cashfree" }
      ];
      global.fetch = async (url, init = {}) => {
        const u = String(url);
        const method = (init.method || "GET").toUpperCase();
        if (u.includes("/shop_orders?order_ref=eq.ORD-PART1")) {
          return new Response(
            JSON.stringify([{ id: "uuid-part", order_ref: "ORD-PART1", customer_name: "Asha", phone: "9876543210", total_amount: 1000, payment_method: "ONLINE", payment_status: "Paid", order_status: "Processing" }]),
            { status: 200 }
          );
        }
        if (u.includes("/refunds?source_type=eq.shopping&source_id=eq.ORD-PART1")) {
          return new Response(JSON.stringify(storedRefunds), { status: 200 });
        }
        if (u.includes("sandbox.cashfree.com/pg/orders/ORD-PART1/refunds")) {
          return new Response(JSON.stringify({ cf_refund_id: "cf-part-2", refund_status: "PENDING" }), { status: 200 });
        }
        if (u.endsWith("/refunds") && method === "POST") {
          const row = JSON.parse(init.body);
          storedRefunds.push(row);
          return new Response(JSON.stringify([row]), { status: 201 });
        }
        return new Response(null, { status: 204 });
      };

      // Second partial refund (300 of remaining 600) -> RFD-SHOP-ORD-PART1-2
      const res2 = await onRequestPost({
        request: new Request("https://alphatails.in/api/payments/refund", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-admin-key": "test-admin-secret" },
          body: JSON.stringify({
            sourceType: "shopping",
            sourceId: "ORD-PART1",
            refundAmount: 300,
            reason: "Partial item return",
            confirmed: true
          })
        }),
        env: baseEnv,
        waitUntil: () => {}
      });
      assert.strictEqual(res2.status, 200);
      const data2 = await res2.json();
      assert.strictEqual(data2.refund.refund_ref, "RFD-SHOP-ORD-PART1-2");
      assert.ok(data2.refund.refund_ref.length <= 40);

      // Third attempt exceeding remaining 300 -> 400 REFUND_EXCEEDS_ORDER_AMOUNT
      const resOver = await onRequestPost({
        request: new Request("https://alphatails.in/api/payments/refund", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-admin-key": "test-admin-secret" },
          body: JSON.stringify({
            sourceType: "shopping",
            sourceId: "ORD-PART1",
            refundAmount: 500,
            reason: "Too much",
            confirmed: true
          })
        }),
        env: baseEnv,
        waitUntil: () => {}
      });
      assert.strictEqual(resOver.status, 400);
      assert.strictEqual((await resOver.json()).error, "REFUND_EXCEEDS_ORDER_AMOUNT");
    });

    await test("POST /api/payments/refund is idempotent when order is already fully refunded", async () => {
      let cfRefundCalls = 0;
      global.fetch = async (url) => {
        const u = String(url);
        if (u.includes("/shop_orders?order_ref=eq.ORD-DUP1")) {
          return new Response(
            JSON.stringify([
              { id: "uuid-dup", order_ref: "ORD-DUP1", customer_name: "Asha", phone: "9876543210", total_amount: 500, payment_method: "ONLINE", payment_status: "Paid", order_status: "Processing" }
            ]),
            { status: 200 }
          );
        }
        if (u.includes("/refunds?source_type=eq.shopping&source_id=eq.ORD-DUP1")) {
          return new Response(
            JSON.stringify([{ refund_ref: "RFD-SHOP-ORD-DUP1-1", refund_amount: 500, status: "Initialized", gateway: "cashfree" }]),
            { status: 200 }
          );
        }
        if (u.includes("sandbox.cashfree.com")) {
          cfRefundCalls += 1;
          return new Response(JSON.stringify({}), { status: 200 });
        }
        return new Response("[]", { status: 200 });
      };

      const res = await onRequestPost({
        request: new Request("https://alphatails.in/api/payments/refund", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-admin-key": "test-admin-secret" },
          body: JSON.stringify({
            sourceType: "shopping",
            sourceId: "ORD-DUP1",
            refundAmount: 500,
            reason: "Duplicate click",
            confirmed: true
          })
        }),
        env: baseEnv,
        waitUntil: () => {}
      });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.duplicate, true);
      assert.strictEqual(data.refund.refund_ref, "RFD-SHOP-ORD-DUP1-1");
      assert.strictEqual(cfRefundCalls, 0);
    });

    const webhookMod = await import(
      pathToFileURL(path.join(__dirname, "../functions/api/payments/webhook.js")).href
    );
    const { onRequestPost: webhookPost, computeCashfreeSignature } = webhookMod;

    await test("Webhook slot-conflict: refund call fails then webhook retries with deterministic refund_id", async () => {
      const bookingState = {
        booking_ref: "AT-RETRY1",
        status: "Pending Payment",
        service_price: 799,
        payment_mode: "full_online",
        notes: ""
      };
      const webhookEvents = new Set();
      const refundIdsSent = [];
      let cfAttempt = 0;

      global.fetch = async (url, init = {}) => {
        const u = String(url);
        const method = (init.method || "GET").toUpperCase();
        if (u.includes("/webhook_events?on_conflict=idempotency_key")) {
          const body = JSON.parse(init.body);
          if (webhookEvents.has(body.idempotency_key)) return new Response(JSON.stringify([]), { status: 200 });
          webhookEvents.add(body.idempotency_key);
          return new Response(JSON.stringify([body]), { status: 201 });
        }
        if (u.includes("/webhook_events?idempotency_key=eq.") && method === "DELETE") {
          const key = decodeURIComponent(u.split("idempotency_key=eq.")[1]);
          webhookEvents.delete(key);
          return new Response(null, { status: 204 });
        }
        if (u.includes("/bookings?booking_ref=eq.AT-RETRY1") && method === "GET") {
          return new Response(JSON.stringify([bookingState]), { status: 200 });
        }
        if (u.includes("/bookings?booking_ref=eq.AT-RETRY1&status=neq.Confirmed") && method === "PATCH") {
          return new Response("duplicate key value violates unique constraint \"idx_bookings_slot_capacity_unique\"", { status: 409 });
        }
        if (u.includes("/bookings?booking_ref=eq.AT-RETRY1") && method === "PATCH") {
          const patch = JSON.parse(init.body);
          Object.assign(bookingState, patch);
          return new Response(null, { status: 204 });
        }
        if (u.includes("sandbox.cashfree.com/pg/orders/AT-RETRY1/refunds")) {
          cfAttempt += 1;
          const rBody = JSON.parse(init.body);
          refundIdsSent.push(rBody.refund_id);
          if (cfAttempt === 1) {
            return new Response(JSON.stringify({ message: "Gateway timeout" }), { status: 502 });
          }
          return new Response(JSON.stringify({ cf_refund_id: "cf-rfd-retry1", refund_status: "PENDING" }), { status: 200 });
        }
        return new Response("{}", { status: 200 });
      };

      const rawBody = JSON.stringify({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        data: {
          order: { order_id: "AT-RETRY1", order_amount: 799 },
          payment: { cf_payment_id: "pay-retry-1", payment_status: "SUCCESS", payment_amount: 799 }
        }
      });
      const ts = String(Date.now());
      const sig = await computeCashfreeSignature(baseEnv.CASHFREE_SECRET_KEY, ts, rawBody);

      // Attempt 1: Cashfree refund fails -> webhook returns 500, idempotency released, booking marked Refund Required
      const res1 = await webhookPost({
        request: new Request("https://alphatails.in/api/payments/webhook", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-webhook-timestamp": ts,
            "x-webhook-signature": sig,
            "x-idempotency-header": "idem-retry-1"
          },
          body: rawBody
        }),
        env: baseEnv,
        waitUntil: () => {}
      });
      assert.strictEqual(res1.status, 500);
      assert.strictEqual(bookingState.status, "Refund Required");
      assert.strictEqual(webhookEvents.has("idem-retry-1"), false);

      // Attempt 2: Webhook retries -> refund succeeds with same deterministic refund_id
      const res2 = await webhookPost({
        request: new Request("https://alphatails.in/api/payments/webhook", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-webhook-timestamp": ts,
            "x-webhook-signature": sig,
            "x-idempotency-header": "idem-retry-1"
          },
          body: rawBody
        }),
        env: baseEnv,
        waitUntil: () => {}
      });
      assert.strictEqual(res2.status, 200);
      assert.strictEqual(bookingState.status, "Auto-Refund Initiated");
      assert.deepStrictEqual(refundIdsSent, ["RFD-SLOT-AT-RETRY1", "RFD-SLOT-AT-RETRY1"]);
    });

    await test("Duplicate webhook after refund does not call Cashfree refund again", async () => {
      const bookingState = {
        booking_ref: "AT-DONE1",
        status: "Auto-Refund Initiated",
        service_price: 799,
        payment_mode: "full_online"
      };
      let cfRefundCalls = 0;

      global.fetch = async (url, init = {}) => {
        const u = String(url);
        const method = (init.method || "GET").toUpperCase();
        if (u.includes("/webhook_events?on_conflict=idempotency_key")) {
          // Simulate a different delivery idempotency header (or L1 miss) reaching confirmBookingFromPayment
          return new Response(JSON.stringify([JSON.parse(init.body)]), { status: 201 });
        }
        if (u.includes("/bookings?booking_ref=eq.AT-DONE1") && method === "GET") {
          return new Response(JSON.stringify([bookingState]), { status: 200 });
        }
        if (u.includes("sandbox.cashfree.com")) {
          cfRefundCalls += 1;
          return new Response("{}", { status: 200 });
        }
        return new Response("{}", { status: 200 });
      };

      const rawBody = JSON.stringify({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        data: {
          order: { order_id: "AT-DONE1", order_amount: 799 },
          payment: { cf_payment_id: "pay-done-1", payment_status: "SUCCESS", payment_amount: 799 }
        }
      });
      const ts = String(Date.now());
      const sig = await computeCashfreeSignature(baseEnv.CASHFREE_SECRET_KEY, ts, rawBody);

      const res = await webhookPost({
        request: new Request("https://alphatails.in/api/payments/webhook", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-webhook-timestamp": ts,
            "x-webhook-signature": sig,
            "x-idempotency-header": "idem-done-dup-2"
          },
          body: rawBody
        }),
        env: baseEnv,
        waitUntil: () => {}
      });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(cfRefundCalls, 0);
    });

    console.log(`\nResults: ${passed}/9 refund contract tests passed (0 failed)\n`);
  } finally {
    global.fetch = originalFetch;
  }
}

runRefundContractTests().catch((err) => {
  console.error("❌ REFUND SUITE FAILED:", err);
  process.exit(1);
});
