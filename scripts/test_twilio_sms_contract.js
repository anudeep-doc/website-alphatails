#!/usr/bin/env node
/**
 * scripts/test_twilio_sms_contract.js
 *
 * Automated Verification Contract Test Suite for Cloudflare Pages Function:
 * functions/api/send-booking-sms.js (onRequestPost, formatE164, getTwilioConfig)
 */

const assert = require("assert");
const path = require("path");
const { pathToFileURL } = require("url");

const MODULE_URL = pathToFileURL(
  path.resolve(__dirname, "../functions/api/send-booking-sms.js")
).href;

function makeJsonRequest(body, rawText = null) {
  return new Request("https://alphatails.in/api/send-booking-sms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: rawText !== null ? rawText : JSON.stringify(body)
  });
}

async function runTwilioSmsContractSuite() {
  console.log("\n==================================================================");
  console.log("      AUTOMATED VERIFICATION: TWILIO SMS CONTRACT SUITE          ");
  console.log("==================================================================");

  const { onRequestPost, formatE164, getTwilioConfig } = await import(MODULE_URL);

  let totalTests = 0;
  let passedTests = 0;
  const failures = [];

  async function test(name, fn) {
    totalTests++;
    try {
      await fn();
      passedTests++;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failures.push({ name, error: err });
      console.error(`  ✗ ${name}`);
      console.error(`    ${err.message}`);
    }
  }

  const originalFetch = globalThis.fetch;

  try {
    // -------------------------------------------------------------------------
    // 1. Payload Validation
    // -------------------------------------------------------------------------
    console.log("\n[Group 1: Booking Payload Validation]");

    await test("Rejects malformed JSON body with 400 VALIDATION_ERROR", async () => {
      const req = makeJsonRequest(null, "{bad-json");
      const res = await onRequestPost({ request: req, env: {} });
      assert.strictEqual(res.status, 400);
      const data = await res.json();
      assert.strictEqual(data.ok, false);
      assert.strictEqual(data.error, "VALIDATION_ERROR");
    });

    await test("Rejects missing required fields and invalid date format with 400 VALIDATION_ERROR", async () => {
      const req = makeJsonRequest({
        customerName: "A",
        phone: "9876543210",
        service: "Grooming",
        bookingDate: "01-12-2026",
        bookingTime: "10:00 AM"
      });
      const res = await onRequestPost({ request: req, env: {} });
      assert.strictEqual(res.status, 400);
      const data = await res.json();
      assert.strictEqual(data.ok, false);
      assert.strictEqual(data.error, "VALIDATION_ERROR");
      assert(data.details.some((d) => d.field === "customerName"));
      assert(data.details.some((d) => d.field === "bookingDate"));
    });

    // -------------------------------------------------------------------------
    // 2. Strict E.164 Phone Formatting
    // -------------------------------------------------------------------------
    console.log("\n[Group 2: Strict E.164 Phone Formatting]");

    await test("Normalizes 10-digit Indian mobile numbers, leading 0, and 91 prefix", async () => {
      assert.strictEqual(formatE164("9876543210"), "+919876543210");
      assert.strictEqual(formatE164("09876543210"), "+919876543210");
      assert.strictEqual(formatE164("919876543210"), "+919876543210");
      assert.strictEqual(formatE164("+91 98765-43210"), "+919876543210");
      assert.strictEqual(formatE164("+14155552671"), "+14155552671");
    });

    await test("Rejects malformed phone numbers with 400 INVALID_PHONE_FORMAT", async () => {
      assert.strictEqual(formatE164("12345"), null);
      assert.strictEqual(formatE164("abcdefghij"), null);
      assert.strictEqual(formatE164("+0123456789"), null);

      const req = makeJsonRequest({
        customerName: "Rahul Sharma",
        phone: "1234567",
        service: "Full Grooming",
        bookingDate: "2026-12-05",
        bookingTime: "10:30 AM"
      });
      const res = await onRequestPost({ request: req, env: {} });
      assert.strictEqual(res.status, 400);
      const data = await res.json();
      assert.strictEqual(data.ok, false);
      assert.strictEqual(data.error, "INVALID_PHONE_FORMAT");
    });

    // -------------------------------------------------------------------------
    // 3. Graceful Unconfigured Handling (Zero-Fake Guarantee)
    // -------------------------------------------------------------------------
    console.log("\n[Group 3: Graceful Unconfigured Handling (Zero-Fake Principle)]");

    await test("Returns { ok: false, skipped: true, reason: 'TWILIO_NOT_CONFIGURED' } (HTTP 200) when env vars missing", async () => {
      const req = makeJsonRequest({
        customerName: "Rahul Sharma",
        phone: "+919876543210",
        service: "Full Grooming",
        bookingDate: "2026-12-05",
        bookingTime: "11:00 AM"
      });
      const res = await onRequestPost({ request: req, env: {} });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, false);
      assert.strictEqual(data.skipped, true);
      assert.strictEqual(data.reason, "TWILIO_NOT_CONFIGURED");
      assert.strictEqual(data.success, undefined);
    });

    await test("Rejects template placeholders ('XXXX' / 'your_') and returns skipped: true", async () => {
      const cfg = getTwilioConfig({
        TWILIO_ACCOUNT_SID: "AC_your_sid_XXXX",
        TWILIO_AUTH_TOKEN: "your_token_XXXX",
        TWILIO_PHONE_NUMBER: "+15551234567"
      });
      assert.strictEqual(cfg, null);

      const req = makeJsonRequest({
        customerName: "Rahul Sharma",
        phone: "9876543210",
        service: "Dog Bath",
        bookingDate: "2026-12-05",
        bookingTime: "02:00 PM"
      });
      const res = await onRequestPost({
        request: req,
        env: {
          TWILIO_ACCOUNT_SID: "AC_your_sid_XXXX",
          TWILIO_AUTH_TOKEN: "your_token_XXXX",
          TWILIO_PHONE_NUMBER: "+15551234567"
        }
      });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, false);
      assert.strictEqual(data.skipped, true);
      assert.strictEqual(data.reason, "TWILIO_NOT_CONFIGURED");
    });

    // -------------------------------------------------------------------------
    // 4. Workers-Native Twilio REST fetch() Contract
    // -------------------------------------------------------------------------
    console.log("\n[Group 4: Workers-Native Twilio REST API fetch() Dispatch]");

    await test("Sends authenticated POST to Twilio Messages.json with Basic auth & URLSearchParams", async () => {
      let capturedUrl = null;
      let capturedInit = null;

      globalThis.fetch = async (url, init) => {
        capturedUrl = String(url);
        capturedInit = init;
        return new Response(
          JSON.stringify({ sid: "SM_CF_TEST_12345", status: "queued" }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      };

      const env = {
        TWILIO_ACCOUNT_SID: "AC11112222333344445555666677778888",
        TWILIO_AUTH_TOKEN: "test_twilio_token_999",
        TWILIO_PHONE_NUMBER: "+15551234567"
      };

      const req = makeJsonRequest({
        customerName: "Ananya Iyer",
        phone: "9876543210",
        service: "Premium Spa & Styling",
        bookingDate: "2026-12-06",
        bookingTime: "04:30 PM",
        bookingId: "AT-882211"
      });

      const res = await onRequestPost({ request: req, env });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.sid, "SM_CF_TEST_12345");
      assert.strictEqual(data.messageSid, "SM_CF_TEST_12345");
      assert.strictEqual(data.status, "queued");
      assert.strictEqual(data.bookingId, "AT-882211");

      assert.strictEqual(
        capturedUrl,
        "https://api.twilio.com/2010-04-01/Accounts/AC11112222333344445555666677778888/Messages.json"
      );
      assert.strictEqual(capturedInit.method, "POST");
      assert.strictEqual(
        capturedInit.headers.Authorization,
        `Basic ${btoa("AC11112222333344445555666677778888:test_twilio_token_999")}`
      );
      assert.strictEqual(
        capturedInit.headers["Content-Type"],
        "application/x-www-form-urlencoded"
      );

      const sentParams = new URLSearchParams(capturedInit.body);
      assert.strictEqual(sentParams.get("To"), "+919876543210");
      assert.strictEqual(sentParams.get("From"), "+15551234567");
      assert(sentParams.get("Body").includes("Hello Ananya Iyer"));
      assert(sentParams.get("Body").includes("Booking ID: AT-882211"));
    });

    await test("Uses MessagingServiceSid instead of From when TWILIO_MESSAGING_SERVICE_SID is set", async () => {
      let capturedBody = null;

      globalThis.fetch = async (_url, init) => {
        capturedBody = init.body;
        return new Response(
          JSON.stringify({ sid: "SM_MG_CF_777", status: "sent" }),
          { status: 201 }
        );
      };

      const req = makeJsonRequest({
        customerName: "Vikram Malhotra",
        phone: "+919876543210",
        service: "Vaccination Checkup",
        bookingDate: "2026-12-07",
        bookingTime: "09:00 AM"
      });

      const res = await onRequestPost({
        request: req,
        env: {
          TWILIO_ACCOUNT_SID: "AC11112222333344445555666677778888",
          TWILIO_AUTH_TOKEN: "test_twilio_token_999",
          TWILIO_MESSAGING_SERVICE_SID: "MG11223344556677889900aabbccddeeff"
        }
      });

      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, true);
      const sentParams = new URLSearchParams(capturedBody);
      assert.strictEqual(
        sentParams.get("MessagingServiceSid"),
        "MG11223344556677889900aabbccddeeff"
      );
      assert.strictEqual(sentParams.get("From"), null);
    });

    await test("Returns 502 TWILIO_DISPATCH_FAILED when Twilio REST API returns non-2xx", async () => {
      globalThis.fetch = async () =>
        new Response(
          JSON.stringify({ code: 20003, message: "Authenticate: Invalid account or token" }),
          { status: 401 }
        );

      const req = makeJsonRequest({
        customerName: "Rahul Sharma",
        phone: "+919876543210",
        service: "Bath",
        bookingDate: "2026-12-08",
        bookingTime: "11:00 AM"
      });

      const res = await onRequestPost({
        request: req,
        env: {
          TWILIO_ACCOUNT_SID: "AC11112222333344445555666677778888",
          TWILIO_AUTH_TOKEN: "bad_token",
          TWILIO_PHONE_NUMBER: "+15551234567"
        }
      });

      assert.strictEqual(res.status, 502);
      const data = await res.json();
      assert.strictEqual(data.ok, false);
      assert.strictEqual(data.error, "TWILIO_DISPATCH_FAILED");
      assert.strictEqual(data.twilioStatus, 401);
      assert.strictEqual(data.twilioCode, 20003);
      assert(data.message.includes("Authenticate: Invalid account"));
    });

    // --- Group 5: Order Placed SMS (functions/api/send-order-sms.js) ---
    console.log("\n[Group 5: Order Placed SMS Formatting & E.164 Dispatch]");
    const orderSmsMod = await import(
      pathToFileURL(path.resolve(__dirname, "../functions/api/send-order-sms.js")).href
    );

    await test("formatOrderSmsBody formats Order ID, IST time, Rs. total, and capped items", async () => {
      const body = orderSmsMod.formatOrderSmsBody({
        customerName: "Ananya",
        orderId: "AT-889900",
        orderTime: "2026-12-01T19:45:00.000Z",
        totalAmount: 1499,
        items: [
          { name: "Royal Canin Maxi Adult", qty: 1 },
          { name: "Tick & Flea Shampoo", qty: 2 }
        ],
        paymentMethod: "COD"
      });
      assert(body.includes("#AT-889900"));
      assert(body.includes("IST"));
      assert(body.includes("Rs. 1,499"));
      assert(body.includes("Royal Canin Maxi Adult x1"));
      assert(body.includes("Tick & Flea Shampoo x2"));
    });

    await test("send-order-sms rejects invalid phone number with 400 INVALID_PHONE_FORMAT", async () => {
      const req = new Request("https://alphatails.in/api/send-order-sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: "AT-123456",
          customerName: "Ananya",
          phone: "12345",
          totalAmount: 499,
          items: [{ name: "Collar", qty: 1 }]
        })
      });
      const res = await orderSmsMod.onRequestPost({ request: req, env: {} });
      assert.strictEqual(res.status, 400);
      const data = await res.json();
      assert.strictEqual(data.error, "INVALID_PHONE_FORMAT");
    });

    await test("send-order-sms normalizes 10-digit Indian phone & dispatches via Twilio fetch()", async () => {
      let sentParams = null;
      globalThis.fetch = async (url, opts) => {
        sentParams = new URLSearchParams(opts.body);
        return new Response(JSON.stringify({ sid: "SM_ORDER_123", status: "queued" }), { status: 201 });
      };

      const req = new Request("https://alphatails.in/api/send-order-sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: "AT-776655",
          customerName: "Karthik",
          phone: "09876543210",
          totalAmount: 2499,
          items: [{ name: "Orthopedic Dog Bed", qty: 1 }],
          paymentMethod: "ONLINE"
        })
      });

      const res = await orderSmsMod.onRequestPost({
        request: req,
        env: {
          TWILIO_ACCOUNT_SID: "AC11112222333344445555666677778888",
          TWILIO_AUTH_TOKEN: "test_token",
          TWILIO_FROM_NUMBER: "+15551234567"
        }
      });

      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.sid, "SM_ORDER_123");
      assert.strictEqual(sentParams.get("To"), "+919876543210");
      assert(sentParams.get("Body").includes("#AT-776655"));
      assert(sentParams.get("Body").includes("Rs. 2,499"));
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log("\n------------------------------------------------------------------");
  console.log(`Results: ${passedTests}/${totalTests} tests passed (${failures.length} failed)`);
  console.log("------------------------------------------------------------------");

  if (failures.length > 0) {
    failures.forEach((f) => console.error(` - ${f.name}: ${f.error.message}`));
    process.exit(1);
  }
  console.log("All Twilio SMS Pages Function contracts VERIFIED successfully.\n");
}

if (require.main === module) {
  runTwilioSmsContractSuite().catch((err) => {
    console.error("Fatal test runner error:", err);
    process.exit(1);
  });
}

module.exports = { runTwilioSmsContractSuite };
