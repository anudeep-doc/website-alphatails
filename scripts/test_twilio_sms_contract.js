/**
 * AUTOMATED CONTRACT SUITE: META WHATSAPP CLOUD API (BOOKING, ORDER & OTP)
 * Tests:
 * - functions/api/_whatsapp.js (normalizeWhatsAppPhone, getWhatsAppConfig, sendWhatsAppTemplate)
 * - functions/api/send-booking-sms.js (onRequestPost)
 * - functions/api/send-order-sms.js (onRequestPost, buildOrderTemplateParams)
 * - functions/api/auth/send-whatsapp-otp.js & verify-whatsapp-otp.js
 */

const assert = require("assert");
const path = require("path");
const { pathToFileURL } = require("url");

function makeJsonRequest(url, bodyObj) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(bodyObj)
  });
}

async function runWhatsAppContractSuite() {
  console.log("==================================================================");
  console.log("   AUTOMATED VERIFICATION: META WHATSAPP CLOUD API SUITE          ");
  console.log("==================================================================");

  const waMod = await import(
    pathToFileURL(path.resolve(__dirname, "../functions/api/_whatsapp.js")).href
  );
  const bookingMod = await import(
    pathToFileURL(path.resolve(__dirname, "../functions/api/send-booking-sms.js")).href
  );
  const orderMod = await import(
    pathToFileURL(path.resolve(__dirname, "../functions/api/send-order-sms.js")).href
  );
  const sendOtpMod = await import(
    pathToFileURL(path.resolve(__dirname, "../functions/api/auth/send-whatsapp-otp.js")).href
  );
  const verifyOtpMod = await import(
    pathToFileURL(path.resolve(__dirname, "../functions/api/auth/verify-whatsapp-otp.js")).href
  );
  const profileHistoryMod = await import(
    pathToFileURL(path.resolve(__dirname, "../functions/api/profile/history.js")).href
  );

  let passedTests = 0;
  let totalTests = 0;
  const failures = [];

  async function test(name, fn) {
    totalTests++;
    try {
      await fn();
      console.log(`  ✓ ${name}`);
      passedTests++;
    } catch (err) {
      console.error(`  ✗ ${name} -> FAILED: ${err.message}`);
      failures.push({ name, error: err });
    }
  }

  const originalFetch = globalThis.fetch;

  try {
    console.log("\n[Group 1: Meta Cloud API 91... Phone Normalization]");
    await test("Normalizes 10-digit, 0-prefixed, and +91 numbers to 91XXXXXXXXXX", async () => {
      assert.strictEqual(waMod.normalizeWhatsAppPhone("9876543210"), "919876543210");
      assert.strictEqual(waMod.normalizeWhatsAppPhone("09876543210"), "919876543210");
      assert.strictEqual(waMod.normalizeWhatsAppPhone("+91 98765-43210"), "919876543210");
      assert.strictEqual(waMod.normalizeWhatsAppPhone("+14155552671"), "14155552671");
    });

    await test("Rejects invalid phone numbers with 400 INVALID_PHONE_FORMAT", async () => {
      assert.strictEqual(waMod.normalizeWhatsAppPhone("12345"), null);
      const req = makeJsonRequest("https://alphatails.in/api/send-booking-sms", {
        customerName: "Rahul",
        phone: "1234567890",
        service: "Bath",
        bookingDate: "2026-12-10",
        bookingTime: "10:00 AM"
      });
      const res = await bookingMod.onRequestPost({ request: req, env: {} });
      assert.strictEqual(res.status, 400);
      const data = await res.json();
      assert.strictEqual(data.error, "INVALID_PHONE_FORMAT");
    });

    console.log("\n[Group 2: Zero-Fake Unconfigured Handling]");
    await test("Returns { ok: false, skipped: true, reason: WHATSAPP_NOT_CONFIGURED } when env missing", async () => {
      const req = makeJsonRequest("https://alphatails.in/api/send-booking-sms", {
        customerName: "Rahul",
        phone: "9876543210",
        service: "Full Grooming",
        bookingDate: "2026-12-10",
        bookingTime: "11:00 AM"
      });
      const res = await bookingMod.onRequestPost({ request: req, env: {} });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, false);
      assert.strictEqual(data.skipped, true);
      assert.strictEqual(data.reason, "WHATSAPP_NOT_CONFIGURED");
    });

    console.log("\n[Group 3: Booking Confirmation WhatsApp Template Dispatch]");
    await test("POSTs valid Meta Graph API template payload for booking confirmation", async () => {
      let capturedUrl = "";
      let capturedOpts = null;
      globalThis.fetch = async (url, opts) => {
        capturedUrl = url;
        capturedOpts = opts;
        return new Response(JSON.stringify({ messages: [{ id: "wamid.HBgMOTE5ODc2NTQzMjEw" }] }), {
          status: 200
        });
      };

      const req = makeJsonRequest("https://alphatails.in/api/send-booking-sms", {
        customerName: "Priya",
        phone: "09876543210",
        service: "Spa & Nail Trim",
        bookingDate: "2026-12-12",
        bookingTime: "03:00 PM"
      });

      const res = await bookingMod.onRequestPost({
        request: req,
        env: {
          WHATSAPP_ACCESS_TOKEN: "EAAG_test_token",
          WHATSAPP_PHONE_NUMBER_ID: "123456789012345",
          WHATSAPP_GRAPH_VERSION: "v22.0"
        }
      });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(capturedUrl, "https://graph.facebook.com/v22.0/123456789012345/messages");
      assert.strictEqual(capturedOpts.headers.Authorization, "Bearer EAAG_test_token");
      const sent = JSON.parse(capturedOpts.body);
      assert.strictEqual(sent.messaging_product, "whatsapp");
      assert.strictEqual(sent.to, "919876543210");
      assert.strictEqual(sent.type, "template");
      assert.strictEqual(sent.template.name, "alphatails_booking_confirmation");
      assert.strictEqual(sent.template.components[0].parameters.length, 4);

      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.messageId, "wamid.HBgMOTE5ODc2NTQzMjEw");
    });

    await test("Returns structured Meta Graph API error (metaStatus, metaCode, metaSubcode) on 4xx/5xx", async () => {
      globalThis.fetch = async () =>
        new Response(
          JSON.stringify({
            error: {
              message: "Invalid OAuth access token.",
              code: 190,
              error_subcode: 463
            }
          }),
          { status: 401 }
        );

      const req = makeJsonRequest("https://alphatails.in/api/send-booking-sms", {
        customerName: "Priya",
        phone: "9876543210",
        service: "Bath",
        bookingDate: "2026-12-12",
        bookingTime: "03:00 PM"
      });

      const res = await bookingMod.onRequestPost({
        request: req,
        env: {
          WHATSAPP_ACCESS_TOKEN: "expired_token",
          WHATSAPP_PHONE_NUMBER_ID: "123456789012345"
        }
      });

      assert.strictEqual(res.status, 502);
      const data = await res.json();
      assert.strictEqual(data.ok, false);
      assert.strictEqual(data.error, "WHATSAPP_DISPATCH_FAILED");
      assert.strictEqual(data.metaStatus, 401);
      assert.strictEqual(data.metaCode, 190);
      assert.strictEqual(data.metaSubcode, 463);
    });

    console.log("\n[Group 4: Order Confirmation WhatsApp Template Dispatch]");
    await test("Dispatches 5-parameter alphatails_order_confirmation template via Meta Graph API", async () => {
      let sentPayload = null;
      globalThis.fetch = async (url, opts) => {
        sentPayload = JSON.parse(opts.body);
        return new Response(JSON.stringify({ messages: [{ id: "wamid.ORDER_999" }] }), { status: 200 });
      };

      const req = makeJsonRequest("https://alphatails.in/api/send-order-sms", {
        orderId: "AT-776655",
        customerName: "Karthik",
        phone: "9876543210",
        totalAmount: 1499,
        items: [
          { name: "Royal Canin Maxi Adult", qty: 1 },
          { name: "Tick Shampoo", qty: 2 }
        ],
        orderTime: "2026-12-01T19:45:00.000Z"
      });

      const res = await orderMod.onRequestPost({
        request: req,
        env: {
          WHATSAPP_ACCESS_TOKEN: "EAAG_test_token",
          WHATSAPP_PHONE_NUMBER_ID: "123456789012345"
        }
      });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(sentPayload.template.name, "alphatails_order_confirmation");
      const params = sentPayload.template.components[0].parameters.map((p) => p.text);
      assert.strictEqual(params[0], "Karthik");
      assert.strictEqual(params[1], "#AT-776655");
      assert(params[2].includes("IST"));
      assert.strictEqual(params[3], "Rs. 1,499");
      assert(params[4].includes("Royal Canin Maxi Adult x1"));
    });

    console.log("\n[Group 5: WhatsApp OTP Send & Verify Contract]");
    await test("send-whatsapp-otp stores SHA-256 hash and sends body+button OTP template", async () => {
      let sentOtpToMeta = "";
      let storedHash = "";
      globalThis.fetch = async (url, opts = {}) => {
        if (url.includes("/rest/v1/customer_profiles")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url.includes("/auth/v1/admin/users?")) {
          return new Response(JSON.stringify({ users: [] }), { status: 200 });
        }
        if (url.includes("/rest/v1/whatsapp_otps") && opts.method === "GET") {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url.includes("/rest/v1/whatsapp_otps")) {
          const row = JSON.parse(opts.body);
          storedHash = row.otp_hash;
          return new Response(null, { status: 201 });
        }
        if (url.includes("graph.facebook.com")) {
          const payload = JSON.parse(opts.body);
          assert.strictEqual(payload.template.name, "alphatails_auth_otp");
          sentOtpToMeta = payload.template.components[0].parameters[0].text;
          assert.strictEqual(payload.template.components[1].sub_type, "url");
          assert.strictEqual(payload.template.components[1].parameters[0].text, sentOtpToMeta);
          return new Response(JSON.stringify({ messages: [{ id: "wamid.OTP_1" }] }), { status: 200 });
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const req = makeJsonRequest("https://alphatails.in/api/auth/send-whatsapp-otp", {
        phone: "9876543210",
        fullName: "Trinadh",
        mode: "signup"
      });

      const res = await sendOtpMod.onRequestPost({
        request: req,
        env: {
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_secret",
          OTP_HMAC_SECRET: "otp_hmac_secret_test",
          WHATSAPP_ACCESS_TOKEN: "EAAG_test_token",
          WHATSAPP_PHONE_NUMBER_ID: "123456789012345"
        }
      });

      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert(/^\d{6}$/.test(sentOtpToMeta));
      const expectedHash = await sendOtpMod.hashOtp("919876543210", sentOtpToMeta, "otp_hmac_secret_test");
      assert.strictEqual(storedHash, expectedHash);
    });

    await test("End-to-end send-whatsapp-otp -> verify-whatsapp-otp using OTP_HMAC_SECRET", async () => {
      const otpStore = new Map();
      let dispatchedOtp = null;

      globalThis.fetch = async (url, opts = {}) => {
        const u = String(url);
        if (u.includes("/rest/v1/whatsapp_otps") && opts.method === "GET") {
          const rec = otpStore.get("919876543210");
          return new Response(JSON.stringify(rec ? [rec] : []), { status: 200 });
        }
        if (u.includes("/rest/v1/whatsapp_otps") && opts.method === "POST") {
          const row = JSON.parse(opts.body);
          otpStore.set(row.phone, row);
          return new Response(null, { status: 201 });
        }
        if (u.includes("/rest/v1/whatsapp_otps") && opts.method === "DELETE") {
          otpStore.delete("919876543210");
          return new Response(null, { status: 204 });
        }
        if (u.includes("graph.facebook.com")) {
          const payload = JSON.parse(opts.body);
          dispatchedOtp = payload.template.components[0].parameters[0].text;
          return new Response(JSON.stringify({ messages: [{ id: "wamid.e2e" }] }), { status: 200 });
        }
        if (u.includes("/auth/v1/admin/users?") && opts.method === "GET") {
          return new Response(JSON.stringify({ users: [] }), { status: 200 });
        }
        if (u.includes("/auth/v1/admin/users") && opts.method === "POST") {
          return new Response(JSON.stringify({ id: "u-e2e", phone: "+919876543210", email: null }), { status: 200 });
        }
        if (u.includes("/rest/v1/customer_profiles") && opts.method === "GET") {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (u.includes("/rest/v1/customer_profiles")) {
          const profileBody = JSON.parse(opts.body);
          assert.strictEqual(profileBody.phone, "9876543210");
          assert.strictEqual(profileBody.email, undefined);
          return new Response(null, { status: 201 });
        }
        if (u.includes("/auth/v1/token?grant_type=password")) {
          return new Response(JSON.stringify({ access_token: "e2e_access_tok", refresh_token: "e2e_refresh_tok" }), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${opts.method} ${u}`);
      };

      const env = {
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "sb_service_secret",
        SUPABASE_ANON_KEY: "sb_anon_key",
        OTP_HMAC_SECRET: "dedicated_otp_hmac_secret_123",
        WHATSAPP_ACCESS_TOKEN: "EAAG_test_token",
        WHATSAPP_PHONE_NUMBER_ID: "123456789012345"
      };

      const sendRes = await sendOtpMod.onRequestPost({
        request: makeJsonRequest("https://alphatails.in/api/auth/send-whatsapp-otp", {
          phone: "9876543210",
          fullName: "Trinadh",
          mode: "signup"
        }),
        env
      });
      assert.strictEqual(sendRes.status, 200);
      assert(/^\d{6}$/.test(dispatchedOtp));

      const verifyRes = await verifyOtpMod.onRequestPost({
        request: makeJsonRequest("https://alphatails.in/api/auth/verify-whatsapp-otp", {
          phone: "9876543210",
          token: dispatchedOtp,
          password: "Password123!",
          fullName: "Trinadh"
        }),
        env
      });
      assert.strictEqual(verifyRes.status, 200);
      const verifyData = await verifyRes.json();
      assert.strictEqual(verifyData.ok, true);
      assert.strictEqual(verifyData.phone, "9876543210");
      assert.strictEqual(verifyData.auth_phone, "+919876543210");
      assert.strictEqual(verifyData.email, null);
      assert.strictEqual(verifyData.access_token, "e2e_access_tok");
    });

    await test("verify-whatsapp-otp validates OTP hash with real email, creates user, and returns magiclink token_hash", async () => {
      const validOtp = "654321";
      const validHash = await sendOtpMod.hashOtp("919876543210", validOtp, "otp_hmac_secret_test");

      globalThis.fetch = async (url, opts) => {
        if (url.includes("/rest/v1/whatsapp_otps") && opts.method === "GET") {
          return new Response(
            JSON.stringify([
              {
                phone: "919876543210",
                otp_hash: validHash,
                full_name: "Trinadh",
                expires_at: new Date(Date.now() + 600000).toISOString(),
                attempts: 0
              }
            ]),
            { status: 200 }
          );
        }
        if (url.includes("/rest/v1/whatsapp_otps") && opts.method === "DELETE") {
          return new Response(null, { status: 204 });
        }
        if (url.includes("/auth/v1/admin/users") && opts.method === "POST") {
          const body = JSON.parse(opts.body);
          assert.strictEqual(body.user_metadata.phone, "9876543210");
          return new Response(
            JSON.stringify({ id: "user-uuid-123", email: "trinadh@example.com", phone: "+919876543210" }),
            { status: 200 }
          );
        }
        if (url.includes("/rest/v1/customer_profiles")) {
          const body = JSON.parse(opts.body);
          assert.strictEqual(body.phone, "9876543210");
          return new Response(null, { status: 201 });
        }
        if (url.includes("/auth/v1/admin/generate_link")) {
          return new Response(
            JSON.stringify({ properties: { hashed_token: "magic_token_hash_xyz" } }),
            { status: 200 }
          );
        }
        throw new Error(`Unexpected fetch: ${opts.method} ${url}`);
      };

      const req = makeJsonRequest("https://alphatails.in/api/auth/verify-whatsapp-otp", {
        phone: "9876543210",
        token: validOtp,
        email: "trinadh@example.com",
        password: "Password123!",
        fullName: "Trinadh"
      });

      const res = await verifyOtpMod.onRequestPost({
        request: req,
        env: {
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_secret",
          OTP_HMAC_SECRET: "otp_hmac_secret_test"
        }
      });

      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.phone, "9876543210");
      assert.strictEqual(data.token_hash, "magic_token_hash_xyz");
    });

    await test("send-whatsapp-otp blocks duplicate signup with 409 and blocks reset for unknown phone with 404", async () => {
      globalThis.fetch = async (url) => {
        if (url.includes("/rest/v1/customer_profiles") && url.includes("9876543210")) {
          return new Response(JSON.stringify([{ id: "existing-cust-1" }]), { status: 200 });
        }
        return new Response(JSON.stringify({ users: [] }), { status: 200 });
      };
      const env = {
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "sb_service_secret",
        OTP_HMAC_SECRET: "otp_hmac_secret_test"
      };
      const dupRes = await sendOtpMod.onRequestPost({
        request: makeJsonRequest("https://alphatails.in/api/auth/send-whatsapp-otp", {
          phone: "9876543210",
          fullName: "Existing User",
          mode: "signup"
        }),
        env
      });
      assert.strictEqual(dupRes.status, 409);
      const dupJson = await dupRes.json();
      assert.strictEqual(dupJson.error, "PHONE_ALREADY_EXISTS");

      globalThis.fetch = async () => new Response(JSON.stringify({ users: [] }), { status: 200 });
      const missingRes = await sendOtpMod.onRequestPost({
        request: makeJsonRequest("https://alphatails.in/api/auth/send-whatsapp-otp", {
          phone: "9988776655",
          mode: "reset"
        }),
        env
      });
      assert.strictEqual(missingRes.status, 404);
      const missingJson = await missingRes.json();
      assert.strictEqual(missingJson.error, "ACCOUNT_NOT_FOUND");
    });

    await test("verify-whatsapp-otp rejects duplicate signup with 409 instead of overwriting password", async () => {
      const validOtp = "223344";
      const validHash = await sendOtpMod.hashOtp("919876543210", validOtp, "otp_hmac_secret_test");

      globalThis.fetch = async (url, opts) => {
        if (url.includes("/rest/v1/whatsapp_otps") && opts.method === "GET") {
          return new Response(
            JSON.stringify([{ phone: "919876543210", otp_hash: validHash, expires_at: new Date(Date.now() + 600000).toISOString(), attempts: 0 }]),
            { status: 200 }
          );
        }
        if (url.includes("/rest/v1/whatsapp_otps") && opts.method === "DELETE") {
          return new Response(null, { status: 204 });
        }
        if (url.includes("/auth/v1/admin/users") && opts.method === "POST") {
          return new Response(JSON.stringify({ msg: "Phone already registered" }), { status: 422 });
        }
        if (url.includes("/auth/v1/admin/users?") && opts.method === "GET") {
          return new Response(
            JSON.stringify({ users: [{ id: "existing-user-1", phone: "+919876543210" }] }),
            { status: 200 }
          );
        }
        throw new Error(`Unexpected fetch: ${opts.method} ${url}`);
      };

      const res = await verifyOtpMod.onRequestPost({
        request: makeJsonRequest("https://alphatails.in/api/auth/verify-whatsapp-otp", {
          phone: "+919876543210",
          token: validOtp,
          password: "NewPassword123!",
          mode: "signup"
        }),
        env: {
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_secret",
          OTP_HMAC_SECRET: "otp_hmac_secret_test"
        }
      });

      assert.strictEqual(res.status, 409);
      const data = await res.json();
      assert.strictEqual(data.error, "PHONE_ALREADY_EXISTS");
    });

    await test("verify-whatsapp-otp mode=reset updates password, strips legacy synthetic email, and logs in directly", async () => {
      const validOtp = "223344";
      const validHash = await sendOtpMod.hashOtp("919876543210", validOtp, "otp_hmac_secret_test");
      let capturedPutBody = null;

      globalThis.fetch = async (url, opts) => {
        if (url.includes("/rest/v1/whatsapp_otps") && opts.method === "GET") {
          return new Response(
            JSON.stringify([
              {
                phone: "919876543210",
                otp_hash: validHash,
                full_name: "Legacy User",
                expires_at: new Date(Date.now() + 600000).toISOString(),
                attempts: 0
              }
            ]),
            { status: 200 }
          );
        }
        if (url.includes("/rest/v1/whatsapp_otps") && opts.method === "DELETE") {
          return new Response(null, { status: 204 });
        }
        if (url.includes("/auth/v1/admin/users?") && opts.method === "GET") {
          return new Response(
            JSON.stringify({
              users: [
                {
                  id: "legacy-user-1",
                  phone: "+919876543210",
                  email: "919876543210@whatsapp.alphatails.in",
                  user_metadata: { full_name: "Legacy User" }
                }
              ]
            }),
            { status: 200 }
          );
        }
        if (url.includes("/auth/v1/admin/users/legacy-user-1") && opts.method === "PUT") {
          capturedPutBody = JSON.parse(opts.body);
          return new Response(
            JSON.stringify({
              id: "legacy-user-1",
              phone: "+919876543210",
              email: "919876543210@whatsapp.alphatails.in",
              user_metadata: { full_name: "Legacy User", phone: "9876543210" }
            }),
            { status: 200 }
          );
        }
        if (url.includes("/rest/v1/customer_profiles")) {
          const body = JSON.parse(opts.body);
          assert.strictEqual(body.phone, "9876543210");
          assert.strictEqual(body.email, undefined);
          return new Response(null, { status: 201 });
        }
        if (url.includes("/auth/v1/token?grant_type=password")) {
          return new Response(
            JSON.stringify({ access_token: "legacy_login_tok", refresh_token: "legacy_refresh_tok" }),
            { status: 200 }
          );
        }
        throw new Error(`Unexpected fetch: ${opts.method} ${url}`);
      };

      const res = await verifyOtpMod.onRequestPost({
        request: makeJsonRequest("https://alphatails.in/api/auth/verify-whatsapp-otp", {
          phone: "+919876543210",
          token: validOtp,
          password: "NewPassword123!",
          mode: "reset"
        }),
        env: {
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_secret",
          SUPABASE_ANON_KEY: "sb_anon_key",
          OTP_HMAC_SECRET: "otp_hmac_secret_test"
        }
      });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(capturedPutBody.phone_confirm, true);
      assert.strictEqual(capturedPutBody.password, "NewPassword123!");
      assert.strictEqual(capturedPutBody.user_metadata.phone, "9876543210");
      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.email, null);
      assert.strictEqual(data.phone, "9876543210");
      assert.strictEqual(data.access_token, "legacy_login_tok");
    });

    await test("GET /api/profile/history returns bookings, consultations, and orders matched by user_id or phone", async () => {
      globalThis.fetch = async (url) => {
        if (url.includes("/auth/v1/user")) {
          return new Response(JSON.stringify({ id: "user-123", phone: "+919876543210" }), { status: 200 });
        }
        if (url.includes("/rest/v1/customer_profiles")) {
          return new Response(JSON.stringify([{ phone: "9876543210" }]), { status: 200 });
        }
        if (url.includes("/rest/v1/bookings")) {
          assert(url.includes("9876543210"));
          return new Response(JSON.stringify([{ id: "bk-1", booking_ref: "BK-101" }]), { status: 200 });
        }
        if (url.includes("/rest/v1/doctor_consultations")) {
          return new Response(JSON.stringify([{ id: "cn-1", consultation_ref: "CN-101" }]), { status: 200 });
        }
        if (url.includes("/rest/v1/shop_orders")) {
          return new Response(JSON.stringify([{ id: "ord-1", order_ref: "ORD-101" }]), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      const res = await profileHistoryMod.onRequestGet({
        request: new Request("https://alphatails.in/api/profile/history", {
          method: "GET",
          headers: { Authorization: "Bearer user_jwt_tok" }
        }),
        env: {
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_secret"
        }
      });

      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.bookings.length, 1);
      assert.strictEqual(data.consultations.length, 1);
      assert.strictEqual(data.orders.length, 1);
    });

    await test("verify-whatsapp-otp creates phone-only user with no synthetic email when email omitted", async () => {
      const validOtp = "112233";
      const validHash = await sendOtpMod.hashOtp("919876543210", validOtp, "otp_hmac_secret_test");
      let capturedCreateBody = null;

      globalThis.fetch = async (url, opts) => {
        if (url.includes("/rest/v1/whatsapp_otps") && opts.method === "GET") {
          return new Response(
            JSON.stringify([
              {
                phone: "919876543210",
                otp_hash: validHash,
                full_name: "Phone Only User",
                expires_at: new Date(Date.now() + 600000).toISOString(),
                attempts: 0
              }
            ]),
            { status: 200 }
          );
        }
        if (url.includes("/rest/v1/whatsapp_otps") && opts.method === "DELETE") {
          return new Response(null, { status: 204 });
        }
        if (url.includes("/auth/v1/admin/users") && opts.method === "POST") {
          capturedCreateBody = JSON.parse(opts.body);
          return new Response(
            JSON.stringify({ id: "user-phone-only-1", phone: "+919876543210", email: null }),
            { status: 200 }
          );
        }
        if (url.includes("/rest/v1/customer_profiles")) {
          return new Response(null, { status: 201 });
        }
        if (url.includes("/auth/v1/token?grant_type=password")) {
          return new Response(
            JSON.stringify({ access_token: "phone_only_access_tok", refresh_token: "phone_only_refresh_tok" }),
            { status: 200 }
          );
        }
        throw new Error(`Unexpected fetch: ${opts.method} ${url}`);
      };

      const res = await verifyOtpMod.onRequestPost({
        request: makeJsonRequest("https://alphatails.in/api/auth/verify-whatsapp-otp", {
          phone: "9876543210",
          token: validOtp,
          password: "Password123!",
          fullName: "Phone Only User"
        }),
        env: {
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service_secret",
          SUPABASE_ANON_KEY: "sb_anon_key",
          OTP_HMAC_SECRET: "otp_hmac_secret_test"
        }
      });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(capturedCreateBody.email, undefined);
      assert.strictEqual(capturedCreateBody.phone, "+919876543210");
      assert.strictEqual(capturedCreateBody.phone_confirm, true);
      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.email, null);
      assert.strictEqual(data.access_token, "phone_only_access_tok");
    });

    console.log("\n[Group 6: Dual Customer + Admin WhatsApp Notifications]");
    await test("Booking & Order confirmations send dedicated admin alert templates to WHATSAPP_ADMIN_PHONES", async () => {
      const sentDispatches = [];
      globalThis.fetch = async (url, options = {}) => {
        const body = JSON.parse(options.body || "{}");
        sentDispatches.push({ to: body.to, template: body.template && body.template.name });
        return new Response(JSON.stringify({ messages: [{ id: `wamid.${sentDispatches.length}` }] }), { status: 200 });
      };

      const envWithAdmins = {
        WHATSAPP_ACCESS_TOKEN: "EAAB_valid_token",
        WHATSAPP_PHONE_NUMBER_ID: "1234567890",
        WHATSAPP_ADMIN_PHONES: "9111111111, +919222222222"
      };

      const bookingRes = await bookingMod.onRequestPost({
        request: makeJsonRequest("https://alphatails.in/api/send-booking-sms", {
          customerName: "Anu",
          phone: "9876543210",
          service: "Deworming - Puppy",
          bookingDate: "2026-12-10",
          bookingTime: "11:00 AM"
        }),
        env: envWithAdmins
      });
      assert.strictEqual(bookingRes.status, 200);
      const bookingData = await bookingRes.json();
      assert.strictEqual(bookingData.adminNotified, 2);

      const orderRes = await orderMod.sendOrderSms(envWithAdmins, {
        orderId: "ORD-777888",
        phone: "9876543210",
        customerName: "Anu",
        totalAmount: 999,
        items: [{ name: "Puppy Food", qty: 1 }]
      });
      assert.strictEqual(orderRes.status, 200);
      assert.strictEqual(orderRes.body.adminNotified, 2);
      assert.deepStrictEqual(sentDispatches, [
        { to: "919876543210", template: "alphatails_booking_confirmation" },
        { to: "919111111111", template: "alphatails_admin_booking_alert" },
        { to: "919222222222", template: "alphatails_admin_booking_alert" },
        { to: "919876543210", template: "alphatails_order_confirmation" },
        { to: "919111111111", template: "alphatails_admin_order_alert" },
        { to: "919222222222", template: "alphatails_admin_order_alert" }
      ]);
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
  console.log("All Meta WhatsApp Cloud API contracts VERIFIED successfully.\n");
}

if (require.main === module) {
  runWhatsAppContractSuite().catch((err) => {
    console.error("FATAL WHATSAPP SUITE ERROR:", err);
    process.exit(1);
  });
}

module.exports = { runWhatsAppContractSuite };
