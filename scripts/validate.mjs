import fs from "node:fs";
import path from "node:path";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PLATFORMS = ["Web", "Android", "Windows", "Cross-platform"];
const ICONS = ["flame", "zap", "brain", "mountain", "star", "car", "gamepad", "heart", "sparkles"];

function isText(value, max = 5000) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}
function isHttpUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}
function isSafeRelative(value) {
  return typeof value === "string" && value.length > 0 && !value.startsWith("/") && !value.startsWith("\\") && !value.includes("..") && !/^[a-z]+:/i.test(value);
}
function fileExists(publicDir, rel) {
  if (!isSafeRelative(rel)) return false;
  return fs.existsSync(path.join(publicDir, rel));
}

export function validateContent(site, games, publicDir) {
  const errors = [];
  const err = (msg) => errors.push(msg);
  if (!site || typeof site !== "object") return ["site.json is not an object"];
  if (!Array.isArray(games)) return ["games.json is not an array"];
  const s = site.settings || {};
  for (const key of ["siteName", "tagline", "creator", "contactEmail", "heroEyebrow", "heroTitle", "heroText", "seoTitle", "seoDescription", "footerText", "aboutTitle", "aboutText"]) {
    if (!isText(s[key], key === "aboutText" || key === "footerText" ? 5000 : 400)) err(`settings.${key} is missing or too long`);
  }
  if (s.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.contactEmail)) err("settings.contactEmail is not a valid email");
  if (s.gscVerification && !/^[A-Za-z0-9_-]{10,120}$/.test(s.gscVerification)) err("settings.gscVerification contains unexpected characters");

  const categories = Array.isArray(site.categories) ? site.categories : [];
  if (!categories.length) err("At least one category is required");
  const catIds = new Set();
  const catSlugs = new Set();
  for (const c of categories) {
    if (!c || !isText(c.name, 40)) err("A category is missing a name");
    if (!c || !SLUG.test(c.slug || "")) err(`Category slug is invalid: ${c?.slug || "(empty)"}`);
    if (catSlugs.has(c.slug)) err(`Duplicate category slug: ${c.slug}`);
    if (catIds.has(c.id)) err(`Duplicate category id: ${c.id}`);
    catSlugs.add(c.slug);
    catIds.add(c.id);
    if (!ICONS.includes(c.icon)) err(`Category "${c.name}" uses an unknown icon`);
    if (!/^#[0-9a-fA-F]{6}$/.test(c.color || "")) err(`Category "${c.name}" needs a hex colour`);
    if (!isText(c.description, 400)) err(`Category "${c.name}" needs a short description`);
  }

  const banners = Array.isArray(site.banners) ? site.banners : [];
  if (banners.length > 6) err("No more than 6 banners are allowed");
  const bannerIds = new Set();
  const gameSlugs = new Set();
  for (const g of games) {
    if (!g || !SLUG.test(g.slug || "")) err(`Game slug is invalid: ${g?.slug || "(empty)"}`);
    if (g && gameSlugs.has(g.slug)) err(`Duplicate game slug: ${g.slug}`);
    if (g) gameSlugs.add(g.slug);
  }
  for (const b of banners) {
    if (!b || !isText(b.title, 120)) err("A banner is missing a title");
    if (!b || !isText(b.text, 500)) err(`Banner "${b?.title || "(untitled)"}" needs text`);
    if (b?.id && bannerIds.has(b.id)) err(`Duplicate banner id: ${b.id}`);
    if (b?.id) bannerIds.add(b.id);
    if (b?.gameSlug && !gameSlugs.has(b.gameSlug)) err(`Banner "${b.title}" links to an unknown game`);
    if (b?.image && !isHttpUrl(b.image) && !fileExists(publicDir, b.image)) err(`Banner image not found: ${b.image}`);
  }

  const ids = new Set();
  for (const g of games) {
    const label = g?.title || g?.slug || "(untitled game)";
    if (!g || typeof g !== "object") { err("A game entry is not an object"); continue; }
    if (!isText(g.id, 80)) err(`${label}: id is missing`);
    if (ids.has(g.id)) err(`${label}: duplicate id`);
    ids.add(g.id);
    if (!isText(g.title, 80)) err(`${label}: title is missing or too long`);
    if (!isText(g.shortDescription, 220)) err(`${label}: short description is missing or longer than 220 characters`);
    if (!isText(g.description, 8000)) err(`${label}: full description is missing or longer than 8000 characters`);
    if (!catIds.has(g.category)) err(`${label}: category does not exist`);
    if (!isText(g.version, 30)) err(`${label}: version is missing`);
    if (!isText(g.fileSize, 30)) err(`${label}: file size is missing`);
    if (!Number.isFinite(g.fileSizeBytes) || g.fileSizeBytes < 0) err(`${label}: fileSizeBytes must be a number`);
    if (!PLATFORMS.includes(g.platform)) err(`${label}: platform must be one of ${PLATFORMS.join(", ")}`);
    if (!Array.isArray(g.tags) || g.tags.some((t) => typeof t !== "string" || t.length > 30)) err(`${label}: tags are invalid`);
    if (!g.cover) err(`${label}: cover image is missing`);
    else if (!isHttpUrl(g.cover) && !fileExists(publicDir, g.cover)) err(`${label}: cover image not found at ${g.cover}`);
    if (!g.downloadUrl) err(`${label}: download URL is missing`);
    else if (isHttpUrl(g.downloadUrl)) {
      if (!/^https:\/\//i.test(g.downloadUrl) && !/^http:\/\/localhost/i.test(g.downloadUrl)) err(`${label}: external downloads must use HTTPS`);
    } else if (!isSafeRelative(g.downloadUrl)) err(`${label}: download path is unsafe`);
    else if (!fileExists(publicDir, g.downloadUrl)) err(`${label}: download file not found at ${g.downloadUrl}`);
    if (g.downloadUrl && /\.(apk|zip)$/i.test(g.downloadUrl) === false && !isHttpUrl(g.downloadUrl)) err(`${label}: uploaded downloads must be .apk or .zip`);
    for (const key of ["published", "featured", "popular"]) if (typeof g[key] !== "boolean") err(`${label}: ${key} must be true or false`);
    for (const key of ["createdAt", "updatedAt"]) if (Number.isNaN(Date.parse(g[key]))) err(`${label}: ${key} is not a valid date`);
    if (g.publishedAt && Number.isNaN(Date.parse(g.publishedAt))) err(`${label}: publishedAt is not a valid date`);
  }
  return errors;
}

export { SLUG, PLATFORMS, ICONS, isHttpUrl, isSafeRelative };
