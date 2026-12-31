#!/usr/bin/env python3
"""
Preprocess a Google Maps Timeline.json export into a compact, fast-loading
JSON dataset for the Timeline Atlas dashboard.

Usage:
    python scripts/process_timeline.py [input_path] [output_path]
"""

import bisect
import json
import math
import os
import sys
from collections import Counter, defaultdict
from datetime import datetime

DEFAULT_INPUT = r"C:\Users\benoy\Downloads\Timeline.json"
DEFAULT_OUTPUT = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "data",
    "timeline_data.json",
)

MODE_GROUP_MAP = {
    "IN_PASSENGER_VEHICLE": "drive",
    "IN_TAXI": "drive",
    "IN_VEHICLE": "drive",
    "FLYING": "flight",
    "MOTORCYCLING": "motorcycle",
    "CYCLING": "cycling",
    "WALKING": "walking",
    "RUNNING": "walking",
    "HIKING": "walking",
    "IN_BUS": "transit",
    "IN_SUBWAY": "transit",
    "IN_TRAIN": "transit",
    "IN_TRAM": "transit",
    "IN_LIGHT_RAIL": "transit",
    "IN_FERRY": "water",
    "SAILING": "water",
    "BOATING": "water",
    "KAYAKING": "water",
}


def parse_latlng(s: str):
    cleaned = s.replace("°", "").strip()
    parts = cleaned.split(",")
    return float(parts[0].strip()), float(parts[1].strip())


def parse_iso(ts: str):
    return datetime.fromisoformat(ts)


def haversine_m(lat1, lng1, lat2, lng2):
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def perp_dist(p, a, b):
    # Planar approx in degrees (fine for small segments)
    lat0, lng0 = p
    lat1, lng1 = a
    lat2, lng2 = b
    dx = lng2 - lng1
    dy = lat2 - lat1
    if dx == 0 and dy == 0:
        return math.hypot(lng0 - lng1, lat0 - lat1)
    t = ((lng0 - lng1) * dx + (lat0 - lat1) * dy) / (dx * dx + dy * dy)
    t = max(0.0, min(1.0, t))
    proj_lng = lng1 + t * dx
    proj_lat = lat1 + t * dy
    return math.hypot(lng0 - proj_lng, lat0 - proj_lat)


def rdp(points, epsilon):
    if len(points) <= 2:
        return points
    # Iterative RDP to avoid recursion depth limits
    keep = [False] * len(points)
    keep[0] = True
    keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        start, end = stack.pop()
        if end - start <= 1:
            continue
        a = points[start]
        b = points[end]
        max_d = -1.0
        idx = -1
        for i in range(start + 1, end):
            d = perp_dist(points[i], a, b)
            if d > max_d:
                max_d = d
                idx = i
        if max_d > epsilon and idx != -1:
            keep[idx] = True
            stack.append((start, idx))
            stack.append((idx, end))
    return [p for p, k in zip(points, keep) if k]


def simplify_route(points, is_flight=False, max_pts=85):
    if len(points) <= 2 or is_flight:
        if len(points) >= 2:
            return [[round(points[0][0], 5), round(points[0][1], 5)],
                    [round(points[-1][0], 5), round(points[-1][1], 5)]]
        return [[round(p[0], 5), round(p[1], 5)] for p in points]

    # Dedupe consecutive points within ~12m
    deduped = [points[0]]
    for p in points[1:]:
        if abs(p[0] - deduped[-1][0]) > 0.00011 or abs(p[1] - deduped[-1][1]) > 0.00011:
            deduped.append(p)
    if deduped[-1] != points[-1]:
        deduped.append(points[-1])

    if len(deduped) > 2:
        eps = 0.00016  # ~18m
        simp = rdp(deduped, eps)
        while len(simp) > max_pts and eps < 0.01:
            eps *= 1.6
            simp = rdp(deduped, eps)
    else:
        simp = deduped

    return [[round(p[0], 5), round(p[1], 5)] for p in simp]


def cluster_hubs(visits_summary, radius_km=45.0):
    """Greedy clustering of top visited places into metro hubs."""
    sorted_places = sorted(visits_summary, key=lambda x: x["c"], reverse=True)
    hubs = []
    for p in sorted_places:
        placed = False
        for h in hubs:
            if haversine_m(p["lat"], p["lng"], h["lat"], h["lng"]) <= radius_km * 1000:
                total = h["c"] + p["c"]
                h["lat"] = (h["lat"] * h["c"] + p["lat"] * p["c"]) / total
                h["lng"] = (h["lng"] * h["c"] + p["lng"] * p["c"]) / total
                h["c"] = total
                h["hrs"] += p["hrs"]
                h["places"] += 1
                placed = True
                break
        if not placed:
            hubs.append({
                "lat": p["lat"],
                "lng": p["lng"],
                "c": p["c"],
                "hrs": p["hrs"],
                "places": 1,
            })
    hubs.sort(key=lambda x: x["c"], reverse=True)
    for h in hubs:
        h["lat"] = round(h["lat"], 4)
        h["lng"] = round(h["lng"], 4)
        h["hrs"] = round(h["hrs"], 1)
    return hubs[:40]


def main():
    in_path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_INPUT
    out_path = sys.argv[2] if len(sys.argv) > 2 else DEFAULT_OUTPUT

    print(f"Reading {in_path}...")
    with open(in_path, "r", encoding="utf-8") as f:
        raw = json.load(f)

    segs = raw.get("semanticSegments", [])
    print(f"Found {len(segs)} semantic segments.")

    # 1. Collect & sort all timelinePath points
    path_pts = []
    for s in segs:
        tp = s.get("timelinePath")
        if not tp:
            continue
        for p in tp:
            try:
                t = parse_iso(p["time"]).timestamp()
                lat, lng = parse_latlng(p["point"])
                path_pts.append((t, lat, lng))
            except Exception:
                continue
    path_pts.sort(key=lambda x: x[0])
    path_times = [p[0] for p in path_pts]
    print(f"Indexed {len(path_pts)} timelinePath GPS points.")

    # 2. Extract activities & visits
    activities = []
    visits_compact = []
    place_agg = {}
    home_coords_by_year = defaultdict(list)
    years_set = set()
    mode_counts = Counter()

    for idx, s in enumerate(segs):
        st_str = s.get("startTime")
        et_str = s.get("endTime")
        if not st_str or not et_str:
            continue
        try:
            st_dt = parse_iso(st_str)
            et_dt = parse_iso(et_str)
        except Exception:
            continue

        st_ts = st_dt.timestamp()
        et_ts = et_dt.timestamp()
        dur_min = max(0.0, (et_ts - st_ts) / 60.0)
        date_str = st_str[:10]
        year = int(date_str[:4])
        years_set.add(year)

        if "activity" in s:
            act = s["activity"]
            st_ll = act.get("start", {}).get("latLng")
            et_ll = act.get("end", {}).get("latLng")
            if not st_ll or not et_ll:
                continue
            lat1, lng1 = parse_latlng(st_ll)
            lat2, lng2 = parse_latlng(et_ll)

            raw_mode = act.get("topCandidate", {}).get("type", "UNKNOWN_ACTIVITY_TYPE")
            mode = MODE_GROUP_MAP.get(raw_mode, "other")
            mode_counts[mode] += 1

            dist_m = act.get("distanceMeters")
            if not dist_m or dist_m <= 0:
                dist_m = haversine_m(lat1, lng1, lat2, lng2)

            # Skip near-zero bogus activities
            if dist_m < 10 and mode != "flight":
                continue

            is_flight = mode == "flight"
            pts = [(lat1, lng1)]
            if not is_flight:
                i0 = bisect.bisect_left(path_times, st_ts - 45)
                i1 = bisect.bisect_right(path_times, et_ts + 45)
                for j in range(i0, i1):
                    _, plat, plng = path_pts[j]
                    # Filter wild GPS jump outliers (>500 km from straight line bbox)
                    if abs(plat - (lat1 + lat2) / 2) > 4.0 or abs(plng - (lng1 + lng2) / 2) > 4.0:
                        continue
                    pts.append((plat, plng))
            pts.append((lat2, lng2))

            route = simplify_route(pts, is_flight=is_flight)
            # Store flat [lat, lng, lat, lng, ...] rounded to 5 decimals for compactness
            flat = []
            for rlat, rlng in route:
                flat.append(rlat)
                flat.append(rlng)

            activities.append([
                len(activities),          # 0: id
                int(st_ts),               # 1: start unix seconds
                int(et_ts),               # 2: end unix seconds
                date_str,                 # 3: local date YYYY-MM-DD
                st_str[11:16],            # 4: local start HH:MM
                st_dt.hour,               # 5: local start hour
                st_dt.weekday(),          # 6: 0=Mon..6=Sun
                mode,                     # 7: grouped mode
                raw_mode,                 # 8: raw Google activity type
                round(dist_m / 1000.0, 3),# 9: distance km
                round(dur_min, 1),        # 10: duration min
                flat,                     # 11: flat polyline coords [lat, lng, ...]
            ])

        elif "visit" in s:
            v = s["visit"]
            top = v.get("topCandidate", {})
            pl = top.get("placeLocation", {}).get("latLng")
            if not pl:
                continue
            lat, lng = parse_latlng(pl)
            sem = top.get("semanticType", "UNKNOWN")
            pid = top.get("placeId") or f"grid_{round(lat, 3)}_{round(lng, 3)}"

            if sem in ("HOME", "INFERRED_HOME"):
                home_coords_by_year[year].append((lat, lng))

            # Compact visit entry: [start_ts, dur_min, date_str, sem, pid_idx, lat, lng]
            if pid not in place_agg:
                place_agg[pid] = {
                    "id": pid,
                    "lat": round(lat, 5),
                    "lng": round(lng, 5),
                    "sem": sem,
                    "c": 0,
                    "hrs": 0.0,
                    "first": date_str,
                    "last": date_str,
                    "years": set(),
                }
            pa = place_agg[pid]
            pa["c"] += 1
            pa["hrs"] += dur_min / 60.0
            if date_str < pa["first"]:
                pa["first"] = date_str
            if date_str > pa["last"]:
                pa["last"] = date_str
            pa["years"].add(year)
            if pa["sem"] == "UNKNOWN" and sem != "UNKNOWN":
                pa["sem"] = sem

            # Keep lightweight visit record for date-filtered maps & stats
            visits_compact.append([
                int(st_ts),
                date_str,
                round(lat, 4),
                round(lng, 4),
                sem[0],  # H=HOME, I=INFERRED_*, S=SEARCHED, U=UNKNOWN
                round(dur_min, 1),
                pid,
            ])

    # Sort activities chronologically
    activities.sort(key=lambda x: x[1])
    for i, a in enumerate(activities):
        a[0] = i

    # Assign numeric place indices to shrink visit list
    places_list = []
    pid_to_idx = {}
    for pa in sorted(place_agg.values(), key=lambda x: x["c"], reverse=True):
        pid_to_idx[pa["id"]] = len(places_list)
        places_list.append({
            "lat": pa["lat"],
            "lng": pa["lng"],
            "sem": pa["sem"],
            "c": pa["c"],
            "hrs": round(pa["hrs"], 1),
            "first": pa["first"],
            "last": pa["last"],
            "years": sorted(pa["years"]),
        })

    # Convert visits_compact pid string -> numeric index
    for vc in visits_compact:
        vc[6] = pid_to_idx[vc[6]]

    # Median home per year + overall primary home
    homes = {}
    for yr, coords in home_coords_by_year.items():
        lats = sorted(c[0] for c in coords)
        lngs = sorted(c[1] for c in coords)
        homes[str(yr)] = [round(lats[len(lats) // 2], 4), round(lngs[len(lngs) // 2], 4)]

    # Overall home = most recent year with home visits
    all_home_years = sorted(homes.keys())
    primary_home = homes[all_home_years[-1]] if all_home_years else None

    hubs = cluster_hubs(places_list, radius_km=45.0)

    # Also build light monthly summary count
    output = {
        "meta": {
            "source": os.path.basename(in_path),
            "generatedAt": datetime.now().isoformat(timespec="seconds"),
            "minDate": activities[0][3] if activities else None,
            "maxDate": activities[-1][3] if activities else None,
            "years": sorted(years_set),
            "activityCount": len(activities),
            "visitCount": len(visits_compact),
            "placeCount": len(places_list),
            "pathPointsIndexed": len(path_pts),
            "homes": homes,
            "primaryHome": primary_home,
            "hubs": hubs,
        },
        "activityFields": [
            "id", "startTs", "endTs", "date", "time", "hour", "weekday",
            "mode", "rawMode", "distKm", "durMin", "coordsFlat"
        ],
        "visitFields": ["startTs", "date", "lat", "lng", "semCode", "durMin", "placeIdx"],
        "activities": activities,
        "visits": visits_compact,
        "places": places_list,
    }

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(output, f, separators=(",", ":"))

    size_mb = os.path.getsize(out_path) / (1024 * 1024)
    print(f"Done! Wrote {out_path} ({size_mb:.2f} MB)")
    print(f"  Activities: {len(activities)} (modes: {dict(mode_counts)})")
    print(f"  Visits: {len(visits_compact)} across {len(places_list)} unique places")
    print(f"  Homes detected: {homes}")
    print(f"  Top 5 hubs: {hubs[:5]}")


if __name__ == "__main__":
    main()
