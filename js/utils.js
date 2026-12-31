/* Timeline Atlas — Utilities, color palettes, geometry, and client-side parser */

const MODE_META = {
  drive:      { label: "Drive",      color: "#FF6B4A", icon: "🚗" },
  flight:     { label: "Flight",     color: "#38BDF8", icon: "✈️" },
  motorcycle: { label: "Motorcycle", color: "#F59E0B", icon: "🏍️" },
  cycling:    { label: "Cycling",    color: "#10B981", icon: "🚴" },
  walking:    { label: "Walking",    color: "#A78BFA", icon: "🚶" },
  transit:    { label: "Transit",    color: "#F472B6", icon: "🚇" },
  water:      { label: "Water",      color: "#2DD4BF", icon: "⛴️" },
  other:      { label: "Other",      color: "#94A3B8", icon: "📍" },
};

const MODE_ORDER = ["drive", "flight", "motorcycle", "cycling", "walking", "transit", "water", "other"];

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_COLORS = [
  "#38BDF8", "#60A5FA", "#818CF8", "#A78BFA",
  "#E879F9", "#F472B6", "#FB7185", "#FF6B4A",
  "#F59E0B", "#FACC15", "#34D399", "#2DD4BF",
];

const YEAR_PALETTE = [
  "#60A5FA", "#34D399", "#FBBF24", "#F472B6", "#A78BFA",
  "#2DD4BF", "#FB7185", "#F59E0B", "#38BDF8", "#FF6B4A", "#C084FC",
];

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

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

// Golden-angle vivid HSL color for "Each trip" mode so adjacent drives pop in distinct colors
function tripColor(id, seed = 0, theme = "dark") {
  const golden = 137.50776405;
  const hue = (id * golden + seed * 47.3) % 360;
  const sat = 78 + ((id * 17) % 16); // 78–93%
  const light = theme === "dark" ? (56 + ((id * 13) % 14)) : (40 + ((id * 11) % 10));
  return hslToHex(hue, sat, light);
}

// Smooth time-progression gradient (cyan -> violet -> coral -> amber)
function timeGradientColor(t) {
  const stops = [
    [0.0,  [56, 189, 248]],
    [0.33, [167, 139, 250]],
    [0.66, [255, 107, 74]],
    [1.0,  [250, 204, 21]],
  ];
  const x = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (x >= t0 && x <= t1) {
      const f = (x - t0) / (t1 - t0);
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * f);
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * f);
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * f);
      return `rgb(${r},${g},${b})`;
    }
  }
  return "#FACC15";
}

function hslToHex(h, s, l) {
  s /= 100;
  l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const toHex = (x) => Math.round(255 * x).toString(16).padStart(2, "0");
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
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

// Compute great-circle arc coordinates in [lng, lat] format for flights
function buildGreatCircleArc(lat1, lng1, lat2, lng2, steps = 36) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const phi1 = toRad(lat1), lam1 = toRad(lng1);
  const phi2 = toRad(lat2), lam2 = toRad(lng2);

  const sinD = Math.sqrt(
    Math.sin((phi2 - phi1) / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin((lam2 - lam1) / 2) ** 2
  );
  const delta = 2 * Math.asin(Math.min(1, sinD));
  if (delta < 0.001) return [[lng1, lat1], [lng2, lat2]];

  const coords = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const A = Math.sin((1 - f) * delta) / Math.sin(delta);
    const B = Math.sin(f * delta) / Math.sin(delta);
    const x = A * Math.cos(phi1) * Math.cos(lam1) + B * Math.cos(phi2) * Math.cos(lam2);
    const y = A * Math.cos(phi1) * Math.sin(lam1) + B * Math.cos(phi2) * Math.sin(lam2);
    const z = A * Math.sin(phi1) + B * Math.sin(phi2);
    const lat = toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)));
    const lng = toDeg(Math.atan2(y, x));
    coords.push([lng, lat]);
  }
  return coords;
}

function formatDist(km, unit = "km", decimals = 0) {
  const val = unit === "mi" ? km * 0.621371 : km;
  if (decimals > 0 || val < 10) {
    return val.toLocaleString(undefined, { maximumFractionDigits: val < 10 ? 1 : decimals });
  }
  return Math.round(val).toLocaleString();
}

function formatSpeed(km, durMin, unit = "km") {
  if (!durMin || durMin <= 0.1) return "—";
  const kmh = km / (durMin / 60);
  if (kmh > 1100) return "—";
  const val = unit === "mi" ? kmh * 0.621371 : kmh;
  return `${Math.round(val)} ${unit === "mi" ? "mph" : "km/h"}`;
}

function formatDuration(min) {
  if (!min || min < 1) return "<1 min";
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const remH = h % 24;
    return `${d}d ${remH}h`;
  }
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function formatNiceDate(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return `${MONTH_NAMES[m - 1]} ${d}, ${y}`;
}

function getRawModeLabel(rawMode) {
  const map = {
    IN_PASSENGER_VEHICLE: "Car / Drive",
    FLYING: "Flight",
    MOTORCYCLING: "Motorcycle",
    CYCLING: "Cycling",
    WALKING: "Walking",
    IN_FERRY: "Ferry",
    IN_SUBWAY: "Subway / Metro",
    IN_BUS: "Bus",
    IN_TRAM: "Tram",
    IN_TRAIN: "Train",
    SAILING: "Sailing",
    BOATING: "Boating",
    UNKNOWN_ACTIVITY_TYPE: "Unknown",
  };
  return map[rawMode] || rawMode.replace(/_/g, " ").toLowerCase();
}

// Friendly region labels for common hub coordinates (purely local lookup, no external API)
function labelHub(lat, lng) {
  const known = [
    { name: "Atlanta, GA",     lat: 33.78, lng: -84.39, r: 80 },
    { name: "Panama City",     lat: 8.98,  lng: -79.52, r: 45 },
    { name: "West Panama / Beach", lat: 8.46, lng: -80.04, r: 45 },
    { name: "Miami / S. FL",   lat: 25.95, lng: -80.17, r: 75 },
    { name: "Detroit, MI",     lat: 42.36, lng: -83.18, r: 75 },
    { name: "San Diego / SoCal", lat: 32.85, lng: -117.15, r: 110 },
    { name: "Philadelphia / NJ", lat: 39.95, lng: -75.16, r: 75 },
    { name: "Puerto Rico",     lat: 18.35, lng: -66.50, r: 110 },
    { name: "Israel",          lat: 32.08, lng: 34.80, r: 120 },
    { name: "Colombia",        lat: 10.40, lng: -75.50, r: 140 },
    { name: "Costa Rica",      lat: 9.93,  lng: -84.08, r: 120 },
    { name: "New York City",   lat: 40.71, lng: -74.01, r: 65 },
    { name: "Chicago, IL",     lat: 41.88, lng: -87.63, r: 75 },
    { name: "Denver, CO",      lat: 39.74, lng: -104.99, r: 75 },
    { name: "Seattle, WA",     lat: 47.61, lng: -122.33, r: 75 },
    { name: "San Francisco",   lat: 37.77, lng: -122.42, r: 75 },
    { name: "Austin, TX",      lat: 30.27, lng: -97.74, r: 75 },
  ];
  for (const k of known) {
    if (haversineKm(lat, lng, k.lat, k.lng) <= k.r) return k.name;
  }
  return `${lat.toFixed(1)}°, ${lng.toFixed(1)}°`;
}

// Client-side parser so users can drop ANY fresh Google Maps Timeline.json directly into the app
function parseRawTimelineJson(raw, sourceName = "Timeline.json") {
  const segs = raw.semanticSegments || [];
  const parseLL = (s) => {
    const [a, b] = s.replace(/°/g, "").split(",");
    return [parseFloat(a.trim()), parseFloat(b.trim())];
  };

  const activities = [];
  const visits = [];
  const placeMap = new Map();
  const yearsSet = new Set();
  const homesByYear = {};

  for (const s of segs) {
    const st = s.startTime;
    const et = s.endTime;
    if (!st || !et) continue;
    const stTs = Date.parse(st) / 1000;
    const etTs = Date.parse(et) / 1000;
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
      const [lat1, lng1] = parseLL(stLL);
      const [lat2, lng2] = parseLL(etLL);
      const rawMode = a.topCandidate?.type || "UNKNOWN_ACTIVITY_TYPE";
      const mode = MODE_GROUP_MAP[rawMode] || "other";
      const distKm = (a.distanceMeters > 0 ? a.distanceMeters / 1000 : haversineKm(lat1, lng1, lat2, lng2));
      if (distKm < 0.01 && mode !== "flight") continue;
      activities.push([
        activities.length, Math.round(stTs), Math.round(etTs), dateStr,
        st.slice(11, 16), hour, weekday, mode, rawMode,
        Math.round(distKm * 1000) / 1000, Math.round(durMin * 10) / 10,
        [lat1, lng1, lat2, lng2],
      ]);
    } else if (s.visit) {
      const top = s.visit.topCandidate || {};
      const ll = top.placeLocation?.latLng;
      if (!ll) continue;
      const [lat, lng] = parseLL(ll);
      const sem = top.semanticType || "UNKNOWN";
      const pid = top.placeId || `g_${lat.toFixed(3)}_${lng.toFixed(3)}`;
      if (sem === "HOME" || sem === "INFERRED_HOME") {
        (homesByYear[year] ||= []).push([lat, lng]);
      }
      if (!placeMap.has(pid)) {
        placeMap.set(pid, { lat, lng, sem, c: 0, hrs: 0, first: dateStr, last: dateStr, years: new Set() });
      }
      const p = placeMap.get(pid);
      p.c += 1;
      p.hrs += durMin / 60;
      p.years.add(year);
      if (dateStr < p.first) p.first = dateStr;
      if (dateStr > p.last) p.last = dateStr;
      visits.push([Math.round(stTs), dateStr, lat, lng, sem[0], Math.round(durMin * 10) / 10, pid]);
    }
  }

  activities.sort((a, b) => a[1] - b[1]);
  activities.forEach((a, i) => (a[0] = i));

  const places = [];
  const pidIdx = new Map();
  Array.from(placeMap.entries())
    .sort((a, b) => b[1].c - a[1].c)
    .forEach(([pid, p]) => {
      pidIdx.set(pid, places.length);
      places.push({ ...p, hrs: Math.round(p.hrs * 10) / 10, years: Array.from(p.years).sort() });
    });
  visits.forEach((v) => (v[6] = pidIdx.get(v[6])));

  const homes = {};
  Object.entries(homesByYear).forEach(([yr, arr]) => {
    const lats = arr.map((x) => x[0]).sort((a, b) => a - b);
    const lngs = arr.map((x) => x[1]).sort((a, b) => a - b);
    homes[yr] = [lats[lats.length >> 1], lngs[lngs.length >> 1]];
  });
  const hy = Object.keys(homes).sort();

  return {
    meta: {
      source: sourceName,
      minDate: activities[0]?.[3] || "",
      maxDate: activities[activities.length - 1]?.[3] || "",
      years: Array.from(yearsSet).sort(),
      activityCount: activities.length,
      visitCount: visits.length,
      placeCount: places.length,
      homes,
      primaryHome: hy.length ? homes[hy[hy.length - 1]] : null,
      hubs: places.slice(0, 8).map((p) => ({ lat: p.lat, lng: p.lng, c: p.c, hrs: p.hrs })),
    },
    activities,
    visits,
    places,
  };
}

// Synthetic 2026 demo dataset (zero personal data) for GitHub Pages visitors
function generateDemoTimeline() {
  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const cities = {
    chicago: { lat: 41.8781, lng: -87.6298, name: "Chicago, IL" },
    denver:  { lat: 39.7392, lng: -104.9903, name: "Denver, CO" },
    seattle: { lat: 47.6062, lng: -122.3321, name: "Seattle, WA" },
    sf:      { lat: 37.7749, lng: -122.4194, name: "San Francisco, CA" },
    austin:  { lat: 30.2672, lng: -97.7431, name: "Austin, TX" },
  };
  const cityKeys = ["chicago", "chicago", "chicago", "denver", "seattle", "sf", "austin"];

  const makeCurve = (lat1, lng1, lat2, lng2, steps = 6, wobble = 0.012) => {
    const flat = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const env = Math.sin(t * Math.PI);
      flat.push(
        Number((lat1 + (lat2 - lat1) * t + (rand() - 0.5) * wobble * env).toFixed(5)),
        Number((lng1 + (lng2 - lng1) * t + (rand() - 0.5) * wobble * env).toFixed(5))
      );
    }
    return flat;
  };

  const activities = [];
  const visits = [];
  const places = Object.values(cities).map((c) => ({
    lat: c.lat, lng: c.lng, sem: "UNKNOWN", c: 12, hrs: 40, first: "2026-01-01", last: "2026-12-20", years: [2026],
  }));

  const pushAct = (dateStr, hour, mode, rawMode, lat1, lng1, lat2, lng2, distKm, durMin) => {
    const min = Math.floor(rand() * 59);
    const timeStr = `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
    const stTs = Math.floor(Date.parse(`${dateStr}T${timeStr}:00Z`) / 1000);
    const etTs = stTs + Math.round(durMin * 60);
    const dObj = new Date(stTs * 1000);
    const flat = mode === "flight"
      ? [lat1, lng1, lat2, lng2]
      : makeCurve(lat1, lng1, lat2, lng2, 6, Math.min(0.08, distKm * 0.002));
    activities.push([
      activities.length, stTs, etTs, dateStr, timeStr, hour, (dObj.getUTCDay() + 6) % 7,
      mode, rawMode, Number(distKm.toFixed(2)), Number(durMin.toFixed(1)), flat,
    ]);
  };

  // Monthly local trips around demo hubs
  const dayCursor = new Date("2026-01-01T00:00:00Z");
  let activeCity = cities.chicago;
  for (let d = 0; d < 355; d++) {
    const dt = new Date(dayCursor.getTime() + d * 86400000);
    const dateStr = dt.toISOString().slice(0, 10);

    // Occasional flights between demo cities
    if (d === 42 || d === 112 || d === 190 || d === 260 || d === 315) {
      const nextCity = cities[cityKeys[(Math.floor(d / 40) + 1) % cityKeys.length]];
      if (nextCity !== activeCity) {
        const km = haversineKm(activeCity.lat, activeCity.lng, nextCity.lat, nextCity.lng);
        pushAct(dateStr, 9, "flight", "FLYING", activeCity.lat, activeCity.lng, nextCity.lat, nextCity.lng, km, km / 13);
        pushAct(dateStr, 17, "flight", "FLYING", nextCity.lat, nextCity.lng, cities.chicago.lat, cities.chicago.lng, km, km / 13);
        activeCity = cities.chicago;
        continue;
      }
    }

    if (rand() < 0.22) continue;
    const tripsToday = 1 + Math.floor(rand() * 3);
    for (let t = 0; t < tripsToday; t++) {
      const r = rand();
      const spread = r < 0.58 ? 0.14 : r < 0.8 ? 0.04 : 0.025;
      const lat1 = activeCity.lat + (rand() - 0.5) * spread;
      const lng1 = activeCity.lng + (rand() - 0.5) * spread;
      const lat2 = activeCity.lat + (rand() - 0.5) * spread * 1.4;
      const lng2 = activeCity.lng + (rand() - 0.5) * spread * 1.4;
      const km = Math.max(0.8, haversineKm(lat1, lng1, lat2, lng2) * 1.28);
      const hour = 7 + Math.floor(rand() * 14);
      if (r < 0.58) {
        pushAct(dateStr, hour, "drive", "IN_PASSENGER_VEHICLE", lat1, lng1, lat2, lng2, km * (rand() < 0.12 ? 3.2 : 1), Math.max(8, km * 1.3));
      } else if (r < 0.78) {
        pushAct(dateStr, hour, "cycling", "CYCLING", lat1, lng1, lat2, lng2, km, km * 3.8);
      } else if (r < 0.92) {
        pushAct(dateStr, hour, "walking", "WALKING", lat1, lng1, lat2, lng2, Math.min(km, 5.5), Math.min(km, 5.5) * 12);
      } else {
        pushAct(dateStr, hour, "motorcycle", "MOTORCYCLING", lat1, lng1, lat2, lng2, km * 1.8, Math.max(10, km * 1.5));
      }
      visits.push([Math.floor(Date.parse(`${dateStr}T12:00:00Z`) / 1000), dateStr, Number(lat2.toFixed(4)), Number(lng2.toFixed(4)), "U", 45, 0]);
    }
  }

  activities.sort((a, b) => a[1] - b[1]);
  activities.forEach((a, i) => (a[0] = i));

  return {
    meta: {
      source: "Demo Data (Synthetic 2026)",
      minDate: activities[0][3],
      maxDate: activities[activities.length - 1][3],
      years: [2026],
      activityCount: activities.length,
      visitCount: visits.length,
      placeCount: places.length,
      homes: { "2026": [cities.chicago.lat, cities.chicago.lng] },
      primaryHome: [cities.chicago.lat, cities.chicago.lng],
      hubs: Object.values(cities).map((c) => ({ lat: c.lat, lng: c.lng, c: 20, hrs: 50 })),
    },
    activities,
    visits,
    places,
  };
}
