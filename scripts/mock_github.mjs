#!/usr/bin/env node
/* Local mock of the small slice of the GitHub REST API the admin studio uses.
 * Used only by scripts/test_admin.mjs; never part of the deployed site. */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.MOCK_PORT || 8787);
const ORIGIN = process.env.MOCK_ORIGIN || "http://127.0.0.1:4173";
const REPO = "/repos/hazikganie1986-ai/hazik-games-hub";
const sha = (s) => crypto.createHash("sha1").update(s).digest("hex");
const files = new Map();
for (const p of ["content/site.json", "content/games.json"]) files.set(p, fs.readFileSync(path.join(ROOT, p)));
const blobs = new Map();
let head = sha("initial");
let treeSha = sha("tree-" + head);
const trees = new Map();
let release = null;
const assets = new Map();
let runSeq = 0;
const runs = [];
function initialRun() {
  runSeq += 1;
  runs.unshift({ id: runSeq, name: "Deploy Hazik Games Hub", run_number: runSeq, status: "completed", conclusion: "success", created_at: new Date(Date.now() - 600000).toISOString(), updated_at: new Date(Date.now() - 540000).toISOString(), html_url: `https://github.com/hazikganie1986-ai/hazik-games-hub/actions/runs/${runSeq}`, head_sha: head });
}
initialRun();

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
function addRun() {
  runSeq += 1;
  runs.unshift({ id: runSeq, name: "Deploy Hazik Games Hub", run_number: runSeq, status: "completed", conclusion: "success", created_at: new Date().toISOString(), updated_at: new Date().toISOString(), html_url: `https://github.com/hazikganie1986-ai/hazik-games-hub/actions/runs/${runSeq}`, head_sha: head });
}

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", ORIGIN);
  res.setHeader("Access-Control-Allow-Headers", "authorization, content-type, accept, x-github-api-version");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
  res.setHeader("Access-Control-Expose-Headers", "content-length");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = u.pathname;
  try {
    if (p === "/__state") return json(res, 200, { head, files: Object.fromEntries([...files].map(([k, v]) => [k, v.toString("utf8")])), assets: [...assets.values()].map((a) => ({ name: a.name, url: a.url, size: a.size })), runs: runs.length });
    if (p === "/user" && req.method === "GET") return json(res, 200, { login: "hazikganie1986-ai", name: "Hazik Altaf" });
    if (p === REPO && req.method === "GET") return json(res, 200, { full_name: "hazikganie1986-ai/hazik-games-hub", default_branch: "main", permissions: { admin: true, push: true, pull: true } });
    if (p.startsWith(`${REPO}/contents/`) && req.method === "GET") {
      const file = decodeURIComponent(p.slice(`${REPO}/contents/`.length));
      if (!files.has(file)) return json(res, 404, { message: "Not Found" });
      const buf = files.get(file);
      res.writeHead(200, { "Content-Type": "application/vnd.github.raw", "Content-Length": buf.length });
      return res.end(buf);
    }
    if (p === `${REPO}/git/ref/heads/main` && req.method === "GET") return json(res, 200, { ref: "refs/heads/main", object: { sha: head, type: "commit" } });
    if (p.startsWith(`${REPO}/git/commits/`) && req.method === "GET") return json(res, 200, { sha: head, tree: { sha: treeSha }, parents: [] });
    if (p === `${REPO}/git/blobs` && req.method === "POST") {
      const body = JSON.parse((await readBody(req)).toString("utf8"));
      const buf = Buffer.from(body.content, body.encoding === "base64" ? "base64" : "utf8");
      const id = sha(buf);
      blobs.set(id, buf);
      return json(res, 201, { sha: id });
    }
    if (p === `${REPO}/git/trees` && req.method === "POST") {
      const body = JSON.parse((await readBody(req)).toString("utf8"));
      const newTree = sha(JSON.stringify(body.tree) + Date.now());
      trees.set(newTree, body.tree);
      return json(res, 201, { sha: newTree });
    }
    if (p === `${REPO}/git/commits` && req.method === "POST") {
      const body = JSON.parse((await readBody(req)).toString("utf8"));
      const items = trees.get(body.tree) || [];
      for (const item of items) {
        if (item.sha === null) files.delete(item.path);
        else if (blobs.has(item.sha)) files.set(item.path, blobs.get(item.sha));
      }
      const newHead = sha(JSON.stringify({ message: body.message, tree: body.tree, parents: body.parents, t: Date.now() }));
      head = newHead; treeSha = body.tree; addRun();
      return json(res, 201, { sha: newHead, tree: { sha: body.tree }, message: body.message, html_url: `https://github.com/hazikganie1986-ai/hazik-games-hub/commit/${newHead}` });
    }
    if (p === `${REPO}/git/refs/heads/main` && req.method === "PATCH") {
      const body = JSON.parse((await readBody(req)).toString("utf8"));
      if (body.sha !== head) return json(res, 422, { message: "Reference update failed" });
      return json(res, 200, { ref: "refs/heads/main", object: { sha: head } });
    }
    if (p === `${REPO}/releases/tags/game-files` && req.method === "GET") {
      if (!release) return json(res, 404, { message: "Not Found" });
      return json(res, 200, release);
    }
    if (p === `${REPO}/releases` && req.method === "GET") return json(res, 200, release ? [release] : []);
    if (p === `${REPO}/releases` && req.method === "POST") {
      const body = JSON.parse((await readBody(req)).toString("utf8"));
      release = { id: 501, tag_name: body.tag_name, name: body.name, upload_url: `http://127.0.0.1:8787${REPO}/releases/501/assets{?name,label}"` };
      return json(res, 201, release);
    }
    if (p === `${REPO}/releases/501/assets` && req.method === "POST") {
      const name = u.searchParams.get("name") || "asset.bin";
      const buf = await readBody(req);
      const id = 900 + assets.size + 1;
      const url = `http://127.0.0.1:${PORT}/download/${encodeURIComponent(name)}`;
      const asset = { id, name, size: buf.length, browser_download_url: url, url: `http://127.0.0.1:${PORT}${REPO}/releases/assets/${id}` };
      assets.set(id, { ...asset, buf });
      return json(res, 201, asset);
    }
    if (p.startsWith("/download/") && req.method === "GET") {
      const name = decodeURIComponent(p.slice("/download/".length));
      const found = [...assets.values()].find((a) => a.name === name);
      if (!found) return json(res, 404, { message: "Not Found" });
      res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": found.buf.length });
      return res.end(found.buf);
    }
    if (p === `${REPO}/actions/runs` && req.method === "GET") return json(res, 200, { total_count: runs.length, workflow_runs: runs });
    return json(res, 404, { message: `Mock route not found: ${req.method} ${p}` });
  } catch (err) {
    console.error(err);
    return json(res, 500, { message: err.message });
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`Mock GitHub API on http://127.0.0.1:${PORT}`));
