/* Timeline Atlas — Background Web Worker for parsing Google Maps Timeline.json
 * Matches activity segments against timelinePath GPS points with binary search
 * and simplifies polylines using iterative Douglas-Peucker so uploads get crisp
 * curved road routes without freezing the main UI thread.
 */

const MODE_GROUP_MAP = {
  IN_PASSENGER_VEHICLE: "drive",
  IN_TAXI: "drive",
  IN_VEHICLE: "drive",
  FLYING: "flight",
  MOTORCYCLING: "motorcycle",
  CYCLING: "cycling",
  WALKING: "walking",
  RUNNING: "walking",
  HIKING: "walking",
  IN_BUS: "transit",
  IN_SUBWAY: "transit",
  IN_TRAIN: "transit",
  IN_TRAM: "transit",
  IN_LIGHT_RAIL: "transit",
  IN_FERRY: "water",
  SAILING: "water",
  BOATING: "water",
  KAYAKING: "water",
};

function parseLatLng(s) {
  const parts = s.replace(/°/g, "").split(",");
  return [parseFloat(parts[0].trim()), parseFloat(parts[1].trim())];
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function bisectLeft(arr, target) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function bisectRight(arr, target) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function perpDist(p, a, b) {
  const dx = b[1] - a[1];
  const dy = b[0] - a[0];
  if (dx === 0 && dy === 0) return Math.hypot(p[1] - a[1], p[0] - a[0]);
  let t = ((p[1] - a[1]) * dx + (p[0] - a[0]) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[1] - (a[1] + t * dx), p[0] - (a[0] + t * dy));
}

function rdp(points, epsilon) {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop();
    if (end - start <= 1) continue;
    const a = points[start];
    const b = points[end];
    let maxD = -1, idx = -1;
    for (let i = start + 1; i < end; i++) {
      const d = perpDist(points[i], a, b);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > epsilon && idx !== -1) {
      keep[idx] = 1;
      stack.push([start, idx], [idx, end]);
    }
  }
  const out = [];
  for (let i = 0; i < points.length; i++) if (keep[i]) out.push(points[i]);
  return out;
}

function simplifyRoute(points, isFlight = false, maxPts = 85) {
  if (points.length <= 2 || isFlight) {
    if (points.length >= 2) {
      return [
        Math.round(points[0][0] * 1e5) / 1e5,
        Math.round(points[0][1] * 1e5) / 1e5,
        Math.round(points[points.length - 1][0] * 1e5) / 1e5,
        Math.round(points[points.length - 1][1] * 1e5) / 1e5,
      ];
    }
    return [];
  }

  const deduped = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    const prev = deduped[deduped.length - 1];
    if (Math.abs(p[0] - prev[0]) > 0.00011 || Math.abs(p[1] - prev[1]) > 0.00011) {
      deduped.push(p);
    }
  }
  const last = points[points.length - 1];
  if (deduped[deduped.length - 1] !== last) deduped.push(last);

  let simp = deduped;
  if (deduped.length > 2) {
    let eps = 0.00016;
    simp = rdp(deduped, eps);
    while (simp.length > maxPts && eps < 0.01) {
      eps *= 1.6;
      simp = rdp(deduped, eps);
    }
  }

  const flat = new Array(simp.length * 2);
  for (let i = 0; i < simp.length; i++) {
    flat[i * 2] = Math.round(simp[i][0] * 1e5) / 1e5;
    flat[i * 2 + 1] = Math.round(simp[i][1] * 1e5) / 1e5;
  }
  return flat;
}

function parseTimeline(raw, sourceName) {
  const segs = raw.semanticSegments || [];

  // 1. Index timelinePath GPS points sorted by Unix seconds
  self.postMessage({ type: "progress", message: `Indexing GPS path points (${segs.length.toLocaleString()} segments)…` });
  const pathPts = [];
  for (let i = 0; i < segs.length; i++) {
    const tp = segs[i].timelinePath;
    if (!tp) continue;
    for (let j = 0; j < tp.length; j++) {
      const p = tp[j];
      const t = Date.parse(p.time) / 1000;
      if (Number.isNaN(t)) continue;
      const [lat, lng] = parseLatLng(p.point);
      if (!Number.isNaN(lat) && !Number.isNaN(lng)) {
        pathPts.push([t, lat, lng]);
      }
    }
  }
  pathPts.sort((a, b) => a[0] - b[0]);
  const pathTimes = new Float64Array(pathPts.length);
  for (let i = 0; i < pathPts.length; i++) pathTimes[i] = pathPts[i][0];

  // 2. Extract activities & match curved timelinePath routes
  self.postMessage({ type: "progress", message: `Matching routes across ${pathPts.length.toLocaleString()} GPS points…` });
  const activities = [];
  const visits = [];
  const placeMap = new Map();
  const yearsSet = new Set();
  const homesByYear = {};

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const st = s.startTime;
    const et = s.endTime;
    if (!st || !et) continue;
    const stTs = Date.parse(st) / 1000;
    const etTs = Date.parse(et) / 1000;
    if (Number.isNaN(stTs) || Number.isNaN(etTs)) continue;

    const dateStr = st.slice(0, 10);
    const year = parseInt(dateStr.slice(0, 4), 10);
    yearsSet.add(year);
    const durMin = Math.max(0, (etTs - stTs) / 60);
    const dObj = new Date(st);
    const hour = parseInt(st.slice(11, 13), 10) || 0;
    const weekday = (dObj.getDay() + 6) % 7;

    if (s.activity) {
      const a = s.activity;
      const stLL = a.start?.latLng;
      const etLL = a.end?.latLng;
      if (!stLL || !etLL) continue;
      const [lat1, lng1] = parseLatLng(stLL);
      const [lat2, lng2] = parseLatLng(etLL);
      const rawMode = a.topCandidate?.type || "UNKNOWN_ACTIVITY_TYPE";
      const mode = MODE_GROUP_MAP[rawMode] || "other";
      const isFlight = mode === "flight";
      const distKm = a.distanceMeters > 0 ? a.distanceMeters / 1000 : haversineKm(lat1, lng1, lat2, lng2);
      if (distKm < 0.01 && !isFlight) continue;

      const pts = [[lat1, lng1]];
      if (!isFlight && pathTimes.length > 0) {
        const i0 = bisectLeft(pathTimes, stTs - 45);
        const i1 = bisectRight(pathTimes, etTs + 45);
        const midLat = (lat1 + lat2) / 2;
        const midLng = (lng1 + lng2) / 2;
        for (let j = i0; j < i1; j++) {
          const plat = pathPts[j][1];
          const plng = pathPts[j][2];
          if (Math.abs(plat - midLat) > 4.0 || Math.abs(plng - midLng) > 4.0) continue;
          pts.push([plat, plng]);
        }
      }
      pts.push([lat2, lng2]);

      activities.push([
        activities.length,
        Math.round(stTs),
        Math.round(etTs),
        dateStr,
        st.slice(11, 16),
        hour,
        weekday,
        mode,
        rawMode,
        Math.round(distKm * 1000) / 1000,
        Math.round(durMin * 10) / 10,
        simplifyRoute(pts, isFlight),
      ]);
    } else if (s.visit) {
      const top = s.visit.topCandidate || {};
      const ll = top.placeLocation?.latLng;
      if (!ll) continue;
      const [lat, lng] = parseLatLng(ll);
      const sem = top.semanticType || "UNKNOWN";
      const pid = top.placeId || `g_${lat.toFixed(3)}_${lng.toFixed(3)}`;
      if (sem === "HOME" || sem === "INFERRED_HOME") {
        (homesByYear[year] ||= []).push([lat, lng]);
      }
      let p = placeMap.get(pid);
      if (!p) {
        p = { lat, lng, sem, c: 0, hrs: 0, first: dateStr, last: dateStr, years: new Set() };
        placeMap.set(pid, p);
      }
      p.c += 1;
      p.hrs += durMin / 60;
      p.years.add(year);
      if (dateStr < p.first) p.first = dateStr;
      if (dateStr > p.last) p.last = dateStr;
      visits.push([Math.round(stTs), dateStr, Math.round(lat * 1e4) / 1e4, Math.round(lng * 1e4) / 1e4, sem[0], Math.round(durMin * 10) / 10, pid]);
    }
  }

  activities.sort((a, b) => a[1] - b[1]);
  for (let i = 0; i < activities.length; i++) activities[i][0] = i;

  const places = [];
  const pidIdx = new Map();
  Array.from(placeMap.entries())
    .sort((a, b) => b[1].c - a[1].c)
    .forEach(([pid, p]) => {
      pidIdx.set(pid, places.length);
      places.push({
        lat: Math.round(p.lat * 1e5) / 1e5,
        lng: Math.round(p.lng * 1e5) / 1e5,
        sem: p.sem,
        c: p.c,
        hrs: Math.round(p.hrs * 10) / 10,
        first: p.first,
        last: p.last,
        years: Array.from(p.years).sort(),
      });
    });
  for (let i = 0; i < visits.length; i++) visits[i][6] = pidIdx.get(visits[i][6]);

  const homes = {};
  Object.entries(homesByYear).forEach(([yr, arr]) => {
    const lats = arr.map((x) => x[0]).sort((a, b) => a - b);
    const lngs = arr.map((x) => x[1]).sort((a, b) => a - b);
    homes[yr] = [Math.round(lats[lats.length >> 1] * 1e4) / 1e4, Math.round(lngs[lngs.length >> 1] * 1e4) / 1e4];
  });
  const hy = Object.keys(homes).sort();

  // Cluster top hubs (~45km radius)
  const hubs = [];
  for (let i = 0; i < places.length; i++) {
    const p = places[i];
    let placed = false;
    for (let j = 0; j < hubs.length; j++) {
      const h = hubs[j];
      if (haversineKm(p.lat, p.lng, h.lat, h.lng) <= 45) {
        const total = h.c + p.c;
        h.lat = (h.lat * h.c + p.lat * p.c) / total;
        h.lng = (h.lng * h.c + p.lng * p.c) / total;
        h.c = total;
        h.hrs += p.hrs;
        placed = true;
        break;
      }
    }
    if (!placed) hubs.push({ lat: p.lat, lng: p.lng, c: p.c, hrs: p.hrs });
  }
  hubs.sort((a, b) => b.c - a.c);

  return {
    meta: {
      source: sourceName,
      minDate: activities[0]?.[3] || "",
      maxDate: activities[activities.length - 1]?.[3] || "",
      years: Array.from(yearsSet).sort(),
      activityCount: activities.length,
      visitCount: visits.length,
      placeCount: places.length,
      pathPointsIndexed: pathPts.length,
      homes,
      primaryHome: hy.length ? homes[hy[hy.length - 1]] : null,
      hubs: hubs.slice(0, 12).map((h) => ({
        lat: Math.round(h.lat * 1e4) / 1e4,
        lng: Math.round(h.lng * 1e4) / 1e4,
        c: h.c,
        hrs: Math.round(h.hrs * 10) / 10,
      })),
    },
    activities,
    visits,
    places,
  };
}

self.onmessage = (e) => {
  const { text, fileName } = e.data;
  try {
    self.postMessage({ type: "progress", message: `Parsing ${fileName}…` });
    const raw = JSON.parse(text);
    const result = raw.semanticSegments ? parseTimeline(raw, fileName) : raw;
    self.postMessage({ type: "done", data: result });
  } catch (err) {
    self.postMessage({ type: "error", message: err?.message || String(err) });
  }
};
