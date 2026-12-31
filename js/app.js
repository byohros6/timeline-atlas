/* Timeline Atlas — Main application controller (optimized, shareable, local-first) */

(function () {
  const BASEMAPS = {
    dark: "https://tiles.openfreemap.org/styles/dark",
    light: "https://tiles.openfreemap.org/styles/positron",
  };

  const state = {
    data: null,
    geomCache: [], // Pre-computed GeoJSON [lng, lat] coords per activity id
    geocodeCache: new Map(), // "lat,lng" -> short place name
    theme: "dark",
    unit: "km",
    view: "map",
    preset: "2026",
    dateFrom: "2026-01-01",
    dateTo: "2026-12-31",
    colorMode: "trip", // trip | mode | month | time | year
    colorSeed: 0,
    activeModes: new Set(MODE_ORDER),
    showVisits: true,
    showFlights: true,
    showHeatmap: false,
    showGlow: false, // OFF by default for crisp 60fps performance
    customLabels: loadCustomLabels(),
    lineOpacity: 0.82,
    lineWidth: 2.5,
    selectedTripId: null,
    filteredActivities: [],
    filteredVisits: [],
    modeStatsInRange: {},
    replayProgress: 1000,
    replayPlaying: false,
    replaySpeed: 3,
    replayRaf: null,
    sliderRaf: null,
    logPage: 1,
    logPageSize: 50,
    logSearch: "",
    logSort: "date-desc",
    mapReady: false,
  };

  let map = null;
  const $ = (id) => document.getElementById(id);

  // ==================== INIT ====================
  function init() {
    if (window.innerWidth <= 768) {
      $("sideRail")?.classList.add("collapsed");
    }
    initMap();
    bindUI();
    bindDragAndDrop();
    loadDefaultData();
  }

  function initMap() {
    map = new maplibregl.Map({
      container: "mapCanvas",
      style: BASEMAPS[state.theme],
      center: [-81.5, 22.0],
      zoom: 3.5,
      attributionControl: true,
      fadeDuration: 150,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

    map.on("load", () => {
      state.mapReady = true;
      setupMapLayers();
      if (state.data) {
        applyFiltersAndRender({ fit: true });
      }
    });
  }

  function restoreCustomLayersAfterStyleChange() {
    const apply = () => {
      if (!state.data) return;
      setupMapLayers();
      updatePaintStyles();
      renderMapData();
    };
    if (map.isStyleLoaded()) {
      apply();
    } else {
      map.once("styledata", () => {
        if (map.isStyleLoaded()) apply();
        else map.once("idle", apply);
      });
      map.once("style.load", apply);
    }
  }

  function setupMapLayers() {
    if (!map.getSource("routes")) {
      map.addSource("routes", { type: "geojson", data: emptyFC() });
    }
    if (!map.getSource("flights")) {
      map.addSource("flights", { type: "geojson", data: emptyFC() });
    }
    if (!map.getSource("visits")) {
      map.addSource("visits", { type: "geojson", data: emptyFC() });
    }
    if (!map.getSource("highlight")) {
      map.addSource("highlight", { type: "geojson", data: emptyFC() });
    }
    if (!map.getSource("highlight-pins")) {
      map.addSource("highlight-pins", { type: "geojson", data: emptyFC() });
    }
    if (!map.getSource("route-heat")) {
      map.addSource("route-heat", { type: "geojson", data: emptyFC() });
    }

    // Route density heatmap layer (off by default; shows hottest travel corridors)
    if (!map.getLayer("routes-heatmap")) {
      map.addLayer({
        id: "routes-heatmap",
        type: "heatmap",
        source: "route-heat",
        layout: { visibility: state.showHeatmap ? "visible" : "none" },
        paint: {
          "heatmap-weight": 1,
          "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 3, 0.7, 10, 1.4, 14, 2.2],
          "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 3, 12, 10, 20, 14, 28],
          "heatmap-opacity": 0.78,
          "heatmap-color": [
            "interpolate", ["linear"], ["heatmap-density"],
            0, "rgba(13, 20, 31, 0)",
            0.2, "rgba(56, 189, 248, 0.45)",
            0.5, "rgba(167, 139, 250, 0.7)",
            0.78, "rgba(255, 107, 74, 0.88)",
            1, "rgba(250, 204, 21, 1)",
          ],
        },
      });
    }

    // Optional soft glow layer (no expensive line-blur filter — wider low-opacity under-stroke)
    if (!map.getLayer("routes-glow")) {
      map.addLayer({
        id: "routes-glow",
        type: "line",
        source: "routes",
        layout: {
          "line-cap": "round",
          "line-join": "round",
          visibility: state.showGlow ? "visible" : "none",
        },
        paint: {
          "line-color": ["get", "color"],
          "line-width": state.lineWidth * 2.6,
          "line-opacity": state.lineOpacity * 0.2,
        },
      });
    }

    // Crisp single-pass ground routes
    if (!map.getLayer("routes-line")) {
      map.addLayer({
        id: "routes-line",
        type: "line",
        source: "routes",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": state.lineWidth,
          "line-opacity": state.lineOpacity,
        },
      });
    }

    // Flight arcs — dashed great circles
    if (!map.getLayer("flights-line")) {
      map.addLayer({
        id: "flights-line",
        type: "line",
        source: "flights",
        layout: {
          "line-cap": "round",
          "line-join": "round",
          visibility: state.showFlights ? "visible" : "none",
        },
        paint: {
          "line-color": ["get", "color"],
          "line-width": 1.8,
          "line-opacity": state.lineOpacity * 0.78,
          "line-dasharray": [3, 3],
        },
      });
    }

    // Visited places dots
    if (!map.getLayer("visits-circle")) {
      map.addLayer({
        id: "visits-circle",
        type: "circle",
        source: "visits",
        layout: { visibility: state.showVisits ? "visible" : "none" },
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 2, 10, 4, 14, 6.5],
          "circle-color": state.theme === "dark" ? "#E2E8F0" : "#1E293B",
          "circle-opacity": 0.4,
          "circle-stroke-width": 0.8,
          "circle-stroke-color": state.theme === "dark" ? "#0D141F" : "#FFFFFF",
        },
      });
    }

    // Selected trip highlight + start/end pins
    if (!map.getLayer("highlight-halo")) {
      map.addLayer({
        id: "highlight-halo",
        type: "line",
        source: "highlight",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": 11,
          "line-opacity": 0.42,
        },
      });
    }
    if (!map.getLayer("highlight-line")) {
      map.addLayer({
        id: "highlight-line",
        type: "line",
        source: "highlight",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": state.theme === "dark" ? "#FFFFFF" : "#0F172A",
          "line-width": 3.5,
          "line-opacity": 0.96,
        },
      });
    }
    if (!map.getLayer("highlight-pins-layer")) {
      map.addLayer({
        id: "highlight-pins-layer",
        type: "circle",
        source: "highlight-pins",
        paint: {
          "circle-radius": 6.5,
          "circle-color": ["get", "color"],
          "circle-stroke-width": 2,
          "circle-stroke-color": state.theme === "dark" ? "#0D141F" : "#FFFFFF",
        },
      });
    }

    // Bind click/hover once
    if (!map._atlasEventsBound) {
      map._atlasEventsBound = true;
      ["routes-line", "flights-line"].forEach((layerId) => {
        map.on("mouseenter", layerId, () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", layerId, () => (map.getCanvas().style.cursor = ""));
        map.on("click", layerId, (e) => {
          const feat = e.features?.[0];
          if (feat) selectTrip(feat.properties.id, true);
        });
      });
    }
  }

  function emptyFC() {
    return { type: "FeatureCollection", features: [] };
  }

  // ==================== DATA LOADING & GEOMETRY CACHE ====================
  async function loadDefaultData() {
    showLoading("Loading your Timeline Atlas…");
    try {
      const res = await fetch("data/timeline_data.json");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      onDataLoaded(data);
    } catch {
      // Friendly welcome screen on GitHub Pages when no personal data file is bundled
      showWelcome();
    }
  }

  function buildGeometryCache(activities) {
    const cache = new Array(activities.length);
    for (let i = 0; i < activities.length; i++) {
      const a = activities[i];
      const f = a[11];
      if (!f || f.length < 4) {
        cache[i] = null;
        continue;
      }
      if (a[7] === "flight") {
        cache[i] = buildGreatCircleArc(f[0], f[1], f[f.length - 2], f[f.length - 1], 28);
      } else {
        const len = f.length >> 1;
        const coords = new Array(len);
        for (let j = 0; j < len; j++) {
          coords[j] = [f[j * 2 + 1], f[j * 2]];
        }
        cache[i] = coords;
      }
    }
    return cache;
  }

  function onDataLoaded(data) {
    state.data = data;
    state.geomCache = buildGeometryCache(data.activities);
    state.selectedTripId = null;
    clearInspector();
    populateYearPresets(data.meta);

    const latestYear = data.meta.years[data.meta.years.length - 1] || 2026;
    state.preset = String(latestYear);
    state.dateFrom = `${latestYear}-01-01`;
    state.dateTo = `${latestYear}-12-31`;
    $("yearPreset").value = state.preset;
    $("dateFrom").value = state.dateFrom;
    $("dateTo").value = state.dateTo;

    buildHubChips();
    hideLoading();
    applyFiltersAndRender({ fit: true });
  }

  async function handleJsonFile(file) {
    if (!file) return;
    showLoading(`Reading ${file.name} locally…`);
    await new Promise((r) => setTimeout(r, 25));
    try {
      const text = await file.text();
      if (typeof Worker !== "undefined") {
        await new Promise((resolve, reject) => {
          let worker;
          try {
            worker = new Worker("js/parser-worker.js");
          } catch (err) {
            reject(err);
            return;
          }
          worker.onmessage = (ev) => {
            const msg = ev.data;
            if (msg.type === "progress") {
              showLoading(msg.message);
            } else if (msg.type === "done") {
              worker.terminate();
              onDataLoaded(msg.data);
              resolve();
            } else if (msg.type === "error") {
              worker.terminate();
              reject(new Error(msg.message));
            }
          };
          worker.onerror = (err) => {
            worker.terminate();
            reject(err);
          };
          worker.postMessage({ text, fileName: file.name });
        });
      } else {
        showLoading(`Parsing ${file.name}…`);
        await new Promise((r) => setTimeout(r, 20));
        const raw = JSON.parse(text);
        onDataLoaded(raw.semanticSegments ? parseRawTimelineJson(raw, file.name) : raw);
      }
    } catch (err) {
      showLoading(`Could not parse ${file.name}: ${err?.message || "Invalid JSON"}`);
      setTimeout(hideLoading, 3200);
    }
  }

  function bindDragAndDrop() {
    let dragDepth = 0;
    const overlay = $("dropOverlay");

    window.addEventListener("dragenter", (e) => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      dragDepth++;
      overlay.classList.remove("hidden");
    });
    window.addEventListener("dragover", (e) => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
    });
    window.addEventListener("dragleave", (e) => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) overlay.classList.add("hidden");
    });
    window.addEventListener("drop", (e) => {
      e.preventDefault();
      dragDepth = 0;
      overlay.classList.add("hidden");
      const file = e.dataTransfer?.files?.[0];
      if (file) handleJsonFile(file);
    });
  }

  function populateYearPresets(meta) {
    const sel = $("yearPreset");
    sel.innerHTML = "";
    const add = (val, label) => {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      sel.appendChild(opt);
    };
    add("all", `All time (${meta.years[0]}–${meta.years[meta.years.length - 1]})`);
    add("90d", "Last 90 days");
    add("30d", "Last 30 days");
    [...meta.years].reverse().forEach((yr) => add(String(yr), String(yr)));
    add("custom", "Custom range");
  }

  // ==================== FILTERING (SINGLE PASS) ====================
  function applyFiltersAndRender({ fit = false } = {}) {
    if (!state.data) return;
    stopReplay();
    state.replayProgress = 1000;
    $("replaySlider").value = 1000;

    const from = state.dateFrom;
    const to = state.dateTo;
    const activities = [];
    const modeStats = {};
    for (const m of MODE_ORDER) modeStats[m] = { c: 0, km: 0 };

    const allActs = state.data.activities;
    for (let i = 0; i < allActs.length; i++) {
      const a = allActs[i];
      const d = a[3];
      if (from && d < from) continue;
      if (to && d > to) continue;
      const m = a[7];
      modeStats[m].c += 1;
      modeStats[m].km += a[9];
      if (state.activeModes.has(m)) activities.push(a);
    }

    const visits = [];
    const allVisits = state.data.visits;
    for (let i = 0; i < allVisits.length; i++) {
      const v = allVisits[i];
      const d = v[1];
      if (from && d < from) continue;
      if (to && d > to) continue;
      visits.push(v);
    }

    state.filteredActivities = activities;
    state.filteredVisits = visits;
    state.modeStatsInRange = modeStats;

    updateRailStats();
    renderModeFilters();
    renderColorLegend();
    renderSparkline();

    if (state.mapReady) {
      renderMapData();
      if (fit) fitMapToActivities(activities);
    }
    if (state.view === "wrapped") renderWrapped();
    if (state.view === "log") {
      state.logPage = 1;
      renderTripLog();
    }
  }

  // ==================== COLOR ASSIGNMENT ====================
  function getActivityColor(act, idx, total) {
    switch (state.colorMode) {
      case "trip":
        return tripColor(act[0], state.colorSeed, state.theme);
      case "mode":
        return MODE_META[act[7]]?.color || "#94A3B8";
      case "month": {
        const m = parseInt(act[3].slice(5, 7), 10) - 1;
        return MONTH_COLORS[m] || "#38BDF8";
      }
      case "year": {
        const yr = parseInt(act[3].slice(0, 4), 10);
        const yIdx = state.data.meta.years.indexOf(yr);
        return YEAR_PALETTE[(yIdx >= 0 ? yIdx : yr) % YEAR_PALETTE.length];
      }
      case "time":
        return timeGradientColor(total > 1 ? idx / (total - 1) : 0.5);
      default:
        return tripColor(act[0], state.colorSeed, state.theme);
    }
  }

  function renderColorLegend() {
    const el = $("colorLegend");
    if (state.colorMode === "trip") {
      el.innerHTML = `<span style="color:var(--ink-muted)">Every individual drive & trip gets a distinct hue. Use the shuffle icon to remix colors.</span>`;
    } else if (state.colorMode === "time") {
      el.innerHTML = `
        <div class="legend-gradient" style="background:linear-gradient(90deg,#38BDF8,#A78BFA,#FF6B4A,#FACC15)"></div>
        <div class="legend-grad-labels">
          <span>${state.dateFrom || "Start"}</span>
          <span>${state.dateTo || "End"}</span>
        </div>`;
    } else if (state.colorMode === "month") {
      el.innerHTML = MONTH_NAMES.map(
        (m, i) => `<span class="legend-chip"><span class="legend-swatch" style="background:${MONTH_COLORS[i]}"></span>${m}</span>`
      ).join("");
    } else if (state.colorMode === "year") {
      const yrs = state.data ? state.data.meta.years : [];
      el.innerHTML = yrs
        .map((y, i) => `<span class="legend-chip"><span class="legend-swatch" style="background:${YEAR_PALETTE[i % YEAR_PALETTE.length]}"></span>${y}</span>`)
        .join("");
    } else {
      el.innerHTML = MODE_ORDER.filter((m) => state.activeModes.has(m))
        .map((m) => `<span class="legend-chip"><span class="legend-swatch" style="background:${MODE_META[m].color}"></span>${MODE_META[m].label}</span>`)
        .join("");
    }
  }

  // ==================== MAP RENDERING (CACHED GEOMETRIES) ====================
  function renderMapData() {
    if (!state.mapReady || !map.getSource("routes")) return;

    const acts = state.filteredActivities;
    const total = acts.length;
    const cutoffCount = state.replayProgress >= 1000 ? total : Math.max(0, Math.round((state.replayProgress / 1000) * total));

    const routeFeatures = [];
    const flightFeatures = [];

    for (let i = 0; i < cutoffCount; i++) {
      const a = acts[i];
      const coords = state.geomCache[a[0]];
      if (!coords) continue;
      const mode = a[7];
      const color = getActivityColor(a, i, total);

      const feat = {
        type: "Feature",
        properties: { id: a[0], color, mode },
        geometry: { type: "LineString", coordinates: coords },
      };
      if (mode === "flight") flightFeatures.push(feat);
      else routeFeatures.push(feat);
    }

    map.getSource("routes").setData({ type: "FeatureCollection", features: routeFeatures });
    map.getSource("flights").setData({ type: "FeatureCollection", features: flightFeatures });

    // Only build route-heat point cloud when heatmap layer is visible
    if (state.showHeatmap && map.getSource("route-heat")) {
      const heatFeatures = [];
      for (let i = 0; i < cutoffCount; i++) {
        const a = acts[i];
        if (a[7] === "flight") continue;
        const coords = state.geomCache[a[0]];
        if (!coords) continue;
        const step = Math.max(1, Math.floor(coords.length / 8));
        for (let j = 0; j < coords.length; j += step) {
          heatFeatures.push({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: coords[j] } });
        }
      }
      map.getSource("route-heat").setData({ type: "FeatureCollection", features: heatFeatures });
    }

    // Visits — fast integer-packed deduplication
    const maxVisitTs = cutoffCount < total && cutoffCount > 0 ? acts[cutoffCount - 1][2] : Infinity;
    const seen = new Set();
    const visitFeatures = [];
    const visits = state.filteredVisits;
    for (let i = 0; i < visits.length; i++) {
      const v = visits[i];
      if (v[0] > maxVisitTs) continue;
      const key = `${v[2]},${v[3]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      visitFeatures.push({
        type: "Feature",
        properties: {},
        geometry: { type: "Point", coordinates: [v[3], v[2]] },
      });
    }
    map.getSource("visits").setData({ type: "FeatureCollection", features: visitFeatures });

    if (state.replayProgress < 1000 && cutoffCount > 0) {
      const last = acts[cutoffCount - 1];
      $("scrubberLabel").textContent = `${formatNiceDate(last[3])} · ${cutoffCount.toLocaleString()} / ${total.toLocaleString()} trips`;
    } else {
      $("scrubberLabel").textContent = `${formatNiceDate(state.dateFrom)} – ${formatNiceDate(state.dateTo)} · ${total.toLocaleString()} trips`;
    }

    if (state.selectedTripId !== null) {
      updateHighlightSource(state.selectedTripId);
    }
  }

  function updatePaintStyles() {
    if (!state.mapReady) return;
    if (map.getLayer("routes-line")) {
      map.setPaintProperty("routes-line", "line-width", state.lineWidth);
      map.setPaintProperty("routes-line", "line-opacity", state.lineOpacity);
    }
    if (map.getLayer("routes-glow")) {
      map.setLayoutProperty("routes-glow", "visibility", state.showGlow ? "visible" : "none");
      map.setPaintProperty("routes-glow", "line-width", state.lineWidth * 2.6);
      map.setPaintProperty("routes-glow", "line-opacity", state.lineOpacity * 0.2);
    }
    if (map.getLayer("flights-line")) {
      map.setLayoutProperty("flights-line", "visibility", state.showFlights ? "visible" : "none");
      map.setPaintProperty("flights-line", "line-opacity", state.lineOpacity * 0.78);
    }
    if (map.getLayer("visits-circle")) {
      map.setLayoutProperty("visits-circle", "visibility", state.showVisits ? "visible" : "none");
    }
    if (map.getLayer("routes-heatmap")) {
      map.setLayoutProperty("routes-heatmap", "visibility", state.showHeatmap ? "visible" : "none");
    }
  }

  function fitMapToActivities(acts) {
    if (!state.mapReady || !acts.length) return;
    const ground = acts.filter((a) => a[7] !== "flight");
    const target = ground.length >= 3 ? ground : acts;

    const lats = [];
    const lngs = [];
    for (const a of target) {
      const f = a[11];
      if (!f || f.length < 2) continue;
      lats.push(f[0]);
      lngs.push(f[1]);
    }
    if (!lats.length) return;
    lats.sort((a, b) => a - b);
    lngs.sort((a, b) => a - b);
    const pLow = Math.floor(lats.length * (target.length >= 10 ? 0.05 : 0));
    const pHigh = Math.min(lats.length - 1, Math.floor(lats.length * (target.length >= 10 ? 0.95 : 1)));

    const bounds = new maplibregl.LngLatBounds([lngs[pLow], lats[pLow]], [lngs[pHigh], lats[pHigh]]);
    const padLeft = window.innerWidth > 900 && !$("sideRail").classList.contains("collapsed") ? 320 : 28;
    const padRight = window.innerWidth > 900 ? 64 : 28;
    map.fitBounds(bounds, {
      padding: { top: 64, left: padLeft, right: padRight, bottom: 112 },
      maxZoom: 13,
      duration: 600,
    });
  }

  // ==================== SIDE RAIL ====================
  function updateRailStats() {
    const acts = state.filteredActivities;
    let totalKm = 0;
    const days = new Set();
    for (let i = 0; i < acts.length; i++) {
      totalKm += acts[i][9];
      days.add(acts[i][3]);
    }
    $("railTotalDist").textContent = formatDist(totalKm, state.unit, 0);
    $("railDistUnit").textContent = state.unit;
    $("railTripCount").textContent = `${acts.length.toLocaleString()} trips`;
    $("railActiveDays").textContent = `${days.size.toLocaleString()} active days`;
  }

  function renderModeFilters() {
    const container = $("modeFilterList");
    const stats = state.modeStatsInRange;

    container.innerHTML = MODE_ORDER.filter((m) => stats[m]?.c > 0)
      .sort((a, b) => stats[b].km - stats[a].km)
      .map((m) => {
        const meta = MODE_META[m];
        const active = state.activeModes.has(m);
        return `
          <button class="mode-row ${active ? "" : "inactive"}" data-mode="${m}">
            <span class="mode-left">
              <span class="mode-dot" style="background:${meta.color}"></span>
              <span>${meta.label}</span>
            </span>
            <span class="mode-right">
              <span class="mode-dist">${formatDist(stats[m].km, state.unit)} ${state.unit}</span>
              <span class="mode-cnt">${stats[m].c.toLocaleString()} trips</span>
            </span>
          </button>`;
      })
      .join("");

    container.querySelectorAll(".mode-row").forEach((btn) => {
      btn.addEventListener("click", () => {
        const m = btn.dataset.mode;
        if (state.activeModes.has(m)) state.activeModes.delete(m);
        else state.activeModes.add(m);
        applyFiltersAndRender({ fit: false });
      });
    });
  }

  function buildHubChips() {
    const hubs = (state.data?.meta?.hubs || []).slice(0, 7);
    const el = $("hubChips");
    el.innerHTML = hubs
      .map((h) => `<button class="hub-chip" data-lat="${h.lat}" data-lng="${h.lng}">${labelHub(h.lat, h.lng)}</button>`)
      .join("");

    el.querySelectorAll(".hub-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        map.flyTo({ center: [parseFloat(btn.dataset.lng), parseFloat(btn.dataset.lat)], zoom: 10.6, duration: 750 });
      });
    });
  }

  function renderSparkline() {
    const el = $("sparklineBar");
    const acts = state.filteredActivities;
    if (!acts.length) {
      el.innerHTML = "";
      return;
    }

    const buckets = new Map();
    for (let i = 0; i < acts.length; i++) {
      const ym = acts[i][3].slice(0, 7);
      buckets.set(ym, (buckets.get(ym) || 0) + acts[i][9]);
    }
    const entries = Array.from(buckets.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    const maxKm = Math.max(...entries.map((e) => e[1]), 1);

    el.innerHTML = entries
      .map(([ym, km]) => {
        const pct = Math.max(12, Math.round((km / maxKm) * 100));
        return `<div class="spark-col" data-ym="${ym}" style="height:${pct}%" title="${ym}: ${formatDist(km, state.unit)} ${state.unit}"></div>`;
      })
      .join("");

    el.querySelectorAll(".spark-col").forEach((col) => {
      col.addEventListener("click", () => {
        const [y, m] = col.dataset.ym.split("-").map(Number);
        const lastDay = new Date(y, m, 0).getDate();
        state.preset = "custom";
        $("yearPreset").value = "custom";
        state.dateFrom = `${y}-${String(m).padStart(2, "0")}-01`;
        state.dateTo = `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
        $("dateFrom").value = state.dateFrom;
        $("dateTo").value = state.dateTo;
        applyFiltersAndRender({ fit: true });
      });
    });
  }

  // ==================== TRIP INSPECTOR & FIXED CAMERA FOCUS ====================
  function updateHighlightSource(tripId) {
    if (!state.mapReady || !map.getSource("highlight")) return;
    const act = state.data.activities[tripId];
    const coords = act ? state.geomCache[tripId] : null;
    if (!act || !coords || coords.length < 2) {
      map.getSource("highlight").setData(emptyFC());
      map.getSource("highlight-pins")?.setData(emptyFC());
      return;
    }

    const modeColor = MODE_META[act[7]]?.color || "#38BDF8";
    map.getSource("highlight").setData({
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: { color: modeColor }, geometry: { type: "LineString", coordinates: coords } }],
    });

    map.getSource("highlight-pins")?.setData({
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: { color: "#10B981" }, geometry: { type: "Point", coordinates: coords[0] } },
        { type: "Feature", properties: { color: "#FF6B4A" }, geometry: { type: "Point", coordinates: coords[coords.length - 1] } },
      ],
    });
  }

  function focusTripOnMap(tripId) {
    const coords = state.geomCache[tripId];
    if (!state.mapReady || !coords || !coords.length) return;

    map.resize();
    let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (let i = 0; i < coords.length; i++) {
      const [lng, lat] = coords[i];
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }

    const padLeft = window.innerWidth > 900 && !$("sideRail").classList.contains("collapsed") ? 320 : 48;
    const padRight = window.innerWidth > 900 ? 370 : 48;

    if (maxLng - minLng < 0.002 && maxLat - minLat < 0.002) {
      map.flyTo({ center: [(minLng + maxLng) / 2, (minLat + maxLat) / 2], zoom: 14.2, duration: 750 });
    } else {
      map.fitBounds(
        [[minLng, minLat], [maxLng, maxLat]],
        { padding: { top: 90, left: padLeft, right: padRight, bottom: 130 }, maxZoom: 14, duration: 750 }
      );
    }
  }

  function selectTrip(tripId, flyTo = true) {
    const act = state.data?.activities?.[tripId];
    if (!act) return;
    state.selectedTripId = tripId;

    const wasHidden = state.view !== "map";
    if (wasHidden) switchView("map");

    const meta = MODE_META[act[7]] || MODE_META.other;
    const flat = act[11];
    const lat1 = flat[0], lng1 = flat[1];
    const lat2 = flat[flat.length - 2], lng2 = flat[flat.length - 1];
    const gmapsUrl = `https://www.google.com/maps/dir/${lat1},${lng1}/${lat2},${lng2}`;

    const fromCached = state.geocodeCache.get(`${lat1.toFixed(3)},${lng1.toFixed(3)}`);
    const toCached = state.geocodeCache.get(`${lat2.toFixed(3)},${lng2.toFixed(3)}`);

    $("inspectorContent").innerHTML = `
      <div class="insp-badge" style="background:${meta.color}22;color:${meta.color}">
        <span>${meta.icon}</span>
        <span>${getRawModeLabel(act[8])}</span>
      </div>
      <h3 class="insp-date">${formatNiceDate(act[3])}</h3>
      <p class="insp-time">Started ${act[4]} · Trip #${act[0] + 1}</p>
      <div class="insp-grid">
        <div>
          <div class="insp-stat-label">Distance</div>
          <div class="insp-stat-val">${formatDist(act[9], state.unit, 1)} ${state.unit}</div>
        </div>
        <div>
          <div class="insp-stat-label">Duration</div>
          <div class="insp-stat-val">${formatDuration(act[10])}</div>
        </div>
        <div>
          <div class="insp-stat-label">Avg speed</div>
          <div class="insp-stat-val">${formatSpeed(act[9], act[10], state.unit)}</div>
        </div>
      </div>
      <div class="insp-coords">
        <div class="coord-row">
          <span id="inspFrom">From: ${getPlaceDisplay(lat1, lng1, fromCached)}</span>
          <button class="mini-rename-btn" data-rename="${lat1.toFixed(3)},${lng1.toFixed(3)}">Rename</button>
        </div>
        <div class="coord-row">
          <span id="inspTo">To: ${getPlaceDisplay(lat2, lng2, toCached)}</span>
          <button class="mini-rename-btn" data-rename="${lat2.toFixed(3)},${lng2.toFixed(3)}">Rename</button>
        </div>
      </div>
      <div class="insp-actions">
        <button id="lookupPlaceBtn" class="lookup-btn">Look up place names</button>
        <a class="insp-link" href="${gmapsUrl}" target="_blank" rel="noopener">Google Maps ↗</a>
      </div>
    `;
    $("tripInspector").classList.remove("hidden");

    $("tripInspector").querySelectorAll("[data-rename]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.rename;
        const current = state.customLabels[key] || "";
        const name = window.prompt("Save a custom local name for this place (leave blank to clear):", current);
        if (name === null) return;
        const trimmed = name.trim();
        if (trimmed) state.customLabels[key] = trimmed;
        else delete state.customLabels[key];
        saveCustomLabels(state.customLabels);
        selectTrip(tripId, false);
        buildHubChips();
      });
    });

    $("lookupPlaceBtn")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.textContent = "Looking up…";
      btn.disabled = true;
      const [n1, n2] = await Promise.all([reverseGeocode(lat1, lng1), reverseGeocode(lat2, lng2)]);
      if ($("inspFrom")) $("inspFrom").textContent = `From: ${getPlaceDisplay(lat1, lng1, n1)}`;
      if ($("inspTo")) $("inspTo").textContent = `To: ${getPlaceDisplay(lat2, lng2, n2)}`;
      btn.textContent = "Places loaded";
    });

    // Ensure map container has non-zero layout dimensions before fitting camera!
    const runHighlightAndFocus = () => {
      updateHighlightSource(tripId);
      if (flyTo) focusTripOnMap(tripId);
    };

    if (wasHidden) {
      requestAnimationFrame(() => requestAnimationFrame(runHighlightAndFocus));
    } else {
      runHighlightAndFocus();
    }
  }

  async function reverseGeocode(lat, lng) {
    const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
    if (state.geocodeCache.has(key)) return state.geocodeCache.get(key);
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=14`);
      if (!res.ok) return null;
      const json = await res.json();
      const a = json.address || {};
      const parts = [a.neighbourhood || a.suburb || a.road, a.city || a.town || a.village, a.state || a.country].filter(Boolean);
      const label = parts.slice(0, 2).join(", ") || json.display_name?.split(",").slice(0, 2).join(", ") || null;
      if (label) state.geocodeCache.set(key, label);
      return label;
    } catch {
      return null;
    }
  }

  function clearInspector() {
    state.selectedTripId = null;
    $("tripInspector").classList.add("hidden");
    if (state.mapReady) {
      map.getSource("highlight")?.setData(emptyFC());
      map.getSource("highlight-pins")?.setData(emptyFC());
    }
  }

  // ==================== REPLAY ANIMATION ====================
  function toggleReplay() {
    if (state.replayPlaying) {
      stopReplay();
    } else {
      if (state.replayProgress >= 999) state.replayProgress = 0;
      state.replayPlaying = true;
      updateReplayIcons();
      let lastT = performance.now();
      const step = (now) => {
        if (!state.replayPlaying) return;
        const dt = (now - lastT) / 1000;
        lastT = now;
        state.replayProgress = Math.min(1000, state.replayProgress + dt * 32 * state.replaySpeed);
        $("replaySlider").value = Math.round(state.replayProgress);
        renderMapData();
        if (state.replayProgress >= 1000) {
          stopReplay();
          return;
        }
        state.replayRaf = requestAnimationFrame(step);
      };
      state.replayRaf = requestAnimationFrame(step);
    }
  }

  function stopReplay() {
    state.replayPlaying = false;
    if (state.replayRaf) cancelAnimationFrame(state.replayRaf);
    state.replayRaf = null;
    updateReplayIcons();
  }

  function updateReplayIcons() {
    $("replayBtn").querySelector(".play-icon").classList.toggle("hidden", state.replayPlaying);
    $("replayBtn").querySelector(".pause-icon").classList.toggle("hidden", !state.replayPlaying);
  }

  // ==================== WRAPPED VIEW + INTERACTIVE HEATMAP + PNG SHARE ====================
  function renderWrapped() {
    const el = $("wrappedContent");
    const acts = state.filteredActivities;
    if (!acts.length) {
      el.innerHTML = `<div class="w-card"><h3>No trips in this timeframe</h3><p style="color:var(--ink-secondary)">Try widening the date range or enabling more travel modes.</p></div>`;
      return;
    }

    let totalKm = 0, groundKm = 0, flightKm = 0, totalMin = 0;
    const daysSet = new Set();
    const byMode = {};
    for (const m of MODE_ORDER) byMode[m] = { km: 0, c: 0, min: 0 };
    const dayTotals = new Map();
    const monthlyKm = new Array(12).fill(0);
    const byHour = new Array(24).fill(0);
    const byWeekday = new Array(7).fill(0);

    for (let i = 0; i < acts.length; i++) {
      const a = acts[i];
      const m = a[7], km = a[9], dur = a[10], d = a[3];
      totalKm += km;
      totalMin += dur;
      if (m === "flight") flightKm += km;
      else groundKm += km;
      daysSet.add(d);

      byMode[m].km += km;
      byMode[m].c += 1;
      byMode[m].min += dur;

      let dt = dayTotals.get(d);
      if (!dt) {
        dt = { km: 0, groundKm: 0, flightKm: 0, c: 0, modes: {} };
        dayTotals.set(d, dt);
      }
      dt.km += km;
      if (m === "flight") dt.flightKm += km;
      else dt.groundKm += km;
      dt.c += 1;
      dt.modes[m] = (dt.modes[m] || 0) + km;

      monthlyKm[parseInt(d.slice(5, 7), 10) - 1] += km;
      byHour[a[5]] += 1;
      byWeekday[a[6]] += 1;
    }

    const earthLaps = totalKm / 40075;
    const maxModeKm = Math.max(...Object.values(byMode).map((x) => x.km), 1);

    const longestDrive = acts.filter((a) => a[7] === "drive").sort((a, b) => b[9] - a[9])[0];
    const longestFlight = acts.filter((a) => a[7] === "flight").sort((a, b) => b[9] - a[9])[0];
    const longestBike = acts.filter((a) => a[7] === "cycling").sort((a, b) => b[9] - a[9])[0];
    const longestMoto = acts.filter((a) => a[7] === "motorcycle").sort((a, b) => b[9] - a[9])[0];
    const busiestDay = Array.from(dayTotals.entries()).sort((a, b) => b[1].groundKm - a[1].groundKm)[0];

    const yr = state.dateTo?.slice(0, 4);
    const home = state.data.meta.homes?.[yr] || state.data.meta.primaryHome;
    let furthest = null;
    if (home) {
      let maxD = -1;
      for (const a of acts) {
        const f = a[11];
        if (!f || f.length < 2) continue;
        const dist = haversineKm(home[0], home[1], f[f.length - 2], f[f.length - 1]);
        if (dist > maxD) {
          maxD = dist;
          furthest = { act: a, km: dist, lat: f[f.length - 2], lng: f[f.length - 1] };
        }
      }
    }

    const maxM = Math.max(...monthlyKm, 1);
    const maxH = Math.max(...byHour, 1);
    const maxW = Math.max(...byWeekday, 1);

    // Interactive daily movement heatmap
    let heatmapHtml = "";
    const d0 = new Date(state.dateFrom + "T00:00:00");
    const d1 = new Date(state.dateTo + "T00:00:00");
    const spanDays = Math.round((d1 - d0) / 86400000) + 1;
    if (spanDays > 0 && spanDays <= 400) {
      const maxDayKm = Math.max(...Array.from(dayTotals.values()).map((x) => x.groundKm), 1);
      const cells = [];
      for (let i = 0; i < spanDays; i++) {
        const dt = new Date(d0.getTime() + i * 86400000);
        const key = dt.toISOString().slice(0, 10);
        const info = dayTotals.get(key);
        const intensity = info ? Math.min(1, Math.sqrt(info.groundKm / Math.min(maxDayKm, 180))) : 0;
        const bg = info ? `rgba(56, 189, 248, ${(0.22 + intensity * 0.78).toFixed(2)})` : "var(--bg-canvas)";
        cells.push(`<div class="heat-cell" data-date="${key}" style="background:${bg}"></div>`);
      }
      heatmapHtml = `
        <div class="w-card">
          <div class="section-head">
            <h3>Daily movement heatmap</h3>
            <span style="font-size:12px;color:var(--ink-muted)">Hover for details · Click any day to view on map</span>
          </div>
          <div class="heatmap-scroll"><div class="heatmap-grid" id="heatmapGrid">${cells.join("")}</div></div>
        </div>`;
    }

    const periodTitle = state.preset === "all"
      ? `All time (${state.data.meta.years[0]}–${state.data.meta.years[state.data.meta.years.length - 1]})`
      : state.preset === "custom" || state.preset === "90d" || state.preset === "30d"
        ? `${formatNiceDate(state.dateFrom)} to ${formatNiceDate(state.dateTo)}`
        : `Your ${state.preset} wrapped`;

    el.innerHTML = `
      <div class="wrapped-hero">
        <div>
          <h1>${periodTitle}</h1>
          <p class="wrapped-hero-sub">
            You covered <strong>${formatDist(totalKm, state.unit)} ${state.unit}</strong> across
            <strong>${acts.length.toLocaleString()} trips</strong> — that's
            <strong>${earthLaps.toFixed(2)}×</strong> around the Earth
            (${formatDist(groundKm, state.unit)} ${state.unit} on the ground and
            ${formatDist(flightKm, state.unit)} ${state.unit} in the air).
          </p>
          <div class="wrapped-hero-actions">
            <button id="shareCardBtn" class="share-card-btn">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                <polyline points="7 10 12 15 17 10"></polyline>
                <line x1="12" y1="15" x2="12" y2="3"></line>
              </svg>
              Share card (PNG)
            </button>
            <button id="storyCardBtn" class="share-card-btn secondary">Story (9:16)</button>
            <span class="privacy-badge">100% local · zero tracking</span>
          </div>
        </div>
        <div class="wrapped-hero-kpis">
          <div class="kpi-box">
            <div class="kpi-val">${formatDist(totalKm, state.unit)}</div>
            <div class="kpi-label">Total ${state.unit}</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-val">${acts.length.toLocaleString()}</div>
            <div class="kpi-label">Trips recorded</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-val">${daysSet.size.toLocaleString()}</div>
            <div class="kpi-label">Active days</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-val">${Math.round(totalMin / 60).toLocaleString()}h</div>
            <div class="kpi-label">Time in motion</div>
          </div>
        </div>
      </div>

      ${renderYoYHtml(totalKm, acts.length, daysSet.size, totalMin)}

      ${renderExtraWrappedHtml(acts, daysSet, monthlyKm, byHour, byMode, home)}

      <div class="wrapped-grid-2">
        <div class="w-card">
          <h3>Distance by travel mode</h3>
          <div class="mode-bars">
            ${MODE_ORDER.filter((m) => byMode[m].c > 0)
              .sort((a, b) => byMode[b].km - byMode[a].km)
              .map((m) => {
                const pct = Math.max(2, (byMode[m].km / maxModeKm) * 100);
                return `
                  <div class="mode-bar-row">
                    <div class="mode-bar-meta">
                      <span>${MODE_META[m].icon} ${MODE_META[m].label} <span style="color:var(--ink-muted)">(${byMode[m].c.toLocaleString()} trips)</span></span>
                      <strong>${formatDist(byMode[m].km, state.unit)} ${state.unit}</strong>
                    </div>
                    <div class="mode-bar-track">
                      <div class="mode-bar-fill" style="width:${pct}%;background:${MODE_META[m].color}"></div>
                    </div>
                  </div>`;
              })
              .join("")}
          </div>
        </div>

        <div class="w-card">
          <h3>Distance by month</h3>
          <div class="monthly-chart">
            ${monthlyKm
              .map((km, i) => {
                const h = Math.max(3, Math.round((km / maxM) * 100));
                return `
                  <div class="m-col" title="${MONTH_NAMES[i]}: ${formatDist(km, state.unit)} ${state.unit}">
                    <span class="m-val">${km >= 100 ? formatDist(km / 1000, state.unit, 1) + "k" : ""}</span>
                    <div class="m-bar-wrap">
                      <div class="m-bar" style="height:${h}%;background:${MONTH_COLORS[i]}"></div>
                    </div>
                    <span class="m-lbl">${MONTH_NAMES[i]}</span>
                  </div>`;
              })
              .join("")}
          </div>
        </div>
      </div>

      ${heatmapHtml}

      <div class="wrapped-grid-3">
        ${longestDrive ? `
          <div class="record-card">
            <span class="record-title">Longest single drive</span>
            <span class="record-value" style="color:${MODE_META.drive.color}">${formatDist(longestDrive[9], state.unit, 1)} ${state.unit}</span>
            <span class="record-detail">${formatNiceDate(longestDrive[3])} · ${formatDuration(longestDrive[10])}</span>
            <button class="jump-btn" data-jump="${longestDrive[0]}">Show on map</button>
          </div>` : ""}

        ${longestFlight ? `
          <div class="record-card">
            <span class="record-title">Longest flight</span>
            <span class="record-value" style="color:${MODE_META.flight.color}">${formatDist(longestFlight[9], state.unit)} ${state.unit}</span>
            <span class="record-detail">${formatNiceDate(longestFlight[3])} · ${formatDuration(longestFlight[10])}</span>
            <button class="jump-btn" data-jump="${longestFlight[0]}">Show on map</button>
          </div>` : ""}

        ${furthest ? `
          <div class="record-card">
            <span class="record-title">Furthest from home</span>
            <span class="record-value" style="color:#A78BFA">${formatDist(furthest.km, state.unit)} ${state.unit}</span>
            <span class="record-detail">${labelHub(furthest.lat, furthest.lng)} · ${formatNiceDate(furthest.act[3])}</span>
            <button class="jump-btn" data-jump="${furthest.act[0]}">Show on map</button>
          </div>` : ""}

        ${busiestDay ? `
          <div class="record-card">
            <span class="record-title">Biggest ground travel day</span>
            <span class="record-value" style="color:#F59E0B">${formatDist(busiestDay[1].groundKm, state.unit)} ${state.unit}</span>
            <span class="record-detail">${formatNiceDate(busiestDay[0])} · ${busiestDay[1].c} trips</span>
            <button class="jump-btn" data-day="${busiestDay[0]}">Show day on map</button>
          </div>` : ""}

        ${longestMoto ? `
          <div class="record-card">
            <span class="record-title">Longest motorcycle ride</span>
            <span class="record-value" style="color:${MODE_META.motorcycle.color}">${formatDist(longestMoto[9], state.unit, 1)} ${state.unit}</span>
            <span class="record-detail">${formatNiceDate(longestMoto[3])} · ${formatDuration(longestMoto[10])}</span>
            <button class="jump-btn" data-jump="${longestMoto[0]}">Show on map</button>
          </div>` : ""}

        ${longestBike ? `
          <div class="record-card">
            <span class="record-title">Longest bike ride</span>
            <span class="record-value" style="color:${MODE_META.cycling.color}">${formatDist(longestBike[9], state.unit, 1)} ${state.unit}</span>
            <span class="record-detail">${formatNiceDate(longestBike[3])} · ${formatDuration(longestBike[10])}</span>
            <button class="jump-btn" data-jump="${longestBike[0]}">Show on map</button>
          </div>` : ""}
      </div>

      <div class="wrapped-grid-2">
        <div class="w-card">
          <h3>When you start moving (hour of day)</h3>
          <div class="rhythm-bars">
            ${byHour
              .map((c, h) => {
                const pct = Math.max(2, Math.round((c / maxH) * 100));
                const lbl = h % 3 === 0 ? String(h) : "";
                return `<div class="r-col" title="${h}:00 — ${c} trips"><div class="r-bar-wrap"><div class="r-bar" style="height:${pct}%"></div></div><span class="r-lbl">${lbl}</span></div>`;
              })
              .join("")}
          </div>
        </div>

        <div class="w-card">
          <h3>Trips by day of week</h3>
          <div class="rhythm-bars">
            ${byWeekday
              .map((c, i) => {
                const pct = Math.max(4, Math.round((c / maxW) * 100));
                return `<div class="r-col" title="${WEEKDAYS[i]} — ${c} trips"><div class="r-bar-wrap"><div class="r-bar" style="height:${pct}%;background:#FF6B4A"></div></div><span class="r-lbl">${WEEKDAYS[i]}</span></div>`;
              })
              .join("")}
          </div>
        </div>
      </div>
    `;

    // Instant heatmap tooltip + click-to-filter day
    const tooltip = $("heatmapTooltip");
    const grid = $("heatmapGrid");
    if (grid && tooltip) {
      grid.addEventListener("mousemove", (e) => {
        const cell = e.target.closest(".heat-cell");
        if (!cell) {
          tooltip.classList.add("hidden");
          return;
        }
        const dateKey = cell.dataset.date;
        const info = dayTotals.get(dateKey);
        if (!info) {
          tooltip.innerHTML = `<div class="ht-date">${formatNiceDate(dateKey)}</div><div style="color:var(--ink-muted)">No recorded trips</div>`;
        } else {
          const modesHtml = Object.entries(info.modes)
            .sort((a, b) => b[1] - a[1])
            .map(([m, km]) => `<div>${MODE_META[m].icon} ${MODE_META[m].label}: ${formatDist(km, state.unit, 1)} ${state.unit}</div>`)
            .join("");
          tooltip.innerHTML = `
            <div class="ht-date">${formatNiceDate(dateKey)}</div>
            <div class="ht-main">${formatDist(info.km, state.unit, 1)} ${state.unit} · ${info.c} ${info.c === 1 ? "trip" : "trips"}</div>
            <div class="ht-modes">${modesHtml}</div>
            <div class="ht-hint">Click to view this day on map</div>
          `;
        }
        tooltip.classList.remove("hidden");
        const tx = Math.min(window.innerWidth - 210, e.clientX + 14);
        const ty = Math.min(window.innerHeight - 130, e.clientY + 14);
        tooltip.style.left = `${tx}px`;
        tooltip.style.top = `${ty}px`;
      });
      grid.addEventListener("mouseleave", () => tooltip.classList.add("hidden"));
      grid.addEventListener("click", (e) => {
        const cell = e.target.closest(".heat-cell");
        if (!cell) return;
        tooltip.classList.add("hidden");
        jumpToDay(cell.dataset.date);
      });
    }

    el.querySelectorAll("[data-jump]").forEach((btn) => {
      btn.addEventListener("click", () => selectTrip(parseInt(btn.dataset.jump, 10), true));
    });
    el.querySelectorAll("[data-day]").forEach((btn) => {
      btn.addEventListener("click", () => jumpToDay(btn.dataset.day));
    });
    el.querySelectorAll("[data-fly]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [lat, lng] = btn.dataset.fly.split(",").map(Number);
        switchView("map");
        requestAnimationFrame(() => requestAnimationFrame(() => {
          map.resize();
          map.flyTo({ center: [lng, lat], zoom: 14.5, duration: 750 });
        }));
      });
    });
    $("shareCardBtn")?.addEventListener("click", () => {
      downloadShareCard({ periodTitle, totalKm, groundKm, flightKm, totalMin, tripCount: acts.length, activeDays: daysSet.size, byMode, acts }, "landscape");
    });
    $("storyCardBtn")?.addEventListener("click", () => {
      downloadShareCard({ periodTitle, totalKm, groundKm, flightKm, totalMin, tripCount: acts.length, activeDays: daysSet.size, byMode, acts }, "story");
    });
  }

  function renderExtraWrappedHtml(acts, daysSet, monthlyKm, byHour, byMode, home) {
    // 1. Longest active streak
    const sortedDays = Array.from(daysSet).sort();
    let bestLen = 0, bestStart = "", bestEnd = "";
    let curLen = 0, curStart = "", prevMs = null;
    for (let i = 0; i < sortedDays.length; i++) {
      const d = sortedDays[i];
      const ms = Date.parse(d + "T00:00:00Z");
      if (prevMs !== null && Math.round((ms - prevMs) / 86400000) === 1) {
        curLen++;
      } else {
        curLen = 1;
        curStart = d;
      }
      if (curLen > bestLen) {
        bestLen = curLen;
        bestStart = curStart;
        bestEnd = d;
      }
      prevMs = ms;
    }

    // 2. Traveler rhythm personality
    const totalTrips = acts.length || 1;
    let earlyCount = 0, nightCount = 0, peakHour = 0;
    for (let h = 0; h < 24; h++) {
      if (h < 8) earlyCount += byHour[h];
      if (h >= 20) nightCount += byHour[h];
      if (byHour[h] > byHour[peakHour]) peakHour = h;
    }
    const earlyPct = Math.round((earlyCount / totalTrips) * 100);
    const nightPct = Math.round((nightCount / totalTrips) * 100);
    let persona = "Midday mover";
    if (earlyPct >= 22 && earlyPct > nightPct) persona = "Early bird";
    else if (nightPct >= 20 && nightPct > earlyPct) persona = "Night owl";
    else if (earlyPct >= 14 && nightPct >= 14) persona = "All-day explorer";
    const fmtHr = (h) => (h === 0 ? "12 AM" : h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`);

    // 3. New vs returning places (from filtered visits + places.first)
    const visits = state.filteredVisits || [];
    const places = state.data.places || [];
    const periodPlaceCounts = new Map();
    const regionDays = new Map();
    const daysAwaySet = new Set();

    for (let i = 0; i < visits.length; i++) {
      const v = visits[i];
      const dateStr = v[1], lat = v[2], lng = v[3], semCode = v[4], durMin = v[5], pid = v[6];

      const reg = labelHub(lat, lng);
      if (!regionDays.has(reg)) regionDays.set(reg, new Set());
      regionDays.get(reg).add(dateStr);

      if (home && haversineKm(home[0], home[1], lat, lng) > 45) {
        daysAwaySet.add(dateStr);
      }

      if (pid !== undefined && places[pid]) {
        let entry = periodPlaceCounts.get(pid);
        if (!entry) {
          entry = { pid, c: 0, hrs: 0, lat, lng, semCode };
          periodPlaceCounts.set(pid, entry);
        }
        entry.c += 1;
        entry.hrs += (durMin || 0) / 60;
      }
    }

    let newPlaces = 0, returningPlaces = 0;
    periodPlaceCounts.forEach((entry, pid) => {
      const p = places[pid];
      if (p && p.first >= state.dateFrom && p.first <= state.dateTo) newPlaces++;
      else returningPlaces++;
    });

    // Top 5 non-home/non-work places
    const topPlaces = Array.from(periodPlaceCounts.values())
      .filter((e) => {
        const sem = places[e.pid]?.sem || "UNKNOWN";
        return sem !== "HOME" && sem !== "INFERRED_HOME" && sem !== "INFERRED_WORK";
      })
      .sort((a, b) => b.c - a.c)
      .slice(0, 5);

    // Top regions by active days
    const topRegions = Array.from(regionDays.entries())
      .map(([name, set]) => ({ name, days: set.size }))
      .sort((a, b) => b.days - a.days)
      .slice(0, 6);
    const maxRegDays = Math.max(...topRegions.map((r) => r.days), 1);

    // 4. Average drive & rough CO2 snapshot
    const driveKm = byMode.drive?.km || 0;
    const driveCount = byMode.drive?.c || 0;
    const avgDrive = driveCount ? driveKm / driveCount : 0;
    const flightKm = byMode.flight?.km || 0;
    const ecoKm = (byMode.cycling?.km || 0) + (byMode.walking?.km || 0);
    // Rough EPA-style factors: ~0.19 kg/km car, ~0.15 kg/km flight (tons CO2)
    const co2Tons = (driveKm * 0.19 + flightKm * 0.15) / 1000;

    // 5. Most repeated route (rounded 0.01 deg ~1km buckets)
    const routePairs = new Map();
    for (let i = 0; i < acts.length; i++) {
      const a = acts[i];
      if (a[7] === "flight") continue;
      const f = a[11];
      if (!f || f.length < 4) continue;
      const lat1 = f[0], lng1 = f[1], lat2 = f[f.length - 2], lng2 = f[f.length - 1];
      if (haversineKm(lat1, lng1, lat2, lng2) < 0.8) continue;
      const key = `${lat1.toFixed(2)},${lng1.toFixed(2)}>${lat2.toFixed(2)},${lng2.toFixed(2)}`;
      let rp = routePairs.get(key);
      if (!rp) {
        rp = { c: 0, act: a, lat1, lng1, lat2, lng2, km: a[9] };
        routePairs.set(key, rp);
      }
      rp.c += 1;
    }
    const topRoute = Array.from(routePairs.values()).sort((a, b) => b.c - a.c)[0];

    // Most active vs quietest month (among non-zero months)
    const nonZeroMonths = monthlyKm.map((km, i) => ({ m: MONTH_NAMES[i], km })).filter((x) => x.km > 0);
    const bestMonth = nonZeroMonths.sort((a, b) => b.km - a.km)[0];
    const quietMonth = nonZeroMonths[nonZeroMonths.length - 1];

    const placesHtml = topPlaces.length
      ? `
        <div class="w-card">
          <h3>Top favorite places (excluding home &amp; work)</h3>
          <div class="places-list">
            ${topPlaces.map((p, idx) => {
              const key = `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`;
              const label = state.customLabels[key] || labelHub(p.lat, p.lng);
              return `
                <div class="place-item">
                  <div class="place-left">
                    <span class="place-rank">${idx + 1}</span>
                    <div class="place-info">
                      <span class="place-name">${label}</span>
                      <span class="place-meta">${p.c} visits · ${Math.round(p.hrs)}h spent · ${p.lat.toFixed(3)}, ${p.lng.toFixed(3)}</span>
                    </div>
                  </div>
                  <button class="jump-btn" data-fly="${p.lat},${p.lng}">Map</button>
                </div>`;
            }).join("")}
          </div>
        </div>`
      : "";

    const regionsHtml = topRegions.length
      ? `
        <div class="w-card">
          <h3>Days spent by region</h3>
          <div class="mode-bars">
            ${topRegions.map((r, i) => {
              const pct = Math.max(4, (r.days / maxRegDays) * 100);
              const color = MONTH_COLORS[(i * 2) % MONTH_COLORS.length];
              return `
                <div class="mode-bar-row">
                  <div class="mode-bar-meta">
                    <span>${r.name}</span>
                    <strong>${r.days} ${r.days === 1 ? "day" : "days"}</strong>
                  </div>
                  <div class="mode-bar-track">
                    <div class="mode-bar-fill" style="width:${pct}%;background:${color}"></div>
                  </div>
                </div>`;
            }).join("")}
          </div>
        </div>`
      : "";

    return `
      <div class="insights-grid-4">
        <div class="insight-card">
          <span class="insight-kicker">Longest active streak</span>
          <span class="insight-val" style="color:#38BDF8">${bestLen} ${bestLen === 1 ? "day" : "days"}</span>
          <span class="insight-sub">${bestStart ? `${formatNiceDate(bestStart)} – ${formatNiceDate(bestEnd)}` : "—"}</span>
        </div>
        <div class="insight-card">
          <span class="insight-kicker">Traveler rhythm</span>
          <span class="insight-val" style="color:#A78BFA">${persona}</span>
          <span class="insight-sub">Peak hour ${fmtHr(peakHour)} · ${earlyPct}% before 8 AM, ${nightPct}% after 8 PM</span>
        </div>
        <div class="insight-card">
          <span class="insight-kicker">Places discovered</span>
          <span class="insight-val" style="color:#10B981">${newPlaces.toLocaleString()} new</span>
          <span class="insight-sub">${returningPlaces.toLocaleString()} returning favorites · ${daysAwaySet.size} days away from home</span>
        </div>
        <div class="insight-card">
          <span class="insight-kicker">Avg drive &amp; footprint</span>
          <span class="insight-val" style="color:#F59E0B">${formatDist(avgDrive, state.unit, 1)} ${state.unit}</span>
          <span class="insight-sub">~${co2Tons.toFixed(1)}t CO₂ est. · ${formatDist(ecoKm, state.unit)} ${state.unit} walked/biked</span>
        </div>
      </div>

      ${(bestMonth || topRoute) ? `
      <div class="wrapped-grid-2">
        ${bestMonth ? `
        <div class="record-card">
          <span class="record-title">Biggest vs quietest month</span>
          <span class="record-value" style="color:#38BDF8">${bestMonth.m}: ${formatDist(bestMonth.km, state.unit)} ${state.unit}</span>
          <span class="record-detail">${quietMonth && quietMonth.m !== bestMonth.m ? `Quietest active month: ${quietMonth.m} (${formatDist(quietMonth.km, state.unit)} ${state.unit})` : "Single active month in range"}</span>
        </div>` : ""}
        ${topRoute ? `
        <div class="record-card">
          <span class="record-title">Most repeated route</span>
          <span class="record-value" style="color:#FF6B4A">${topRoute.c}× times</span>
          <span class="record-detail">${labelHub(topRoute.lat1, topRoute.lng1)} → ${labelHub(topRoute.lat2, topRoute.lng2)} (~${formatDist(topRoute.km, state.unit, 1)} ${state.unit})</span>
          <button class="jump-btn" data-jump="${topRoute.act[0]}">Show on map</button>
        </div>` : ""}
      </div>` : ""}

      ${(placesHtml || regionsHtml) ? `<div class="wrapped-grid-2">${placesHtml}${regionsHtml}</div>` : ""}
    `;
  }

  function renderYoYHtml(curKm, curTrips, curDays, curMin) {
    if (!/^\d{4}$/.test(state.preset)) return "";
    const curYr = parseInt(state.preset, 10);
    const prevYr = String(curYr - 1);
    const prevActs = state.data.activities.filter((a) => a[3].startsWith(prevYr));
    if (!prevActs.length) return "";

    let pKm = 0, pMin = 0;
    const pDays = new Set();
    for (let i = 0; i < prevActs.length; i++) {
      pKm += prevActs[i][9];
      pMin += prevActs[i][10];
      pDays.add(prevActs[i][3]);
    }
    const fmtDelta = (cur, prev) => {
      if (!prev) return `<span class="yoy-delta flat">—</span>`;
      const pct = ((cur - prev) / prev) * 100;
      const cls = pct > 1 ? "up" : pct < -1 ? "down" : "flat";
      const sign = pct > 0 ? "+" : "";
      return `<span class="yoy-delta ${cls}">${sign}${pct.toFixed(0)}% vs ${prevYr}</span>`;
    };

    return `
      <div class="w-card">
        <h3>${curYr} vs ${prevYr} comparison</h3>
        <div class="yoy-grid">
          <div class="yoy-stat">
            <span class="yoy-label">Total distance</span>
            <span class="yoy-val">${formatDist(curKm, state.unit)} ${state.unit}</span>
            ${fmtDelta(curKm, pKm)}
          </div>
          <div class="yoy-stat">
            <span class="yoy-label">Trips</span>
            <span class="yoy-val">${curTrips.toLocaleString()}</span>
            ${fmtDelta(curTrips, prevActs.length)}
          </div>
          <div class="yoy-stat">
            <span class="yoy-label">Active days</span>
            <span class="yoy-val">${curDays.toLocaleString()}</span>
            ${fmtDelta(curDays, pDays.size)}
          </div>
          <div class="yoy-stat">
            <span class="yoy-label">Hours in motion</span>
            <span class="yoy-val">${Math.round(curMin / 60).toLocaleString()}h</span>
            ${fmtDelta(curMin, pMin)}
          </div>
        </div>
      </div>`;
  }

  function loadCustomLabels() {
    try {
      return JSON.parse(localStorage.getItem("timelineAtlas.customLabels") || "{}");
    } catch {
      return {};
    }
  }

  function saveCustomLabels(obj) {
    try {
      localStorage.setItem("timelineAtlas.customLabels", JSON.stringify(obj));
    } catch {}
  }

  function getPlaceDisplay(lat, lng, fallbackGeo) {
    const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
    if (state.customLabels[key]) return `${state.customLabels[key]} (${lat.toFixed(3)}, ${lng.toFixed(3)})`;
    return `${fallbackGeo || labelHub(lat, lng)} (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
  }

  function jumpToDay(dateStr) {
    state.preset = "custom";
    $("yearPreset").value = "custom";
    state.dateFrom = dateStr;
    state.dateTo = dateStr;
    $("dateFrom").value = dateStr;
    $("dateTo").value = dateStr;
    switchView("map");
    requestAnimationFrame(() => requestAnimationFrame(() => {
      map.resize();
      applyFiltersAndRender({ fit: true });
    }));
  }

  // Generate crisp downloadable PNG Wrapped poster (Landscape 1200×675 or Story 1080×1920)
  function downloadShareCard({ periodTitle, totalKm, groundKm, flightKm, totalMin, tripCount, activeDays, byMode, acts }, format = "landscape") {
    const isStory = format === "story";
    const W = isStory ? 1080 : 1200;
    const H = isStory ? 1920 : 675;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#0A111C");
    bg.addColorStop(0.55, "#101B2C");
    bg.addColorStop(1, "#0B1626");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const glowX = isStory ? W / 2 : 930;
    const glowY = isStory ? 1080 : 320;
    const g1 = ctx.createRadialGradient(glowX, glowY, 20, glowX, glowY, 420);
    g1.addColorStop(0, "rgba(56, 189, 248, 0.22)");
    g1.addColorStop(1, "rgba(56, 189, 248, 0)");
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, W, H);

    // Draw mini route silhouette
    const ground = acts.filter((a) => a[7] !== "flight");
    const target = ground.length >= 3 ? ground : acts;
    const lats = [], lngs = [];
    for (const a of target) {
      const f = a[11];
      if (!f || f.length < 2) continue;
      lats.push(f[0]); lngs.push(f[1]);
    }
    const boxX = isStory ? 84 : 635;
    const boxY = isStory ? 720 : 75;
    const boxW = isStory ? W - 168 : 500;
    const boxH = isStory ? 660 : 520;
    if (lats.length) {
      lats.sort((a, b) => a - b);
      lngs.sort((a, b) => a - b);
      const minLat = lats[Math.floor(lats.length * 0.03)];
      const maxLat = lats[Math.min(lats.length - 1, Math.floor(lats.length * 0.97))];
      const minLng = lngs[Math.floor(lngs.length * 0.03)];
      const maxLng = lngs[Math.min(lngs.length - 1, Math.floor(lngs.length * 0.97))];
      const spanLng = Math.max(0.05, maxLng - minLng);
      const spanLat = Math.max(0.05, maxLat - minLat);
      const scale = Math.min(boxW / spanLng, boxH / spanLat) * 0.88;
      const offX = boxX + (boxW - spanLng * scale) / 2;
      const offY = boxY + (boxH - spanLat * scale) / 2;

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, 28);
      ctx.fillStyle = "rgba(15, 23, 36, 0.72)";
      ctx.fill();
      ctx.strokeStyle = "rgba(148, 175, 210, 0.2)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.clip();

      for (let i = 0; i < acts.length; i++) {
        const a = acts[i];
        const coords = state.geomCache[a[0]];
        if (!coords || coords.length < 2) continue;
        ctx.beginPath();
        ctx.strokeStyle = a[7] === "flight" ? "rgba(56, 189, 248, 0.5)" : tripColor(a[0], state.colorSeed, "dark");
        ctx.lineWidth = a[7] === "flight" ? 1.8 : 2.6;
        ctx.globalAlpha = a[7] === "flight" ? 0.6 : 0.82;
        if (a[7] === "flight") ctx.setLineDash([6, 6]);
        else ctx.setLineDash([]);
        for (let j = 0; j < coords.length; j++) {
          const x = offX + (coords[j][0] - minLng) * scale;
          const y = offY + (maxLat - coords[j][1]) * scale;
          if (j === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    const padX = isStory ? 84 : 64;
    ctx.fillStyle = "#38BDF8";
    ctx.font = `600 ${isStory ? 24 : 18}px Inter, system-ui, sans-serif`;
    ctx.fillText("TIMELINE ATLAS", padX, isStory ? 160 : 96);

    ctx.fillStyle = "#EEF3F9";
    ctx.font = `700 ${isStory ? 72 : 46}px 'Space Grotesk', system-ui, sans-serif`;
    ctx.fillText(periodTitle, padX, isStory ? 246 : 152);

    ctx.fillStyle = "#92A6C0";
    ctx.font = `400 ${isStory ? 30 : 20}px Inter, system-ui, sans-serif`;
    ctx.fillText(`${(totalKm / 40075).toFixed(2)}× around the Earth`, padX, isStory ? 302 : 188);

    const kpis = [
      [`${formatDist(totalKm, state.unit)} ${state.unit}`, "Total distance"],
      [tripCount.toLocaleString(), "Trips recorded"],
      [activeDays.toLocaleString(), "Active days"],
      [`${Math.round(totalMin / 60).toLocaleString()}h`, "Time in motion"],
    ];
    kpis.forEach(([val, lbl], idx) => {
      const col = idx % 2, row = Math.floor(idx / 2);
      const x = padX + col * (isStory ? 470 : 265);
      const y = (isStory ? 420 : 248) + row * (isStory ? 145 : 98);
      ctx.fillStyle = "#EEF3F9";
      ctx.font = `700 ${isStory ? 58 : 36}px 'Space Grotesk', system-ui, sans-serif`;
      ctx.fillText(val, x, y);
      ctx.fillStyle = "#92A6C0";
      ctx.font = `400 ${isStory ? 24 : 15}px Inter, system-ui, sans-serif`;
      ctx.fillText(lbl, x, y + (isStory ? 34 : 24));
    });

    const topModes = MODE_ORDER.filter((m) => byMode[m].c > 0)
      .sort((a, b) => byMode[b].km - byMode[a].km)
      .slice(0, 4);
    const maxM = Math.max(...topModes.map((m) => byMode[m].km), 1);
    let my = isStory ? 1470 : 456;
    const barW = isStory ? W - 168 : 496;
    topModes.forEach((m) => {
      ctx.fillStyle = "#EEF3F9";
      ctx.font = `500 ${isStory ? 28 : 16}px Inter, system-ui, sans-serif`;
      ctx.fillText(MODE_META[m].label, padX, my);
      ctx.textAlign = "right";
      ctx.fillStyle = "#92A6C0";
      ctx.fillText(`${formatDist(byMode[m].km, state.unit)} ${state.unit}`, padX + barW, my);
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(148,175,210,0.16)";
      ctx.beginPath();
      ctx.roundRect(padX, my + (isStory ? 14 : 8), barW, isStory ? 14 : 8, 7);
      ctx.fill();
      ctx.fillStyle = MODE_META[m].color;
      ctx.beginPath();
      ctx.roundRect(padX, my + (isStory ? 14 : 8), Math.max(10, (byMode[m].km / maxM) * barW), isStory ? 14 : 8, 7);
      ctx.fill();
      my += isStory ? 82 : 42;
    });

    ctx.fillStyle = "#647996";
    ctx.font = `400 ${isStory ? 22 : 13}px Inter, system-ui, sans-serif`;
    ctx.fillText(`Ground ${formatDist(groundKm, state.unit)} ${state.unit} · Air ${formatDist(flightKm, state.unit)} ${state.unit} · 100% local`, padX, H - (isStory ? 72 : 39));

    const link = document.createElement("a");
    link.download = `timeline-wrapped-${state.preset}-${format}-${state.unit}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  }

  // ==================== TRIP LOG VIEW ====================
  function getLogRows() {
    let rows = state.filteredActivities.slice();
    const q = state.logSearch.trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (a) => a[3].includes(q) || a[7].toLowerCase().includes(q) || getRawModeLabel(a[8]).toLowerCase().includes(q)
      );
    }
    switch (state.logSort) {
      case "date-asc": rows.sort((a, b) => a[1] - b[1]); break;
      case "dist-desc": rows.sort((a, b) => b[9] - a[9]); break;
      case "dur-desc": rows.sort((a, b) => b[10] - a[10]); break;
      default: rows.sort((a, b) => b[1] - a[1]); break;
    }
    return rows;
  }

  function renderTripLog() {
    const rows = getLogRows();
    $("logCountBadge").textContent = rows.length.toLocaleString();
    const totalPages = Math.max(1, Math.ceil(rows.length / state.logPageSize));
    state.logPage = Math.min(state.logPage, totalPages);
    const start = (state.logPage - 1) * state.logPageSize;
    const pageRows = rows.slice(start, start + state.logPageSize);

    const tbody = $("logTableBody");
    tbody.innerHTML = pageRows
      .map((a) => {
        const meta = MODE_META[a[7]] || MODE_META.other;
        return `
          <tr>
            <td>${a[3]}</td>
            <td>${a[4]}</td>
            <td><span style="color:${meta.color};font-weight:500">${meta.icon} ${getRawModeLabel(a[8])}</span></td>
            <td class="num">${formatDist(a[9], state.unit, 1)} ${state.unit}</td>
            <td class="num">${formatDuration(a[10])}</td>
            <td class="num">${formatSpeed(a[9], a[10], state.unit)}</td>
            <td><button class="jump-btn" data-jump="${a[0]}">View</button></td>
          </tr>`;
      })
      .join("");

    tbody.querySelectorAll("[data-jump]").forEach((btn) => {
      btn.addEventListener("click", () => selectTrip(parseInt(btn.dataset.jump, 10), true));
    });

    const pag = $("logPagination");
    pag.innerHTML = `
      <button class="page-btn" id="prevPage" ${state.logPage <= 1 ? "disabled" : ""}>Previous</button>
      <span style="font-size:12.5px;color:var(--ink-secondary)">Page ${state.logPage} of ${totalPages}</span>
      <button class="page-btn" id="nextPage" ${state.logPage >= totalPages ? "disabled" : ""}>Next</button>
    `;
    $("prevPage")?.addEventListener("click", () => { state.logPage--; renderTripLog(); });
    $("nextPage")?.addEventListener("click", () => { state.logPage++; renderTripLog(); });
  }

  function exportCsv() {
    const rows = getLogRows();
    const header = "date,start_time,mode,raw_mode,distance_km,duration_min,start_lat,start_lng,end_lat,end_lng\n";
    const body = rows
      .map((a) => {
        const f = a[11];
        return `${a[3]},${a[4]},${a[7]},${a[8]},${a[9]},${a[10]},${f[0]},${f[1]},${f[f.length - 2]},${f[f.length - 1]}`;
      })
      .join("\n");
    const blob = new Blob([header + body], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `timeline_trips_${state.dateFrom}_${state.dateTo}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  // ==================== VIEW SWITCHING & EVENTS ====================
  function switchView(view) {
    state.view = view;
    $("heatmapTooltip")?.classList.add("hidden");
    document.querySelectorAll(".tab-btn").forEach((b) => {
      const active = b.dataset.view === view;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".view-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `view-${view}`);
    });
    if (view === "map" && map) {
      map.resize();
    } else if (view === "wrapped") {
      renderWrapped();
    } else if (view === "log") {
      renderTripLog();
    }
  }

  function bindUI() {
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    $("yearPreset").addEventListener("change", (e) => {
      const val = e.target.value;
      state.preset = val;
      if (!state.data) return;
      const maxDate = state.data.meta.maxDate;
      if (val === "all") {
        state.dateFrom = state.data.meta.minDate;
        state.dateTo = maxDate;
      } else if (val === "90d" || val === "30d") {
        const days = val === "90d" ? 90 : 30;
        const end = new Date(maxDate + "T00:00:00");
        const start = new Date(end.getTime() - days * 86400000);
        state.dateFrom = start.toISOString().slice(0, 10);
        state.dateTo = maxDate;
      } else if (val !== "custom") {
        state.dateFrom = `${val}-01-01`;
        state.dateTo = `${val}-12-31`;
      }
      $("dateFrom").value = state.dateFrom;
      $("dateTo").value = state.dateTo;
      applyFiltersAndRender({ fit: true });
    });

    ["dateFrom", "dateTo"].forEach((id) => {
      $(id).addEventListener("change", () => {
        state.preset = "custom";
        $("yearPreset").value = "custom";
        state.dateFrom = $("dateFrom").value;
        state.dateTo = $("dateTo").value;
        applyFiltersAndRender({ fit: true });
      });
    });

    $("unitToggle").addEventListener("click", () => {
      state.unit = state.unit === "km" ? "mi" : "km";
      $("unitToggle").textContent = state.unit;
      updateRailStats();
      renderModeFilters();
      renderSparkline();
      if (state.selectedTripId !== null) selectTrip(state.selectedTripId, false);
      if (state.view === "wrapped") renderWrapped();
      if (state.view === "log") renderTripLog();
    });

    $("themeToggle").addEventListener("click", () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", state.theme);
      if (map) {
        map.once("style.load", () => {
          setupMapLayers();
          updatePaintStyles();
          renderMapData();
        });
        map.setStyle(BASEMAPS[state.theme], { diff: false });
        setTimeout(() => {
          if (state.mapReady && state.data && !map.getSource("routes")) {
            restoreCustomLayersAfterStyleChange();
          }
        }, 600);
      }
    });

    $("fileImport").addEventListener("change", (e) => {
      handleJsonFile(e.target.files?.[0]);
      e.target.value = "";
    });
    $("welcomeFileImport")?.addEventListener("change", (e) => {
      handleJsonFile(e.target.files?.[0]);
      e.target.value = "";
    });
    $("modalFileImport")?.addEventListener("change", (e) => {
      closeHelpModal();
      handleJsonFile(e.target.files?.[0]);
      e.target.value = "";
    });

    // Demo data buttons
    const loadDemo = () => {
      closeHelpModal();
      onDataLoaded(generateDemoTimeline());
    };
    $("welcomeDemoBtn")?.addEventListener("click", loadDemo);
    $("modalDemoBtn")?.addEventListener("click", loadDemo);

    // Export help modal
    $("helpBtn")?.addEventListener("click", openHelpModal);
    $("welcomeHelpBtn")?.addEventListener("click", openHelpModal);
    $("closeHelpModal")?.addEventListener("click", closeHelpModal);
    $("helpModal")?.addEventListener("click", (e) => {
      if (e.target.id === "helpModal") closeHelpModal();
    });
    document.querySelectorAll(".help-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        const os = tab.dataset.os;
        document.querySelectorAll(".help-tab").forEach((t) => {
          const active = t.dataset.os === os;
          t.classList.toggle("active", active);
          t.setAttribute("aria-selected", String(active));
        });
        $("helpStepsIos").classList.toggle("hidden", os !== "ios");
        $("helpStepsAndroid").classList.toggle("hidden", os !== "android");
      });
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeHelpModal();
    });

    $("colorModeGroup").querySelectorAll(".seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("colorModeGroup").querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.colorMode = btn.dataset.color;
        renderColorLegend();
        renderMapData();
      });
    });

    $("shuffleColorsBtn").addEventListener("click", () => {
      state.colorSeed += 1;
      if (state.colorMode !== "trip") {
        state.colorMode = "trip";
        $("colorModeGroup").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.color === "trip"));
        renderColorLegend();
      }
      renderMapData();
    });

    $("fitBoundsBtn").addEventListener("click", () => fitMapToActivities(state.filteredActivities));

    $("toggleAllModes").addEventListener("click", () => {
      if (state.activeModes.size === MODE_ORDER.length) {
        state.activeModes = new Set(["drive"]);
        $("toggleAllModes").textContent = "Show all";
      } else {
        state.activeModes = new Set(MODE_ORDER);
        $("toggleAllModes").textContent = "Drive only";
      }
      applyFiltersAndRender({ fit: false });
    });

    $("toggleVisits").addEventListener("change", (e) => { state.showVisits = e.target.checked; updatePaintStyles(); });
    $("toggleFlights").addEventListener("change", (e) => { state.showFlights = e.target.checked; updatePaintStyles(); });
    $("toggleHeatmap").addEventListener("change", (e) => {
      state.showHeatmap = e.target.checked;
      updatePaintStyles();
      if (state.showHeatmap) renderMapData();
    });
    $("toggleGlow").addEventListener("change", (e) => { state.showGlow = e.target.checked; updatePaintStyles(); });
    $("lineOpacity").addEventListener("input", (e) => { state.lineOpacity = parseFloat(e.target.value); updatePaintStyles(); });
    $("lineWidth").addEventListener("input", (e) => { state.lineWidth = parseFloat(e.target.value); updatePaintStyles(); });

    $("railToggle").addEventListener("click", () => $("sideRail").classList.toggle("collapsed"));
    $("closeInspector").addEventListener("click", clearInspector);

    $("replayBtn").addEventListener("click", toggleReplay);
    $("replaySlider").addEventListener("input", (e) => {
      stopReplay();
      state.replayProgress = parseInt(e.target.value, 10);
      if (!state.sliderRaf) {
        state.sliderRaf = requestAnimationFrame(() => {
          state.sliderRaf = null;
          renderMapData();
        });
      }
    });
    document.querySelectorAll(".speed-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".speed-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.replaySpeed = parseInt(btn.dataset.speed, 10);
      });
    });

    $("logSearch").addEventListener("input", (e) => { state.logSearch = e.target.value; state.logPage = 1; renderTripLog(); });
    $("logSort").addEventListener("change", (e) => { state.logSort = e.target.value; state.logPage = 1; renderTripLog(); });
    $("exportCsvBtn").addEventListener("click", exportCsv);
  }

  function showLoading(msg) {
    $("loadingCard")?.classList.remove("hidden");
    $("welcomeCard")?.classList.add("hidden");
    $("loadingText").textContent = msg;
    $("loadingOverlay").classList.remove("hidden");
  }

  function showWelcome() {
    $("loadingCard")?.classList.add("hidden");
    $("welcomeCard")?.classList.remove("hidden");
    $("loadingOverlay").classList.remove("hidden");
  }

  function hideLoading() {
    $("loadingOverlay").classList.add("hidden");
  }

  function openHelpModal() {
    $("helpModal")?.classList.remove("hidden");
  }

  function closeHelpModal() {
    $("helpModal")?.classList.add("hidden");
  }

  window.addEventListener("DOMContentLoaded", init);
})();
