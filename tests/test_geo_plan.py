import json
import subprocess
from pathlib import Path

import pytest
import yaml

from generator import geo, plan
from generator.radius import round_radius

EX = Path(__file__).resolve().parent.parent / "examples"


def test_intersection_exact():
    home = (50.49, 5.86)
    box = geo.dest(home, 40, 2000.0)
    a, b = (50.6245, 5.5667), (48.07, 6.88)          # ~26 km and ~280 km away
    xs = geo.circle_intersections(a, geo.dist(a, box), b, geo.dist(b, box))
    assert len(xs) == 2
    assert min(geo.dist(x, box) for x in xs) < 0.01   # within 1 cm


def test_no_intersection():
    assert geo.circle_intersections((50, 5), 1000, (51, 5), 1000) == []


def test_snap():
    c = (50.49, 5.86)
    p = geo.snap_to_circle(c, (50.51, 5.87), 2000)
    assert abs(geo.dist(c, p) - 2000) < 1e-6


def test_example_plan():
    cfg = yaml.safe_load(open(EX / "places.yaml", encoding="utf-8"))
    p = plan.compute(cfg, EX)
    assert not p["errors"]
    home = (p["home"]["lat"], p["home"]["lon"])
    R = p["home"]["radius_m"]
    raw = [geo.dist((p["home"]["lat"], p["home"]["lon"]), b["chosen"]) for b in p["boxes"]]
    assert abs(R - sum(raw) / len(raw)) < 1e-6  # exact: only the number in the grid is rounded
    assert p["days"][-1]["radius_km"] == round_radius(R / 1000)
    for b in p["boxes"]:
        assert abs(geo.dist(home, (b["lat"], b["lon"])) - R) < 0.01   # all boxes on the home circle
    real = [c for c in p["crossings"] if c["box"]]
    assert len(real) == 3
    for c in p["crossings"]:
        if not c["box"]:
            assert c["home_gap_m"] >= p["settings"]["decoy_gap_m"]
    # each day circle passes through its box (exact radius)
    boxes = {b["id"]: b for b in p["boxes"]}
    for d in p["days"]:
        if d["box"]:
            b = boxes[d["box"]]
            assert abs(geo.dist((d["lat"], d["lon"]), (b["lat"], b["lon"])) - d["radius_m"]) < 0.01


def test_decoy_too_close_is_an_error():
    cfg = yaml.safe_load(open(EX / "places.yaml", encoding="utf-8"))
    cfg["settings"]["decoy_gap_m"] = 100000
    p = plan.compute(cfg, EX)
    assert any("decoy" in e for e in p["errors"])


def test_decoy_gap_follows_the_home_circle():
    """Small home circles accept closer fakes; Python and the website agree."""
    radii = [200, 857, 1300, 1999, 2000, 5000]
    want = [50, 129, 195, 300, 300, 300]
    assert [plan.decoy_gap(r) for r in radii] == want
    want = [want, [plan.decoy_min(r) for r in radii]]
    assert want[1] == [25, 34, 52, 80, 80, 80]
    js = (f'import {{ decoyGap, decoyMin }} from "./site/js/puzzle/plan.js";'
          f'console.log(JSON.stringify([{radii}.map(decoyGap), {radii}.map(decoyMin)]));')
    out = subprocess.run(["node", "--input-type=module", "-e", js], cwd=EX.parent, capture_output=True, text=True, check=True).stdout
    assert json.loads(out) == want


def test_digits():
    assert plan.radius_digits([12.4, 99.9]) == 2
    assert plan.radius_digits([12.4, 99.96]) == 3


def test_intersection_big_and_small_circle():
    """A 210 km circle crossing a 3.6 km one (sphere guess alone misses it)."""
    box = (50.510087, 5.864000)              # the example game's box A
    big = geo.dest(box, 340, 210_000)         # a place 210 km away
    for az in (0, 330, 90):                   # 0 and 330: the old sphere-only guess found nothing
        small = geo.dest(box, az, 3600)
        pts = geo.circle_intersections(small, geo.dist(small, box), big, geo.dist(big, box))
        assert min(geo.dist(p, box) for p in pts) < 0.01


@pytest.mark.parametrize("km", [2, 24, 110, 310, 1200])
def test_drawn_circle_passes_through_the_box(km):
    """The map draws circles as straight sides: whatever the radius, the line must reach the box."""
    box = (50.48, 5.88)
    for az in range(0, 360, 7):
        c = geo.dest(box, az + 0.37, km * 1000)
        r, n = geo.dist(c, box), geo.exact_sides(km * 1000)
        k = int((geo.azimuth(c, box) % 360) / (360 / n))
        side = [geo.dest(c, 360 * k / n, r), geo.dest(c, 360 * (k + 1) / n, r)]
        assert geo.dist_to_polyline(box, side) < 0.15
