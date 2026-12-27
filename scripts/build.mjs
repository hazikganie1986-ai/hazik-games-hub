#!/usr/bin/env node
/**
 * Hazik Games Hub — static site generator.
 * Reads content/*.json, validates it, and writes the complete public site to dist/.
 * No framework, no runtime dependencies.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { sprite, icon } from "./icons.mjs";
import { validateContent } from "./validate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_DIR = path.join(ROOT, "public");
const DIST = path.join(ROOT, "dist");
const BUILD_ID = new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";
const SITE_URL = (process.env.SITE_URL || "https://hazikganie1986-ai.github.io/hazik-games-hub").replace(/\/+$/, "");
const BASE_PATH = (process.env.BASE_PATH ?? (() => { try { return new URL(SITE_URL).pathname; } catch { return ""; } })()).replace(/\/+$/, "");
const ADMIN_API_BASE = (process.env.ADMIN_API_BASE || "https://api.github.com").replace(/\/+$/, "");
const REPO_FULL = process.env.GITHUB_REPOSITORY || "hazikganie1986-ai/hazik-games-hub";
const [OWNER, REPO] = REPO_FULL.split("/");
const BRANCH = process.env.GITHUB_BRANCH || "main";

const site = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "site.json"), "utf8"));
const gamesRaw = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "games.json"), "utf8"));
const settings = site.settings;
const categories = site.categories || [];
const banners = site.banners || [];

const errors = validateContent(site, gamesRaw, PUBLIC_DIR);
if (errors.length) {
  console.error("Content validation failed:");
  for (const e of errors) console.error(" - " + e);
  process.exit(1);
}

const games = gamesRaw.filter((g) => g.published).sort((a, b) => new Date(b.publishedAt || b.createdAt) - new Date(a.publishedAt || a.createdAt));
const allGames = gamesRaw;
const catById = new Map(categories.map((c) => [c.id, c]));
const catBySlug = new Map(categories.map((c) => [c.slug, c]));
const gameBySlug = new Map(allGames.map((g) => [g.slug, g]));
const NEW_CUTOFF = Date.now() - 1000 * 60 * 60 * 24 * 30;
const newSlugs = new Set(games.filter((g) => new Date(g.publishedAt || g.createdAt).getTime() > NEW_CUTOFF).slice(0, 3).map((g) => g.slug));

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}
const attr = esc;

function url(p = "") {
  const clean = String(p).replace(/^\/+/, "");
  return `${BASE_PATH}/${clean}`;
}
function asset(p) {
  return /^https?:\/\//i.test(p) ? p : url(p);
}
function absUrl(p) {
  return /^https?:\/\//i.test(p) ? p : `${SITE_URL}/${String(p).replace(/^\/+/, "")}`;
}
function canonical(p = "") {
  return `${SITE_URL}/${String(p).replace(/^\/+/, "")}`;
}
function formatDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
function isoDate(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}
function safeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}
function ldScript(obj) {
  return `<script type="application/ld+json">${safeJsonLd(obj)}</script>`;
}
function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("base64");
}
function paragraphs(text) {
  return String(text || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("\n");
}
function categoryOf(game) {
  return catById.get(game.category) || { name: "Game", slug: "games", color: "#7c3aed", icon: "gamepad", description: "" };
}
function downloadHref(game) {
  return /^https?:\/\//i.test(game.downloadUrl) ? game.downloadUrl : url(game.downloadUrl);
}
function isExternalDownload(game) {
  return /^https?:\/\//i.test(game.downloadUrl);
}
function downloadKind(game) {
  if (isExternalDownload(game)) return "External link";
  if (/\.apk$/i.test(game.downloadUrl)) return "APK file";
  if (/\.zip$/i.test(game.downloadUrl)) return "ZIP archive";
  return "Game file";
}
function howToPlay(game) {
  const ext = isExternalDownload(game);
  if (ext) return "The Download Game button opens the publisher's own page in a new tab. Complete the download there and follow the publisher's install steps.";
  if (/\.apk$/i.test(game.downloadUrl)) return "Download the APK, open it on your Android device, and allow installs from this source if Android asks. Only install files from creators you trust.";
  return "Download the ZIP, extract it with your file manager, then open index.html in Chrome, Edge, Firefox or Safari. It runs offline; no install is needed.";
}

/* ------------------------------------------------------------------ head */
function cspFor(hashes = [], admin = false) {
  const script = ["'self'", ...hashes.map((h) => `'sha256-${h}'`)].join(" ");
  if (admin) {
    const uploadBase = ADMIN_API_BASE === "https://api.github.com" ? "https://uploads.github.com" : ADMIN_API_BASE;
    return `default-src 'self'; img-src 'self' data: blob: https://raw.githubusercontent.com https://user-images.githubusercontent.com https://*.githubusercontent.com; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' ${ADMIN_API_BASE} ${uploadBase}; object-src 'none'; base-uri 'self'; form-action 'self'`;
  }
  return `default-src 'self'; img-src 'self' data: https:; script-src ${script}; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self' mailto:`;
}

function renderPage({
  title,
  description,
  path: pagePath = "",
  body,
  jsonLd = null,
  noindex = false,
  bodyClass = "",
  ogImage = "assets/img/og-image.jpg",
  ogType = "website",
  active = "",
  rawTitle = false,
  admin = false,
  extraMeta = "",
}) {
  const fullTitle = rawTitle ? title : `${title} | ${settings.siteName}`;
  const desc = description || settings.seoDescription;
  const canon = canonical(pagePath);
  const ld = jsonLd ? ldScript(jsonLd) : "";
  const hash = ld ? sha256(ld) : null;
  const csp = cspFor(hash ? [hash] : [], admin);
  const og = absUrl(ogImage);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${attr(desc)}">
<meta name="theme-color" content="${admin ? "#07060f" : "#ffffff"}">
<meta name="color-scheme" content="${admin ? "dark" : "light"}">
<meta name="hg-base" content="${attr(BASE_PATH)}">
<meta name="hg-site-url" content="${attr(SITE_URL)}">
${noindex ? '<meta name="robots" content="noindex, nofollow">' : '<meta name="robots" content="index, follow, max-image-preview:large">'}
<link rel="canonical" href="${attr(canon)}">
<meta property="og:site_name" content="${attr(settings.siteName)}">
<meta property="og:title" content="${attr(fullTitle)}">
<meta property="og:description" content="${attr(desc)}">
<meta property="og:url" content="${attr(canon)}">
<meta property="og:type" content="${attr(ogType)}">
<meta property="og:image" content="${attr(og)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:locale" content="en_IN">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${attr(fullTitle)}">
<meta name="twitter:description" content="${attr(desc)}">
<meta name="twitter:image" content="${attr(og)}">
${settings.gscVerification ? `<meta name="google-site-verification" content="${attr(settings.gscVerification)}">` : ""}
${extraMeta}
<meta http-equiv="Content-Security-Policy" content="${attr(csp)}">
<link rel="icon" href="${url("assets/img/favicon.svg")}" type="image/svg+xml">
<link rel="apple-touch-icon" href="${url("assets/img/icon-192.png")}">
<link rel="manifest" href="${url("site.webmanifest")}">
<link rel="preload" href="${url("assets/fonts/sora-latin-wght-normal.woff2")}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${url(admin ? "assets/css/admin.css" : "assets/css/main.css")}?v=${encodeURIComponent(BUILD_ID)}">
${admin ? "" : `<link rel="stylesheet" href="${url("assets/css/light.css")}?v=${encodeURIComponent(BUILD_ID)}">`}
${ld}
</head>
<body${bodyClass ? ` class="${attr(bodyClass)}"` : ""}>
${admin ? "" : `<a class="skip-link" href="#main">Skip to content</a>${sprite()}`}
${body}
${admin ? "" : `<script src="${url("assets/js/site.js")}?v=${encodeURIComponent(BUILD_ID)}" defer></script>`}
${admin ? `<script src="${url("assets/js/admin.js")}?v=${encodeURIComponent(BUILD_ID)}" defer></script>` : ""}
</body>
</html>
`;
}

/* ---------------------------------------------------------------- header */
function header(active = "") {
  const links = [
    ["Home", "", "home"],
    ["Games", "games/", "games"],
    ["Categories", "categories/", "categories"],
    ["About", "about/", "about"],
    ["Contact", "contact/", "contact"],
  ];
  const nav = links.map(([label, href, key]) => `<a href="${url(href)}"${active === key ? ' class="active" aria-current="page"' : ""}>${label}</a>`).join("");
  const mobileNav = links.map(([label, href, key]) => `<a href="${url(href)}"${active === key ? ' class="active" aria-current="page"' : ""}>${label}</a>`).join("");
  return `<div class="announce" id="announce"><div class="container"><span class="announce-dot" aria-hidden="true"></span><p>${esc(settings.announcement)}</p><button class="announce-dismiss" type="button" aria-label="Dismiss announcement" data-announce-dismiss>×</button></div></div>
<header class="site-header" id="site-header">
  <div class="container nav-wrap">
    <a class="brand" href="${url("")}" aria-label="${attr(settings.siteName)} home">
      <img src="${url("assets/img/logo.svg")}" width="42" height="42" alt="">
      <span class="brand-text"><strong>${esc(settings.siteName)}</strong><span>Press start</span></span>
    </a>
    <nav class="nav-links" aria-label="Primary">${nav}</nav>
    <form class="nav-search" action="${url("search/")}" method="get" role="search">
      <label class="sr-only" for="nav-q">Search games</label>
      <input id="nav-q" name="q" type="search" placeholder="Search games…" autocomplete="off">
      <button type="submit" aria-label="Search">${icon("search")}</button>
    </form>
    <button class="nav-toggle" type="button" aria-label="Open menu" aria-controls="mobile-panel" aria-expanded="false" data-nav-toggle><span></span><span></span><span></span></button>
  </div>
</header>
<div class="mobile-panel" id="mobile-panel" data-mobile-panel>
  <nav aria-label="Mobile">${mobileNav}</nav>
  <form class="mobile-search" action="${url("search/")}" method="get" role="search">
    <label class="sr-only" for="mobile-q">Search games</label>
    <input id="mobile-q" name="q" type="search" placeholder="Search games…" autocomplete="off">
    <button class="btn btn-primary" type="submit">${icon("search")} Search</button>
  </form>
  <p class="mobile-note">${esc(settings.tagline)}</p>
</div>`;
}

/* ---------------------------------------------------------------- footer */
function footer() {
  const topCats = categories.slice(0, 5).map((c) => `<li><a href="${url(`categories/${c.slug}/`)}">${esc(c.name)}</a></li>`).join("");
  const social = settings.social || {};
  const socialLinks = [["instagram", "Instagram"], ["youtube", "YouTube"], ["x", "X / Twitter"]].filter(([key]) => social[key]).map(([key, label]) => `<li><a href="${attr(social[key])}" target="_blank" rel="noopener">${label} ↗</a></li>`).join("");
  return `<footer class="site-footer">
  <div class="container">
    <div class="footer-grid">
      <div class="footer-brand">
        <a class="brand" href="${url("")}" aria-label="${attr(settings.siteName)} home">
          <img src="${url("assets/img/logo.svg")}" width="42" height="42" alt="">
          <span class="brand-text"><strong>${esc(settings.siteName)}</strong><span>Press start</span></span>
        </a>
        <p>${esc(settings.tagline)} ${esc(settings.footerText)}</p>
        <span class="footer-credit">${icon("sparkles")} Created by <strong>${esc(settings.creator)}</strong></span>
      </div>
      <div class="footer-col">
        <h3>Explore</h3>
        <ul>
          <li><a href="${url("")}">Home</a></li>
          <li><a href="${url("games/")}">All games</a></li>
          <li><a href="${url("categories/")}">Categories</a></li>
          <li><a href="${url("about/")}">About</a></li>
          <li><a href="${url("contact/")}">Contact</a></li>
        </ul>
      </div>
      <div class="footer-col">
        <h3>Categories</h3>
        <ul>${topCats}</ul>
      </div>
      <div class="footer-col">
        <h3>Get in touch</h3>
        <ul>
          <li><a href="mailto:${attr(settings.contactEmail)}">${esc(settings.contactEmail)}</a></li>
          <li><a href="${url("contact/")}">Submit a game</a></li>
          <li><a href="${url("contact/")}">Report a broken link</a></li>
          <li><a href="mailto:${attr(settings.contactEmail)}?subject=Copyright%20concern">Copyright concern</a></li>
          ${socialLinks}
        </ul>
        <p class="footer-note">We only list games we built or have permission to distribute. Rights holders can ask for a takedown at any time.</p>
      </div>
    </div>
    <div class="footer-bottom">
      <span>© 2026 ${esc(settings.siteName)} · Created by ${esc(settings.creator)}</span>
      <span>Site build ${esc(BUILD_ID)} · <a href="${url("admin/")}" rel="nofollow">Admin</a></span>
    </div>
  </div>
</footer>`;
}

/* ------------------------------------------------------------ components */
function gameCard(game, index = 0) {
  const cat = categoryOf(game);
  const isNew = newSlugs.has(game.slug);
  let badge = "";
  if (game.featured) badge = '<span class="badge badge-featured">Featured</span>';
  else if (isNew) badge = '<span class="badge badge-new">New</span>';
  const tags = (game.tags || []).join(" ").toLowerCase();
  return `<article class="game-card reveal" data-game-card data-slug="${attr(game.slug)}" data-title="${attr(game.title.toLowerCase())}" data-category="${attr(game.category)}" data-platform="${attr(game.platform)}" data-tags="${attr(tags)}" data-date="${attr(game.publishedAt || game.createdAt)}" data-popular="${game.popular}" data-featured="${game.featured}" style="--delay:${Math.min(index, 5) * 55}ms">
  <a class="game-cover" href="${url(`games/${game.slug}/`)}" aria-label="${attr(game.title)} — view game details">
    <img src="${asset(game.cover)}" alt="${attr(game.title)} cover art" width="1200" height="675" loading="lazy" decoding="async">
    ${badge}
    <span class="badge badge-platform">${esc(game.platform)}</span>
  </a>
  <div class="game-body">
    <div class="game-meta"><span style="color:${attr(cat.color)}">${esc(cat.name)}</span><span>v${esc(game.version)}</span></div>
    <h3><a href="${url(`games/${game.slug}/`)}">${esc(game.title)}</a></h3>
    <p class="game-desc">${esc(game.shortDescription)}</p>
    <div class="game-foot"><span class="size">${esc(game.fileSize)} · ${esc(downloadKind(game))}</span><span class="arrow">View game ${icon("arrow-right")}</span></div>
  </div>
</article>`;
}
function gameGrid(list) {
  return `<div class="game-grid" data-game-grid>${list.map((g, i) => gameCard(g, i)).join("")}</div>`;
}
function categoryCard(cat, count) {
  return `<a class="category-card reveal" href="${url(`categories/${cat.slug}/`)}" style="--cat:${attr(cat.color)}">
  <span class="cat-icon">${icon(cat.icon)}</span>
  <span><h3>${esc(cat.name)}</h3><p>${esc(cat.description)}</p><span class="cat-count">${count} ${count === 1 ? "game" : "games"}</span></span>
</a>`;
}
function publishedCount(catId) {
  return games.filter((g) => g.category === catId).length;
}
function breadcrumbs(items) {
  return `<nav aria-label="Breadcrumb"><ol class="breadcrumbs">${items.map((it, i) => i === items.length - 1 ? `<li aria-current="page">${esc(it.label)}</li>` : `<li><a href="${it.href}">${esc(it.label)}</a></li>`).join("")}</ol></nav>`;
}
function trustPoints() {
  return `<ul class="hero-points"><li>No account needed</li><li>Direct download links</li><li>Clear file details</li></ul>`;
}
function ctaBand() {
  return `<section class="section section-tight"><div class="container"><div class="cta-band reveal">
  <div><span class="eyebrow">Game submissions</span><h2>Want your game listed?</h2><p>Send the name, platform, file size and a download link. If it is yours or you have permission to share it, it can be the next card on the hub.</p></div>
  <a class="btn btn-light btn-lg" href="${url("contact/")}">${icon("send")} Pitch your game</a>
</div></div></section>`;
}

/* ---------------------------------------------------------------- home */
function homePage() {
  const activeBanners = banners.filter((b) => b.active !== false);
  const fallbackGame = games.find((g) => g.featured) || games[0];
  const slides = activeBanners.length ? activeBanners : [{
    eyebrow: settings.heroEyebrow,
    title: settings.heroTitle,
    text: settings.heroText,
    image: fallbackGame ? fallbackGame.cover : "",
    gameSlug: fallbackGame ? fallbackGame.slug : "",
    ctaLabel: fallbackGame ? `Download ${fallbackGame.title}` : "Browse games",
    active: true,
  }];
  const heroSlides = slides.map((b, i) => {
    const game = b.gameSlug ? gameBySlug.get(b.gameSlug) : null;
    const cat = game ? categoryOf(game) : categories[0];
    const image = b.image || (game ? game.cover : "");
    const href = game ? url(`games/${game.slug}/`) : url("games/");
    const heading = i === 0 ? `<h1>${esc(b.title)}</h1>` : `<h2 class="hero-title">${esc(b.title)}</h2>`;
    const art = image ? `
  <div class="hero-art">
    <div class="hero-cover"><img src="${asset(image)}" alt="${attr(game ? `${game.title} cover art` : settings.siteName)}" width="1200" height="675" ${i === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"></div>
    <span class="hero-float rating">${icon("star")} Free download</span>
    <span class="hero-float size"><span class="dot-live" aria-hidden="true"></span> ${game ? `${esc(game.fileSize)} · v${esc(game.version)}` : "Updated weekly"}</span>
  </div>` : "";
    return `<article class="hero-slide${image ? "" : " hero-slide-text"}" style="--accent:${attr(cat.color)}" data-hero-slide aria-hidden="${i === 0 ? "false" : "true"}">
  <div class="hero-copy">
    <span class="eyebrow">${esc(b.eyebrow || "Featured game")}</span>
    ${heading}
    <p class="hero-lead">${esc(b.text)}</p>
    <div class="hero-actions">
      <a class="btn btn-primary btn-lg" href="${href}">${icon("download")} ${esc(b.ctaLabel || "Download now")}</a>
      ${game ? `<a class="btn btn-ghost btn-lg" href="${url("games/")}">Browse all games ${icon("arrow-right")}</a>` : ""}
    </div>
    ${trustPoints()}
  </div>${art}
</article>`;
  }).join("");
  const dots = slides.map((_, i) => `<button class="hero-dot${i === 0 ? " active" : ""}" type="button" aria-label="Show featured game ${i + 1}" data-hero-dot="${i}"></button>`).join("");
  const latest = games.slice(0, 6);
  const popular = games.filter((g) => g.popular).slice(0, 4);
  const cats = categories.map((c) => categoryCard(c, publishedCount(c.id))).join("");
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: canonical(""),
        name: settings.siteName,
        description: settings.seoDescription,
        inLanguage: "en-IN",
        publisher: { "@id": `${SITE_URL}/#organization` },
        potentialAction: { "@type": "SearchAction", target: { "@type": "EntryPoint", urlTemplate: `${canonical("search/")}?q={search_term_string}` }, "query-input": "required name=search_term_string" },
      },
      { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: settings.siteName, url: canonical(""), logo: absUrl("assets/img/icon-512.png"), founder: { "@type": "Person", name: settings.creator } },
    ],
  };
  const body = `${header("home")}
<main id="main">
<section class="hero" aria-label="Featured games">
  <span class="hero-orb one" aria-hidden="true"></span><span class="hero-orb two" aria-hidden="true"></span>
  <div class="container">
    <div class="hero-viewport" data-hero>
      <div class="hero-track" data-hero-track>${heroSlides}</div>
    </div>
    <div class="hero-controls">
      <div class="hero-dots" role="tablist" aria-label="Featured game slides">${dots}</div>
      <div class="hero-arrows"><button class="hero-arrow" type="button" aria-label="Previous featured game" data-hero-prev>${icon("chevron-left")}</button><button class="hero-arrow" type="button" aria-label="Next featured game" data-hero-next>${icon("chevron-right")}</button></div>
    </div>
  </div>
</section>
<section class="stats-strip" aria-label="Site at a glance">
  <div class="stat-box"><strong>${games.length}</strong><span>Games ready</span></div>
  <div class="stat-box"><strong>${categories.length}</strong><span>Categories</span></div>
  <div class="stat-box"><strong>100%</strong><span>Free downloads</span></div>
  <div class="stat-box"><strong>0</strong><span>Sign-ups needed</span></div>
</section>
<section class="section" id="latest">
  <div class="container">
    <div class="section-head reveal"><div><span class="eyebrow">New games</span><h2>Latest releases</h2><p>Newest first. Every card shows the platform, version and file size before you open it.</p></div><a class="text-link" href="${url("games/")}">View all games ${icon("arrow-right")}</a></div>
    ${latest.length ? gameGrid(latest) : `<div class="empty-state"><h3>No games published yet</h3><p>New games will appear here as soon as they are added.</p><a class="btn btn-primary" href="${url("categories/")}">Browse categories</a></div>`}
  </div>
</section>
<section class="section section-alt" id="categories">
  <div class="container">
    <div class="section-head reveal"><div><span class="eyebrow">Categories</span><h2>Explore by category</h2><p>From quick arcade runs to slower puzzle sessions, pick the mood and jump in.</p></div><a class="text-link" href="${url("categories/")}">All categories ${icon("arrow-right")}</a></div>
    <div class="category-grid">${cats}</div>
  </div>
</section>
${popular.length ? `<section class="section" id="popular">
  <div class="container">
    <div class="section-head reveal"><div><span class="eyebrow">Player favourites</span><h2>Popular picks</h2><p>A few picks from the library.</p></div><a class="text-link" href="${url("games/?sort=popular")}">See popular first ${icon("arrow-right")}</a></div>
    ${gameGrid(popular)}
  </div>
</section>` : ""}
<section class="section section-alt">
  <div class="container">
    <div class="section-head center reveal"><div><span class="eyebrow">About the site</span><h2>Simple by design</h2><p>No countdown timers, no extra steps and no account needed.</p></div></div>
    <div class="feature-grid">
      <div class="feature-card reveal"><span class="feature-icon">${icon("download")}</span><h3>Direct downloads</h3><p>One clear Download Game button. Local files show progress in the browser; external links open on the publisher's page.</p></div>
      <div class="feature-card reveal"><span class="feature-icon">${icon("shield")}</span><h3>Clear file details</h3><p>Version, size, platform and file type are shown up front, so there are no surprises after the click.</p></div>
      <div class="feature-card reveal"><span class="feature-icon">${icon("smartphone")}</span><h3>Every screen</h3><p>Cards, filters and download pages are built mobile-first and tested from small phones up to widescreen desktops.</p></div>
      <div class="feature-card reveal"><span class="feature-icon">${icon("heart")}</span><h3>Creator-run</h3><p>Built and maintained by Hazik Altaf. Games are original builds or listed with permission; rights holders can request removal anytime.</p></div>
    </div>
  </div>
</section>
<section class="section">
  <div class="container">
    <div class="section-head center reveal"><div><span class="eyebrow">Steps</span><h2>How it works</h2></div></div>
    <div class="steps-grid">
      <div class="step-card reveal"><span class="step-num">1</span><h3>Pick a game</h3><p>Browse by category or search by title. Open the details page to see what is inside.</p></div>
      <div class="step-card reveal"><span class="step-num">2</span><h3>Tap Download Game</h3><p>Grab the ZIP or APK directly, or follow the verified link to the publisher's download page.</p></div>
      <div class="step-card reveal"><span class="step-num">3</span><h3>Play</h3><p>Extract and open, install on Android, or follow the publisher's instructions. No account required.</p></div>
    </div>
  </div>
</section>
${ctaBand()}
</main>
${footer()}`;
  return renderPage({
    title: settings.seoTitle,
    rawTitle: true,
    description: settings.seoDescription,
    path: "",
    body,
    jsonLd,
    active: "home",
  });
}

/* -------------------------------------------------------------- listing */
function listingPage({ searchMode = false } = {}) {
  const title = searchMode ? "Search games" : "All games";
  const lead = searchMode
    ? "Search the whole library by title, tag, category or platform. Start typing and the grid updates instantly."
    : "Every published game on Hazik Games Hub, newest first. Filter by category or platform, or search by name.";
  const pagePath = searchMode ? "search/" : "games/";
  const chips = [`<button class="chip active" type="button" data-filter-cat="all">All</button>`, ...categories.map((c) => `<button class="chip" type="button" data-filter-cat="${attr(c.id)}">${esc(c.name)}</button>`)].join("");
  const platformOptions = ["Web", "Android", "Windows", "Cross-platform"].map((p) => `<option value="${attr(p)}">${esc(p)}</option>`).join("");
  const body = `${header("games")}
<main id="main">
<section class="page-hero">
  <div class="container">
    ${breadcrumbs([{ label: "Home", href: url("") }, { label: title }])}
    <div class="page-hero-row"><div><span class="eyebrow">${searchMode ? "Find it fast" : "The full library"}</span><h1>${title}</h1><p class="lead">${lead}</p></div><div class="page-hero-stat"><strong>${games.length}</strong><span>Games published</span></div></div>
  </div>
</section>
<section class="section section-tight">
  <div class="container">
    <form class="filter-bar" data-filter-form role="search" aria-label="Filter games">
      <div class="filter-search">${icon("search")}<label class="sr-only" for="game-search">Search games</label><input id="game-search" name="q" type="search" placeholder="Search by title, tag or category…" autocomplete="off" data-filter-search></div>
      <label class="sr-only" for="platform-filter">Platform</label>
      <select id="platform-filter" data-filter-platform><option value="all">All platforms</option>${platformOptions}</select>
      <label class="sr-only" for="sort-filter">Sort by</label>
      <select id="sort-filter" data-filter-sort><option value="newest">Newest first</option><option value="popular">Popular first</option><option value="az">A to Z</option><option value="featured">Featured first</option></select>
      <div class="filter-chips" role="group" aria-label="Filter by category">${chips}</div>
    </form>
    <div class="results-line"><span><strong data-results-count>${games.length}</strong> of ${games.length} games</span><button class="chip" type="button" data-filter-reset>Clear filters</button></div>
    <div class="game-grid" data-game-grid>${games.map((g, i) => gameCard(g, i)).join("")}</div>
    <div class="empty-state" data-empty hidden><h3>No games match that search</h3><p>Try a shorter title, a different category or clear the filters to see the whole library.</p><button class="btn btn-primary" type="button" data-filter-reset>Clear filters</button></div>
  </div>
</section>
</main>
${footer()}`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: title,
    description: lead,
    url: canonical(pagePath),
    isPartOf: { "@type": "WebSite", name: settings.siteName, url: canonical("") },
    mainEntity: { "@type": "ItemList", itemListElement: games.map((g, i) => ({ "@type": "ListItem", position: i + 1, url: canonical(`games/${g.slug}/`), name: g.title })) },
  };
  return renderPage({ title, description: lead, path: pagePath, body, jsonLd, active: "games", noindex: searchMode });
}

/* ------------------------------------------------------------- category */
function categoryPage(cat) {
  const list = games.filter((g) => g.category === cat.id);
  const others = categories.filter((c) => c.id !== cat.id);
  const lead = cat.description;
  const body = `${header("categories")}
<main id="main">
<section class="page-hero" style="--cat:${attr(cat.color)}">
  <div class="container">
    ${breadcrumbs([{ label: "Home", href: url("") }, { label: "Categories", href: url("categories/") }, { label: cat.name }])}
    <div class="page-hero-row">
      <div><span class="eyebrow" style="color:${attr(cat.color)}">Category</span><h1>${esc(cat.name)} games</h1><p class="lead">${esc(lead)}</p></div>
      <div class="page-hero-stat"><strong>${list.length}</strong><span>${list.length === 1 ? "Game" : "Games"} in ${esc(cat.name)}</span></div>
    </div>
  </div>
</section>
<section class="section section-tight">
  <div class="container">
    ${list.length ? gameGrid(list) : `<div class="empty-state"><h3>No ${esc(cat.name)} games yet</h3><p>This category is ready for its first release. Browse the full library in the meantime.</p><a class="btn btn-primary" href="${url("games/")}">Browse all games</a></div>`}
  </div>
</section>
<section class="section section-alt">
  <div class="container">
    <div class="section-head"><div><span class="eyebrow">Keep exploring</span><h2>Other categories</h2></div></div>
    <div class="category-grid">${others.map((c) => categoryCard(c, publishedCount(c.id))).join("")}</div>
  </div>
</section>
</main>
${footer()}`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: `${cat.name} games`,
    description: lead,
    url: canonical(`categories/${cat.slug}/`),
    isPartOf: { "@type": "WebSite", name: settings.siteName, url: canonical("") },
    mainEntity: { "@type": "ItemList", itemListElement: list.map((g, i) => ({ "@type": "ListItem", position: i + 1, url: canonical(`games/${g.slug}/`), name: g.title })) },
  };
  return renderPage({ title: `${cat.name} games`, description: lead, path: `categories/${cat.slug}/`, body, jsonLd, active: "categories", ogImage: list[0]?.cover || "assets/img/og-image.jpg" });
}

function categoriesPage() {
  const lead = "Six genres, one library. Pick a lane and see every published game in it, with file sizes and versions on every card.";
  const body = `${header("categories")}
<main id="main">
<section class="page-hero">
  <div class="container">
    ${breadcrumbs([{ label: "Home", href: url("") }, { label: "Categories" }])}
    <div class="page-hero-row"><div><span class="eyebrow">Pick a lane</span><h1>Game categories</h1><p class="lead">${lead}</p></div><div class="page-hero-stat"><strong>${categories.length}</strong><span>Categories</span></div></div>
  </div>
</section>
<section class="section section-tight">
  <div class="container"><div class="category-grid">${categories.map((c) => categoryCard(c, publishedCount(c.id))).join("")}</div></div>
</section>
<section class="section section-alt">
  <div class="container"><div class="cta-band reveal"><div><span class="eyebrow">Missing a genre?</span><h2>Tell us what you want to play.</h2><p>Categories are managed from the admin studio. If a genre deserves a shelf here, send a note and it can be added in a minute.</p></div><a class="btn btn-light btn-lg" href="${url("contact/")}">${icon("mail")} Suggest a category</a></div></div>
</section>
</main>
${footer()}`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Game categories",
    description: lead,
    url: canonical("categories/"),
    isPartOf: { "@type": "WebSite", name: settings.siteName, url: canonical("") },
    mainEntity: { "@type": "ItemList", itemListElement: categories.map((c, i) => ({ "@type": "ListItem", position: i + 1, url: canonical(`categories/${c.slug}/`), name: `${c.name} games` })) },
  };
  return renderPage({ title: "Game categories", description: lead, path: "categories/", body, jsonLd, active: "categories" });
}

/* --------------------------------------------------------------- detail */
function detailPage(game) {
  const cat = categoryOf(game);
  const href = downloadHref(game);
  const external = isExternalDownload(game);
  const kind = downloadKind(game);
  const related = [...games.filter((g) => g.slug !== game.slug && g.category === game.category), ...games.filter((g) => g.slug !== game.slug && g.category !== game.category)].slice(0, 3);
  const reportHref = `mailto:${settings.contactEmail}?subject=${encodeURIComponent(`Problem with ${game.title}`)}&body=${encodeURIComponent(`Hi Hazik,\n\nI found a problem with this game page: ${canonical(`games/${game.slug}/`)}\n\nWhat happened:\n`)}`;
  const body = `${header("games")}
<main id="main">
<article>
<section class="detail-hero" style="--accent:${attr(cat.color)}">
  <div class="container">
    ${breadcrumbs([{ label: "Home", href: url("") }, { label: "Games", href: url("games/") }, { label: cat.name, href: url(`categories/${cat.slug}/`) }, { label: game.title }])}
    <div class="detail-grid">
      <div class="detail-cover"><img src="${asset(game.cover)}" alt="${attr(game.title)} cover art" width="1200" height="675" fetchpriority="high" decoding="async"></div>
      <div class="detail-info">
        <div class="detail-badges"><span class="badge badge-cat" style="color:${attr(cat.color)}">${esc(cat.name)}</span>${game.featured ? '<span class="badge">Featured</span>' : ""}${game.popular ? '<span class="badge">Popular</span>' : ""}<span class="badge">${esc(game.platform)}</span></div>
        <h1>${esc(game.title)}</h1>
        <p class="detail-lead">${esc(game.shortDescription)}</p>
        <div class="meta-grid">
          <div class="meta-box"><span>Version</span><strong>${esc(game.version)}</strong></div>
          <div class="meta-box"><span>File size</span><strong>${esc(game.fileSize)}</strong></div>
          <div class="meta-box"><span>Platform</span><strong>${esc(game.platform)}</strong></div>
          <div class="meta-box"><span>Updated</span><strong>${esc(formatDate(game.updatedAt))}</strong></div>
        </div>
        <div class="download-panel" data-download-panel data-game-title="${attr(game.title)}">
          <a class="btn btn-primary btn-lg btn-block download-btn" href="${attr(href)}" data-download data-download-type="${external ? "external" : "file"}" data-download-url="${attr(href)}" data-file-name="${attr(game.fileName || `${game.slug}.zip`)}"${external ? ' target="_blank" rel="noopener nofollow"' : ""}>${icon(external ? "external" : "download")} Download Game</a>
          <div class="download-progress" data-download-progress hidden><span data-download-bar></span></div>
          <div class="download-meta"><strong>${esc(game.fileName || kind)}</strong><span>${esc(game.fileSize)} · ${esc(kind)}</span></div>
          <p class="download-status" data-download-status role="status" aria-live="polite">Ready to download.</p>
          <p class="download-note">${esc(settings.downloadNote)}</p>
        </div>
      </div>
    </div>
  </div>
</section>
<section class="section section-tight">
  <div class="container detail-layout">
    <div class="prose">
      <span class="eyebrow">About this game</span>
      <h2>What is ${esc(game.title)}?</h2>
      ${paragraphs(game.description)}
      <h3>Tags</h3>
      <div class="tag-list">${(game.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join("")}</div>
      <h3>Before you download</h3>
      <ul>
        <li>Check that the version and file size above match what you expect.</li>
        <li>Only install files from creators you trust. Android may ask you to allow installs from this source.</li>
        <li>This page was last updated on ${esc(formatDate(game.updatedAt))}; the game page is the official source for this listing.</li>
      </ul>
    </div>
    <aside class="side-stack" aria-label="Game details">
      <div class="side-card">
        <h3>Game file</h3>
        <ul class="side-list">
          <li><span>Version</span><strong>${esc(game.version)}</strong></li>
          <li><span>File size</span><strong>${esc(game.fileSize)}</strong></li>
          <li><span>File type</span><strong>${esc(kind)}</strong></li>
          <li><span>Platform</span><strong>${esc(game.platform)}</strong></li>
          <li><span>Category</span><strong><a href="${url(`categories/${cat.slug}/`)}">${esc(cat.name)}</a></strong></li>
          <li><span>Published</span><strong>${esc(formatDate(game.publishedAt || game.createdAt))}</strong></li>
        </ul>
        <a class="btn btn-ghost btn-block" href="${attr(href)}" data-download data-download-type="${external ? "external" : "file"}" data-download-url="${attr(href)}" data-file-name="${attr(game.fileName || `${game.slug}.zip`)}"${external ? ' target="_blank" rel="noopener nofollow"' : ""}>${icon(external ? "external" : "download")} Download again</a>
        <a class="report-link" href="${attr(reportHref)}">${icon("alert")} Report a broken link or copyright issue</a>
      </div>
      <div class="side-card">
        <h3>How to play</h3>
        <p>${esc(howToPlay(game))}</p>
        <p class="muted" style="font-size:.8rem;margin:0">Created and published by ${esc(settings.creator)}.</p>
      </div>
    </aside>
  </div>
</section>
</article>
${related.length ? `<section class="section section-alt">
  <div class="container">
    <div class="section-head reveal"><div><span class="eyebrow">Next up</span><h2>More games like this</h2></div><a class="text-link" href="${url("games/")}">View all games ${icon("arrow-right")}</a></div>
    ${gameGrid(related)}
  </div>
</section>` : ""}
</main>
${footer()}`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "VideoGame",
        "@id": `${canonical(`games/${game.slug}/`)}#game`,
        name: game.title,
        description: game.shortDescription,
        image: absUrl(game.cover),
        url: canonical(`games/${game.slug}/`),
        genre: cat.name,
        gamePlatform: game.platform,
        softwareVersion: game.version,
        fileSize: game.fileSize,
        datePublished: game.publishedAt || game.createdAt,
        dateModified: game.updatedAt,
        keywords: (game.tags || []).join(", "),
        publisher: { "@type": "Organization", name: settings.siteName, url: canonical("") },
        author: { "@type": "Person", name: settings.creator },
        offers: { "@type": "Offer", price: "0", priceCurrency: "INR", availability: "https://schema.org/InStock", url: canonical(`games/${game.slug}/`) },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: canonical("") },
          { "@type": "ListItem", position: 2, name: "Games", item: canonical("games/") },
          { "@type": "ListItem", position: 3, name: cat.name, item: canonical(`categories/${cat.slug}/`) },
          { "@type": "ListItem", position: 4, name: game.title, item: canonical(`games/${game.slug}/`) },
        ],
      },
    ],
  };
  return renderPage({ title: `${game.title} — Free Download`, description: game.shortDescription, path: `games/${game.slug}/`, body, jsonLd, active: "games", ogImage: game.cover, ogType: "article" });
}

/* -------------------------------------------------------------- contact */
function contactPage() {
  const faqs = [
    ["Are the games on Hazik Games Hub free?", "Yes. Every game currently listed is free to download. There is no account, subscription or payment step on the site."],
    ["Are the download files safe?", "The starter games are original HTML5 builds packaged as plain ZIP files, and their source is part of this project. External links open on the publisher's own site, so check the publisher before installing anything."],
    ["How do I install a downloaded game?", "For a ZIP, extract it and open index.html in a modern browser. For an APK, open the file on Android and allow installs from this source if prompted. External links follow the publisher's own instructions."],
    ["I made a game. Can you list it?", "Send the game name, platform, version, file size, a short description and a download link. Only submit games you own or have written permission to distribute."],
    ["How do I report a copyright problem or a broken link?", "Email the site owner with the game page URL and a short description of the issue. Copyright requests are reviewed first, and a listing can be unpublished from the admin studio immediately."],
  ];
  const faqHtml = faqs.map(([q, a], i) => `<details${i === 0 ? " open" : ""}><summary>${esc(q)}</summary><div class="faq-body">${esc(a)}</div></details>`).join("");
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "ContactPage", name: "Contact Hazik Games Hub", url: canonical("contact/"), description: "Contact Hazik Altaf about game submissions, broken links or copyright concerns.", isPartOf: { "@type": "WebSite", name: settings.siteName, url: canonical("") } },
      { "@type": "FAQPage", mainEntity: faqs.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
    ],
  };
  const body = `${header("contact")}
<main id="main">
<section class="page-hero">
  <div class="container">
    ${breadcrumbs([{ label: "Home", href: url("") }, { label: "Contact" }])}
    <span class="eyebrow">Say hello</span><h1>Let's talk games.</h1>
    <p class="lead">Submit your own game, report a broken download, ask a question or send a copyright request. Messages go straight to Hazik Altaf's inbox.</p>
  </div>
</section>
<section class="section section-tight">
  <div class="container contact-grid">
    <div class="contact-info">
      <div class="info-card"><span class="info-icon">${icon("mail")}</span><div><h3>Email directly</h3><p><a href="mailto:${attr(settings.contactEmail)}">${esc(settings.contactEmail)}</a><br>The fastest route for submissions and takedown requests.</p></div></div>
      <div class="info-card"><span class="info-icon">${icon("gamepad")}</span><div><h3>Submit a game</h3><p>Include the title, platform, version, file size, a short description and a download link you are allowed to share.</p></div></div>
      <div class="info-card"><span class="info-icon">${icon("shield")}</span><div><h3>Copyright or broken link</h3><p>Send the game page URL and what is wrong. Rights holders can ask for a listing to be removed at any time.</p></div></div>
      <div class="info-card"><span class="info-icon">${icon("users")}</span><div><h3>Who runs this?</h3><p>Hazik Games Hub is designed, built and maintained by ${esc(settings.creator)}. Read more on the <a href="${url("about/")}">About page</a>.</p></div></div>
    </div>
    <form class="contact-form" id="contact-form" data-contact-form data-contact-email="${attr(settings.contactEmail)}" novalidate>
      <h2>Send a message</h2>
      <p>This form opens your email app with everything filled in. Nothing is stored on the website.</p>
      <div class="form-grid">
        <div class="field"><label for="c-name">Your name</label><input id="c-name" name="name" type="text" autocomplete="name" placeholder="Hazik" required></div>
        <div class="field"><label for="c-email">Your email</label><input id="c-email" name="email" type="email" autocomplete="email" placeholder="you@example.com" required></div>
      </div>
      <div class="field"><label for="c-topic">What is it about?</label><select id="c-topic" name="topic"><option value="Game submission">Game submission</option><option value="Broken link or bug">Broken link or bug</option><option value="Copyright concern">Copyright concern</option><option value="Partnership or feedback">Partnership or feedback</option><option value="Something else">Something else</option></select></div>
      <div class="field"><label for="c-message">Message</label><textarea id="c-message" name="message" placeholder="Tell me the game name, what you need and any useful links…" required></textarea></div>
      <button class="btn btn-primary btn-lg btn-block" type="submit">${icon("send")} Open email draft</button>
      <p class="form-status" data-form-status role="status" aria-live="polite"></p>
      <p class="form-note">Prefer to write directly? Email <a href="mailto:${attr(settings.contactEmail)}" style="color:var(--cyan)">${esc(settings.contactEmail)}</a>.</p>
    </form>
  </div>
</section>
<section class="section section-alt">
  <div class="container">
    <div class="section-head center"><div><span class="eyebrow">Quick answers</span><h2>Frequently asked questions</h2></div></div>
    <div class="faq-list">${faqHtml}</div>
  </div>
</section>
</main>
${footer()}`;
  return renderPage({ title: "Contact", description: "Contact Hazik Altaf at Hazik Games Hub to submit a game, report a broken download or send a copyright request.", path: "contact/", body, jsonLd, active: "contact" });
}

/* ---------------------------------------------------------------- about */
function aboutPage() {
  const body = `${header("about")}
<main id="main">
<section class="page-hero">
  <div class="container">
    ${breadcrumbs([{ label: "Home", href: url("") }, { label: "About" }])}
    <span class="eyebrow">About the hub</span><h1>Small library. Big care.</h1>
    <p class="lead">Hazik Games Hub is a creator-run download library built around one promise: you should know exactly what you are downloading before you tap the button.</p>
  </div>
</section>
<section class="section section-tight">
  <div class="container about-grid">
    <div class="about-copy">
      <span class="eyebrow">The idea</span>
      <h2>${esc(settings.aboutTitle)}</h2>
      ${paragraphs(settings.aboutText)}
      <a class="btn btn-primary" href="${url("games/")}">${icon("gamepad")} Browse the library</a>
    </div>
    <div class="about-visual">
      <img src="${url("assets/img/og-image.jpg")}" alt="Hazik Games Hub — free game downloads" width="1200" height="630" loading="lazy" decoding="async">
      <div class="quote">“No fake countdowns, no five-step redirect chains and no account wall.”<span>— Hazik Altaf, creator</span></div>
    </div>
  </div>
</section>
<section class="section section-alt">
  <div class="container">
    <div class="section-head center"><div><span class="eyebrow">What we stand for</span><h2>Three simple rules</h2></div></div>
    <div class="value-grid">
      <div class="value-card"><span class="feature-icon">${icon("shield")}</span><h3>Permission first</h3><p>Every game is an original build, public domain, open source, or listed with the rights holder's permission. If that is ever in doubt, it does not go live.</p></div>
      <div class="value-card"><span class="feature-icon">${icon("info")}</span><h3>Details up front</h3><p>Version, file size, platform and file type sit next to the download button. No hidden redirects and no mystery files.</p></div>
      <div class="value-card"><span class="feature-icon">${icon("heart")}</span><h3>Easy to leave</h3><p>If you own a game and want it removed, one email is enough. The admin studio can unpublish a listing in seconds.</p></div>
    </div>
  </div>
</section>
<section class="section">
  <div class="container">
    <div class="section-head center"><div><span class="eyebrow">For game makers</span><h2>Your game, one clean page</h2><p>Each listing gets a dedicated details page with a cover image, description, version, file size, platform, download button and structured data for search engines.</p></div></div>
    <div class="steps-grid">
      <div class="step-card"><span class="step-num">1</span><h3>Send the details</h3><p>Name, short description, full description, category, version, file size, platform and cover art.</p></div>
      <div class="step-card"><span class="step-num">2</span><h3>Add the download</h3><p>Upload an APK or ZIP, or point to a trusted external download page. The admin studio handles the rest.</p></div>
      <div class="step-card"><span class="step-num">3</span><h3>Go live</h3><p>Publish the game and it appears on the homepage, category pages, search and the sitemap automatically.</p></div>
    </div>
  </div>
</section>
${ctaBand()}
</main>
${footer()}`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "AboutPage",
    name: "About Hazik Games Hub",
    url: canonical("about/"),
    description: "The story, rules and creator behind Hazik Games Hub.",
    isPartOf: { "@type": "WebSite", name: settings.siteName, url: canonical("") },
    about: { "@type": "Organization", name: settings.siteName, founder: { "@type": "Person", name: settings.creator } },
  };
  return renderPage({ title: "About", description: "Learn how Hazik Games Hub works, the rules behind every listing and the creator behind the site, Hazik Altaf.", path: "about/", body, jsonLd, active: "about" });
}

/* ------------------------------------------------------------------ 404 */
function notFoundPage() {
  const body = `${header("")}
<main id="main">
<section class="error-page">
  <div class="error-code" aria-hidden="true">404</div>
  <h1>This level is missing.</h1>
  <p>The page may have moved, the game may have been unpublished, or the link has a typo. Try the library or search for a title instead.</p>
  <div class="error-actions"><a class="btn btn-primary btn-lg" href="${url("games/")}">${icon("gamepad")} Browse all games</a><a class="btn btn-ghost btn-lg" href="${url("")}">Back to home</a></div>
</section>
</main>
${footer()}`;
  return renderPage({ title: "Page not found", description: "The page you were looking for could not be found on Hazik Games Hub.", path: "404.html", body, noindex: true });
}

/* ---------------------------------------------------------------- admin */
function adminPage() {
  const body = `${sprite()}<div id="admin-root"><div class="admin-boot"><img src="${url("assets/img/logo.svg")}" width="54" height="54" alt=""><p>Loading admin studio…</p></div></div>
<noscript><div class="admin-boot"><p>The admin studio needs JavaScript. Enable it in your browser and reload this page.</p></div></noscript>`;
  const extraMeta = `<meta name="hg-owner" content="${attr(OWNER)}">
<meta name="hg-repo" content="${attr(REPO)}">
<meta name="hg-branch" content="${attr(BRANCH)}">
<meta name="hg-api-base" content="${attr(ADMIN_API_BASE)}">
<meta name="hg-site-url" content="${attr(SITE_URL)}">
<meta name="hg-base" content="${attr(BASE_PATH)}">
<meta name="hg-build" content="${attr(BUILD_ID)}">`;
  return renderPage({ title: "Admin studio", description: "Private admin studio for Hazik Games Hub.", path: "admin/", body, noindex: true, bodyClass: "admin-body", admin: true, rawTitle: true, extraMeta });
}

/* --------------------------------------------------------------- output */
function write(rel, content) {
  const file = path.join(DIST, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
function copyPublic() {
  fs.cpSync(PUBLIC_DIR, DIST, { recursive: true });
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
copyPublic();

write("index.html", homePage());
write("games/index.html", listingPage());
write("search/index.html", listingPage({ searchMode: true }));
write("categories/index.html", categoriesPage());
for (const cat of categories) write(`categories/${cat.slug}/index.html`, categoryPage(cat));
for (const game of allGames) {
  if (game.published) write(`games/${game.slug}/index.html`, detailPage(game));
}
write("contact/index.html", contactPage());
write("about/index.html", aboutPage());
write("admin/index.html", adminPage());
write("404.html", notFoundPage());
write(".nojekyll", "");

write("data/games.json", JSON.stringify(games.map((g) => ({
  slug: g.slug, title: g.title, shortDescription: g.shortDescription, category: g.category,
  version: g.version, fileSize: g.fileSize, platform: g.platform, tags: g.tags,
  cover: asset(g.cover), downloadUrl: downloadHref(g), downloadType: g.downloadType,
  publishedAt: g.publishedAt || g.createdAt, featured: g.featured, popular: g.popular,
})), null, 2));
write("data/site.json", JSON.stringify({ settings, categories, banners: banners.filter((b) => b.active !== false) }, null, 2));

const sitemapEntries = [
  { loc: canonical(""), lastmod: isoDate(new Date()), priority: "1.0", changefreq: "daily" },
  { loc: canonical("games/"), lastmod: isoDate(games[0]?.updatedAt || new Date()), priority: "0.9", changefreq: "daily" },
  { loc: canonical("categories/"), lastmod: isoDate(new Date()), priority: "0.8", changefreq: "weekly" },
  { loc: canonical("about/"), lastmod: isoDate(new Date()), priority: "0.5", changefreq: "monthly" },
  { loc: canonical("contact/"), lastmod: isoDate(new Date()), priority: "0.5", changefreq: "monthly" },
  ...categories.filter((c) => publishedCount(c.id) > 0).map((c) => ({ loc: canonical(`categories/${c.slug}/`), lastmod: isoDate(new Date()), priority: "0.7", changefreq: "weekly" })),
  ...games.map((g) => ({ loc: canonical(`games/${g.slug}/`), lastmod: isoDate(g.updatedAt), priority: "0.8", changefreq: "weekly" })),
];
write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapEntries.map((e) => `  <url><loc>${esc(e.loc)}</loc><lastmod>${e.lastmod}</lastmod><changefreq>${e.changefreq}</changefreq><priority>${e.priority}</priority></url>`).join("\n")}\n</urlset>\n`);

write("robots.txt", `User-agent: *\nAllow: /\nDisallow: ${url("admin/")}\nDisallow: ${url("search/")}\n\nSitemap: ${canonical("sitemap.xml")}\n`);
write("site.webmanifest", JSON.stringify({
  name: settings.siteName,
  short_name: "Hazik Games",
  description: settings.tagline,
  start_url: url(""),
  scope: url(""),
  display: "standalone",
  background_color: "#ffffff",
  theme_color: "#ffffff",
  icons: [
    { src: url("assets/img/icon-192.png"), sizes: "192x192", type: "image/png" },
    { src: url("assets/img/icon-512.png"), sizes: "512x512", type: "image/png" },
  ],
}, null, 2));
if (process.env.CUSTOM_DOMAIN) write("CNAME", process.env.CUSTOM_DOMAIN.trim() + "\n");

console.log(`Built ${games.length} published games, ${categories.length} categories → ${path.relative(ROOT, DIST)}`);
console.log(`Site URL: ${canonical("")}`);
console.log(`Build: ${BUILD_ID}`);
