import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const BASE = process.env.TEST_BASE || "http://127.0.0.1:4173";
const MOCK = process.env.MOCK_BASE || "http://127.0.0.1:8787";
const exe = process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_BIN;
const outDir = "/scratch/work/shots";
fs.mkdirSync(outDir, { recursive: true });
const results = [];
function ok(name, cond, detail = "") { results.push({ name, pass: Boolean(cond), detail }); console.log(cond ? "PASS" : "FAIL", name, detail); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function state() { return await (await fetch(MOCK + "/__state")).json(); }
async function fill(page, sel, value) {
  await page.$eval(sel, (el) => { el.value = ""; el.dispatchEvent(new Event("input", { bubbles: true })); });
  if (value) await page.type(sel, value, { delay: 5 });
}
async function waitToast(page, text) {
  await page.waitForFunction((t) => document.querySelector(".toast")?.textContent.includes(t), { timeout: 20000 }, text).catch(() => {});
}

const browser = await puppeteer.launch({ executablePath: exe, headless: "new", args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 950 });
const errors = [];
page.on("console", (msg) => { if (msg.type() === "error") { const u = msg.location()?.url || ""; if (!u.includes("/uploads/")) errors.push(msg.text() + " " + u); } });
page.on("pageerror", (err) => errors.push("pageerror: " + err.message));
page.on("dialog", async (d) => { await d.accept(); });

await page.goto(BASE + "/admin/", { waitUntil: "networkidle2" });
await page.type("#admin-token", "mock-token");
await page.click("[data-login-form] button[type=submit]");
await page.waitForSelector(".admin-shell", { timeout: 15000 });
ok("admin signs in with token", true, await page.$eval(".admin-user strong", (el) => el.textContent));
await page.waitForFunction(() => document.querySelector("[data-run-pill]")?.textContent === "Live", { timeout: 10000 }).catch(() => {});
const overview = await page.evaluate(() => ({
  stats: Array.from(document.querySelectorAll(".stat-card strong")).map((el) => el.textContent),
  pill: document.querySelector("[data-run-pill]")?.textContent,
  h1: document.querySelector(".admin-topbar h1")?.textContent,
  rows: document.querySelectorAll(".admin-table tbody tr").length,
}));
ok("overview loads stats and run status", overview.h1 === "Overview" && overview.stats[0] === "6" && overview.stats[1] === "6" && overview.pill === "Live" && overview.rows === 5, JSON.stringify(overview));
await page.screenshot({ path: `${outDir}/admin-overview.png`, fullPage: false });

/* ---- add a game with cover and release upload ---- */
await page.click('[data-tab="games"]');
await page.waitForSelector('[data-action="new-game"]');
await page.click('[data-action="new-game"]');
await page.waitForSelector(".modal");
await fill(page, "#g-title", "Test Blast");
let slugVal = await page.$eval("#g-slug", (el) => el.value);
ok("slug auto-generates from title", slugVal === "test-blast", slugVal);
await fill(page, "#g-short", "A test game added by the admin studio browser test.");
await fill(page, "#g-desc", "This is a test game created to prove that the admin studio can add a game with a cover, details and a downloadable file.\n\nIt should be removed again by the same test.");
await page.select("#g-cat", "action");
await fill(page, "#g-version", "2.0.0");
await page.select("#g-platform", "Android");
await page.click("#g-cover");
const coverInput = await page.$("[data-cover-input]");
await coverInput.uploadFile("/scratch/work/hazik-games-hub/public/assets/img/covers/snake-run.webp");
await page.waitForFunction(() => !!document.querySelector(".modal img[data-cover-preview]"), { timeout: 5000 }).catch(() => {});
const fileInput = await page.$("[data-file-input]");
await fileInput.uploadFile("/scratch/work/hazik-games-hub/public/downloads/neon-drift.zip");
await sleep(300);
const editorState = await page.evaluate(() => ({ size: document.querySelector("#g-size")?.value, hint: document.querySelector(".modal-body")?.textContent.includes("neon-drift.zip"), cover: !!document.querySelector(".modal img[data-cover-preview]") }));
ok("cover and file inputs accepted", editorState.cover && editorState.hint && /KB|MB/.test(editorState.size), JSON.stringify(editorState));
await page.click('.modal [data-game-field="published"]');
await page.click('.modal [data-game-field="featured"]');
await page.click('[data-action="save-game"]');
await waitToast(page, "Saved to GitHub");
await page.waitForFunction(() => !document.querySelector(".modal"), { timeout: 20000 }).catch(() => {});
let st = await state();
const savedGame = JSON.parse(st.files["content/games.json"]).find((g) => g.slug === "test-blast");
ok("new game committed with release URL", !!savedGame && /^http:\/\/127\.0\.0\.1:8787\/download\//.test(savedGame.downloadUrl) && savedGame.published && savedGame.featured, JSON.stringify(savedGame && { downloadUrl: savedGame.downloadUrl, fileSize: savedGame.fileSize, cover: savedGame.cover }));
ok("cover image committed to public/uploads", !!savedGame && savedGame.cover.startsWith("uploads/covers/") && Object.keys(st.files).some((k) => k.startsWith("public/uploads/covers/")), savedGame?.cover || "");
ok("release asset stored", st.assets.length === 1 && st.assets[0].size === 3247, JSON.stringify(st.assets));
await page.waitForSelector('[data-games-rows] [data-slug="test-blast"]', { timeout: 10000 }).catch(() => {});
const rowText = await page.$eval('[data-games-rows] [data-slug="test-blast"]', (el) => el.textContent).catch(() => "");
ok("new game appears in admin list", /Test Blast/.test(rowText) && /Published/.test(rowText), rowText.replace(/\s+/g, " ").slice(0, 120));
await page.screenshot({ path: `${outDir}/admin-games.png`, fullPage: false });

/* ---- unpublish, then delete ---- */
await page.click('[data-games-rows] [data-action="toggle-publish"][data-slug="test-blast"]');
await waitToast(page, "Saved to GitHub");
await sleep(600);
st = await state();
let g2 = JSON.parse(st.files["content/games.json"]).find((g) => g.slug === "test-blast");
ok("unpublish toggles game to draft", !!g2 && g2.published === false, String(g2?.published));
await page.waitForSelector('[data-games-rows] [data-slug="test-blast"]', { timeout: 10000 }).catch(() => {});
await page.click('[data-games-rows] [data-action="delete-game"][data-slug="test-blast"]');
await page.waitForSelector('[data-action="confirm-delete"]');
await page.click('[data-action="confirm-delete"]');
await waitToast(page, "Saved to GitHub");
await sleep(700);
st = await state();
ok("delete removes the game", !JSON.parse(st.files["content/games.json"]).some((g) => g.slug === "test-blast"), String(JSON.parse(st.files["content/games.json"]).length));

/* ---- site text ---- */
await page.click('[data-tab="content"]');
await page.waitForSelector('[data-site-field="settings.tagline"]');
await fill(page, '[data-site-field="settings.tagline"]', "Test tagline from admin browser test");
const dirty = await page.$eval("[data-save-state]", (el) => el.textContent);
ok("editing content marks unsaved", /Unsaved/.test(dirty), dirty);
await page.click('[data-content-form] button[type="submit"]');
await waitToast(page, "Saved to GitHub");
await sleep(500);
st = await state();
ok("site text commit updates tagline", JSON.parse(st.files["content/site.json"]).settings.tagline === "Test tagline from admin browser test", JSON.parse(st.files["content/site.json"]).settings.tagline);
await page.screenshot({ path: `${outDir}/admin-content.png`, fullPage: false });

/* ---- category add + delete ---- */
await page.click('[data-tab="categories"]');
await page.click('[data-action="new-category"]');
await page.waitForSelector(".modal");
await fill(page, "#c-name", "Strategy");
await fill(page, "#c-desc", "Think-ahead games for the browser test.");
await page.select("#c-icon", "brain");
await page.click('[data-action="save-category"]');
await waitToast(page, "Saved to GitHub");
await sleep(500);
st = await state();
ok("category add commits", JSON.parse(st.files["content/site.json"]).categories.some((c) => c.slug === "strategy"), JSON.parse(st.files["content/site.json"]).categories.map((c) => c.slug).join(","));
await page.waitForSelector('[data-action="delete-category"]');
const catCards = await page.$$(".cat-admin-card");
// last card is the new Strategy category (no games)
await page.evaluate(() => { const cards = Array.from(document.querySelectorAll(".cat-admin-card")); const last = cards[cards.length - 1]; last.querySelector('[data-action="delete-category"]').click(); });
await waitToast(page, "Saved to GitHub");
await sleep(500);
st = await state();
ok("category delete commits", !JSON.parse(st.files["content/site.json"]).categories.some((c) => c.slug === "strategy"), JSON.parse(st.files["content/site.json"]).categories.map((c) => c.slug).join(","));

/* ---- banner edit ---- */
await page.click('[data-tab="banners"]');
await page.waitForSelector('[data-action="edit-banner"]');
await page.click('[data-action="edit-banner"]');
await page.waitForSelector(".modal");
await fill(page, "#b-title", "Chase the horizon in Neon Drift edited");
await page.click('[data-action="save-banner"]');
await waitToast(page, "Saved to GitHub");
await sleep(500);
st = await state();
ok("banner edit commits", JSON.parse(st.files["content/site.json"]).banners[0].title.includes("edited"), JSON.parse(st.files["content/site.json"]).banners[0].title);
await page.screenshot({ path: `${outDir}/admin-banners.png`, fullPage: false });

/* ---- publishing tab ---- */
await page.click('[data-tab="publishing"]');
await page.waitForSelector(".kv-list");
const pub = await page.evaluate(() => ({ text: document.querySelector("#admin-content")?.textContent, links: Array.from(document.querySelectorAll("#admin-content a")).map((a) => a.href) }));
ok("publishing tab shows URLs and Search Console steps", pub.text.includes("sitemap.xml") && pub.text.includes("Search Console") && pub.links.some((l) => l.includes("/actions")), `${pub.links.length} links`);

/* ---- mobile overview ---- */
await page.setViewport({ width: 390, height: 844 });
await page.click('[data-tab="overview"]');
await sleep(400);
const mob = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth - window.innerWidth, nav: getComputedStyle(document.querySelector(".admin-nav")).flexDirection, stats: document.querySelectorAll(".stat-card").length }));
ok("admin mobile layout has no page overflow", mob.overflow <= 1 && mob.stats === 4, JSON.stringify(mob));
await page.screenshot({ path: `${outDir}/admin-mobile.png`, fullPage: false });

ok("admin flow no console errors", errors.length === 0, errors.join(" | ").slice(0, 500));
await browser.close();
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
