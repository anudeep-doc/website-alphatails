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
        return new Response("", { status: 204 });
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
        return new Response("", { status: 204 });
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
      assert.ok(calls.some((c) => c.url.includes("sandbox.cashfree.com/pg/orders/ORD-555111/refunds")));
    });

    console.log(`\nResults: ${passed}/5 refund contract tests passed (0 failed)\n`);
  } finally {
    global.fetch = originalFetch;
  }
}

runRefundContractTests().catch((err) => {
  console.error("❌ REFUND SUITE FAILED:", err);
  process.exit(1);
});
