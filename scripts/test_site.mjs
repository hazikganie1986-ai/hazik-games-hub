import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const BASE = process.env.TEST_BASE || "http://127.0.0.1:4173";
const exe = process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_BIN;
const outDir = "/scratch/work/shots";
fs.mkdirSync(outDir, { recursive: true });

const browser = await puppeteer.launch({ executablePath: exe, headless: "new", args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const results = [];
function ok(name, cond, detail = "") { results.push({ name, pass: Boolean(cond), detail }); if (!cond) console.log("FAIL", name, detail); else console.log("PASS", name, detail); }

async function open(path, viewport = { width: 1440, height: 900 }) {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  const errors = [];
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  page.on("pageerror", (err) => errors.push("pageerror: " + err.message));
  await page.goto(BASE + path, { waitUntil: "networkidle2", timeout: 30000 });
  await new Promise((r) => setTimeout(r, 500));
  return { page, errors };
}

// Home desktop
{
  const { page, errors } = await open("/");
  const data = await page.evaluate(() => ({
    title: document.title,
    h1: document.querySelectorAll("h1").length,
    h1text: document.querySelector("h1")?.textContent,
    cards: document.querySelectorAll("[data-game-card]").length,
    slides: document.querySelectorAll("[data-hero-slide]").length,
    ld: Array.from(document.querySelectorAll('script[type="application/ld+json"]')).map((s) => s.textContent),
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    canonical: document.querySelector('link[rel="canonical"]')?.href,
    desc: document.querySelector('meta[name="description"]')?.content,
    footer: document.querySelector(".footer-bottom")?.textContent,
  }));
  ok("home title", data.title.includes("Hazik Games Hub"), data.title);
  ok("home single h1", data.h1 === 1, String(data.h1));
  ok("home hero slides", data.slides === 3, String(data.slides));
  ok("home game cards", data.cards >= 6, String(data.cards));
  ok("home no horizontal overflow", data.overflow <= 1, String(data.overflow));
  ok("home JSON-LD parses", data.ld.length > 0 && data.ld.every((x) => { try { JSON.parse(x); return true; } catch { return false; } }), `${data.ld.length} blocks`);
  ok("home canonical", data.canonical === BASE + "/", data.canonical);
  ok("home creator credit", data.footer.includes("Hazik Altaf"), data.footer);
  await page.screenshot({ path: `${outDir}/home-desktop.png`, fullPage: false });
  ok("home no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

// Home mobile
{
  const { page, errors } = await open("/", { width: 390, height: 844 });
  const data = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    toggleVisible: getComputedStyle(document.querySelector("[data-nav-toggle]")).display !== "none",
    cards: document.querySelectorAll("[data-game-card]").length,
    heroH: document.querySelector(".hero")?.getBoundingClientRect().height,
  }));
  ok("mobile no horizontal overflow", data.overflow <= 1, String(data.overflow));
  ok("mobile nav toggle visible", data.toggleVisible, String(data.toggleVisible));
  ok("mobile cards", data.cards >= 6, String(data.cards));
  await page.screenshot({ path: `${outDir}/home-mobile.png`, fullPage: false });
  await page.click("[data-nav-toggle]");
  const menu = await page.evaluate(() => ({ expanded: document.querySelector("[data-nav-toggle]").getAttribute("aria-expanded"), panel: document.querySelector("[data-mobile-panel]").classList.contains("open") }));
  ok("mobile menu opens", menu.expanded === "true" && menu.panel, JSON.stringify(menu));
  await page.screenshot({ path: `${outDir}/home-mobile-menu.png`, fullPage: false });
  ok("mobile home no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

// Games filters
{
  const { page, errors } = await open("/games/");
  const initial = await page.evaluate(() => ({ total: document.querySelectorAll("[data-game-card]").length, visible: document.querySelectorAll("[data-game-card]:not([hidden])").length }));
  ok("games listing initial", initial.total === 6 && initial.visible === 6, JSON.stringify(initial));
  await page.click('[data-filter-cat="puzzle"]');
  await new Promise((r) => setTimeout(r, 200));
  let v = await page.evaluate(() => ({ visible: Array.from(document.querySelectorAll("[data-game-card]:not([hidden])")).map((c) => c.dataset.slug), url: location.search }));
  ok("games category filter", v.visible.length === 1 && v.visible[0] === "block-cascade", JSON.stringify(v));
  await page.click('[data-filter-cat="all"]');
  await page.type("[data-filter-search]", "orbit");
  await new Promise((r) => setTimeout(r, 350));
  v = await page.evaluate(() => ({ visible: Array.from(document.querySelectorAll("[data-game-card]:not([hidden])")).map((c) => c.dataset.slug), count: document.querySelector("[data-results-count]").textContent }));
  ok("games search filter", v.visible.length === 1 && v.visible[0] === "orbit-guard" && v.count === "1", JSON.stringify(v));
  await page.click("[data-filter-reset]");
  await page.select("[data-filter-sort]", "az");
  await new Promise((r) => setTimeout(r, 200));
  v = await page.evaluate(() => ({ first: document.querySelector("[data-game-card]:not([hidden])")?.dataset.slug, count: document.querySelector("[data-results-count]").textContent }));
  ok("games sort A-Z", v.first === "block-cascade" && v.count === "6", JSON.stringify(v));
  await page.screenshot({ path: `${outDir}/games-desktop.png`, fullPage: false });
  ok("games no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

// Search page deep link
{
  const { page, errors } = await open("/search/?q=orbit");
  const v = await page.evaluate(() => ({ visible: Array.from(document.querySelectorAll("[data-game-card]:not([hidden])")).map((c) => c.dataset.slug), value: document.querySelector("[data-filter-search]")?.value, robots: document.querySelector('meta[name="robots"]')?.content }));
  ok("search deep link", v.visible.length === 1 && v.visible[0] === "orbit-guard" && v.value === "orbit", JSON.stringify(v));
  ok("search noindex", v.robots.includes("noindex"), v.robots);
  ok("search no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

// Detail + download progress
{
  const { page, errors } = await open("/games/neon-drift/");
  const data = await page.evaluate(() => ({ h1: document.querySelector("h1")?.textContent, canonical: document.querySelector('link[rel="canonical"]')?.href, ld: Array.from(document.querySelectorAll('script[type="application/ld+json"]')).map((s) => s.textContent), download: document.querySelector("[data-download]")?.getAttribute("href"), title: document.title }));
  ok("detail h1", data.h1 === "Neon Drift", data.h1);
  ok("detail canonical", data.canonical === BASE + "/games/neon-drift/", data.canonical);
  ok("detail JSON-LD VideoGame", data.ld.some((x) => x.includes('"VideoGame"')), "VideoGame");
  ok("detail download link", data.download === "/downloads/neon-drift.zip", data.download);
  await page.click("[data-download]");
  await page.waitForFunction(() => /complete|saved/i.test(document.querySelector("[data-download-status]")?.textContent || ""), { timeout: 10000 }).catch(() => {});
  const status = await page.evaluate(() => ({ text: document.querySelector("[data-download-status]")?.textContent, width: document.querySelector("[data-download-bar]")?.style.width }));
  ok("download progress completes", /complete/i.test(status.text || "") && status.width === "100%", JSON.stringify(status));
  await page.screenshot({ path: `${outDir}/detail-desktop.png`, fullPage: false });
  ok("detail no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

// Category, contact, about, 404
{
  const { page, errors } = await open("/categories/arcade/");
  const v = await page.evaluate(() => ({ h1: document.querySelector("h1")?.textContent, cards: document.querySelectorAll("[data-game-card]").length, canonical: document.querySelector('link[rel="canonical"]')?.href }));
  ok("category page", v.h1 === "Arcade games" && v.cards === 1 && v.canonical === BASE + "/categories/arcade/", JSON.stringify(v));
  ok("category no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}
{
  const { page, errors } = await open("/contact/");
  await page.click("#contact-form button[type=submit]");
  await new Promise((r) => setTimeout(r, 200));
  const v = await page.evaluate(() => ({ status: document.querySelector("[data-form-status]")?.textContent, faq: document.querySelectorAll(".faq-list details").length, ld: Array.from(document.querySelectorAll('script[type="application/ld+json"]')).map((s) => s.textContent).join(" ") }));
  ok("contact validation", /name/i.test(v.status || ""), v.status);
  ok("contact FAQ + schema", v.faq === 5 && v.ld.includes("FAQPage"), `${v.faq} FAQs`);
  await page.screenshot({ path: `${outDir}/contact-desktop.png`, fullPage: false });
  ok("contact no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}
{
  const { page, errors } = await open("/about/");
  const v = await page.evaluate(() => ({ h1: document.querySelector("h1")?.textContent, hasCreator: document.body.textContent.includes("Hazik Altaf") }));
  ok("about page", v.h1 === "Small library. Big care." && v.hasCreator, JSON.stringify(v));
  ok("about no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}
{
  const { page, errors } = await open("/404.html");
  const v = await page.evaluate(() => ({ code: document.querySelector(".error-code")?.textContent, robots: document.querySelector('meta[name="robots"]')?.content }));
  ok("404 page", v.code === "404" && v.robots.includes("noindex"), JSON.stringify(v));
  ok("404 no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

// Admin login screen
{
  const { page, errors } = await open("/admin/", { width: 1440, height: 900 });
  const v = await page.evaluate(() => ({ title: document.title, heading: document.querySelector(".login-card h1")?.textContent, help: document.querySelector(".login-help")?.textContent.includes("Contents"), tokenField: !!document.querySelector("#admin-token"), robots: document.querySelector('meta[name="robots"]')?.content }));
  ok("admin login screen", v.heading === "Run your game hub." && v.help && v.tokenField && v.robots.includes("noindex"), JSON.stringify(v));
  await page.click("[data-login-form] button[type=submit]");
  await new Promise((r) => setTimeout(r, 200));
  const err = await page.evaluate(() => document.querySelector("[data-login-error]")?.textContent);
  ok("admin empty login error", /paste/i.test(err || ""), err);
  await page.screenshot({ path: `${outDir}/admin-login-desktop.png`, fullPage: false });
  ok("admin login no console errors", errors.length === 0, errors.join(" | "));
  await page.close();
}

await browser.close();
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
