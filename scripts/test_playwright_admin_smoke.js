const assert = require("assert");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg"
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = decodeURIComponent((req.url || "/").split("?")[0]);
      const safePath = path.normalize(reqPath === "/" ? "/index.html" : reqPath).replace(/^(\.\.[/\\])+/, "");
      const filePath = path.join(ROOT, safePath);
      if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function runAdminSmokeTest() {
  console.log("\n==================================================================");
  console.log("   PLAYWRIGHT ADMIN PANEL LOGGED-IN SMOKE TEST (MOCKED API)       ");
  console.log("==================================================================");

  const { server, baseUrl } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });

  const mockProducts = [
    {
      id: "prod-1",
      name: "Royal Canin Puppy 3kg",
      category: "Dog Food",
      price: 750,
      mrp: 850,
      stock: 15,
      stock_quantity: 15,
      badge: "Popular",
      is_active: true,
      created_at: "2026-12-01T10:00:00Z"
    }
  ];

  const makeOrders = (offset) =>
    Array.from({ length: offset === 0 ? 50 : 10 }, (_, i) => ({
      id: `ord-uuid-${offset + i + 1}`,
      order_ref: `ORD-${1000 + offset + i + 1}`,
      customer_name: `Customer ${offset + i + 1}`,
      phone: "9876543210",
      total_amount: 499,
      payment_method: "ONLINE",
      payment_status: "Paid",
      order_status: "Processing",
      created_at: "2026-12-04T10:00:00Z"
    }));

  const makeBookings = (offset) =>
    Array.from({ length: offset === 0 ? 50 : 10 }, (_, i) => ({
      id: `bk-uuid-${offset + i + 1}`,
      booking_ref: `AT-${2000 + offset + i + 1}`,
      owner_name: `Pet Parent ${offset + i + 1}`,
      phone: "9876543210",
      pet_name: "Buddy",
      service_type: "Full Bath & Brush",
      service_category: "Grooming",
      appointment_date: "2026-12-10",
      appointment_time: "09:00 AM",
      status: "Confirmed",
      created_at: "2026-12-04T10:00:00Z"
    }));

  const productUpdateCalls = [];

  try {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      window.__ADMIN_MOCK_USER__ = { id: "admin-uuid-1", email: "admin@alphatails.in" };
      window.__ADMIN_AUTH_TOKEN__ = "mock-admin-jwt";
      const session = {
        access_token: "mock-admin-jwt",
        refresh_token: "mock-refresh",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        token_type: "bearer",
        user: { id: "admin-uuid-1", email: "admin@alphatails.in", role: "authenticated" }
      };
      localStorage.setItem("sb-mock-auth-token", JSON.stringify(session));
    });

    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.route("**/api/config", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          supabaseUrl: "https://mock.supabase.co",
          supabaseAnonKey: "mock-anon-key"
        })
      });
    });

    await page.route("**/api/orders**", async (route) => {
      const url = new URL(route.request().url());
      const offset = Number(url.searchParams.get("offset") || 0);
      const orders = makeOrders(offset);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          orders,
          totalCount: 60,
          hasMore: offset === 0
        })
      });
    });

    await page.route("**/api/bookings**", async (route) => {
      const url = new URL(route.request().url());
      const offset = Number(url.searchParams.get("offset") || 0);
      const bookings = makeBookings(offset);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          bookings,
          totalCount: 60,
          hasMore: offset === 0
        })
      });
    });

    await page.route("**/api/products**", async (route) => {
      const body = JSON.parse(route.request().postData() || "{}");
      productUpdateCalls.push(body);
      if (body.action === "update" && body.id === "prod-1") {
        Object.assign(mockProducts[0], body.payload);
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, product: mockProducts[0] })
      });
    });

    await page.route("**/api/services**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, services: [] }) });
    });

    await page.route("**/api/slots**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, slots: [], blocks: [] }) });
    });

    await page.route("**/api/delivery-config**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, config: {} }) });
    });

    await page.route("https://mock.supabase.co/**", async (route) => {
      const url = route.request().url();
      if (url.includes("/rest/v1/products")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "content-range": "0-0/1" },
          body: JSON.stringify(mockProducts)
        });
        return;
      }
      if (url.includes("/rest/v1/")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "content-range": "0-0/0" },
          body: JSON.stringify([])
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });

    // 1. Load admin.html as logged-in admin
    await page.goto(`${baseUrl}/admin.html`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#admin-app", { state: "visible", timeout: 10000 });
    const adminEmail = await page.textContent("#admin-user-email");
    assert.strictEqual(adminEmail.trim(), "admin@alphatails.in");
    console.log("  ✓ Admin portal loaded in logged-in state");

    // 2. Load & paginate Bookings
    await page.click('[data-admin-tab="bookings-tab"]');
    await page.waitForSelector("#bookings-table-body tr", { timeout: 5000 });
    let bookingsPagerText = await page.textContent("#bookings-pagination-bar");
    assert.ok(bookingsPagerText.includes("Showing 1–50 of 60"), `Unexpected bookings pager: ${bookingsPagerText}`);
    await page.click("#bookingsNextBtn");
    await page.waitForFunction(
      () => document.querySelector("#bookings-pagination-bar")?.textContent.includes("Showing 51–60 of 60"),
      { timeout: 5000 }
    );
    console.log("  ✓ Bookings loaded and paginated (page 1 -> page 2)");

    // 3. Load & paginate Orders
    await page.click('[data-admin-tab="orders-tab"]');
    await page.waitForSelector("#orders-table-body tr", { timeout: 5000 });
    let ordersPagerText = await page.textContent("#orders-pagination-bar");
    assert.ok(ordersPagerText.includes("Showing 1–50 of 60"), `Unexpected orders pager: ${ordersPagerText}`);
    await page.click("#ordersNextBtn");
    await page.waitForFunction(
      () => document.querySelector("#orders-pagination-bar")?.textContent.includes("Showing 51–60 of 60"),
      { timeout: 5000 }
    );
    console.log("  ✓ Orders loaded and paginated (page 1 -> page 2)");

    // 4. Edit a Product
    await page.click('[data-admin-tab="inventory-tab"]');
    await page.waitForSelector('[data-prod-action="edit"][data-prod-id="prod-1"]', { timeout: 5000 });
    await page.click('[data-prod-action="edit"][data-prod-id="prod-1"]');
    await page.waitForSelector("#edit-product-modal.show", { timeout: 5000 });
    await page.fill("#edit-prod-price", "999");
    await page.click("#saveProductPriceChangesBtn");
    await page.waitForFunction(
      () => !document.querySelector("#edit-product-modal")?.classList.contains("show"),
      { timeout: 5000 }
    );

    assert.strictEqual(productUpdateCalls.length, 1);
    assert.strictEqual(productUpdateCalls[0].action, "update");
    assert.strictEqual(productUpdateCalls[0].id, "prod-1");
    assert.strictEqual(productUpdateCalls[0].payload.price, 999);
    const invText = await page.textContent("#inventory-table-body");
    assert.ok(invText.includes("999"), "Updated price 999 should appear in inventory table");
    console.log("  ✓ Product edited via modal and persisted via mocked /api/products");

    assert.strictEqual(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join("; ")}`);
    console.log("\nALL ADMIN PLAYWRIGHT SMOKE TESTS PASSED\n");
  } finally {
    await browser.close();
    server.close();
  }
}

runAdminSmokeTest().catch((err) => {
  console.error("❌ ADMIN PLAYWRIGHT SMOKE TEST FAILED:", err);
  process.exit(1);
});
