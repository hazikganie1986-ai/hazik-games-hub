/* Hazik Games Hub — admin studio.
 * A static, GitHub-backed CMS: the browser talks to the GitHub REST API with a
 * fine-grained token that the owner pastes once per browser session. No secret
 * is bundled into this file and the token is never committed to the repository.
 */
(() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const meta = (name) => $(`meta[name="${name}"]`)?.content || "";
  const CFG = {
    owner: meta("hg-owner"),
    repo: meta("hg-repo"),
    branch: meta("hg-branch") || "main",
    apiBase: (meta("hg-api-base") || "https://api.github.com").replace(/\/+$/, ""),
    siteUrl: (meta("hg-site-url") || "").replace(/\/+$/, ""),
    base: meta("hg-base").replace(/\/+$/, ""),
    build: meta("hg-build"),
  };
  const UPLOAD_BASE = CFG.apiBase === "https://api.github.com" ? "https://uploads.github.com" : CFG.apiBase;
  const REPO_PATH = `/repos/${CFG.owner}/${CFG.repo}`;
  const TOKEN_KEY = "hg_admin_token";
  const root = $("#admin-root");
  if (!root) return;

  let token = sessionStorage.getItem(TOKEN_KEY) || "";
  const state = {
    user: null, repo: null, site: null, games: null,
    tab: "overview", dirty: false, modal: null, editor: null, bannerEditor: null, catEditor: null,
    loginError: "", contentError: "", lastCommit: null, runs: [], runsError: "", runTimer: null,
    gamesQuery: "", gamesStatus: "all", releaseId: null, busy: false,
  };

  class ApiError extends Error {
    constructor(message, status = 0) { super(message); this.name = "ApiError"; this.status = status; }
  }
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ic = (name, cls = "icon") => `<svg class="${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`;
  const slugify = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  const safeName = (s) => String(s || "file").replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-").slice(0, 100);
  const fmtBytes = (n) => {
    if (!Number.isFinite(n) || n <= 0) return "0 B";
    const u = ["B", "KB", "MB", "GB"]; const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : i === 1 ? 1 : 2)} ${u[i]}`;
  };
  const fmtDate = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
  const asset = (p) => (!p ? "" : /^https?:\/\//i.test(p) ? p : `${CFG.base}/${String(p).replace(/^\/+/, "")}`);
  const liveUrl = (p = "") => `${CFG.siteUrl}/${String(p).replace(/^\/+/, "")}`;
  const clone = (obj) => JSON.parse(JSON.stringify(obj));
  const uid = (prefix) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  function getPath(obj, path) { return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj); }
  function setPath(obj, path, value) { const parts = path.split("."); let cur = obj; for (let i = 0; i < parts.length - 1; i++) { const k = parts[i]; if (cur[k] == null) cur[k] = /^\d+$/.test(parts[i + 1]) ? [] : {}; cur = cur[k]; } cur[parts[parts.length - 1]] = value; }

  /* --------------------------------------------------------------- GitHub */
  async function api(path, opts = {}) {
    const res = await fetch(CFG.apiBase + path, {
      method: opts.method || "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
        ...(opts.headers || {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: "no-store",
    });
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = text; } }
    if (!res.ok) throw new ApiError(data?.message || `GitHub request failed (HTTP ${res.status})`, res.status);
    return data;
  }
  async function fetchContent(path) {
    const res = await fetch(`${CFG.apiBase}${REPO_PATH}/contents/${path}?ref=${encodeURIComponent(CFG.branch)}&t=${Date.now()}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw+json", "X-GitHub-Api-Version": "2022-11-28" },
      cache: "no-store",
    });
    const text = await res.text();
    if (!res.ok) { let msg = text; try { msg = JSON.parse(text).message; } catch { /* raw */ } throw new ApiError(msg || `Could not read ${path} (HTTP ${res.status})`, res.status); }
    return text;
  }
  async function loadContent() {
    const [siteText, gamesText] = await Promise.all([fetchContent("content/site.json"), fetchContent("content/games.json")]);
    const site = JSON.parse(siteText);
    const games = JSON.parse(gamesText);
    if (!site || !Array.isArray(site.categories) || !Array.isArray(games)) throw new ApiError("The repository content files are not in the expected format.", 422);
    state.site = site;
    state.games = games;
  }
  async function doLogin(candidate) {
    token = String(candidate || "").trim();
    if (!token) throw new ApiError("Paste your GitHub fine-grained token to continue.", 401);
    const user = await api("/user");
    let repo;
    try { repo = await api(REPO_PATH); } catch (err) {
      if (err.status === 404) throw new ApiError(`Repository not found: ${CFG.owner}/${CFG.repo}. Create the public repository and push this site first, then grant the token access to it.`, 404);
      throw err;
    }
    if (!repo.permissions?.push) throw new ApiError("This token can read the repository but cannot write to it. Give it Contents: Read and write access.", 403);
    await loadContent();
    state.user = user; state.repo = repo; state.dirty = false; state.loginError = ""; state.tab = "overview";
    sessionStorage.setItem(TOKEN_KEY, token);
    render();
    await loadRuns(true);
    setTimeout(() => loadRuns(true), 3500);
  }
  function logout() {
    if (state.dirty && !confirm("You have unsaved changes. Sign out anyway?")) return;
    token = ""; sessionStorage.removeItem(TOKEN_KEY);
    state.user = null; state.repo = null; state.site = null; state.games = null; state.dirty = false; state.modal = null; state.runs = [];
    if (state.runTimer) clearTimeout(state.runTimer);
    render();
  }
  function authFail(err) {
    if (err?.status === 401 || err?.status === 403) { token = ""; sessionStorage.removeItem(TOKEN_KEY); }
  }

  /* ------------------------------------------------------------- commits */
  function bytesToBase64(bytes) {
    let binary = ""; const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(binary);
  }
  function contentToBase64(content) { return typeof content === "string" ? bytesToBase64(new TextEncoder().encode(content)) : bytesToBase64(content); }
  async function commitChanges(changes, message) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const ref = await api(`${REPO_PATH}/git/ref/heads/${encodeURIComponent(CFG.branch)}`);
        const headSha = ref.object.sha;
        const head = await api(`${REPO_PATH}/git/commits/${headSha}`);
        const tree = [];
        for (const ch of changes) {
          if (ch.delete) { tree.push({ path: ch.path, mode: "100644", type: "blob", sha: null }); continue; }
          const blob = await api(`${REPO_PATH}/git/blobs`, { method: "POST", body: { content: contentToBase64(ch.content), encoding: "base64" } });
          tree.push({ path: ch.path, mode: "100644", type: "blob", sha: blob.sha });
        }
        const newTree = await api(`${REPO_PATH}/git/trees`, { method: "POST", body: { base_tree: head.tree.sha, tree } });
        const commit = await api(`${REPO_PATH}/git/commits`, { method: "POST", body: { message, tree: newTree.sha, parents: [headSha] } });
        await api(`${REPO_PATH}/git/refs/heads/${encodeURIComponent(CFG.branch)}`, { method: "PATCH", body: { sha: commit.sha, force: false } });
        return { sha: commit.sha, url: `https://github.com/${CFG.owner}/${CFG.repo}/commit/${commit.sha}` };
      } catch (err) {
        if (attempt === 0 && (err.status === 409 || err.status === 422)) continue;
        throw err;
      }
    }
    throw new ApiError("Could not update the branch. Reload and try again.", 409);
  }
  async function afterCommit(res, message) {
    state.lastCommit = { ...res, message, time: new Date().toISOString() };
    state.dirty = false;
    closeModal(true);
    await loadContent();
    render();
    toast("Saved to GitHub. The live site rebuilds in about 1–2 minutes.", "success");
    await loadRuns(true);
    setTimeout(() => loadRuns(true), 4500);
  }
  async function saveSite(message, extraChanges = []) {
    const changes = [...extraChanges, { path: "content/site.json", content: JSON.stringify(state.site, null, 2) + "\n" }];
    const res = await commitChanges(changes, message);
    await afterCommit(res, message);
  }

  /* ------------------------------------------------------------ workflow */
  async function loadRuns(silent = false) {
    if (!token) return;
    try {
      const data = await api(`${REPO_PATH}/actions/runs?branch=${encodeURIComponent(CFG.branch)}&per_page=8`);
      state.runs = data.workflow_runs || [];
      state.runsError = "";
    } catch (err) {
      state.runsError = err.status === 403 ? "This token cannot read Actions. Add Actions: Read to see build status." : err.message;
      state.runs = [];
    }
    if (state.runTimer) { clearTimeout(state.runTimer); state.runTimer = null; }
    const latest = state.runs[0];
    if (latest && (latest.status === "queued" || latest.status === "in_progress" || latest.status === "waiting" || latest.status === "requested")) {
      state.runTimer = setTimeout(() => loadRuns(true), 8000);
    }
    if ((state.tab === "overview" || state.tab === "publishing") && !state.dirty && !state.modal) render();
  }
  function runState() {
    if (state.runsError) return { label: "Status unavailable", tone: "neutral", run: null };
    const run = state.runs[0];
    if (!run) return { label: "Not published yet", tone: "neutral", run: null };
    if (run.status === "completed") return run.conclusion === "success" ? { label: "Live", tone: "success", run } : { label: run.conclusion === "failure" ? "Build failed" : "Run finished", tone: run.conclusion === "success" ? "success" : "danger", run };
    return { label: "Publishing…", tone: "info", run };
  }

  /* --------------------------------------------------------------- views */
  const NAV = [
    ["overview", "Overview", "grid"],
    ["games", "Games", "gamepad"],
    ["categories", "Categories", "folder"],
    ["banners", "Banners", "image"],
    ["content", "Site text", "type"],
    ["publishing", "Publishing", "rocket"],
  ];
  const TAB_META = {
    overview: ["Studio home", "Overview"],
    games: ["Your library", "Games"],
    categories: ["Organise the hub", "Categories"],
    banners: ["Homepage hero slides", "Banners"],
    content: ["Words, SEO and contact details", "Site text"],
    publishing: ["How changes reach the live site", "Publishing"],
  };

  function loginView() {
    return `<div class="login-page">
  <div class="login-card">
    <a class="login-brand" href="${liveUrl("")}" target="_blank" rel="noopener"><img src="${asset("assets/img/logo.svg")}" width="50" height="50" alt=""><span><strong>Hazik Games Hub</strong><small>Admin studio</small></span></a>
    <span class="admin-kicker">Owner access</span>
    <h1>Run your game hub.</h1>
    <p class="login-lead">Add games, upload covers and files, edit every word on the site and publish changes to the live website — without touching code.</p>
    <form class="login-form" data-login-form novalidate>
      <label for="admin-token">GitHub fine-grained access token</label>
      <div class="token-field"><input id="admin-token" name="token" type="password" placeholder="github_pat_…" autocomplete="off" spellcheck="false" aria-describedby="token-help" required><button class="abtn abtn-primary" type="submit">${ic("lock")} Sign in</button></div>
      <p class="form-error" data-login-error role="alert">${esc(state.loginError)}</p>
      <p class="login-note" id="token-help">The token is kept in this browser tab's session storage only, cleared when the tab closes, and never saved to the website repository.</p>
    </form>
    <details class="login-help"${state.loginError ? " open" : ""}>
      <summary>How to create your admin token ${ic("chevron-right")}</summary>
      <ol>
        <li>Open GitHub → <strong>Settings → Developer settings → Personal access tokens → Fine-grained tokens</strong> → <em>Generate new token</em>.</li>
        <li>Name it “Hazik Games Hub admin”. Set an expiry you are comfortable with (90 days is a sensible default).</li>
        <li>Resource owner: <strong>${esc(CFG.owner)}</strong>. Repository access: <strong>Only select repositories</strong> → <strong>${esc(CFG.repo)}</strong>.</li>
        <li>Repository permissions: <strong>Contents → Read and write</strong>; <strong>Actions → Read-only</strong> (for build status); leave the rest as “No access”. Metadata read is added automatically.</li>
        <li>Generate the token, copy it, and paste it above. You will not need to paste it again in this tab.</li>
      </ol>
      <p><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Open GitHub token settings ↗</a></p>
    </details>
    <p class="login-foot"><a href="${liveUrl("")}" target="_blank" rel="noopener">← Back to the live site</a></p>
  </div>
</div>`;
  }

  function shellView() {
    const [kicker, title] = TAB_META[state.tab] || TAB_META.overview;
    const rs = runState();
    const nav = NAV.map(([key, label, icon]) => `<button class="admin-nav-btn${state.tab === key ? " active" : ""}" type="button" data-tab="${key}"${state.tab === key ? ' aria-current="page"' : ""}>${ic(icon)}<span>${label}</span></button>`).join("");
    return `<div class="admin-shell">
  <aside class="admin-side">
    <a class="admin-brand" href="${liveUrl("")}" target="_blank" rel="noopener"><img src="${asset("assets/img/logo.svg")}" width="40" height="40" alt=""><span><strong>${esc(state.site.settings.siteName || "Hazik Games Hub")}</strong><small>Admin studio</small></span></a>
    <nav class="admin-nav" aria-label="Admin sections">${nav}</nav>
    <div class="admin-side-foot">
      <div class="admin-user"><span class="avatar">${esc((state.user.name || state.user.login || "H").slice(0, 1).toUpperCase())}</span><div><strong>@${esc(state.user.login)}</strong><small>GitHub · write access</small></div></div>
      <a class="admin-side-link" href="${liveUrl("")}" target="_blank" rel="noopener">${ic("external")} View live site</a>
      <button class="admin-side-link" type="button" data-action="logout">${ic("log-out")} Sign out</button>
    </div>
  </aside>
  <div class="admin-main">
    <header class="admin-topbar">
      <div><span class="admin-kicker">${esc(kicker)}</span><h1>${esc(title)}</h1></div>
      <div class="admin-top-actions">
        <span class="save-state${state.dirty ? " is-dirty" : ""}" data-save-state>${state.dirty ? "Unsaved changes" : "All changes saved"}</span>
        <span class="run-pill ${rs.tone}" data-run-pill>${rs.label}</span>
        <a class="abtn abtn-ghost abtn-sm" href="${liveUrl("")}" target="_blank" rel="noopener">${ic("external")} Open live site</a>
      </div>
    </header>
    <main class="admin-content" id="admin-content">${tabView()}</main>
  </div>
</div>
<div class="busy-overlay" id="busy-overlay" hidden><div class="busy-card"><span class="spinner" aria-hidden="true"></span><span data-busy-text>Working…</span></div></div>
<div id="modal-root"></div>
<div id="toast-root" aria-live="polite"></div>`;
  }

  function tabView() {
    switch (state.tab) {
      case "games": return gamesView();
      case "categories": return categoriesView();
      case "banners": return bannersView();
      case "content": return contentView();
      case "publishing": return publishingView();
      default: return overviewView();
    }
  }

  function overviewView() {
    const total = state.games.length;
    const published = state.games.filter((g) => g.published).length;
    const drafts = total - published;
    const featured = state.games.filter((g) => g.featured).length;
    const rs = runState();
    const run = rs.run;
    const recent = [...state.games].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 5);
    const runBlock = state.runsError
      ? `<p class="form-error">${esc(state.runsError)}</p>`
      : run
        ? `<div class="run-card"><div><strong>${esc(run.name || "Deploy site")}</strong><span>${esc(fmtDate(run.created_at))}${run.run_number ? ` · run #${run.run_number}` : ""}</span></div><span class="run-pill ${rs.tone}">${esc(run.status === "completed" ? (run.conclusion || "done") : run.status)}</span></div><div class="run-actions"><a class="abtn abtn-ghost abtn-sm" href="${esc(run.html_url)}" target="_blank" rel="noopener">${ic("external")} View run log</a><button class="abtn abtn-ghost abtn-sm" type="button" data-action="refresh-runs">${ic("refresh")} Refresh</button></div>`
        : `<p class="muted">No workflow run has been recorded yet. The first push that triggers “Deploy Hazik Games Hub” will appear here.</p><button class="abtn abtn-ghost abtn-sm" type="button" data-action="refresh-runs">${ic("refresh")} Refresh status</button>`;
    const commitBlock = state.lastCommit
      ? `<div class="commit-card"><span class="commit-dot" aria-hidden="true"></span><div><strong>${esc(state.lastCommit.message)}</strong><span>${esc(fmtDate(state.lastCommit.time))} · <a href="${esc(state.lastCommit.url)}" target="_blank" rel="noopener">${esc(state.lastCommit.sha.slice(0, 7))} ↗</a></span></div></div>`
      : `<p class="muted">Your next saved change will create a commit here and start a fresh deployment.</p>`;
    const rows = recent.map((g) => `<tr><td><div class="game-cell"><img src="${esc(asset(g.cover))}" alt="" width="64" height="36" loading="lazy"><div><strong>${esc(g.title)}</strong><span>${esc(g.version)} · ${esc(g.fileSize)}</span></div></div></td><td>${esc(categoryName(g.category))}</td><td>${statusBadge(g)}</td><td>${esc(fmtDate(g.updatedAt))}</td><td><button class="icon-btn" type="button" data-action="edit-game" data-slug="${esc(g.slug)}" aria-label="Edit ${esc(g.title)}">${ic("edit")}</button></td></tr>`).join("");
    return `<div class="stat-grid">
  <div class="stat-card"><span class="stat-icon">${ic("gamepad")}</span><div><strong>${total}</strong><span>Total games</span></div></div>
  <div class="stat-card"><span class="stat-icon success">${ic("check")}</span><div><strong>${published}</strong><span>Published live</span></div></div>
  <div class="stat-card"><span class="stat-icon warning">${ic("edit")}</span><div><strong>${drafts}</strong><span>Drafts</span></div></div>
  <div class="stat-card"><span class="stat-icon info">${ic("star")}</span><div><strong>${featured}</strong><span>Featured games</span></div></div>
</div>
<div class="panel-grid">
  <section class="apanel">
    <div class="apanel-head"><div><span class="admin-kicker">Live pipeline</span><h2>Publishing status</h2></div><span class="run-pill ${rs.tone}">${rs.label}</span></div>
    ${runBlock}
    <div class="divider"></div>
    ${commitBlock}
    <p class="hint">Saving a change commits to <code>${esc(CFG.owner)}/${esc(CFG.repo)}@${esc(CFG.branch)}</code>. GitHub Actions rebuilds the static site, then GitHub Pages serves it to every visitor. This usually takes 1–2 minutes.</p>
  </section>
  <section class="apanel">
    <div class="apanel-head"><div><span class="admin-kicker">Shortcuts</span><h2>Quick actions</h2></div></div>
    <div class="quick-grid">
      <button class="quick-card" type="button" data-action="new-game"><span>${ic("plus")}</span><strong>Add a game</strong><small>Cover, details and download</small></button>
      <button class="quick-card" type="button" data-tab="content"><span>${ic("type")}</span><strong>Edit site text</strong><small>Hero, about, footer and SEO</small></button>
      <button class="quick-card" type="button" data-action="new-banner"><span>${ic("image")}</span><strong>Add a banner</strong><small>Homepage hero slide</small></button>
      <button class="quick-card" type="button" data-action="new-category"><span>${ic("folder")}</span><strong>Add a category</strong><small>New shelf for games</small></button>
    </div>
    <p class="hint">Everything on the public website is edited from these tabs. No code changes are needed for day-to-day publishing.</p>
  </section>
</div>
<section class="apanel">
  <div class="apanel-head"><div><span class="admin-kicker">Recently touched</span><h2>Latest game updates</h2></div><button class="abtn abtn-ghost abtn-sm" type="button" data-tab="games">${ic("list")} All games</button></div>
  <div class="table-wrap"><table class="admin-table overview-table"><thead><tr><th>Game</th><th>Category</th><th>Status</th><th>Updated</th><th><span class="sr-only">Edit</span></th></tr></thead><tbody>${rows || `<tr><td colspan="5" class="empty-cell">No games yet. Add your first game to get started.</td></tr>`}</tbody></table></div>
</section>`;
  }

  /* --------------------------------------------------------------- games */
  function categoryName(id) { return state.site.categories.find((c) => c.id === id)?.name || "Uncategorised"; }
  function statusBadge(g) {
    if (g.published) return `<span class="pill success">Published</span>`;
    return `<span class="pill neutral">Draft</span>`;
  }
  function filteredGames() {
    const q = state.gamesQuery.trim().toLowerCase();
    return [...state.games].filter((g) => {
      const okQ = !q || `${g.title} ${g.slug} ${g.tags?.join(" ")} ${categoryName(g.category)}`.toLowerCase().includes(q);
      const okS = state.gamesStatus === "all" || (state.gamesStatus === "published" && g.published) || (state.gamesStatus === "draft" && !g.published) || (state.gamesStatus === "featured" && g.featured);
      return okQ && okS;
    }).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }
  function gameRowsHtml() {
    const list = filteredGames();
    if (!list.length) return `<tr><td colspan="6" class="empty-cell">No games match this view. Try clearing the search or add a new game.</td></tr>`;
    return list.map((g) => `<tr data-game-row data-slug="${esc(g.slug)}">
  <td><div class="game-cell"><img src="${esc(asset(g.cover))}" alt="" width="80" height="45" loading="lazy"><div><strong>${esc(g.title)}</strong><span>/${esc(g.slug)} · ${esc(g.version)}</span></div></div></td>
  <td>${esc(categoryName(g.category))}</td>
  <td>${statusBadge(g)}${g.featured ? ' <span class="pill info">Featured</span>' : ""}${g.popular ? ' <span class="pill warning">Popular</span>' : ""}</td>
  <td>${esc(g.fileSize)}<br><span class="muted small">${esc(g.platform)}</span></td>
  <td>${esc(fmtDate(g.updatedAt))}</td>
  <td><div class="row-actions">
    <button class="icon-btn" type="button" data-action="edit-game" data-slug="${esc(g.slug)}" title="Edit game" aria-label="Edit ${esc(g.title)}">${ic("edit")}</button>
    <button class="icon-btn" type="button" data-action="toggle-publish" data-slug="${esc(g.slug)}" title="${g.published ? "Unpublish" : "Publish"}" aria-label="${g.published ? "Unpublish" : "Publish"} ${esc(g.title)}">${ic(g.published ? "eye-off" : "eye")}</button>
    ${g.published ? `<a class="icon-btn" href="${liveUrl(`games/${g.slug}/`)}" target="_blank" rel="noopener" title="View live page" aria-label="View ${esc(g.title)} live">${ic("external")}</a>` : ""}
    <button class="icon-btn danger" type="button" data-action="delete-game" data-slug="${esc(g.slug)}" title="Delete game" aria-label="Delete ${esc(g.title)}">${ic("trash")}</button>
  </div></td>
</tr>`).join("");
  }
  function gamesView() {
    return `<section class="apanel">
  <div class="panel-toolbar">
    <div class="toolbar-left"><div class="admin-search">${ic("search")}<label class="sr-only" for="games-search">Search games</label><input id="games-search" type="search" placeholder="Search games…" value="${esc(state.gamesQuery)}" data-games-search></div>
      <label class="sr-only" for="games-status">Status</label><select id="games-status" class="ainput" data-games-status><option value="all"${state.gamesStatus === "all" ? " selected" : ""}>All statuses</option><option value="published"${state.gamesStatus === "published" ? " selected" : ""}>Published</option><option value="draft"${state.gamesStatus === "draft" ? " selected" : ""}>Drafts</option><option value="featured"${state.gamesStatus === "featured" ? " selected" : ""}>Featured</option></select></div>
    <button class="abtn abtn-primary" type="button" data-action="new-game">${ic("plus")} Add game</button>
  </div>
  <div class="table-wrap"><table class="admin-table games-table"><thead><tr><th>Game</th><th>Category</th><th>Status</th><th>File</th><th>Updated</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody data-games-rows>${gameRowsHtml()}</tbody></table></div>
  <p class="table-foot"><span data-games-count>${filteredGames().length}</span> of ${state.games.length} games shown. Published games appear on the live site after the next deployment.</p>
</section>`;
  }
  function renderGameRows() {
    const tbody = $("[data-games-rows]");
    if (tbody) tbody.innerHTML = gameRowsHtml();
    const count = $("[data-games-count]");
    if (count) count.textContent = String(filteredGames().length);
  }

  /* ---------------------------------------------------------- categories */
  function categoriesView() {
    const cards = state.site.categories.map((c) => {
      const count = state.games.filter((g) => g.category === c.id).length;
      return `<article class="cat-admin-card" style="--cat:${esc(c.color)}">
  <span class="cat-admin-icon">${ic(c.icon)}</span>
  <div class="cat-admin-body"><h3>${esc(c.name)}</h3><span class="slug">/categories/${esc(c.slug)}/</span><p>${esc(c.description)}</p><small>${count} ${count === 1 ? "game" : "games"}</small></div>
  <div class="cat-admin-actions"><button class="icon-btn" type="button" data-action="edit-category" data-id="${esc(c.id)}" aria-label="Edit ${esc(c.name)}">${ic("edit")}</button><button class="icon-btn danger" type="button" data-action="delete-category" data-id="${esc(c.id)}" aria-label="Delete ${esc(c.name)}"${count ? ' disabled title="Move or delete its games first"' : ""}>${ic("trash")}</button></div>
</article>`;
    }).join("");
    return `<section class="apanel">
  <div class="panel-toolbar"><div><span class="admin-kicker">Shelves on the site</span><h2>${state.site.categories.length} categories</h2></div><button class="abtn abtn-primary" type="button" data-action="new-category">${ic("plus")} Add category</button></div>
  <div class="cat-admin-grid">${cards}</div>
  <p class="hint">Each category gets its own indexable page at <code>/categories/&lt;slug&gt;/</code>. A category with games cannot be deleted until those games are moved or deleted.</p>
</section>`;
  }

  /* -------------------------------------------------------------- banners */
  function bannersView() {
    const list = state.site.banners || [];
    const cards = list.map((b, i) => `<article class="banner-admin-card${b.active === false ? " is-off" : ""}">
  <div class="banner-admin-img"><img src="${esc(asset(b.image))}" alt="" width="240" height="135" loading="lazy"></div>
  <div class="banner-admin-body"><div class="banner-admin-top"><span class="pill ${b.active === false ? "neutral" : "success"}">${b.active === false ? "Hidden" : "Active"}</span><span class="muted small">Slide ${i + 1}</span></div><h3>${esc(b.title)}</h3><p>${esc(b.text)}</p><small class="muted">${b.gameSlug ? `Links to /games/${esc(b.gameSlug)}/` : "No game link"}</small></div>
  <div class="banner-admin-actions">
    <button class="icon-btn" type="button" data-action="move-banner" data-dir="up" data-id="${esc(b.id)}" aria-label="Move banner up"${i === 0 ? " disabled" : ""}>↑</button>
    <button class="icon-btn" type="button" data-action="move-banner" data-dir="down" data-id="${esc(b.id)}" aria-label="Move banner down"${i === list.length - 1 ? " disabled" : ""}>↓</button>
    <button class="icon-btn" type="button" data-action="toggle-banner" data-id="${esc(b.id)}" aria-label="${b.active === false ? "Show" : "Hide"} banner">${ic(b.active === false ? "eye" : "eye-off")}</button>
    <button class="icon-btn" type="button" data-action="edit-banner" data-id="${esc(b.id)}" aria-label="Edit banner">${ic("edit")}</button>
    <button class="icon-btn danger" type="button" data-action="delete-banner" data-id="${esc(b.id)}" aria-label="Delete banner">${ic("trash")}</button>
  </div>
</article>`).join("");
    return `<section class="apanel">
  <div class="panel-toolbar"><div><span class="admin-kicker">Homepage hero</span><h2>${list.length} banner${list.length === 1 ? "" : "s"}</h2></div><button class="abtn abtn-primary" type="button" data-action="new-banner"${list.length >= 6 ? " disabled" : ""}>${ic("plus")} Add banner</button></div>
  ${list.length ? `<div class="banner-admin-list">${cards}</div>` : `<div class="empty-panel"><h3>No banners yet</h3><p>Add a banner to control the headline, text, image and button in the homepage hero carousel. Up to six banners are supported.</p><button class="abtn abtn-primary" type="button" data-action="new-banner">${ic("plus")} Add your first banner</button></div>`}
  <p class="hint">Active banners rotate automatically in the homepage hero. Use the arrows to change their order. If every banner is hidden, the homepage falls back to the featured games.</p>
</section>`;
  }

  /* --------------------------------------------------------------- content */
  function field(label, path, value, opts = {}) {
    const id = `f-${path.replace(/\./g, "-")}`;
    const common = `id="${id}" data-site-field="${esc(path)}"`;
    if (opts.textarea) return `<div class="afield"><label for="${id}">${esc(label)}</label><textarea ${common} rows="${opts.rows || 4}" maxlength="${opts.max || 5000}" placeholder="${esc(opts.placeholder || "")}">${esc(value)}</textarea>${opts.help ? `<small>${esc(opts.help)}</small>` : ""}</div>`;
    return `<div class="afield"><label for="${id}">${esc(label)}</label><input ${common} type="${opts.type || "text"}" value="${esc(value)}" maxlength="${opts.max || 200}" placeholder="${esc(opts.placeholder || "")}"${opts.required ? " required" : ""}>${opts.help ? `<small>${esc(opts.help)}</small>` : ""}</div>`;
  }
  function contentView() {
    const s = state.site.settings;
    return `<form class="content-form" data-content-form novalidate>
  ${state.contentError ? `<p class="form-error content-error" role="alert">${esc(state.contentError)}</p>` : ""}
  <section class="apanel"><div class="apanel-head"><div><span class="admin-kicker">Identity</span><h2>Brand &amp; contact</h2></div></div>
    <div class="form-grid-2">${field("Website name", "settings.siteName", s.siteName, { max: 60, required: true })}${field("Creator credit", "settings.creator", s.creator, { max: 60, required: true })}${field("Tagline", "settings.tagline", s.tagline, { max: 140 })}${field("Contact email", "settings.contactEmail", s.contactEmail, { type: "email", max: 120, required: true })}</div>
    ${field("Announcement bar", "settings.announcement", s.announcement, { max: 160, help: "Shown in the thin strip at the very top of every public page. Keep it short." })}
  </section>
  <section class="apanel"><div class="apanel-head"><div><span class="admin-kicker">Homepage fallback</span><h2>Hero text</h2></div></div>
    <p class="hint">These lines are used when no banner is active. When banners are active, each banner supplies its own headline, text and button.</p>
    ${field("Eyebrow", "settings.heroEyebrow", s.heroEyebrow, { max: 80 })}
    ${field("Headline", "settings.heroTitle", s.heroTitle, { max: 120 })}
    ${field("Intro text", "settings.heroText", s.heroText, { textarea: true, rows: 3, max: 500 })}
  </section>
  <section class="apanel"><div class="apanel-head"><div><span class="admin-kicker">About page</span><h2>Story &amp; rules</h2></div></div>
    ${field("About headline", "settings.aboutTitle", s.aboutTitle, { max: 160 })}
    ${field("About text", "settings.aboutText", s.aboutText, { textarea: true, rows: 8, max: 5000, help: "Leave a blank line between paragraphs. Line breaks inside a paragraph are kept." })}
  </section>
  <section class="apanel"><div class="apanel-head"><div><span class="admin-kicker">Footer &amp; downloads</span><h2>Closing words</h2></div></div>
    ${field("Footer description", "settings.footerText", s.footerText, { textarea: true, rows: 3, max: 500 })}
    ${field("Download note", "settings.downloadNote", s.downloadNote, { textarea: true, rows: 3, max: 500, help: "Appears under the Download Game button on every game page." })}
  </section>
  <section class="apanel"><div class="apanel-head"><div><span class="admin-kicker">Search engines</span><h2>SEO &amp; verification</h2></div></div>
    ${field("Default SEO title", "settings.seoTitle", s.seoTitle, { max: 120, help: "Used as the homepage title and as the fallback title suffix elsewhere." })}
    ${field("Default SEO description", "settings.seoDescription", s.seoDescription, { textarea: true, rows: 3, max: 300, help: "Aim for 140–160 characters so Google can show the full sentence." })}
    ${field("Google Search Console verification code", "settings.gscVerification", s.gscVerification || "", { max: 120, placeholder: "e.g. AbC123…", help: "Optional. Paste only the content value from the HTML-tag verification method. The meta tag is added to every public page on the next build." })}
  </section>
  <section class="apanel"><div class="apanel-head"><div><span class="admin-kicker">Optional</span><h2>Social profiles</h2></div></div>
    <div class="form-grid-3">${field("Instagram URL", "settings.social.instagram", s.social?.instagram || "", { type: "url", max: 200, placeholder: "https://instagram.com/…" })}${field("YouTube URL", "settings.social.youtube", s.social?.youtube || "", { type: "url", max: 200, placeholder: "https://youtube.com/…" })}${field("X / Twitter URL", "settings.social.x", s.social?.x || "", { type: "url", max: 200, placeholder: "https://x.com/…" })}</div>
    <p class="hint">Leave these blank to hide them from the footer.</p>
  </section>
  <div class="save-bar"><span class="save-state${state.dirty ? " is-dirty" : ""}" data-save-state>${state.dirty ? "Unsaved changes" : "All changes saved"}</span><button class="abtn abtn-primary abtn-lg" type="submit">${ic("save")} Save site text</button></div>
</form>`;
  }

  /* ------------------------------------------------------------ publishing */
  function publishingView() {
    const rs = runState();
    const run = rs.run;
    return `<div class="panel-grid">
  <section class="apanel">
    <div class="apanel-head"><div><span class="admin-kicker">Where it lives</span><h2>Live website</h2></div><span class="run-pill ${rs.tone}">${rs.label}</span></div>
    <ul class="kv-list">
      <li><span>Public URL</span><strong><a href="${liveUrl("")}" target="_blank" rel="noopener">${esc(liveUrl(""))} ↗</a></strong></li>
      <li><span>Admin studio</span><strong>${esc(liveUrl("admin/"))}</strong></li>
      <li><span>Repository</span><strong><a href="https://github.com/${esc(CFG.owner)}/${esc(CFG.repo)}" target="_blank" rel="noopener">${esc(CFG.owner)}/${esc(CFG.repo)} ↗</a></strong></li>
      <li><span>Branch</span><strong>${esc(CFG.branch)}</strong></li>
      <li><span>Build stamp</span><strong>${esc(CFG.build)}</strong></li>
    </ul>
    <div class="run-actions"><a class="abtn abtn-ghost abtn-sm" href="https://github.com/${esc(CFG.owner)}/${esc(CFG.repo)}/actions" target="_blank" rel="noopener">${ic("external")} Actions</a><a class="abtn abtn-ghost abtn-sm" href="https://github.com/${esc(CFG.owner)}/${esc(CFG.repo)}/settings/pages" target="_blank" rel="noopener">${ic("settings")} Pages settings</a><button class="abtn abtn-ghost abtn-sm" type="button" data-action="refresh-runs">${ic("refresh")} Refresh status</button></div>
    ${run ? `<div class="run-card"><div><strong>${esc(run.name || "Deploy site")}</strong><span>${esc(fmtDate(run.created_at))}${run.run_number ? ` · run #${run.run_number}` : ""}</span></div><span class="run-pill ${rs.tone}">${esc(run.status === "completed" ? (run.conclusion || "done") : run.status)}</span></div>` : ""}
    ${state.runsError ? `<p class="form-error">${esc(state.runsError)}</p>` : ""}
  </section>
  <section class="apanel">
    <div class="apanel-head"><div><span class="admin-kicker">The publishing loop</span><h2>How a change goes live</h2></div></div>
    <ol class="steps-list">
      <li><span>1</span><div><strong>You save in the studio</strong><p>The admin panel commits the changed JSON or image to the repository using your token.</p></div></li>
      <li><span>2</span><div><strong>GitHub Actions builds the site</strong><p>The workflow validates the content and regenerates every HTML page, the sitemap and robots.txt.</p></div></li>
      <li><span>3</span><div><strong>GitHub Pages publishes it</strong><p>Every visitor sees the new version at the same URL. No code editing and no manual upload.</p></div></li>
    </ol>
    <p class="hint">The <strong>Publishing status</strong> pill in the top bar turns green when the latest run succeeds. A typical build takes 1–2 minutes.</p>
  </section>
</div>
<div class="panel-grid">
  <section class="apanel">
    <div class="apanel-head"><div><span class="admin-kicker">Optional</span><h2>Connect a custom domain</h2></div></div>
    <ol class="steps-list compact">
      <li><span>1</span><div><strong>Buy or choose a domain</strong><p>Any registrar works. You need access to its DNS settings.</p></div></li>
      <li><span>2</span><div><strong>Add it in GitHub Pages</strong><p>Repository → Settings → Pages → Custom domain. Enter the domain and save.</p></div></li>
      <li><span>3</span><div><strong>Point DNS at GitHub</strong><p>For an apex domain add four A records to 185.199.108.153, 185.199.109.153, 185.199.110.153 and 185.199.111.153. For www, add a CNAME to <code>${esc(CFG.owner)}.github.io</code>.</p></div></li>
      <li><span>4</span><div><strong>Turn on HTTPS</strong><p>Wait for the DNS check to pass, then enable “Enforce HTTPS”. Update the Search Console property to the new domain.</p></div></li>
    </ol>
    <p class="hint">A custom domain is optional. The site already works on its github.io URL. Domain purchase is handled by you at your registrar; this studio cannot buy domains.</p>
  </section>
  <section class="apanel">
    <div class="apanel-head"><div><span class="admin-kicker">Google Search</span><h2>Submit the sitemap</h2></div></div>
    <ol class="steps-list compact">
      <li><span>1</span><div><strong>Open Search Console</strong><p>Go to search.google.com/search-console and add a URL-prefix property for <code>${esc(CFG.siteUrl)}/</code>.</p></div></li>
      <li><span>2</span><div><strong>Verify ownership</strong><p>Choose the HTML tag method, copy only the <code>content</code> value, paste it in Site text → SEO &amp; verification, and save.</p></div></li>
      <li><span>3</span><div><strong>Submit the sitemap</strong><p>After the build finishes, open Sitemaps and submit <code>sitemap.xml</code>. The full URL is ${esc(liveUrl("sitemap.xml"))}.</p></div></li>
      <li><span>4</span><div><strong>Request indexing</strong><p>Use URL Inspection on the homepage and a few game pages. Indexing is up to Google and is not instant or guaranteed.</p></div></li>
    </ol>
    <p class="hint">No ranking or instant-indexing promise is made. The site ships with clean titles, descriptions, canonicals, structured data, a sitemap and a robots file to give Google clear signals.</p>
  </section>
</div>
<section class="apanel">
  <div class="apanel-head"><div><span class="admin-kicker">Security</span><h2>Admin access &amp; token hygiene</h2></div></div>
  <div class="security-grid">
    <div><h3>${ic("lock")} What the token can do</h3><p>It is a fine-grained GitHub token limited to <strong>${esc(CFG.owner)}/${esc(CFG.repo)}</strong> with Contents read/write and Actions read. It cannot touch any other repository.</p></div>
    <div><h3>${ic("shield")} Where it is stored</h3><p>Only in this tab's <code>sessionStorage</code>. Closing the tab clears it. It is never written into site files, the repository or analytics.</p></div>
    <div><h3>${ic("refresh")} Rotating or revoking</h3><p>Delete the token in GitHub settings at any time. Create a new one and sign in again. If you suspect a leak, revoke first.</p></div>
  </div>
  <div class="run-actions"><a class="abtn abtn-ghost abtn-sm" href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noopener">${ic("external")} Manage GitHub tokens</a><a class="abtn abtn-ghost abtn-sm" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">${ic("plus")} Create another token</a></div>
</section>`;
  }

  /* --------------------------------------------------------------- modals */
  function modalShell(title, body, footer, wide = false) {
    return `<div class="modal-backdrop" data-modal-backdrop><div class="modal${wide ? " modal-wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><h2 id="modal-title">${esc(title)}</h2><button class="icon-btn" type="button" data-action="close-modal" aria-label="Close dialog">${ic("x")}</button></div><div class="modal-body">${body}</div><div class="modal-foot">${footer}</div></div></div>`;
  }
  function modalView() {
    if (!state.modal) return "";
    if (state.modal.type === "game") return gameModal();
    if (state.modal.type === "banner") return bannerModal();
    if (state.modal.type === "category") return categoryModal();
    if (state.modal.type === "confirm-delete") {
      const g = state.games.find((x) => x.slug === state.modal.slug);
      if (!g) return "";
      return modalShell("Delete this game?", `<p class="modal-lead">You are about to delete <strong>${esc(g.title)}</strong> from the library. This removes its details page, homepage card, category listing, sitemap entry and admin record.</p><p class="hint">The downloaded file in the repository or on GitHub Releases is not deleted automatically. You can remove it later from the repository or release page.</p>`, `<button class="abtn abtn-ghost" type="button" data-action="close-modal">Keep game</button><button class="abtn abtn-danger" type="button" data-action="confirm-delete" data-slug="${esc(g.slug)}">${ic("trash")} Delete permanently</button>`);
    }
    return "";
  }
  function renderModal() {
    const mount = $("#modal-root");
    if (mount) mount.innerHTML = modalView();
    if (state.modal) setTimeout(() => {
      const m = $("#modal-root");
      if (!m || !state.modal || m.contains(document.activeElement)) return;
      const el = $(".modal input:not([type=hidden]), .modal textarea", m);
      if (el) el.focus();
    }, 30);
  }
  function openGameEditor(slug) {
    const existing = slug ? state.games.find((g) => g.slug === slug) : null;
    const now = new Date().toISOString();
    const ed = existing ? clone(existing) : {
      id: uid("game"), slug: "", title: "", shortDescription: "", description: "", category: state.site.categories[0]?.id || "", version: "1.0.0", fileSize: "", fileSizeBytes: 0, platform: "Web", tags: [], cover: "", downloadUrl: "", downloadType: "file", fileName: "", published: false, featured: false, popular: false, createdAt: now, updatedAt: now, publishedAt: "",
    };
    ed._coverFile = null; ed._coverPreview = ""; ed._downloadFile = null; ed._error = ""; ed._uploadProgress = 0; ed._slugTouched = Boolean(slug);
    state.editor = ed; state.modal = { type: "game" }; renderModal();
  }
  function gameModal() {
    const e = state.editor;
    const cats = state.site.categories.map((c) => `<option value="${esc(c.id)}"${e.category === c.id ? " selected" : ""}>${esc(c.name)}</option>`).join("");
    const platforms = ["Web", "Android", "Windows", "Cross-platform"].map((p) => `<option value="${p}"${e.platform === p ? " selected" : ""}>${p}</option>`).join("");
    const preview = e._coverPreview || (e.cover ? asset(e.cover) : "");
    const isNew = !state.games.some((g) => g.id === e.id);
    const currentDownload = e.downloadType === "external"
      ? `<p class="hint">External link: <code>${esc(e.downloadUrl || "not set")}</code></p>`
      : e._downloadFile
        ? `<p class="hint">Selected file: <strong>${esc(e._downloadFile.name)}</strong> (${esc(fmtBytes(e._downloadFile.size))}). It uploads when you save.</p>`
        : e.downloadUrl
          ? `<p class="hint">Current file: <code>${esc(e.downloadUrl)}</code> · ${esc(e.fileSize || "size not set")}</p>`
          : `<p class="hint">No file selected yet. Choose an APK or ZIP below, or switch to an external link.</p>`;
    const body = `${e._error ? `<p class="form-error" role="alert">${esc(e._error)}</p>` : ""}
<div class="modal-section"><h3>Basics</h3>
  <div class="form-grid-2"><div class="afield"><label for="g-title">Game name</label><input id="g-title" type="text" value="${esc(e.title)}" data-game-field="title" maxlength="80" placeholder="e.g. Neon Drift" required></div><div class="afield"><label for="g-slug">URL slug</label><input id="g-slug" type="text" value="${esc(e.slug)}" data-game-field="slug" maxlength="60" placeholder="neon-drift" required><small>Lowercase letters, numbers and hyphens. The page becomes /games/&lt;slug&gt;/.</small></div></div>
  <div class="afield"><label for="g-short">Short description</label><textarea id="g-short" rows="2" maxlength="220" data-game-field="shortDescription" placeholder="One or two lines shown on cards and in search results.">${esc(e.shortDescription)}</textarea><small>Up to 220 characters. This is also the page's meta description.</small></div>
  <div class="afield"><label for="g-desc">Full description</label><textarea id="g-desc" rows="8" maxlength="8000" data-game-field="description" placeholder="Tell players what the game is, how it plays and what is in the download. Leave a blank line between paragraphs.">${esc(e.description)}</textarea><small>Plain text only. Blank lines become paragraphs. No HTML is allowed.</small></div>
  <div class="form-grid-3"><div class="afield"><label for="g-cat">Category</label><select id="g-cat" data-game-field="category">${cats}</select></div><div class="afield"><label for="g-version">Version</label><input id="g-version" type="text" value="${esc(e.version)}" data-game-field="version" maxlength="30" placeholder="1.0.0"></div><div class="afield"><label for="g-platform">Platform</label><select id="g-platform" data-game-field="platform">${platforms}</select></div></div>
  <div class="form-grid-2"><div class="afield"><label for="g-size">File size label</label><input id="g-size" type="text" value="${esc(e.fileSize)}" data-game-field="fileSize" maxlength="30" placeholder="e.g. 48 MB"><small>Shown on cards and download buttons. Uploaded files fill this automatically.</small></div><div class="afield"><label for="g-tags">Tags</label><input id="g-tags" type="text" value="${esc((e.tags || []).join(", "))}" data-game-field="tags" maxlength="200" placeholder="arcade, racing, endless"><small>Comma-separated, up to 8 tags.</small></div></div>
</div>
<div class="modal-section"><h3>Cover image</h3>
  <div class="cover-editor"><div class="cover-preview">${preview ? `<img src="${esc(preview)}" alt="Cover preview" data-cover-preview>` : `<div class="cover-empty" data-cover-preview>${ic("image")}<span>No cover yet</span></div>`}</div><div class="cover-controls"><label class="abtn abtn-ghost abtn-sm" for="g-cover">${ic("upload")} ${preview ? "Replace cover" : "Upload cover"}</label><input id="g-cover" class="sr-only" type="file" accept="image/png,image/jpeg,image/webp" data-cover-input><p class="hint">JPG, PNG or WebP, up to 5 MB. A 16:9 image (at least 1200×675) looks best on cards and hero banners.</p><p class="hint" data-cover-name>${e._coverFile ? esc(e._coverFile.name) + " · " + esc(fmtBytes(e._coverFile.size)) : ""}</p></div></div>
</div>
<div class="modal-section"><h3>Download</h3>
  <div class="form-grid-2"><div class="afield"><label for="g-dtype">Where is the game file?</label><select id="g-dtype" data-game-field="downloadType"><option value="file"${e.downloadType !== "external" ? " selected" : ""}>Upload an APK or ZIP to the site</option><option value="external"${e.downloadType === "external" ? " selected" : ""}>Use an external download link</option></select></div>${e.downloadType === "external" ? `<div class="afield"><label for="g-ext">External download URL</label><input id="g-ext" type="url" value="${esc(e.downloadUrl)}" data-game-field="downloadUrl" maxlength="500" placeholder="https://…"></div>` : `<div class="afield"><label for="g-file">Game file</label><input id="g-file" type="file" accept=".apk,.zip,application/vnd.android.package-archive,application/zip" data-file-input><small>APK or ZIP, up to 2 GB. Uploads to a GitHub Release asset when you save.</small></div>`}</div>
  ${e.downloadType === "external" ? `<div class="afield"><label for="g-fname">Download label (optional)</label><input id="g-fname" type="text" value="${esc(e.fileName || "")}" data-game-field="fileName" maxlength="80" placeholder="e.g. my-game.apk"></div><p class="hint">External links must start with https:// and should point to the publisher's official download page.</p>` : `${currentDownload}${e._downloadFile ? `<div class="upload-progress" data-upload-progress><span data-upload-bar style="width:${Math.round((e._uploadProgress || 0) * 100)}%"></span></div>` : ""}`}
  <p class="hint">Supported uploads: Android <code>.apk</code> and <code>.zip</code> archives. For anything else, use an external link.</p>
</div>
<div class="modal-section"><h3>Visibility &amp; promotion</h3>
  <div class="check-grid">
    <label class="acheck"><input type="checkbox" data-game-field="published"${e.published ? " checked" : ""}><span><strong>Published</strong><small>Visible on the live site</small></span></label>
    <label class="acheck"><input type="checkbox" data-game-field="featured"${e.featured ? " checked" : ""}><span><strong>Featured</strong><small>Gets a Featured badge and a homepage slot</small></span></label>
    <label class="acheck"><input type="checkbox" data-game-field="popular"${e.popular ? " checked" : ""}><span><strong>Popular pick</strong><small>Shows in the Popular picks section</small></span></label>
  </div>
</div>`;
    return modalShell(isNew ? "Add a new game" : `Edit ${e.title || "game"}`, body, `<button class="abtn abtn-ghost" type="button" data-action="close-modal">Cancel</button><button class="abtn abtn-primary" type="button" data-action="save-game">${ic("save")} ${isNew ? "Save game" : "Save changes"}</button>`, true);
  }
  function openBannerEditor(id) {
    const existing = id ? state.site.banners.find((b) => b.id === id) : null;
    const b = existing ? clone(existing) : { id: uid("banner"), eyebrow: "Featured game", title: "", text: "", image: "", gameSlug: "", ctaLabel: "Download now", active: true };
    b._imageFile = null; b._imagePreview = ""; b._error = "";
    state.bannerEditor = b; state.modal = { type: "banner" }; renderModal();
  }
  function bannerModal() {
    const b = state.bannerEditor;
    const preview = b._imagePreview || (b.image ? asset(b.image) : "");
    const gameOpts = [`<option value="">No game link</option>`, ...state.games.map((g) => `<option value="${esc(g.slug)}"${b.gameSlug === g.slug ? " selected" : ""}>${esc(g.title)}${g.published ? "" : " (draft)"}</option>`)].join("");
    const body = `${b._error ? `<p class="form-error" role="alert">${esc(b._error)}</p>` : ""}
<div class="afield"><label for="b-eyebrow">Eyebrow</label><input id="b-eyebrow" type="text" value="${esc(b.eyebrow || "")}" data-banner-field="eyebrow" maxlength="80" placeholder="Featured · Arcade racer"></div>
<div class="afield"><label for="b-title">Headline</label><input id="b-title" type="text" value="${esc(b.title)}" data-banner-field="title" maxlength="120" placeholder="Chase the horizon in Neon Drift" required></div>
<div class="afield"><label for="b-text">Short text</label><textarea id="b-text" rows="3" maxlength="500" data-banner-field="text" placeholder="One or two sentences shown under the headline.">${esc(b.text)}</textarea></div>
<div class="afield"><label for="b-game">Button links to</label><select id="b-game" data-banner-field="gameSlug">${gameOpts}</select></div>
<div class="form-grid-2"><div class="afield"><label for="b-cta">Button label</label><input id="b-cta" type="text" value="${esc(b.ctaLabel || "")}" data-banner-field="ctaLabel" maxlength="60" placeholder="Download now"></div><label class="acheck inline"><input type="checkbox" data-banner-field="active"${b.active !== false ? " checked" : ""}><span><strong>Active</strong><small>Show in the homepage carousel</small></span></label></div>
<div class="modal-section"><h3>Banner image</h3><div class="cover-editor"><div class="cover-preview">${preview ? `<img src="${esc(preview)}" alt="Banner preview" data-banner-preview>` : `<div class="cover-empty" data-banner-preview>${ic("image")}<span>No image yet</span></div>`}</div><div class="cover-controls"><label class="abtn abtn-ghost abtn-sm" for="b-image">${ic("upload")} ${preview ? "Replace image" : "Upload image"}</label><input id="b-image" class="sr-only" type="file" accept="image/png,image/jpeg,image/webp" data-banner-image-input><p class="hint">JPG, PNG or WebP, up to 5 MB. 16:9 (at least 1200×675) is ideal.</p><p class="hint" data-banner-image-name>${b._imageFile ? esc(b._imageFile.name) + " · " + esc(fmtBytes(b._imageFile.size)) : ""}</p></div></div></div>`;
    return modalShell(b.image || b._imageFile ? "Edit banner" : "Add a banner", body, `<button class="abtn abtn-ghost" type="button" data-action="close-modal">Cancel</button><button class="abtn abtn-primary" type="button" data-action="save-banner">${ic("save")} Save banner</button>`, true);
  }
  function openCategoryEditor(id) {
    const existing = id ? state.site.categories.find((c) => c.id === id) : null;
    const c = existing ? clone(existing) : { id: uid("cat"), name: "", slug: "", icon: "gamepad", color: "#7c3aed", description: "" };
    c._slugTouched = Boolean(existing); c._error = "";
    state.catEditor = c; state.modal = { type: "category" }; renderModal();
  }
  function categoryModal() {
    const c = state.catEditor;
    const icons = ["flame", "zap", "brain", "mountain", "star", "car", "gamepad", "heart", "sparkles"];
    const body = `${c._error ? `<p class="form-error" role="alert">${esc(c._error)}</p>` : ""}
<div class="form-grid-2"><div class="afield"><label for="c-name">Name</label><input id="c-name" type="text" value="${esc(c.name)}" data-cat-field="name" maxlength="40" placeholder="e.g. Strategy" required></div><div class="afield"><label for="c-slug">URL slug</label><input id="c-slug" type="text" value="${esc(c.slug)}" data-cat-field="slug" maxlength="40" placeholder="strategy" required></div></div>
<div class="form-grid-2"><div class="afield"><label for="c-icon">Icon</label><select id="c-icon" data-cat-field="icon">${icons.map((i) => `<option value="${i}"${c.icon === i ? " selected" : ""}>${i}</option>`).join("")}</select></div><div class="afield"><label for="c-color">Accent colour</label><div class="color-row"><input id="c-color" type="color" value="${esc(c.color)}" data-cat-field="color"><input type="text" value="${esc(c.color)}" data-cat-field="color" maxlength="7" aria-label="Hex colour"></div></div></div>
<div class="afield"><label for="c-desc">Description</label><textarea id="c-desc" rows="3" maxlength="400" data-cat-field="description" placeholder="One or two sentences shown on the category page.">${esc(c.description)}</textarea></div>`;
    return modalShell(c.name ? `Edit ${c.name}` : "Add a category", body, `<button class="abtn abtn-ghost" type="button" data-action="close-modal">Cancel</button><button class="abtn abtn-primary" type="button" data-action="save-category">${ic("save")} Save category</button>`);
  }
  function closeModal(silent = false) {
    state.modal = null; state.editor = null; state.bannerEditor = null; state.catEditor = null;
    if (!silent) renderModal();
  }
  function toast(message, tone = "success") {
    const mount = $("#toast-root");
    if (!mount) return;
    const el = document.createElement("div");
    el.className = `toast ${tone}`;
    el.setAttribute("role", "status");
    el.innerHTML = `<span class="toast-dot"></span><span>${esc(message)}</span>`;
    mount.appendChild(el);
    setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 300); }, tone === "error" ? 7000 : 4800);
  }
  function setBusy(text) {
    const overlay = $("#busy-overlay");
    if (!overlay) return;
    overlay.hidden = !text;
    const label = $("[data-busy-text]", overlay);
    if (label && text) label.textContent = text;
  }

  /* ------------------------------------------------------------ validation */
  function validateGameEditor(e) {
    const errs = [];
    const title = String(e.title || "").trim();
    if (!title) errs.push("Give the game a name.");
    if (title.length > 80) errs.push("Game name must be 80 characters or fewer.");
    if (!e.slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(e.slug)) errs.push("Slug must use lowercase letters, numbers and single hyphens.");
    if (state.games.some((g) => g.slug === e.slug && g.id !== e.id)) errs.push("Another game already uses that slug.");
    if (!String(e.shortDescription || "").trim()) errs.push("Add a short description.");
    if (String(e.shortDescription || "").length > 220) errs.push("Short description must be 220 characters or fewer.");
    if (!String(e.description || "").trim()) errs.push("Add the full description.");
    if (!state.site.categories.some((c) => c.id === e.category)) errs.push("Choose a category.");
    if (!String(e.version || "").trim()) errs.push("Add a version number.");
    if (!String(e.fileSize || "").trim() && !e._downloadFile) errs.push("Add a file size label (or choose a file to upload).");
    if (!["Web", "Android", "Windows", "Cross-platform"].includes(e.platform)) errs.push("Choose a platform.");
    if (!e.cover && !e._coverFile) errs.push("Upload a cover image.");
    if (e._coverFile && !["image/png", "image/jpeg", "image/webp"].includes(e._coverFile.type)) errs.push("Cover must be a JPG, PNG or WebP image.");
    if (e._coverFile && e._coverFile.size > 5 * 1024 * 1024) errs.push("Cover image must be 5 MB or smaller.");
    if (e.downloadType === "external") {
      if (!/^https:\/\//i.test(e.downloadUrl || "")) errs.push("External download links must start with https://.");
    } else if (!e._downloadFile && !(e.downloadUrl && !/^https?:\/\//i.test(e.downloadUrl))) {
      errs.push("Choose an APK or ZIP file to upload, or switch to an external link.");
    }
    if (e._downloadFile && !/\.(apk|zip)$/i.test(e._downloadFile.name)) errs.push("Uploaded game files must be .apk or .zip.");
    if (e._downloadFile && e._downloadFile.size > 2 * 1024 * 1024 * 1024) errs.push("Game files must be 2 GB or smaller.");
    if ((e.tags || []).length > 8) errs.push("Use 8 tags or fewer.");
    if ((e.tags || []).some((t) => t.length > 30)) errs.push("Each tag must be 30 characters or fewer.");
    return errs;
  }
  function validateBannerEditor(b) {
    const errs = [];
    if (!String(b.title || "").trim()) errs.push("Add a headline for the banner.");
    if (!String(b.text || "").trim()) errs.push("Add a short text for the banner.");
    if (!b.image && !b._imageFile) errs.push("Upload a banner image.");
    if (b._imageFile && !["image/png", "image/jpeg", "image/webp"].includes(b._imageFile.type)) errs.push("Banner image must be JPG, PNG or WebP.");
    if (b._imageFile && b._imageFile.size > 5 * 1024 * 1024) errs.push("Banner image must be 5 MB or smaller.");
    if (b.gameSlug && !state.games.some((g) => g.slug === b.gameSlug)) errs.push("The linked game no longer exists.");
    return errs;
  }
  function validateCategoryEditor(c) {
    const errs = [];
    if (!String(c.name || "").trim()) errs.push("Give the category a name.");
    if (!c.slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(c.slug)) errs.push("Category slug must use lowercase letters, numbers and single hyphens.");
    if (state.site.categories.some((x) => x.slug === c.slug && x.id !== c.id)) errs.push("Another category already uses that slug.");
    if (!/^#[0-9a-fA-F]{6}$/.test(c.color || "")) errs.push("Accent colour must be a six-digit hex value such as #7c3aed.");
    if (!String(c.description || "").trim()) errs.push("Add a short category description.");
    return errs;
  }

  /* ------------------------------------------------------------- uploading */
  async function ensureRelease() {
    if (state.releaseId) return state.releaseId;
    const releases = await api(`${REPO_PATH}/releases?per_page=30`);
    const existing = Array.isArray(releases) ? releases.find((r) => r.tag_name === "game-files") : null;
    if (existing) { state.releaseId = existing.id; return existing.id; }
    const rel = await api(`${REPO_PATH}/releases`, { method: "POST", body: { tag_name: "game-files", name: "Game files", body: "Game downloads uploaded from the Hazik Games Hub admin studio.", draft: false, prerelease: false } });
    state.releaseId = rel.id; return rel.id;
  }
  function uploadAsset(releaseId, file, uniqueName, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${UPLOAD_BASE}${REPO_PATH}/releases/${releaseId}/assets?name=${encodeURIComponent(uniqueName)}`);
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      xhr.setRequestHeader("Accept", "application/vnd.github+json");
      xhr.setRequestHeader("X-GitHub-Api-Version", "2022-11-28");
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) onProgress(ev.loaded / ev.total); };
      xhr.onload = () => {
        let data = null; try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new ApiError(data?.message || `Release upload failed (HTTP ${xhr.status}).`, xhr.status));
      };
      xhr.onerror = () => reject(new ApiError("The browser could not reach GitHub's release upload service. This can happen on a restricted network. For files under 25 MB the studio will try repository storage instead.", 0));
      xhr.ontimeout = () => reject(new ApiError("The upload timed out. Check your connection and try again.", 0));
      xhr.send(file);
    });
  }
  async function uploadReleaseFile(file) {
    const releaseId = await ensureRelease();
    for (let attempt = 0; attempt < 2; attempt++) {
      const unique = `${Date.now()}-${safeName(file.name)}`;
      try {
        return await uploadAsset(releaseId, file, unique, (p) => {
          if (state.editor) state.editor._uploadProgress = p;
          const wrap = $("[data-upload-progress]"); const bar = $("[data-upload-bar]");
          if (wrap && bar) { wrap.hidden = false; bar.style.width = `${Math.round(p * 100)}%`; }
          setBusy(`Uploading game file… ${Math.round(p * 100)}%`);
        });
      } catch (err) { if (attempt === 0 && err.status === 422) continue; throw err; }
    }
    throw new ApiError("Could not upload the game file.", 500);
  }
  async function saveGameFromEditor() {
    const e = state.editor;
    if (!e) return;
    const errs = validateGameEditor(e);
    if (errs.length) { e._error = errs[0]; renderModal(); return; }
    setBusy("Saving game…");
    try {
      const extra = [];
      let coverPath = e.cover;
      if (e._coverFile) {
        const name = `${Date.now()}-${e.slug}-${safeName(e._coverFile.name)}`;
        coverPath = `uploads/covers/${name}`;
        extra.push({ path: `public/uploads/covers/${name}`, content: new Uint8Array(await e._coverFile.arrayBuffer()) });
      }
      let downloadUrl = e.downloadUrl || "";
      let downloadType = e.downloadType === "external" ? "external" : "file";
      let fileName = String(e.fileName || "").trim();
      let fileSize = String(e.fileSize || "").trim();
      let fileSizeBytes = Number(e.fileSizeBytes) || 0;
      if (downloadType === "file" && e._downloadFile) {
        const f = e._downloadFile;
        try {
          const asset = await uploadReleaseFile(f);
          downloadUrl = asset.browser_download_url;
          fileName = fileName || f.name;
          fileSize = fmtBytes(f.size); fileSizeBytes = f.size;
        } catch (err) {
          if (f.size <= 25 * 1024 * 1024 && (err.status === 0 || err.status === 403 || err.status === 404)) {
            const name = `${Date.now()}-${safeName(f.name)}`;
            extra.push({ path: `public/uploads/files/${name}`, content: new Uint8Array(await f.arrayBuffer()) });
            downloadUrl = `uploads/files/${name}`;
            fileName = fileName || f.name;
            fileSize = fmtBytes(f.size); fileSizeBytes = f.size;
            toast("GitHub Releases was unavailable, so the file was stored in the site repository instead.", "warning");
          } else throw err;
        }
      }
      if (downloadType === "external") {
        downloadUrl = String(downloadUrl || "").trim();
        fileName = fileName || (downloadUrl.split("/").pop() || "External download").split("?")[0];
      }
      const now = new Date().toISOString();
      const game = {
        id: e.id, slug: e.slug, title: e.title.trim(), shortDescription: e.shortDescription.trim(), description: e.description.trim(),
        category: e.category, version: e.version.trim(), fileSize, fileSizeBytes, platform: e.platform,
        tags: (e.tags || []).map((t) => t.trim()).filter(Boolean), cover: coverPath, downloadUrl, downloadType, fileName,
        published: Boolean(e.published), featured: Boolean(e.featured), popular: Boolean(e.popular),
        createdAt: e.createdAt || now, updatedAt: now, publishedAt: e.publishedAt || (e.published ? now : ""),
      };
      if (game.published && !game.publishedAt) game.publishedAt = now;
      const idx = state.games.findIndex((g) => g.id === game.id);
      const isNew = idx < 0;
      if (isNew) state.games.push(game); else state.games[idx] = game;
      extra.push({ path: "content/games.json", content: JSON.stringify(state.games, null, 2) + "\n" });
      const res = await commitChanges(extra, `${isNew ? "game: add" : "game: update"} "${game.title}"`);
      setBusy(null);
      await afterCommit(res, `${isNew ? "Added" : "Updated"} ${game.title}`);
    } catch (err) {
      setBusy(null);
      authFail(err);
      e._error = err.message || "Could not save the game.";
      renderModal();
    }
  }
  async function saveBannerFromEditor() {
    const b = state.bannerEditor;
    if (!b) return;
    const errs = validateBannerEditor(b);
    if (errs.length) { b._error = errs[0]; renderModal(); return; }
    setBusy("Saving banner…");
    try {
      const extra = [];
      let imagePath = b.image;
      if (b._imageFile) {
        const name = `${Date.now()}-${safeName(b._imageFile.name)}`;
        imagePath = `uploads/banners/${name}`;
        extra.push({ path: `public/uploads/banners/${name}`, content: new Uint8Array(await b._imageFile.arrayBuffer()) });
      }
      const banner = { id: b.id, eyebrow: String(b.eyebrow || "").trim(), title: b.title.trim(), text: b.text.trim(), image: imagePath, gameSlug: b.gameSlug || "", ctaLabel: String(b.ctaLabel || "Download now").trim() || "Download now", active: b.active !== false };
      const list = state.site.banners || (state.site.banners = []);
      const idx = list.findIndex((x) => x.id === banner.id);
      const isNew = idx < 0;
      if (isNew) list.push(banner); else list[idx] = banner;
      setBusy(null);
      await saveSite(`${isNew ? "content: add banner" : "content: update banner"} "${banner.title}"`, extra);
    } catch (err) { setBusy(null); authFail(err); b._error = err.message || "Could not save the banner."; renderModal(); }
  }
  async function saveCategoryFromEditor() {
    const c = state.catEditor;
    if (!c) return;
    const errs = validateCategoryEditor(c);
    if (errs.length) { c._error = errs[0]; renderModal(); return; }
    setBusy("Saving category…");
    try {
      const cat = { id: c.id, name: c.name.trim(), slug: c.slug, icon: c.icon, color: c.color, description: c.description.trim() };
      const idx = state.site.categories.findIndex((x) => x.id === cat.id);
      const isNew = idx < 0;
      if (isNew) state.site.categories.push(cat); else state.site.categories[idx] = cat;
      setBusy(null);
      await saveSite(`${isNew ? "content: add category" : "content: update category"} "${cat.name}"`);
    } catch (err) { setBusy(null); authFail(err); c._error = err.message || "Could not save the category."; renderModal(); }
  }
  async function saveContent() {
    const s = state.site.settings;
    const errs = [];
    for (const [label, key] of [["Website name", "siteName"], ["Creator credit", "creator"], ["Tagline", "tagline"], ["Contact email", "contactEmail"], ["Hero headline", "heroTitle"], ["Hero intro", "heroText"], ["About headline", "aboutTitle"], ["About text", "aboutText"], ["SEO title", "seoTitle"], ["SEO description", "seoDescription"], ["Footer description", "footerText"], ["Download note", "downloadNote"]]) {
      if (!String(s[key] || "").trim()) errs.push(`${label} cannot be empty.`);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.contactEmail || "")) errs.push("Contact email is not valid.");
    if (s.gscVerification && !/^[A-Za-z0-9_-]{10,120}$/.test(s.gscVerification)) errs.push("Search Console verification code looks invalid. Paste only the content value, without spaces or quotes.");
    for (const key of ["instagram", "youtube", "x"]) {
      const v = s.social?.[key];
      if (v && !/^https:\/\//i.test(v)) errs.push(`${key === "x" ? "X / Twitter" : key[0].toUpperCase() + key.slice(1)} URL must start with https://`);
    }
    if (errs.length) { state.contentError = errs[0]; render(); toast(errs[0], "error"); return; }
    state.contentError = "";
    setBusy("Saving site text…");
    try {
      const res = await commitChanges([{ path: "content/site.json", content: JSON.stringify(state.site, null, 2) + "\n" }], "content: update site text and settings");
      setBusy(null);
      await afterCommit(res, "Updated site text");
    } catch (err) { setBusy(null); authFail(err); state.contentError = err.message || "Could not save the site text."; render(); toast(state.contentError, "error"); }
  }
  async function togglePublish(slug) {
    const g = state.games.find((x) => x.slug === slug); if (!g) return;
    if (g.published && !confirm(`Unpublish "${g.title}"? Its page will disappear from the live site after the next build.`)) return;
    const now = new Date().toISOString();
    g.published = !g.published; g.updatedAt = now; if (g.published && !g.publishedAt) g.publishedAt = now;
    setBusy(g.published ? "Publishing game…" : "Unpublishing game…");
    try {
      const res = await commitChanges([{ path: "content/games.json", content: JSON.stringify(state.games, null, 2) + "\n" }], `game: ${g.published ? "publish" : "unpublish"} "${g.title}"`);
      setBusy(null); await afterCommit(res, `${g.published ? "Published" : "Unpublished"} ${g.title}`);
    } catch (err) { setBusy(null); authFail(err); await loadContent(); render(); toast(err.message || "Could not update the game.", "error"); }
  }
  async function deleteGame(slug) {
    const idx = state.games.findIndex((g) => g.slug === slug); if (idx < 0) return;
    const [removed] = state.games.splice(idx, 1);
    setBusy("Deleting game…");
    try {
      const res = await commitChanges([{ path: "content/games.json", content: JSON.stringify(state.games, null, 2) + "\n" }], `game: delete "${removed.title}"`);
      setBusy(null); await afterCommit(res, `Deleted ${removed.title}`);
    } catch (err) { setBusy(null); authFail(err); await loadContent(); render(); toast(err.message || "Could not delete the game.", "error"); }
  }
  async function mutateSite(fn, message, busyText) {
    fn();
    setBusy(busyText);
    try { const res = await commitChanges([{ path: "content/site.json", content: JSON.stringify(state.site, null, 2) + "\n" }], message); setBusy(null); await afterCommit(res, message); }
    catch (err) { setBusy(null); authFail(err); await loadContent(); render(); toast(err.message || "Could not save that change.", "error"); }
  }

  /* -------------------------------------------------------------- events */
  function markDirty() {
    if (state.dirty) return;
    state.dirty = true;
    $$("[data-save-state]").forEach((el) => { el.textContent = "Unsaved changes"; el.classList.add("is-dirty"); });
  }
  async function switchTab(tab) {
    if (!TAB_META[tab] || tab === state.tab) return;
    if (state.dirty) {
      if (!confirm("You have unsaved changes. Discard them and switch tabs?")) return;
      try { await loadContent(); } catch (err) { toast(err.message || "Could not reload content.", "error"); return; }
      state.dirty = false; state.contentError = "";
    }
    closeModal(true); state.tab = tab; render();
    if (tab === "overview" || tab === "publishing") loadRuns(true);
  }
  async function handleClick(e) {
    const tabEl = e.target.closest("[data-tab]");
    if (tabEl) { e.preventDefault(); switchTab(tabEl.dataset.tab); return; }
    const modalBackdrop = e.target.closest("[data-modal-backdrop]");
    if (modalBackdrop && e.target === modalBackdrop) { closeModal(); return; }
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const action = el.dataset.action;
    const slug = el.dataset.slug; const id = el.dataset.id;
    if (action === "logout") return logout();
    if (action === "close-modal") return closeModal();
    if (action === "new-game") return openGameEditor(null);
    if (action === "edit-game") return openGameEditor(slug);
    if (action === "save-game") return saveGameFromEditor();
    if (action === "delete-game") { state.modal = { type: "confirm-delete", slug }; return renderModal(); }
    if (action === "confirm-delete") return deleteGame(slug);
    if (action === "toggle-publish") return togglePublish(slug);
    if (action === "new-banner") { if ((state.site.banners || []).length >= 6) return toast("Six banners is the maximum. Delete one first.", "error"); return openBannerEditor(null); }
    if (action === "edit-banner") return openBannerEditor(id);
    if (action === "save-banner") return saveBannerFromEditor();
    if (action === "delete-banner") {
      const b = state.site.banners.find((x) => x.id === id); if (!b || !confirm(`Delete the banner "${b.title}"?`)) return;
      return mutateSite(() => { state.site.banners = state.site.banners.filter((x) => x.id !== id); }, `content: delete banner "${b.title}"`, "Deleting banner…");
    }
    if (action === "toggle-banner") {
      const b = state.site.banners.find((x) => x.id === id); if (!b) return;
      return mutateSite(() => { b.active = b.active === false; }, `content: ${b.active ? "show" : "hide"} banner "${b.title}"`, "Updating banner…");
    }
    if (action === "move-banner") {
      const dir = el.dataset.dir === "up" ? -1 : 1; const list = state.site.banners; const i = list.findIndex((x) => x.id === id); const j = i + dir;
      if (i < 0 || j < 0 || j >= list.length) return;
      return mutateSite(() => { [list[i], list[j]] = [list[j], list[i]]; }, "content: reorder banners", "Reordering banners…");
    }
    if (action === "new-category") return openCategoryEditor(null);
    if (action === "edit-category") return openCategoryEditor(id);
    if (action === "save-category") return saveCategoryFromEditor();
    if (action === "delete-category") {
      const c = state.site.categories.find((x) => x.id === id); if (!c) return;
      const count = state.games.filter((g) => g.category === id).length;
      if (count) return toast(`Move or delete the ${count} game${count === 1 ? "" : "s"} in ${c.name} first.`, "error");
      if (!confirm(`Delete the category "${c.name}"?`)) return;
      return mutateSite(() => { state.site.categories = state.site.categories.filter((x) => x.id !== id); }, `content: delete category "${c.name}"`, "Deleting category…");
    }
    if (action === "refresh-runs") { await loadRuns(false); return toast("Publishing status refreshed.", "success"); }
  }
  function handleInput(e) {
    const t = e.target;
    if (t.matches("[data-games-search]")) { state.gamesQuery = t.value; renderGameRows(); return; }
    if (t.matches("[data-games-status]")) { state.gamesStatus = t.value; renderGameRows(); return; }
    if (t.matches("[data-site-field]")) {
      let v = t.type === "checkbox" ? t.checked : t.value;
      setPath(state.site, t.dataset.siteField, v);
      if (state.contentError) { state.contentError = ""; const errEl = $(".content-error"); if (errEl) errEl.remove(); }
      markDirty(); return;
    }
    if (t.matches("[data-game-field]") && state.editor) {
      const e = state.editor; const f = t.dataset.gameField; let v = t.type === "checkbox" ? t.checked : t.value;
      if (f === "tags") v = String(v).split(",").map((s) => s.trim()).filter(Boolean).slice(0, 8);
      if (f === "downloadType") { e[f] = v; if (v === "file" && e.downloadUrl && /^https?:\/\//i.test(e.downloadUrl)) { e.downloadUrl = ""; e.fileName = ""; } if (v === "external") { e._downloadFile = null; } renderModal(); return; }
      e[f] = v;
      if (f === "title" && !e._slugTouched) { e.slug = slugify(v); const s = $("#g-slug"); if (s) s.value = e.slug; }
      if (f === "slug") e._slugTouched = true;
      if (e._error) { e._error = ""; const errEl = $(".modal .form-error"); if (errEl) errEl.remove(); }
      return;
    }
    if (t.matches("[data-banner-field]") && state.bannerEditor) {
      const b = state.bannerEditor; b[t.dataset.bannerField] = t.type === "checkbox" ? t.checked : t.value;
      if (b._error) { b._error = ""; const errEl = $(".modal .form-error"); if (errEl) errEl.remove(); }
      return;
    }
    if (t.matches("[data-cat-field]") && state.catEditor) {
      const c = state.catEditor; const f = t.dataset.catField; c[f] = t.value;
      if (f === "name" && !c._slugTouched) { c.slug = slugify(t.value); const s = $("#c-slug"); if (s) s.value = c.slug; }
      if (f === "slug") c._slugTouched = true;
      if (f === "color") { const other = $$('[data-cat-field="color"]', $(".modal")).find((x) => x !== t); if (other) other.value = t.value; }
      if (c._error) { c._error = ""; const errEl = $(".modal .form-error"); if (errEl) errEl.remove(); }
      return;
    }
    if (t.matches("[data-cover-input]") && state.editor) {
      const f = t.files?.[0]; if (!f) return; const e = state.editor;
      if (!["image/png", "image/jpeg", "image/webp"].includes(f.type)) { e._error = "Cover must be a JPG, PNG or WebP image."; renderModal(); return; }
      if (f.size > 5 * 1024 * 1024) { e._error = "Cover image must be 5 MB or smaller."; renderModal(); return; }
      e._coverFile = f; e._coverPreview = URL.createObjectURL(f); e._error = "";
      const prev = $("[data-cover-preview]"); if (prev) { const img = document.createElement("img"); img.src = e._coverPreview; img.alt = "Cover preview"; img.dataset.coverPreview = ""; prev.replaceWith(img); }
      const name = $("[data-cover-name]"); if (name) name.textContent = `${f.name} · ${fmtBytes(f.size)}`;
      return;
    }
    if (t.matches("[data-file-input]") && state.editor) {
      const f = t.files?.[0]; if (!f) return; const e = state.editor;
      if (!/\.(apk|zip)$/i.test(f.name)) { e._error = "Uploaded game files must be .apk or .zip."; renderModal(); return; }
      if (f.size > 2 * 1024 * 1024 * 1024) { e._error = "Game files must be 2 GB or smaller."; renderModal(); return; }
      e._downloadFile = f; e.fileName = f.name; e.fileSize = fmtBytes(f.size); e.fileSizeBytes = f.size; e._uploadProgress = 0; e._error = "";
      renderModal();
      const size = $("#g-size"); if (size) size.value = e.fileSize;
      return;
    }
    if (t.matches("[data-banner-image-input]") && state.bannerEditor) {
      const f = t.files?.[0]; if (!f) return; const b = state.bannerEditor;
      if (!["image/png", "image/jpeg", "image/webp"].includes(f.type)) { b._error = "Banner image must be JPG, PNG or WebP."; renderModal(); return; }
      if (f.size > 5 * 1024 * 1024) { b._error = "Banner image must be 5 MB or smaller."; renderModal(); return; }
      b._imageFile = f; b._imagePreview = URL.createObjectURL(f); b._error = "";
      const prev = $("[data-banner-preview]"); if (prev) { const img = document.createElement("img"); img.src = b._imagePreview; img.alt = "Banner preview"; img.dataset.bannerPreview = ""; prev.replaceWith(img); }
      const name = $("[data-banner-image-name]"); if (name) name.textContent = `${f.name} · ${fmtBytes(f.size)}`;
    }
  }
  async function handleSubmit(e) {
    const form = e.target;
    if (form.matches("[data-login-form]")) {
      e.preventDefault();
      const input = $("#admin-token", form); const btn = $("button[type=submit]", form); const errEl = $("[data-login-error]", form);
      const candidate = input?.value || "";
      if (!candidate.trim()) { if (errEl) errEl.textContent = "Paste your GitHub fine-grained token to continue."; input?.focus(); return; }
      if (btn) { btn.disabled = true; btn.textContent = "Checking…"; }
      if (errEl) errEl.textContent = "";
      try { await doLogin(candidate); }
      catch (err) { token = ""; sessionStorage.removeItem(TOKEN_KEY); state.loginError = err.message || "Sign in failed."; render(); }
      return;
    }
    if (form.matches("[data-content-form]")) { e.preventDefault(); await saveContent(); }
  }

  function render() {
    if (!state.user) { root.innerHTML = loginView(); return; }
    root.innerHTML = shellView();
    renderModal();
  }

  root.addEventListener("click", (e) => { handleClick(e).catch((err) => { console.error(err); toast(err.message || "Something went wrong.", "error"); }); });
  root.addEventListener("input", handleInput);
  root.addEventListener("change", handleInput);
  root.addEventListener("submit", (e) => { handleSubmit(e).catch((err) => { console.error(err); toast(err.message || "Something went wrong.", "error"); }); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.modal) closeModal(); });
  window.addEventListener("beforeunload", (e) => { if (state.dirty) { e.preventDefault(); e.returnValue = ""; } });

  /* ---------------------------------------------------------------- boot */
  (async () => {
    if (!token) { render(); return; }
    try { await doLogin(token); }
    catch (err) { authFail(err); token = ""; sessionStorage.removeItem(TOKEN_KEY); state.loginError = err.status === 401 || err.status === 403 ? "Your saved admin token is no longer valid. Create a new fine-grained token and sign in again." : (err.message || "Could not sign in."); render(); }
  })();
})();
