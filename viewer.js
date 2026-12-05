(() => {
  "use strict";

  const CATEGORY_LABELS = {
    wall_hug: "Wall Hug",
    direction_rule: "Direction Rule",
    visual_tell: "Visual Tell",
    landmark_cue: "Landmark Cue",
    layout_variant: "Layout Variant",
    checkpoint_trick: "Checkpoint Trick",
    routing_skip: "Routing / Skip",
    quest_order: "Quest Order",
    town_portal_trick: "Portal / Logout",
  };

  const state = {
    data: null,
    search: "",
    act: "all",
    video: "all",
    categories: new Set(),
    contradictionsOnly: false,
    expandAllQuotes: false,
  };

  const els = {
    headerMeta: document.getElementById("header-meta"),
    datasetSummary: document.getElementById("dataset-summary"),
    sidebarNav: document.getElementById("sidebar-nav"),
    actSelect: document.getElementById("act-select"),
    videoSelect: document.getElementById("video-select"),
    categoryChips: document.getElementById("category-chips"),
    searchInput: document.getElementById("search-input"),
    contradictionsOnly: document.getElementById("contradictions-only"),
    toggleAllQuotesBtn: document.getElementById("toggle-all-quotes-btn"),
    resetFiltersBtn: document.getElementById("reset-filters-btn"),
    resultsCount: document.getElementById("results-count"),
    statusAnnouncer: document.getElementById("status-announcer"),
    strategiesRoot: document.getElementById("strategies-root"),
    openSourcesBtn: document.getElementById("open-sources-btn"),
    sourcesDialog: document.getElementById("sources-dialog"),
    sourcesDialogBody: document.getElementById("sources-dialog-body"),
    jsonFileInput: document.getElementById("json-file-input"),
    themeToggleBtn: document.getElementById("theme-toggle-btn"),
    filterForm: document.getElementById("filter-form"),
  };

  function safeHttpUrl(raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.href;
      }
    } catch (_) {}
    return null;
  }

  function formatSeconds(sec) {
    const total = Math.max(0, Number(sec) || 0);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = Math.floor(total % 60);
    if (h > 0) {
      return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function formatDuration(sec) {
    const total = Math.max(0, Number(sec) || 0);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m`;
    return `${total}s`;
  }

  function slugify(str) {
    return String(str)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function initThemeToggle() {
    const meta = document.querySelector('meta[name="color-scheme"]');
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

    els.themeToggleBtn.addEventListener("click", () => {
      const sysIsDark = mediaQuery.matches;
      const current = meta.content === "dark" || meta.content === "light"
        ? meta.content
        : (sysIsDark ? "dark" : "light");
      const target = current === "dark" ? "light" : "dark";
      const matchesSys = (target === "dark") === sysIsDark;

      try {
        if (matchesSys) {
          localStorage.removeItem("color-scheme");
        } else {
          localStorage.setItem("color-scheme", target);
        }
      } catch (_) {}

      meta.content = matchesSys ? "light dark" : target;
    });

    window.addEventListener("storage", (e) => {
      if (e.key === "color-scheme") {
        meta.content = e.newValue === "light" || e.newValue === "dark" ? e.newValue : "light dark";
      }
    });
  }

  let announceTimer = null;
  function announceStatus(message) {
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      els.statusAnnouncer.textContent = message;
    }, 300);
  }

  function collectFilterOptions(data) {
    const acts = Object.keys(data.acts || {});
    els.actSelect.replaceChildren(new Option("All Acts", "all"));
    for (const act of acts) {
      els.actSelect.appendChild(new Option(act, act));
    }

    const videos = data.metadata?.videos || [];
    els.videoSelect.replaceChildren(new Option("All videos", "all"));
    for (const v of videos) {
      const label = `${v.channel}: ${v.title}`;
      els.videoSelect.appendChild(new Option(label, v.video_id));
    }

    const catCounts = new Map();
    for (const actObj of Object.values(data.acts || {})) {
      const allEntries = [
        ...(actObj.act_general || []),
        ...Object.values(actObj.zones || {}).flat(),
      ];
      for (const tip of allEntries) {
        for (const c of tip.categories || []) {
          catCounts.set(c, (catCounts.get(c) || 0) + 1);
        }
      }
    }

    els.categoryChips.replaceChildren();
    const sortedCats = Array.from(catCounts.entries()).sort((a, b) => b[1] - a[1]);
    for (const [cat, count] of sortedCats) {
      const btn = el("button", "chip-btn", `${CATEGORY_LABELS[cat] || cat} (${count})`);
      btn.type = "button";
      btn.setAttribute("aria-pressed", state.categories.has(cat) ? "true" : "false");
      btn.addEventListener("click", () => {
        if (state.categories.has(cat)) {
          state.categories.delete(cat);
          btn.setAttribute("aria-pressed", "false");
        } else {
          state.categories.add(cat);
          btn.setAttribute("aria-pressed", "true");
        }
        renderStrategies();
      });
      els.categoryChips.appendChild(btn);
    }
  }

  function tipMatchesFilters(tip, actName, zoneName) {
    if (state.contradictionsOnly && !tip.has_contradiction) {
      return false;
    }

    if (state.video !== "all") {
      const hasVid = (tip.sources || []).some((s) => s.video_id === state.video);
      if (!hasVid) return false;
    }

    if (state.categories.size > 0) {
      const tipCats = tip.categories || [];
      const hasAny = Array.from(state.categories).some((c) => tipCats.includes(c));
      if (!hasAny) return false;
    }

    if (state.search) {
      const q = state.search;
      const haystack = [
        actName,
        zoneName,
        tip.tip,
        tip.contradiction_note || "",
        ...(tip.categories || []),
        ...(tip.sources || []).map((s) => `${s.channel} ${s.video_title} ${s.verbatim_snippet}`),
      ]
        .join("\n")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  }

  function buildTipCard(tip) {
    const li = el("li", `tip-card${tip.has_contradiction ? " is-contradiction" : ""}`);

    const textP = el("p", "tip-text", tip.tip);
    li.appendChild(textP);

    if (tip.has_contradiction) {
      const warn = el("div", "contradiction-banner");
      const strong = el("strong", null, "Contradiction / Nuance: ");
      warn.appendChild(strong);
      warn.appendChild(
        document.createTextNode(
          tip.contradiction_note || "Conflicting advice exists across sources for this zone."
        )
      );
      li.appendChild(warn);
    }

    const metaRow = el("div", "tip-meta-row");
    for (const cat of tip.categories || []) {
      metaRow.appendChild(el("span", "tag-pill", CATEGORY_LABELS[cat] || cat));
    }
    li.appendChild(metaRow);

    const sources = tip.sources || [];
    const details = el("details", "quotes-details");
    if (state.expandAllQuotes) details.open = true;

    const summary = el(
      "summary",
      null,
      `${sources.length} source quote${sources.length === 1 ? "" : "s"} & timestamp${sources.length === 1 ? "" : "s"}`
    );
    details.appendChild(summary);

    const sourceList = el("ul", "source-list");
    for (const src of sources) {
      const sLi = el("li", "source-item");
      const sHeader = el("div", "source-header");

      const leftSpan = el("span");
      leftSpan.appendChild(el("span", "source-channel", src.channel || "Unknown"));
      leftSpan.appendChild(
        document.createTextNode(` · ${src.video_title || src.video_id} (${src.published_at || ""})`)
      );
      sHeader.appendChild(leftSpan);

      const safeUrl = safeHttpUrl(src.timestamp_url);
      if (safeUrl) {
        const link = el("a", null, `Watch at ${formatSeconds(src.timestamp_seconds)}`);
        link.href = safeUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        sHeader.appendChild(link);
      }
      sLi.appendChild(sHeader);

      const bq = el("blockquote", "source-quote", src.verbatim_snippet || "");
      sLi.appendChild(bq);
      sourceList.appendChild(sLi);
    }

    details.appendChild(sourceList);
    li.appendChild(details);
    return li;
  }

  function renderSidebar(filteredActs) {
    const ul = el("ul", "nav-act-list");

    for (const actEntry of filteredActs) {
      const actLi = el("li");
      const actAnchor = el("a", "nav-act-link");
      actAnchor.href = `#${actEntry.anchorId}`;
      actAnchor.appendChild(el("span", null, actEntry.act));
      actAnchor.appendChild(el("span", "nav-count", String(actEntry.totalTips)));
      actLi.appendChild(actAnchor);

      const zoneUl = el("ul", "nav-zone-list");
      for (const z of actEntry.sections) {
        const zLi = el("li");
        const zAnchor = el("a", "nav-zone-link");
        zAnchor.href = `#${z.anchorId}`;

        const nameSpan = el("span");
        if (z.hasContradiction) {
          const warnDot = el("span", "nav-warn-dot", "!");
          warnDot.title = "Contains flagged contradiction or nuance";
          nameSpan.appendChild(warnDot);
        }
        nameSpan.appendChild(document.createTextNode(z.name));
        zAnchor.appendChild(nameSpan);
        zAnchor.appendChild(el("span", "nav-count", String(z.tips.length)));
        zLi.appendChild(zAnchor);
        zoneUl.appendChild(zLi);
      }

      actLi.appendChild(zoneUl);
      ul.appendChild(actLi);
    }

    if (filteredActs.length === 0) {
      els.sidebarNav.replaceChildren(el("p", "muted-note", "No matching zones."));
    } else {
      els.sidebarNav.replaceChildren(ul);
    }
  }

  function renderStrategies() {
    if (!state.data) return;

    const filteredActs = [];
    let visibleTipTotal = 0;
    let visibleZoneTotal = 0;

    for (const [actName, actObj] of Object.entries(state.data.acts || {})) {
      if (state.act !== "all" && state.act !== actName) continue;

      const sections = [];
      const actGeneral = (actObj.act_general || []).filter((t) =>
        tipMatchesFilters(t, actName, "Act General")
      );
      if (actGeneral.length > 0) {
        sections.push({
          name: actName === "Campaign General" ? "Campaign-Wide Rules" : "Act General",
          anchorId: `${slugify(actName)}-general`,
          tips: actGeneral,
          hasContradiction: actGeneral.some((t) => t.has_contradiction),
        });
      }

      for (const [zoneName, zoneTips] of Object.entries(actObj.zones || {})) {
        const matched = zoneTips.filter((t) => tipMatchesFilters(t, actName, zoneName));
        if (matched.length > 0) {
          sections.push({
            name: zoneName,
            anchorId: `${slugify(actName)}-${slugify(zoneName)}`,
            tips: matched,
            hasContradiction: matched.some((t) => t.has_contradiction),
          });
        }
      }

      if (sections.length > 0) {
        const totalTips = sections.reduce((acc, s) => acc + s.tips.length, 0);
        visibleTipTotal += totalTips;
        visibleZoneTotal += sections.length;
        filteredActs.push({
          act: actName,
          anchorId: `act-${slugify(actName)}`,
          totalTips,
          sections,
        });
      }
    }

    renderSidebar(filteredActs);

    const statusMsg = `Showing ${visibleTipTotal} tip${visibleTipTotal === 1 ? "" : "s"} across ${visibleZoneTotal} section${visibleZoneTotal === 1 ? "" : "s"}`;
    els.resultsCount.textContent = statusMsg;
    announceStatus(statusMsg);

    if (filteredActs.length === 0) {
      const empty = el("div", "empty-state");
      empty.appendChild(el("p", null, "No strategies match your current filters."));
      els.strategiesRoot.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const actEntry of filteredActs) {
      const actSec = el("section", "act-section");
      actSec.id = actEntry.anchorId;

      const h2 = el("h2", "act-heading");
      h2.appendChild(el("span", null, actEntry.act));
      h2.appendChild(
        el("span", "act-count", `${actEntry.totalTips} tip${actEntry.totalTips === 1 ? "" : "s"}`)
      );
      actSec.appendChild(h2);

      for (const z of actEntry.sections) {
        const zSec = el("section", "zone-section");
        zSec.id = z.anchorId;

        const h3 = el("h3", "zone-heading");
        h3.appendChild(el("span", null, z.name));
        h3.appendChild(el("span", "zone-badge", `${z.tips.length}`));
        zSec.appendChild(h3);

        const list = el("ul", "tip-list");
        for (const tip of z.tips) {
          list.appendChild(buildTipCard(tip));
        }
        zSec.appendChild(list);
        actSec.appendChild(zSec);
      }

      frag.appendChild(actSec);
    }

    els.strategiesRoot.replaceChildren(frag);
    syncExpandAllButton();
  }

  function renderSourcesDialog(data) {
    const meta = data.metadata || {};
    const stats = meta.stats || {};
    const frag = document.createDocumentFragment();

    const overview = el(
      "p",
      "muted-note",
      `Window: ${meta.date_window?.from || "?"} to ${meta.date_window?.to || "?"} · ` +
        `${stats.videos_analyzed || 0} videos analyzed · ${stats.final_unique_tips || 0} unique tips · ` +
        `${stats.total_source_citations || 0} timestamped citations`
    );
    frag.appendChild(overview);

    const skipped = meta.skipped_videos || [];
    if (skipped.length > 0) {
      const skipBox = el("div", "contradiction-banner");
      skipBox.appendChild(el("strong", null, "Skipped (no English captions): "));
      for (const s of skipped) {
        const url = safeHttpUrl(s.url);
        if (url) {
          const a = el("a", null, `${s.title} (${formatDuration(s.duration_seconds)})`);
          a.href = url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          skipBox.appendChild(a);
        } else {
          skipBox.appendChild(document.createTextNode(s.title));
        }
      }
      frag.appendChild(skipBox);
    }

    const table = el("table", "videos-table");
    const caption = el("caption", "visually-hidden", "Analyzed YouTube videos");
    table.appendChild(caption);

    const thead = el("thead");
    const trHead = el("tr");
    for (const col of ["Date", "Channel", "Title", "Duration", "Words"]) {
      const th = el("th", null, col);
      th.scope = "col";
      trHead.appendChild(th);
    }
    thead.appendChild(trHead);
    table.appendChild(thead);

    const tbody = el("tbody");
    for (const v of meta.videos || []) {
      const tr = el("tr");
      tr.appendChild(el("td", null, v.published_at || ""));
      tr.appendChild(el("td", null, v.channel || ""));

      const tdTitle = el("td");
      const url = safeHttpUrl(v.url);
      if (url) {
        const a = el("a", null, v.title);
        a.href = url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        tdTitle.appendChild(a);
      } else {
        tdTitle.textContent = v.title;
      }
      tr.appendChild(tdTitle);

      tr.appendChild(el("td", null, formatDuration(v.duration_seconds)));
      tr.appendChild(el("td", null, (v.word_count || 0).toLocaleString()));
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    frag.appendChild(table);

    els.sourcesDialogBody.replaceChildren(frag);
  }

  function loadDataset(data) {
    state.data = data;
    const stats = data.metadata?.stats || {};
    const win = data.metadata?.date_window || {};
    els.headerMeta.textContent = `Offline viewer · ${win.from || ""} to ${win.to || ""}`;
    els.datasetSummary.textContent =
      `${stats.final_unique_tips || 0} deduplicated tips from ${stats.videos_analyzed || 0} videos ` +
      `(${stats.total_source_citations || 0} timestamped quotes, ${stats.contradicting_tips_count || 0} flagged nuances).`;

    collectFilterOptions(data);
    renderSourcesDialog(data);
    renderStrategies();
  }

  function syncExpandAllButton() {
    const detailsList = els.strategiesRoot.querySelectorAll("details.quotes-details");
    const allOpen = detailsList.length > 0 && Array.from(detailsList).every((d) => d.open);
    els.toggleAllQuotesBtn.setAttribute("aria-expanded", String(allOpen));
  }

  function bindEvents() {
    els.filterForm.addEventListener("submit", (e) => e.preventDefault());

    els.searchInput.addEventListener("input", () => {
      state.search = els.searchInput.value.trim().toLowerCase();
      renderStrategies();
    });

    els.actSelect.addEventListener("change", () => {
      state.act = els.actSelect.value;
      renderStrategies();
    });

    els.videoSelect.addEventListener("change", () => {
      state.video = els.videoSelect.value;
      renderStrategies();
    });

    els.contradictionsOnly.addEventListener("change", () => {
      state.contradictionsOnly = els.contradictionsOnly.checked;
      renderStrategies();
    });

    els.toggleAllQuotesBtn.addEventListener("click", () => {
      const expand = els.toggleAllQuotesBtn.getAttribute("aria-expanded") !== "true";
      state.expandAllQuotes = expand;
      for (const d of els.strategiesRoot.querySelectorAll("details.quotes-details")) {
        d.open = expand;
      }
      syncExpandAllButton();
    });

    els.strategiesRoot.addEventListener(
      "toggle",
      (e) => {
        if (e.target.matches("details.quotes-details")) {
          syncExpandAllButton();
        }
      },
      { capture: true }
    );

    els.resetFiltersBtn.addEventListener("click", () => {
      state.search = "";
      state.act = "all";
      state.video = "all";
      state.categories.clear();
      state.contradictionsOnly = false;
      els.searchInput.value = "";
      els.actSelect.value = "all";
      els.videoSelect.value = "all";
      els.contradictionsOnly.checked = false;
      for (const chip of els.categoryChips.querySelectorAll(".chip-btn")) {
        chip.setAttribute("aria-pressed", "false");
      }
      renderStrategies();
    });

    els.openSourcesBtn.addEventListener("click", () => {
      els.sourcesDialog.showModal();
    });

    els.jsonFileInput.addEventListener("change", async () => {
      const file = els.jsonFileInput.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        loadDataset(parsed);
      } catch (err) {
        els.resultsCount.textContent = `Could not parse JSON file: ${err.message}`;
      }
    });

    document.addEventListener("keydown", (e) => {
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)
      ) {
        e.preventDefault();
        els.searchInput.focus();
      }
    });
  }

  async function boot() {
    initThemeToggle();
    bindEvents();

    if (window.POE2_STRATEGIES) {
      loadDataset(window.POE2_STRATEGIES);
      return;
    }

    try {
      const resp = await fetch("data/poe2_zone_strategies.json");
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      loadDataset(await resp.json());
    } catch (_) {
      els.datasetSummary.textContent =
        "Could not auto-load data/poe2_zone_strategies.js. Use the 'Load JSON' button above to select data/poe2_zone_strategies.json.";
    }
  }

  boot();
})();
