#!/usr/bin/env node
/**
 * Crawls every *.html file in dist/ via Playwright against a local static server
 * and fails if any local asset returns >= 400 or any uncaught pageerror occurs.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, "../dist");
const MIME = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".txt": "text/plain",
  ".xml": "application/xml"
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  let filePath = path.join(DIST, urlPath === "/" ? "index.html" : urlPath);
  if ((!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) && !path.extname(urlPath)) {
    const htmlFallback = `${filePath}.html`;
    if (fs.existsSync(htmlFallback)) filePath = htmlFallback;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  const htmlFiles = fs.readdirSync(DIST).filter((f) => f.endsWith(".html") && f !== "404.html");
  const failures = [];

  for (const f of htmlFiles) {
    const pageErrors = [];
    const badResponses = [];
    const onErr = (e) => pageErrors.push(e.message);
    const onRes = (res) => {
      const u = res.url();
      if (u.startsWith(`http://127.0.0.1:${port}/`) && !u.includes("/api/") && res.status() >= 400) {
        badResponses.push(`${res.status()} ${u}`);
      }
    };
    page.on("pageerror", onErr);
    page.on("response", onRes);

    await page.goto(`http://127.0.0.1:${port}/${f}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(250);

    page.off("pageerror", onErr);
    page.off("response", onRes);

    if (pageErrors.length > 0 || badResponses.length > 0) {
      failures.push({ file: f, pageErrors, badResponses });
    }
  }

  await browser.close();
  server.close();

  if (failures.length > 0) {
    console.error("DIST CRAWL FAILURES:", JSON.stringify(failures, null, 2));
    process.exit(1);
  }
  console.log(`DIST CRAWL OK: ${htmlFiles.length}/${htmlFiles.length} HTML pages loaded with 0 local 404s and 0 pageerrors.`);
})();
