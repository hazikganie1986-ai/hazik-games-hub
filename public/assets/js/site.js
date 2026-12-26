/* Hazik Games Hub — public site behaviour (no dependencies). */
(() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const meta = (name) => $(`meta[name="${name}"]`)?.content || "";
  const BASE = meta("hg-base").replace(/\/+$/, "");
  const url = (p = "") => `${BASE}/${String(p).replace(/^\/+/, "")}`;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ------------------------------------------------------------ header */
  const header = $("#site-header");
  const onScroll = () => header?.classList.toggle("scrolled", window.scrollY > 8);
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  const announceDismiss = $("[data-announce-dismiss]");
  if (sessionStorage.getItem("hg-announce-dismissed") === "1") document.body.classList.add("announce-hidden");
  announceDismiss?.addEventListener("click", () => {
    document.body.classList.add("announce-hidden");
    sessionStorage.setItem("hg-announce-dismissed", "1");
  });

  const navToggle = $("[data-nav-toggle]");
  const mobilePanel = $("[data-mobile-panel]");
  const setNav = (open) => {
    if (!navToggle || !mobilePanel) return;
    navToggle.setAttribute("aria-expanded", String(open));
    navToggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    mobilePanel.classList.toggle("open", open);
    document.body.classList.toggle("nav-open", open);
  };
  navToggle?.addEventListener("click", () => setNav(navToggle.getAttribute("aria-expanded") !== "true"));
  $$("a", mobilePanel).forEach((a) => a.addEventListener("click", () => setNav(false)));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") setNav(false); });

  /* ------------------------------------------------------------ reveal */
  const revealItems = $$(".reveal");
  if ("IntersectionObserver" in window && !reduceMotion) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("in");
          io.unobserve(entry.target);
        }
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.06 });
    revealItems.forEach((el) => { el.classList.add("will-reveal"); io.observe(el); });
  } else {
    revealItems.forEach((el) => el.classList.add("in"));
  }

  /* ------------------------------------------------------------- hero */
  const hero = $("[data-hero]");
  if (hero) {
    const track = $("[data-hero-track]", hero);
    const slides = $$("[data-hero-slide]", hero);
    const dots = $$("[data-hero-dot]");
    const controls = $(".hero-controls");
    let index = 0;
    let timer = null;
    let paused = false;

    const show = (next) => {
      if (!slides.length) return;
      index = (next + slides.length) % slides.length;
      track.style.transform = `translateX(-${index * 100}%)`;
      slides.forEach((slide, i) => {
        const active = i === index;
        slide.setAttribute("aria-hidden", String(!active));
        slide.inert = !active;
      });
      dots.forEach((dot, i) => {
        dot.classList.toggle("active", i === index);
        dot.setAttribute("aria-selected", String(i === index));
      });
    };
    const stop = () => { if (timer) clearInterval(timer); timer = null; };
    const start = () => {
      stop();
      if (reduceMotion || slides.length < 2 || paused || document.hidden) return;
      timer = setInterval(() => show(index + 1), 6500);
    };

    show(0);
    start();
    $("[data-hero-prev]")?.addEventListener("click", () => { show(index - 1); start(); });
    $("[data-hero-next]")?.addEventListener("click", () => { show(index + 1); start(); });
    dots.forEach((dot, i) => dot.addEventListener("click", () => { show(i); start(); }));
    hero.addEventListener("mouseenter", () => { paused = true; stop(); });
    hero.addEventListener("mouseleave", () => { paused = false; start(); });
    hero.addEventListener("focusin", () => { paused = true; stop(); });
    hero.addEventListener("focusout", () => { paused = false; start(); });
    document.addEventListener("visibilitychange", start);
    if (slides.length < 2 && controls) controls.hidden = true;

    // swipe
    let startX = null;
    hero.addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse") startX = e.clientX; });
    hero.addEventListener("pointerup", (e) => {
      if (startX === null) return;
      const dx = e.clientX - startX;
      startX = null;
      if (Math.abs(dx) > 45) { show(index + (dx < 0 ? 1 : -1)); start(); }
    });
  }

  /* ---------------------------------------------------------- filtering */
  const filterForm = $("[data-filter-form]");
  const grid = $("[data-game-grid]");
  if (filterForm && grid) {
    const cards = $$("[data-game-card]", grid);
    const search = $("[data-filter-search]", filterForm);
    const platform = $("[data-filter-platform]", filterForm);
    const sort = $("[data-filter-sort]", filterForm);
    const chips = $$("[data-filter-cat]", filterForm);
    const countEl = $("[data-results-count]");
    const empty = $("[data-empty]");
    const total = cards.length;
    const state = { q: "", category: "all", platform: "all", sort: "newest" };

    const params = new URLSearchParams(location.search);
    if (params.get("q")) state.q = params.get("q");
    if (params.get("category")) state.category = params.get("category");
    if (params.get("platform")) state.platform = params.get("platform");
    if (params.get("sort")) state.sort = params.get("sort");

    const validSort = ["newest", "popular", "az", "featured"];
    if (!validSort.includes(state.sort)) state.sort = "newest";
    const catIds = new Set(chips.map((c) => c.dataset.filterCat));
    if (!catIds.has(state.category)) state.category = "all";
    if (search) search.value = state.q;
    if (platform) platform.value = state.platform;
    if (sort) sort.value = state.sort;

    const syncUrl = () => {
      const p = new URLSearchParams();
      if (state.q) p.set("q", state.q);
      if (state.category !== "all") p.set("category", state.category);
      if (state.platform !== "all") p.set("platform", state.platform);
      if (state.sort !== "newest") p.set("sort", state.sort);
      const qs = p.toString();
      history.replaceState(null, "", `${location.pathname}${qs ? "?" + qs : ""}${location.hash}`);
    };

    const compare = (a, b) => {
      const da = Date.parse(a.dataset.date) || 0;
      const db = Date.parse(b.dataset.date) || 0;
      if (state.sort === "az") return a.dataset.title.localeCompare(b.dataset.title);
      if (state.sort === "popular") return (Number(b.dataset.popular) - Number(a.dataset.popular)) || db - da;
      if (state.sort === "featured") return (Number(b.dataset.featured) - Number(a.dataset.featured)) || db - da;
      return db - da;
    };

    const apply = () => {
      const q = state.q.trim().toLowerCase();
      let shown = 0;
      const ordered = [...cards].sort(compare);
      ordered.forEach((card) => {
        const haystack = `${card.dataset.title} ${card.dataset.tags} ${card.textContent}`.toLowerCase();
        const ok = (!q || haystack.includes(q)) && (state.category === "all" || card.dataset.category === state.category) && (state.platform === "all" || card.dataset.platform === state.platform);
        card.hidden = !ok;
        if (ok) shown += 1;
        grid.appendChild(card);
      });
      chips.forEach((chip) => {
        const active = chip.dataset.filterCat === state.category;
        chip.classList.toggle("active", active);
        chip.setAttribute("aria-pressed", String(active));
      });
      if (countEl) countEl.textContent = String(shown);
      if (empty) empty.hidden = shown !== 0;
      grid.hidden = shown === 0;
    };

    let debounce;
    search?.addEventListener("input", () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => { state.q = search.value; syncUrl(); apply(); }, 120);
    });
    platform?.addEventListener("change", () => { state.platform = platform.value; syncUrl(); apply(); });
    sort?.addEventListener("change", () => { state.sort = sort.value; syncUrl(); apply(); });
    chips.forEach((chip) => chip.addEventListener("click", () => { state.category = chip.dataset.filterCat; syncUrl(); apply(); }));
    $$("[data-filter-reset]").forEach((btn) => btn.addEventListener("click", () => {
      state.q = ""; state.category = "all"; state.platform = "all"; state.sort = "newest";
      if (search) search.value = "";
      if (platform) platform.value = "all";
      if (sort) sort.value = "newest";
      syncUrl(); apply();
    }));
    filterForm.addEventListener("submit", (e) => { e.preventDefault(); state.q = search?.value || ""; syncUrl(); apply(); });
    apply();
  }

  /* ---------------------------------------------------------- downloads */
  const panel = $("[data-download-panel]");
  const statusEl = $("[data-download-status]");
  const progressEl = $("[data-download-progress]");
  const barEl = $("[data-download-bar]");
  let downloading = false;

  const fmtBytes = (n) => {
    if (!Number.isFinite(n) || n <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : i === 1 ? 1 : 2)} ${units[i]}`;
  };
  const setStatus = (text) => { if (statusEl) statusEl.textContent = text; };
  const setProgress = (ratio) => {
    if (!progressEl || !barEl) return;
    progressEl.hidden = false;
    barEl.style.width = `${Math.max(0, Math.min(100, ratio * 100))}%`;
  };

  async function downloadLocal(link) {
    if (downloading) return;
    const href = link.dataset.downloadUrl || link.href;
    const fileName = link.dataset.fileName || "game.zip";
    downloading = true;
    setStatus("Starting download…");
    setProgress(0);
    try {
      const res = await fetch(href, { credentials: "same-origin" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const total = Number(res.headers.get("content-length")) || 0;
      let received = 0;
      let blob;
      if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        const chunks = [];
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.length;
          if (total > 0) {
            setProgress(received / total);
            setStatus(`Downloading ${fmtBytes(received)} of ${fmtBytes(total)}…`);
          } else {
            setStatus(`Downloading ${fmtBytes(received)}…`);
          }
        }
        blob = new Blob(chunks, { type: res.headers.get("content-type") || "application/octet-stream" });
      } else {
        blob = await res.blob();
        received = blob.size;
      }
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = fileName;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
      setProgress(1);
      setStatus(`Download complete — ${fmtBytes(received)} saved. Check your Downloads folder.`);
      setTimeout(() => { if (progressEl) progressEl.hidden = true; }, 5000);
    } catch (err) {
      console.warn("Progress download failed, falling back to direct navigation", err);
      setStatus("Progress view is unavailable for this file. Opening the download directly…");
      if (progressEl) progressEl.hidden = true;
      window.location.href = href;
    } finally {
      downloading = false;
    }
  }

  $$("[data-download]").forEach((link) => {
    link.addEventListener("click", (e) => {
      const type = link.dataset.downloadType || "file";
      const href = link.dataset.downloadUrl || link.href;
      let sameOrigin = false;
      try { sameOrigin = new URL(href, location.href).origin === location.origin; } catch { sameOrigin = false; }
      if (type === "file" && sameOrigin) {
        e.preventDefault();
        downloadLocal(link);
      } else {
        setStatus(type === "external" ? "Opening the publisher's download page in a new tab…" : "Opening the download link in a new tab…");
        if (progressEl) progressEl.hidden = true;
      }
    });
  });

  /* ------------------------------------------------------------ contact */
  const contactForm = $("[data-contact-form]");
  contactForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const email = contactForm.dataset.contactEmail || "";
    const name = $("#c-name", contactForm);
    const from = $("#c-email", contactForm);
    const topic = $("#c-topic", contactForm);
    const message = $("#c-message", contactForm);
    const status = $("[data-form-status]", contactForm);
    const fail = (field, text) => { if (status) status.textContent = text; field?.focus(); };
    if (!name.value.trim()) return fail(name, "Please add your name so the reply has a greeting.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from.value.trim())) return fail(from, "Please enter a valid email address.");
    if (message.value.trim().length < 10) return fail(message, "Please add a little more detail to your message (at least 10 characters).");
    const subject = `[Hazik Games Hub] ${topic.value} — ${name.value.trim()}`;
    const body = `Hi Hazik,\n\n${message.value.trim()}\n\n—\nName: ${name.value.trim()}\nEmail: ${from.value.trim()}\nTopic: ${topic.value}\nSent from: ${location.href}\n`;
    if (status) status.textContent = "Opening your email app with the message filled in…";
    window.location.href = `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  });

  /* -------------------------------------------------------- tiny helpers */
  // Keep the year in the footer honest without a build step dependency.
  const year = new Date().getFullYear();
  if (year !== 2026) $$(".footer-bottom span").forEach((el) => { if (el.textContent.includes("© 2026")) el.textContent = el.textContent.replace("© 2026", `© ${year}`); });

  // Make the base available to anything that needs it later.
  window.HG = Object.freeze({ base: BASE, url });
})();
