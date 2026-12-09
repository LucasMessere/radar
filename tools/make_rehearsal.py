"""Build the private Esneux rehearsal from the REAL places + home, with 3 made-up box spots.

Usage (from src/):  .venv\\Scripts\\python tools\\make_rehearsal.py

Reads config/places.yaml (real home, 6 real places, their box pairing) and writes
config/rehearsal/places.yaml + config/rehearsal/walk.gpx (both git-ignored).
The box spots are where real paths/streets (OpenStreetMap) cross the home circle, inside the
3 safe zones; the combination keeping decoy crossings farthest from the home circle wins.
Then a real walking route home -> boxes -> home (OSRM foot routing on OpenStreetMap data).
Only the home's street middle (already in the config) and the box spots are sent online.
"""
import itertools
import json
import sys
import urllib.parse
import urllib.request
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from generator import geo, plan  # noqa: E402

R = 1300.0  # home circle (m): 1.3 km passes the decoy check easily in Esneux
ZONES = {"A": (150, 200), "B": (290, 318), "C": (230, 270)}  # degrees from north (box_search)
HINTS = {"A": "au pied du lampadaire", "B": "derriere le panneau", "C": "sous la haie"}
GOOD = {"footway", "path", "track", "pedestrian", "steps", "bridleway", "cycleway"}
OK = GOOD | {"residential", "living_street", "unclassified", "service", "tertiary"}
UA = {"User-Agent": "radar-rehearsal-tool/1.0"}


def get(url, data=None):
    req = urllib.request.Request(url, data=data, headers=UA)
    with urllib.request.urlopen(req, timeout=90) as r:
        return json.load(r)


def path_crossings(home):
    """Points where OSM ways cross the home circle, with their way type."""
    q = f"""[out:json][timeout:60];
way(around:{R + 200:.0f},{home[0]},{home[1]})[highway~"^({'|'.join(sorted(OK))})$"];
out geom;"""
    body = urllib.parse.urlencode({"data": q}).encode()
    for server in ("https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter",
                   "https://overpass.private.coffee/api/interpreter"):
        try:
            data = get(server, body)
            break
        except OSError as e:  # busy server: try the next one
            print(f"{server}: {e}")
    else:
        sys.exit("every Overpass server failed: try again in a few minutes")
    out = []
    for w in data["elements"]:
        pts = [(g["lat"], g["lon"]) for g in w.get("geometry", [])]
        for a, b in zip(pts, pts[1:]):
            da, db = geo.dist(home, a) - R, geo.dist(home, b) - R
            if da * db > 0:
                continue
            t = da / (da - db) if da != db else 0.0
            p = (a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))
            p = geo.snap_to_circle(home, p, R)
            out.append({"p": p, "az": geo.azimuth(home, p) % 360, "kind": w["tags"]["highway"],
                        "name": w["tags"].get("name", "")})
    return out


def score(cfg, spots):
    c = dict(cfg)
    c["boxes"] = [{"id": k, "lat": s["p"][0], "lon": s["p"][1]} for k, s in spots.items()]
    c["walk_gpx"] = None
    c["settings"] = {**(cfg.get("settings") or {}), "decoy_gap_m": 0}
    res = plan.compute(c, ROOT / "config")
    if any("do not cross" in e for e in res["errors"]):
        return -1
    return min(x["home_gap_m"] for x in res["crossings"] if not x["box"])


def route(points):
    coords = ";".join(f"{lon:.6f},{lat:.6f}" for lat, lon in points)
    r = get(f"https://routing.openstreetmap.de/routed-foot/route/v1/foot/{coords}"
            "?overview=full&geometries=geojson")
    return [(lat, lon) for lon, lat in r["routes"][0]["geometry"]["coordinates"]], r["routes"][0]["distance"]


def main():
    cfg = yaml.safe_load(open(ROOT / "config/places.yaml", encoding="utf-8"))
    home = (cfg["home"]["lat"], cfg["home"]["lon"])
    xs = path_crossings(home)
    cands = {}
    for k, (lo, hi) in ZONES.items():
        zone = [x for x in xs if lo <= x["az"] <= hi]
        # one spot per 2 degrees, footpaths first
        zone.sort(key=lambda x: (x["kind"] not in GOOD, x["az"]))
        seen, keep = set(), []
        for x in zone:
            key = round(x["az"] / 2)
            if key not in seen:
                seen.add(key)
                keep.append(x)
        cands[k] = keep
        print(f"zone {k}: {len(zone)} path crossings, {len(keep)} kept")
    best = None
    for combo in itertools.product(*(cands[k] for k in ZONES)):
        spots = dict(zip(ZONES, combo))
        g = score(cfg, spots) + 40 * sum(s["kind"] in GOOD for s in combo)  # prefer footpaths
        if best is None or g > best[0]:
            best = (g, spots)
    spots = best[1]
    gap = score(cfg, spots)
    print(f"nearest decoy: {gap:.0f} m from the home circle")
    for k, s in spots.items():
        print(f"box {k}: {s['az']:.0f} deg, {s['kind']} {s['name']}")

    # walking order: try both directions around the loop, keep the shorter
    order = sorted(spots, key=lambda k: spots[k]["az"])
    walks = [route([home] + [spots[k]["p"] for k in o] + [home]) + (o,) for o in (order, order[::-1])]
    walk, metres, order = min(walks, key=lambda w: w[1])
    print(f"walk: {metres / 1000:.1f} km, order {' -> '.join(order)}")

    out = ROOT / "config/rehearsal"
    gpx = "".join(f'<trkpt lat="{la:.6f}" lon="{lo:.6f}"/>' for la, lo in walk)
    (out / "walk.gpx").write_text('<?xml version="1.0"?><gpx version="1.1" creator="radar rehearsal">'
                                  f"<trk><name>Rehearsal walk</name><trkseg>{gpx}</trkseg></trk></gpx>",
                                  encoding="utf-8")
    # boxes renamed so that A, B, C = walking order 1, 2, 3
    rename = {old: new for old, new in zip(order, "ABC")}
    reh = {
        "home": cfg["home"],
        "days": [{**d, "box": rename[d["box"]]} for d in cfg["days"]],
        "boxes": [{"id": rename[k], "lat": round(spots[k]["p"][0], 6), "lon": round(spots[k]["p"][1], 6),
                   "hint": HINTS[rename[k]]} for k in order],
        "walk_gpx": "walk.gpx",
        "settings": {**(cfg.get("settings") or {}),
                     "final_message": "Bravo ! Les trois boites sont trouvees. (repetition)"},
    }
    head = ("# ESNEUX REHEARSAL: real home + 6 real places, 3 MADE-UP box spots (tools/make_rehearsal.py).\n"
            "# Git-ignored. Regenerate with: .venv\\Scripts\\python tools\\make_rehearsal.py\n")
    (out / "places.yaml").write_text(head + yaml.safe_dump(reh, allow_unicode=True, sort_keys=False),
                                     encoding="utf-8")
    print(f"wrote {out / 'places.yaml'} and walk.gpx")


if __name__ == "__main__":
    main()
