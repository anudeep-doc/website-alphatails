#!/usr/bin/env node
/**
 * Builds the public Cloudflare Pages static asset directory (dist/) using an explicit allowlist.
 * Non-allowlisted files (server.js, supabase/, scripts/, package*.json, *.example, etc.) are never copied.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");

const ALLOWLIST_FILES = [
  "404.html",
  "about.css",
  "about.html",
  "about.js",
  "admin.css",
  "admin.html",
  "admin.js",
  "auth.js",
  "boarding.html",
  "booking.css",
  "booking.html",
  "booking.js",
  "checkout.css",
  "checkout.html",
  "checkout.js",
  "consultation.css",
  "consultation.html",
  "consultation.js",
  "contact.css",
  "contact.html",
  "contact.js",
  "index.html",
  "login.html",
  "login.js",
  "product.html",
  "product.js",
  "profile.html",
  "profile.js",
  "robots.txt",
  "script.js",
  "security.html",
  "security.txt",
  "shop-style.css",
  "shop.html",
  "shop.js",
  "sitemap.xml",
  "style.css",
  "_headers",
  "_redirects",
  "styles/tailwind.css",
  "vendor/email.min.js",
  "vendor/supabase.min.js",
  ".well-known/security.txt"
];

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

for (const relPath of ALLOWLIST_FILES) {
  const src = path.join(ROOT, relPath);
  if (!fs.existsSync(src)) {
    throw new Error(`Allowlisted asset missing: ${relPath}`);
  }
  const dest = path.join(DIST, relPath);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

// Verify every local src/href in dist/*.html resolves inside dist/
const CLEAN_ROUTES = new Set(["/", "/home", "/shop", "/product", "/booking", "/boarding", "/consultation", "/about", "/contact", "/login", "/profile", "/admin", "/checkout", "/security"]);
for (const relPath of ALLOWLIST_FILES) {
  if (!relPath.endsWith(".html")) continue;
  const html = fs.readFileSync(path.join(DIST, relPath), "utf8");
  const attrRe = /\b(?:src|href)=["']([^"']+)["']/gi;
  let m;
  while ((m = attrRe.exec(html)) !== null) {
    const rawRef = m[1].trim();
    if (!rawRef || /^(https?:|mailto:|tel:|#|data:|javascript:)/i.test(rawRef)) continue;
    const cleanRef = rawRef.split("?")[0].split("#")[0];
    if (!cleanRef || CLEAN_ROUTES.has(cleanRef) || cleanRef.startsWith("/shop/") || cleanRef.startsWith("/product/")) continue;
    const targetRel = cleanRef.startsWith("/") ? cleanRef.slice(1) : cleanRef;
    const targetPath = path.join(DIST, targetRel);
    if (!fs.existsSync(targetPath)) {
      throw new Error(`Broken local reference in dist/${relPath}: "${rawRef}" -> missing ${targetRel} in dist/`);
    }
  }
}

// Verify CSS url(...) local references in dist/**/*.css
for (const relPath of ALLOWLIST_FILES) {
  if (!relPath.endsWith(".css")) continue;
  const css = fs.readFileSync(path.join(DIST, relPath), "utf8");
  const urlRe = /url\(\s*['"]?([^'")]+)['"]?\s*\)/gi;
  let m;
  while ((m = urlRe.exec(css)) !== null) {
    const rawRef = m[1].trim();
    if (!rawRef || /^(https?:|data:|#|%23)/i.test(rawRef)) continue;
    const cleanRef = rawRef.split("?")[0].split("#")[0];
    const targetPath = cleanRef.startsWith("/")
      ? path.join(DIST, cleanRef.slice(1))
      : path.resolve(path.dirname(path.join(DIST, relPath)), cleanRef);
    if (!fs.existsSync(targetPath)) {
      throw new Error(`Broken CSS url() in dist/${relPath}: "${rawRef}" -> missing in dist/`);
    }
  }
}

console.log(`Built & verified clean Cloudflare Pages output in dist/ (${ALLOWLIST_FILES.length} allowlisted files).`);
