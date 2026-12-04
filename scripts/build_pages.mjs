#!/usr/bin/env node
/**
 * Builds the public Cloudflare Pages static asset directory (dist/).
 * Explicitly excludes server.js, supabase/, scripts/, package*.json, *.example, and dotfiles.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

const STATIC_EXTS = new Set([".html", ".js", ".css", ".txt", ".xml", ".png", ".jpg", ".jpeg", ".webp", ".svg", ".ico"]);
const EXCLUDED_FILES = new Set(["server.js", "package.json", "package-lock.json", "wrangler.toml"]);

for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (!entry.isFile()) continue;
  if (EXCLUDED_FILES.has(entry.name)) continue;
  if (entry.name.startsWith(".") && entry.name !== "_headers" && entry.name !== "_redirects") continue;
  if (entry.name.endsWith(".example")) continue;
  const ext = path.extname(entry.name).toLowerCase();
  if (entry.name === "_headers" || entry.name === "_redirects" || STATIC_EXTS.has(ext)) {
    fs.copyFileSync(path.join(ROOT, entry.name), path.join(DIST, entry.name));
  }
}

// Copy styles/tailwind.css
fs.mkdirSync(path.join(DIST, "styles"), { recursive: true });
fs.copyFileSync(path.join(ROOT, "styles/tailwind.css"), path.join(DIST, "styles/tailwind.css"));

// Copy vendor/*.js
fs.mkdirSync(path.join(DIST, "vendor"), { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, "vendor"))) {
  if (f.endsWith(".js")) {
    fs.copyFileSync(path.join(ROOT, "vendor", f), path.join(DIST, "vendor", f));
  }
}

// Copy .well-known/security.txt
if (fs.existsSync(path.join(ROOT, ".well-known/security.txt"))) {
  fs.mkdirSync(path.join(DIST, ".well-known"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, ".well-known/security.txt"), path.join(DIST, ".well-known/security.txt"));
}

console.log(`Built clean Cloudflare Pages output in dist/ (${fs.readdirSync(DIST).length} top-level entries).`);
