"""`plan`: circle geometry with the final-day twist.

Days 1-6: one place each; each pair of days points to one box (their circles cross there).
Day 7: home. The home circle passes exactly through every box;
boxes are snapped onto it. Every other crossing is a decoy and must stay away from that circle.
"""
from __future__ import annotations

import itertools
import json
import math
import xml.etree.ElementTree as ET
from pathlib import Path

from . import geo
from .radius import round_radius

DEFAULTS = {
    "decoy_gap_m": None,      # decoys' distance from the home circle; None = follow its size (decoy_gap)
    "min_angle_deg": 20,      # real crossings: circles must not be nearly tangent
    "max_snap_m": 25,         # warn if a box moves more than this onto the home circle
    "walk_max_m": 20,         # the walk must pass this close to each box
    "match_km": 1.5,
}


class PlanError(Exception):
    pass


def decoy_gap(home_radius: float) -> int:
    """15 % of the home radius, between 50 and 300 m (same rule as site/js/puzzle/plan.js)."""
    return math.floor(max(50, min(300, 0.15 * home_radius)) + 0.5)


def decoy_min(home_radius: float) -> int:
    """Closer than this a decoy looks like it is on the circle: blocks. Up to decoy_gap: advice only."""
    return math.floor(max(25, min(80, 0.04 * home_radius)) + 0.5)


def read_gpx(path) -> list[tuple[float, float]]:
    tree = ET.parse(path)
    pts = []
    for el in tree.iter():
        tag = el.tag.split("}")[-1]
        if tag in ("trkpt", "rtept"):
            pts.append((float(el.get("lat")), float(el.get("lon"))))
    if len(pts) < 2:
        raise PlanError(f"{path}: no track points found")
    return pts


def radius_digits(radii_km) -> int:
    return 3 if any(round(r, 1) >= 100 for r in radii_km) else 2


def _pairs_ok(days):
    by_box = {}
    for d in days:
        by_box.setdefault(d["box"], []).append(d["id"])
    return by_box


def compute(cfg: dict, base_dir: Path, walk_override=None) -> dict:
    """Pure computation from the places config (dict). Returns the plan (JSON-friendly)."""
    s = {**DEFAULTS, **(cfg.get("settings") or {})}
    home = (cfg["home"]["lat"], cfg["home"]["lon"])
    days = cfg["days"]
    boxes = {b["id"]: b for b in cfg["boxes"]}
    errors, warnings = [], []

    by_box = _pairs_ok(days)
    for bid in boxes:
        if bid not in by_box:
            errors.append(f"box {bid}: no day points to it")
    for bid, ids in by_box.items():
        if bid not in boxes:
            errors.append(f"days {ids} point to unknown box {bid}")
        elif len(ids) < 2:
            errors.append(f"box {bid}: only one day ({ids[0]}) points to it; a crossing needs two")
    if errors:
        raise PlanError("\n".join(errors))

    # 1) home radius (the boxes' average), kept exact; boxes snapped onto it. Every radius_m is exact
    #    and is what the map draws; radius_km is the short number written in the grid.
    raw = [geo.dist(home, (b["lat"], b["lon"])) for b in boxes.values()]
    R7 = sum(raw) / len(raw)
    s["decoy_min_m"] = decoy_min(R7) if s["decoy_gap_m"] is None else s["decoy_gap_m"]
    if s["decoy_gap_m"] is None:
        s["decoy_gap_m"] = decoy_gap(R7)
    snapped = {}
    for (bid, b), r in zip(boxes.items(), raw):
        p = geo.snap_to_circle(home, (b["lat"], b["lon"]), R7)
        shift = abs(r - R7)
        snapped[bid] = {"id": bid, "lat": p[0], "lon": p[1], "shift_m": round(shift, 1),
                        "chosen": [b["lat"], b["lon"]], "hint": b.get("hint", "")}
        if shift > s["max_snap_m"]:
            warnings.append(f"box {bid} moves {shift:.0f} m to reach the home circle "
                            f"(more than {s['max_snap_m']} m): pick a spot closer to the band")

    # 2) day radii (exact) to their box
    out_days = []
    for d in days:
        c = (d["lat"], d["lon"])
        b = snapped[d["box"]]
        r = geo.dist(c, (b["lat"], b["lon"]))
        out_days.append({"id": d["id"], "name": d["name"], "lat": d["lat"], "lon": d["lon"],
                         "match_km": d.get("match_km", s["match_km"]), "box": d["box"],
                         "photo": d.get("photo"), "words": d.get("words", ""),
                         "radius_m": r, "radius_km": round_radius(r / 1000)})
    home_day = {"id": cfg["home"].get("id", "j0"), "name": cfg["home"].get("name", "Home"),
                "lat": home[0], "lon": home[1],
                "match_km": cfg["home"].get("match_km", s["match_km"]), "box": None,
                "photo": cfg["home"].get("photo"), "words": cfg["home"].get("words", ""),
                "radius_m": R7, "radius_km": round_radius(R7 / 1000)}

    # 3) every crossing between day circles
    crossings = []
    for i, j in itertools.combinations(range(len(out_days)), 2):
        a, b = out_days[i], out_days[j]
        pts = geo.circle_intersections((a["lat"], a["lon"]), a["radius_m"],
                                       (b["lat"], b["lon"]), b["radius_m"])
        for p in pts:
            real = None
            if a["box"] == b["box"]:
                bx = snapped[a["box"]]
                if geo.dist(p, (bx["lat"], bx["lon"])) < 1.0:
                    real = a["box"]
            gap = abs(geo.dist(home, p) - R7)
            crossings.append({"days": [a["id"], b["id"]], "lat": p[0], "lon": p[1], "box": real,
                              "home_gap_m": round(gap, 1),
                              "angle_deg": round(geo.crossing_angle(p, (a["lat"], a["lon"]),
                                                                    (b["lat"], b["lon"])), 1)})

    # 4) checks
    for bid in snapped:
        if not any(c["box"] == bid for c in crossings):
            errors.append(f"box {bid}: its two circles do not cross there (internal error)")
    for c in crossings:
        if c["box"] and c["angle_deg"] < s["min_angle_deg"]:
            warnings.append(f"box {c['box']}: circles {c['days']} cross at a shallow angle "
                            f"({c['angle_deg']} deg): the crossing will look blurry; "
                            "pair days whose places are in more different directions")
        if not c["box"] and c["home_gap_m"] < s["decoy_min_m"]:
            errors.append(f"decoy crossing of {c['days']} is only {c['home_gap_m']:.0f} m from the "
                          f"home circle (needs {s['decoy_min_m']} m): it looks like it is on the circle. "
                          "Change the pairing (try --auto-pair) or a box spot.")
    near = sorted(round(c["home_gap_m"]) for c in crossings
                  if not c["box"] and s["decoy_min_m"] <= c["home_gap_m"] < s["decoy_gap_m"])
    if near:
        warnings.append(f"decoy crossings rather close to the home circle: {near} m "
                        f"({s['decoy_gap_m']} m or more looks cleaner); fine to keep")
    for d in out_days + [home_day]:
        if d["radius_km"] < 0.1:
            errors.append(f"{d['id']}: radius under 0.1 km")

    walk = None
    gpx = walk_override or cfg.get("walk_gpx")
    if gpx:
        path = Path(gpx)
        if not path.is_absolute():
            path = base_dir / path
        if path.exists():
            walk = read_gpx(path)
            for bid, b in snapped.items():
                d = geo.dist_to_polyline((b["lat"], b["lon"]), walk)
                b["walk_gap_m"] = round(d, 1)
                if d > s["walk_max_m"]:
                    errors.append(f"the walk passes {d:.0f} m from box {bid} "
                                  f"(max {s['walk_max_m']} m)")
            # box order along the walk
            def along(b):
                best, idx = float("inf"), 0
                for k, q in enumerate(walk):
                    dd = geo.dist((b["lat"], b["lon"]), q)
                    if dd < best:
                        best, idx = dd, k
                return idx
            for n, bid in enumerate(sorted(snapped, key=lambda k: along(snapped[k])), 1):
                snapped[bid]["order"] = n
        else:
            warnings.append(f"walk file {path.name} not found yet (record the walk first)")
    if walk is None:
        for n, bid in enumerate(snapped, 1):
            snapped[bid]["order"] = n

    digits = radius_digits([d["radius_km"] for d in out_days + [home_day]])
    return {
        "days": out_days + [home_day],
        "home": {"lat": home[0], "lon": home[1], "radius_m": R7},
        "boxes": sorted(snapped.values(), key=lambda b: b["order"]),
        "crossings": crossings,
        "walk": walk,
        "digits": digits,
        "settings": s,
        "errors": errors,
        "warnings": warnings,
    }


def auto_pair(cfg: dict, base_dir: Path, top=3):
    """Try every way to give each box two days. Return the best pairings (biggest safety margin)."""
    ids = [d["id"] for d in cfg["days"]]
    box_ids = [b["id"] for b in cfg["boxes"]]
    if len(ids) != 2 * len(box_ids):
        raise PlanError(f"auto-pair needs exactly 2 days per box ({len(ids)} days, {len(box_ids)} boxes)")
    results = []

    def pairings(rest):
        if not rest:
            yield []
            return
        a = rest[0]
        for k in range(1, len(rest)):
            for tail in pairings(rest[1:k] + rest[k + 1:]):
                yield [(a, rest[k])] + tail

    for pairs in pairings(ids):
        for perm in itertools.permutations(box_ids):
            assign = {d: perm[k] for k, (x, y) in enumerate(pairs) for d in (x, y)}
            trial = {**cfg, "days": [{**d, "box": assign[d["id"]]} for d in cfg["days"]]}
            try:
                p = compute(trial, base_dir, walk_override="__none__")
            except PlanError:
                continue
            decoy_gaps = [c["home_gap_m"] for c in p["crossings"] if not c["box"]]
            angles = [c["angle_deg"] for c in p["crossings"] if c["box"]]
            score = min(decoy_gaps or [1e9])
            results.append((score, min(angles or [0]), assign))
    min_angle = {**DEFAULTS, **(cfg.get("settings") or {})}["min_angle_deg"]
    results.sort(key=lambda t: (t[1] < min_angle, -t[0], -t[1]))
    return results[:top]


def summary_table(plan: dict) -> str:
    lines = [f"{'day':5} {'place':28} {'radius':>9}  box", "-" * 50]
    for d in plan["days"]:
        r = f"{d['radius_km']:.1f} km"
        lines.append(f"{d['id']:5} {d['name'][:28]:28} {r:>9}  {d['box'] or 'HOME CIRCLE'}")
    lines.append("")
    lines.append(f"Home circle: {plan['home']['radius_m'] / 1000:.1f} km")
    for b in plan["boxes"]:
        extra = f", walk passes at {b['walk_gap_m']} m" if "walk_gap_m" in b else ""
        lines.append(f"Box {b['id']} (#{b['order']}): {b['lat']:.6f}, {b['lon']:.6f} "
                     f"(moved {b['shift_m']} m onto the circle{extra})")
    decoys = [c for c in plan["crossings"] if not c["box"]]
    if decoys:
        nearest = min(c["home_gap_m"] for c in decoys)
        lines.append(f"{len(decoys)} decoy crossings; nearest to the home circle: {nearest:.0f} m")
    return "\n".join(lines)


def preview_html(plan: dict) -> str:
    """A Leaflet map for the owner only (never published)."""
    feats = {"circles": [], "crossings": plan["crossings"], "boxes": plan["boxes"],
             "walk": plan["walk"], "days": plan["days"]}
    for d in plan["days"]:
        pts = geo.circle_points((d["lat"], d["lon"]), d["radius_m"], geo.exact_sides(d["radius_m"]))
        feats["circles"].append({"id": d["id"], "home": d["box"] is None, "pts": pts})
    data = json.dumps(feats)
    return f"""<!doctype html><html><head><meta charset="utf-8"><title>Plan preview (SECRET)</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#m{{height:100%;margin:0}} .lg{{position:absolute;z-index:999;top:8px;right:8px;
background:#fff;padding:8px;font:13px sans-serif;border-radius:6px}}</style></head><body><div id="m"></div>
<div class="lg"><b>Plan preview (owner only)</b><br>blue: day circles · red: home circle<br>
green: real boxes · grey: decoys · black: walk</div>
<script>
const D={data};
const m=L.map('m');L.tileLayer('https://tile.openstreetmap.org/{{z}}/{{x}}/{{y}}.png',
{{maxZoom:19,attribution:'&copy; OpenStreetMap'}}).addTo(m);
const g=L.featureGroup().addTo(m);
D.circles.forEach(c=>L.polyline(c.pts,{{color:c.home?'red':'#2255cc',weight:c.home?3:1.5}}).addTo(g).bindTooltip(c.id));
D.days.forEach(d=>L.circleMarker([d.lat,d.lon],{{radius:5,color:'#2255cc'}}).addTo(m).bindTooltip(d.id+' '+d.name+' '+d.radius_km+' km'));
D.crossings.forEach(c=>L.circleMarker([c.lat,c.lon],{{radius:c.box?9:5,color:c.box?'green':'#888'}}).addTo(m)
 .bindTooltip((c.box?'BOX '+c.box:'decoy')+' '+c.days.join('+')+' gap '+c.home_gap_m+' m'));
D.boxes.forEach(b=>{{L.marker([b.lat,b.lon]).addTo(g).bindTooltip('Box '+b.id+' #'+b.order);}});
if(D.walk)L.polyline(D.walk,{{color:'black',weight:3}}).addTo(g);
const h=D.days.find(d=>!d.box);m.setView([h.lat,h.lon],13);
</script></body></html>"""
