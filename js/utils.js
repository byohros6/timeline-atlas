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

// Clean, realistic corridor-based demo dataset (2025 & 2026) — zero random spaghetti!
function generateDemoTimeline() {
  const flatten = (pts) => {
    const out = [];
    for (const [lat, lng] of pts) out.push(lat, lng);
    return out;
  };
  const rev = (pts) => [...pts].reverse();

  // Real-world recognizable corridors
  const CORRIDORS = {
    chicagoLoopToOhare: [
      [41.8827, -87.6233], [41.8910, -87.6480], [41.9150, -87.6850], [41.9410, -87.7280],
      [41.9640, -87.7820], [41.9760, -87.8450], [41.9786, -87.9048],
    ],
    chicagoLakeShoreDrive: [
      [41.8827, -87.6233], [41.8970, -87.6180], [41.9180, -87.6260], [41.9400, -87.6380],
      [41.9660, -87.6490], [41.9910, -87.6560], [42.0200, -87.6730],
    ],
    chicagoToMilwaukee: [
      [41.8827, -87.6233], [41.9820, -87.7400], [42.1420, -87.8190], [42.3450, -87.9150],
      [42.5830, -87.9340], [42.7850, -87.9260], [43.0389, -87.9065],
    ],
    chicagoToIndianaDunes: [
      [41.8827, -87.6233], [41.7850, -87.6150], [41.6820, -87.5750], [41.6150, -87.4450],
      [41.5920, -87.2700], [41.6533, -87.0524],
    ],
    chicago606Trail: [
      [41.9136, -87.6768], [41.9136, -87.6900], [41.9137, -87.7050], [41.9136, -87.7215],
    ],
    chicagoLakefrontBike: [
      [41.8827, -87.6180], [41.8920, -87.6060], [41.9100, -87.6220], [41.9280, -87.6300],
      [41.9480, -87.6360],
    ],
    denverToRedRocks: [
      [39.7392, -104.9903], [39.7260, -105.0550], [39.7080, -105.1250], [39.6800, -105.1780],
      [39.6654, -105.2057],
    ],
    denverToBoulder: [
      [39.7392, -104.9903], [39.8100, -105.0250], [39.8780, -105.0850], [39.9350, -105.1650],
      [40.0150, -105.2705],
    ],
    sfGoldenGateSausalito: [
      [37.7749, -122.4194], [37.7950, -122.4480], [37.8080, -122.4750], [37.8324, -122.4795],
      [37.8591, -122.4853],
    ],
    sfToHalfMoonBay: [
      [37.7749, -122.4194], [37.7100, -122.4750], [37.6200, -122.4950], [37.5420, -122.5020],
      [37.4636, -122.4286],
    ],
    seattleBainbridgeFerry: [
      [47.6025, -122.3385], [47.6080, -122.3950], [47.6180, -122.4550], [47.6224, -122.5105],
    ],
    seattleToBellevue: [
      [47.6062, -122.3321], [47.6240, -122.2950], [47.6380, -122.2480], [47.6101, -122.2015],
    ],
    austinToHillCountry: [
      [30.2672, -97.7431], [30.2450, -97.8100], [30.2050, -97.9200], [30.1650, -98.0600],
      [30.1550, -98.1800],
    ],
  };

  const HUBS = {
    chicago: [41.8827, -87.6233],
    milwaukee: [43.0389, -87.9065],
    denver: [39.7392, -104.9903],
    sf: [37.7749, -122.4194],
    seattle: [47.6062, -122.3321],
    austin: [30.2672, -97.7431],
  };

  const activities = [];
  const visits = [];

  const add = (dateStr, hour, min, mode, rawMode, pts, distKm, durMin) => {
    const timeStr = `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
    const stTs = Math.floor(Date.parse(`${dateStr}T${timeStr}:00Z`) / 1000);
    const etTs = stTs + Math.round(durMin * 60);
    const dObj = new Date(stTs * 1000);
    activities.push([
      activities.length, stTs, etTs, dateStr, timeStr, hour, (dObj.getUTCDay() + 6) % 7,
      mode, rawMode, Number(distKm.toFixed(1)), Math.round(durMin), flatten(pts),
    ]);
    const end = pts[pts.length - 1];
    visits.push([etTs, dateStr, Number(end[0].toFixed(4)), Number(end[1].toFixed(4)), "U", 60, 0]);
  };

  const addYear = (yr) => {
    const is2026 = yr === 2026;
    const months = ["01","02","03","04","05","06","07","08","09","10","11","12"];

    // Clean recurring Chicago routines
    months.forEach((m, idx) => {
      add(`${yr}-${m}-03`, 8, 15, "drive", "IN_PASSENGER_VEHICLE", CORRIDORS.chicagoLakeShoreDrive, 16.4, 24);
      add(`${yr}-${m}-03`, 17, 45, "drive", "IN_PASSENGER_VEHICLE", rev(CORRIDORS.chicagoLakeShoreDrive), 16.4, 29);
      add(`${yr}-${m}-08`, 10, 0, "cycling", "CYCLING", CORRIDORS.chicagoLakefrontBike, 8.8, 34);
      add(`${yr}-${m}-12`, 18, 20, "walking", "WALKING", CORRIDORS.chicago606Trail, 4.3, 48);
      if (idx % 2 === 0 || is2026) {
        add(`${yr}-${m}-19`, 11, 10, "drive", "IN_PASSENGER_VEHICLE", CORRIDORS.chicagoToIndianaDunes, 62.5, 58);
        add(`${yr}-${m}-19`, 16, 40, "drive", "IN_PASSENGER_VEHICLE", rev(CORRIDORS.chicagoToIndianaDunes), 62.5, 62);
      }
      if (idx >= 3 && idx <= 9) {
        add(`${yr}-${m}-24`, 9, 30, "motorcycle", "MOTORCYCLING", CORRIDORS.chicagoLakeShoreDrive, 16.4, 22);
      }
    });

    // Weekend road trip to Milwaukee
    add(`${yr}-04-11`, 9, 0, "drive", "IN_PASSENGER_VEHICLE", CORRIDORS.chicagoToMilwaukee, 148.2, 105);
    add(`${yr}-04-13`, 16, 15, "drive", "IN_PASSENGER_VEHICLE", rev(CORRIDORS.chicagoToMilwaukee), 148.2, 112);
    if (is2026) {
      add(`${yr}-09-05`, 8, 45, "drive", "IN_PASSENGER_VEHICLE", CORRIDORS.chicagoToMilwaukee, 148.2, 102);
      add(`${yr}-09-07`, 15, 30, "drive", "IN_PASSENGER_VEHICLE", rev(CORRIDORS.chicagoToMilwaukee), 148.2, 118);
    }

    // Trip 1: Denver
    add(`${yr}-02-14`, 6, 40, "drive", "IN_PASSENGER_VEHICLE", CORRIDORS.chicagoLoopToOhare, 28.1, 32);
    add(`${yr}-02-14`, 9, 15, "flight", "FLYING", [HUBS.chicago, HUBS.denver], 1480, 158);
    add(`${yr}-02-15`, 10, 0, "drive", "IN_PASSENGER_VEHICLE", CORRIDORS.denverToRedRocks, 26.4, 28);
    add(`${yr}-02-16`, 9, 30, "drive", "IN_PASSENGER_VEHICLE", CORRIDORS.denverToBoulder, 46.8, 39);
    add(`${yr}-02-17`, 17, 10, "flight", "FLYING", [HUBS.denver, HUBS.chicago], 1480, 145);

    // Trip 2: San Francisco
    add(`${yr}-06-12`, 7, 10, "drive", "IN_PASSENGER_VEHICLE", CORRIDORS.chicagoLoopToOhare, 28.1, 36);
    add(`${yr}-06-12`, 10, 0, "flight", "FLYING", [HUBS.chicago, HUBS.sf], 2980, 268);
    add(`${yr}-06-13`, 10, 30, "drive", "IN_PASSENGER_VEHICLE", CORRIDORS.sfGoldenGateSausalito, 15.2, 26);
    add(`${yr}-06-14`, 11, 0, "drive", "IN_PASSENGER_VEHICLE", CORRIDORS.sfToHalfMoonBay, 49.5, 54);
    add(`${yr}-06-16`, 14, 20, "flight", "FLYING", [HUBS.sf, HUBS.chicago], 2980, 245);

    // Trip 3 (2026): Seattle + Bainbridge Ferry
    if (is2026) {
      add(`${yr}-08-07`, 7, 0, "drive", "IN_PASSENGER_VEHICLE", CORRIDORS.chicagoLoopToOhare, 28.1, 34);
      add(`${yr}-08-07`, 9, 45, "flight", "FLYING", [HUBS.chicago, HUBS.seattle], 2790, 255);
      add(`${yr}-08-08`, 10, 15, "water", "IN_FERRY", CORRIDORS.seattleBainbridgeFerry, 14.2, 35);
      add(`${yr}-08-08`, 16, 0, "water", "IN_FERRY", rev(CORRIDORS.seattleBainbridgeFerry), 14.2, 35);
      add(`${yr}-08-09`, 12, 0, "drive", "IN_PASSENGER_VEHICLE", CORRIDORS.seattleToBellevue, 17.5, 24);
      add(`${yr}-08-11`, 13, 30, "flight", "FLYING", [HUBS.seattle, HUBS.chicago], 2790, 232);

      // Trip 4 (2026): Austin
      add(`${yr}-11-06`, 8, 20, "flight", "FLYING", [HUBS.chicago, HUBS.austin], 1575, 162);
      add(`${yr}-11-07`, 10, 0, "drive", "IN_PASSENGER_VEHICLE", CORRIDORS.austinToHillCountry, 54.0, 52);
      add(`${yr}-11-09`, 16, 0, "flight", "FLYING", [HUBS.austin, HUBS.chicago], 1575, 155);
    }
  };

  addYear(2025);
  addYear(2026);

  activities.sort((a, b) => a[1] - b[1]);
  activities.forEach((a, i) => (a[0] = i));

  const places = Object.values(HUBS).map(([lat, lng]) => ({
    lat, lng, sem: "UNKNOWN", c: 12, hrs: 40, first: "2025-01-03", last: "2026-12-24", years: [2025, 2026],
  }));

  return {
    meta: {
      source: "Demo Data (Curated 2025–2026 Corridors)",
      minDate: activities[0][3],
      maxDate: activities[activities.length - 1][3],
      years: [2025, 2026],
      activityCount: activities.length,
      visitCount: visits.length,
      placeCount: places.length,
      homes: { "2025": HUBS.chicago, "2026": HUBS.chicago },
      primaryHome: HUBS.chicago,
      hubs: Object.values(HUBS).map(([lat, lng]) => ({ lat, lng, c: 20, hrs: 50 })),
    },
    activities,
    visits,
    places,
  };
}
