#!/usr/bin/env node
/** Post-build checks used locally and in GitHub Actions. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const errors = [];
const err = (m) => errors.push(m);
const read = (rel) => fs.readFileSync(path.join(DIST, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(DIST, rel));

const site = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "site.json"), "utf8"));
const games = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "games.json"), "utf8"));
const published = games.filter((g) => g.published);

for (const rel of ["index.html", "games/index.html", "categories/index.html", "search/index.html", "contact/index.html", "about/index.html", "admin/index.html", "404.html", "sitemap.xml", "robots.txt", "site.webmanifest", ".nojekyll", "data/games.json", "data/site.json"]) {
  if (!exists(rel)) err(`Missing required output: ${rel}`);
}
for (const g of published) if (!exists(`games/${g.slug}/index.html`)) err(`Missing game page: ${g.slug}`);
for (const c of site.categories) if (!exists(`categories/${c.slug}/index.html`)) err(`Missing category page: ${c.slug}`);

const htmlFiles = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith(".html")) htmlFiles.push(path.relative(DIST, full));
  }
})(DIST);

for (const rel of htmlFiles) {
  const html = read(rel);
  if (/\[cite:/.test(html)) err(`${rel}: contains a citation marker`);
  if (/\bundefined\b/.test(html)) err(`${rel}: contains "undefined"`);
  if (/\bNaN\b/.test(html)) err(`${rel}: contains "NaN"`);
  if (/REPLACE_ME|TODO_LIVE_URL/.test(html)) err(`${rel}: contains a placeholder`);
  const canon = html.match(/<link rel="canonical" href="([^"]+)"/);
  if (rel !== "404.html" && !canon) err(`${rel}: missing canonical`);
  if (rel.startsWith("games/") && rel !== "games/index.html") {
    if (!html.includes('"VideoGame"')) err(`${rel}: missing VideoGame structured data`);
    if (!html.includes("data-download")) err(`${rel}: missing download button`);
  }
  if (rel === "admin/index.html") {
    if (!html.includes("noindex")) err("admin page must be noindex");
    if (!html.includes("hg-api-base")) err("admin page missing config meta");
  }
  const lds = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  for (const m of lds) { try { JSON.parse(m[1]); } catch (e) { err(`${rel}: invalid JSON-LD (${e.message})`); } }
  // Local link check. Absolute links include the Pages base path (for example /hazik-games-hub/).
  const dir = path.dirname(rel);
  const base = (html.match(/<meta name="hg-base" content="([^"]*)"/) || [])[1] || "";
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    let u = m[1].replace(/&amp;/g, "&");
    if (/^(https?:|mailto:|tel:|data:|#)/i.test(u)) continue;
    u = u.split("#")[0].split("?")[0];
    if (!u) continue;
    let target;
    if (u.startsWith("/")) {
      if (base && u !== base && !u.startsWith(base + "/")) { err(`${rel}: absolute link outside base path ${m[1]}`); continue; }
      const within = base ? u.slice(base.length) : u;
      target = path.join(DIST, within.replace(/^\/+/, ""));
    } else target = path.resolve(DIST, dir, u);
    if (u.endsWith("/")) target = path.join(target, "index.html");
    if (!fs.existsSync(target)) err(`${rel}: broken local link ${m[1]}`);
  }
}

const sitemap = read("sitemap.xml");
for (const g of published) if (!sitemap.includes(`/games/${g.slug}/</loc>`)) err(`sitemap missing game ${g.slug}`);
if (sitemap.includes("/admin/")) err("sitemap must not include /admin/");
if (sitemap.includes("/search/")) err("sitemap must not include /search/");
const robots = read("robots.txt");
const siteBase = (read("index.html").match(/<meta name="hg-base" content="([^"]*)"/) || [])[1] || "";
if (!robots.includes(`Disallow: ${siteBase}/admin/`)) err("robots.txt should disallow the admin path");
if (!robots.includes("Sitemap:")) err("robots.txt missing Sitemap line");
const ldCount = htmlFiles.reduce((n, rel) => n + [...read(rel).matchAll(/application\/ld\+json/g)].length, 0);

if (errors.length) {
  console.error(`Build check failed with ${errors.length} issue(s):`);
  for (const e of errors) console.error(" - " + e);
  process.exit(1);
}
console.log(`Build check passed: ${htmlFiles.length} HTML pages, ${published.length} game pages, ${ldCount} structured-data blocks, sitemap and robots OK.`);
