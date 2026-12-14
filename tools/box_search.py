"""Search box spots on the home circle + day pairings that keep decoy crossings far from it.

Usage (from src/):  .venv\\Scripts\\python tools\\box_search.py [config/places.yaml]
Prints, for several home-circle sizes, the best compass directions (degrees from north) for
boxes A, B, C and which two days point to each box. Real box spots should be near those directions.
"""
import itertools
import sys
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from generator import geo  # noqa: E402

cfg = yaml.safe_load(open(sys.argv[1] if len(sys.argv) > 1 else "config/places.yaml", encoding="utf-8"))
home = (cfg["home"]["lat"], cfg["home"]["lon"])
days = [(d["id"], (d["lat"], d["lon"])) for d in cfg["days"]]
for d in days:
    print(f"{d[0]}: {geo.dist(home, d[1]) / 1000:.1f} km from home")

STEP = 10
angs = list(range(0, 360, STEP))
idx = range(6)
pairings = []
for a in itertools.combinations(idx, 2):
    rest = [k for k in idx if k not in a]
    for b in itertools.combinations(rest, 2):
        if b[0] < a[0]:
            continue
        c = tuple(k for k in rest if k not in b)
        if c[0] < b[0]:
            continue
        pairings.append((a, b, c))

for R in (1000, 1300, 1600, 2000, 2500):
    box = {t: geo.dest(home, t, R) for t in angs}
    rad = {(i, t): geo.dist(days[i][1], box[t]) for i in idx for t in angs}
    gap = {}
    for i, j in itertools.combinations(idx, 2):
        for ti in angs:
            for tj in angs:
                g = 1e9
                for p in geo.circle_intersections(days[i][1], rad[i, ti], days[j][1], rad[j, tj]):
                    if ti == tj and geo.dist(p, box[ti]) < 5:
                        continue
                    g = min(g, abs(geo.dist(home, p) - R))
                gap[i, ti, j, tj] = g
    best = []
    for tri in itertools.combinations(angs, 3):
        if min(tri[1] - tri[0], tri[2] - tri[1], 360 - (tri[2] - tri[0])) < 60:
            continue
        for pr in pairings:
            for perm in itertools.permutations(tri):
                t = {k: th for pair, th in zip(pr, perm) for k in pair}
                ang = min(geo.crossing_angle(box[t[a]], days[a][1], days[b][1]) for a, b in pr)
                if ang < 20:
                    continue
                g = min(gap[i, t[i], j, t[j]] for i, j in itertools.combinations(idx, 2))
                best.append((g, ang, perm, pr))
    best.sort(key=lambda x: -x[0])
    print(f"\nHome circle {R / 1000:.1f} km:")
    for g, ang, perm, pr in best[:3]:
        desc = ", ".join(f"box {'ABC'[n]} at {th} deg = {days[p[0]][0]}+{days[p[1]][0]}"
                         for n, (th, p) in enumerate(zip(perm, pr)))
        print(f"  nearest decoy {g:.0f} m, smallest angle {ang:.0f} deg: {desc}")
