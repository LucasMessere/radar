"""Snap-on clips for a round pencil, glued at the bottom of the clipboard. Two identical clips per pencil.

Usage (from the src folder): .venv\\Scripts\\python tools\\make_pencil_clip.py      -> output/pencil-clip/*.stl
A C-shaped profile on a flat foot, extruded along the pencil: printed standing (pencil axis vertical), no supports, layers along the bend.
Three inner diameters to try; the longer the clip, the wider it is, so the sizes can be told apart.
"""
import math, struct
from collections import Counter
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "output/pencil-clip"
WALL, FOOT, GAP = 1.2, 1.4, 0.89                    # mm, mm, opening / inner diameter
SIZES = {"tight-6.2": (6.2, 10), "medium-6.7": (6.7, 12), "loose-7.2": (7.2, 14)}      # inner diameter, length


def profile(d):
    """Closed outline, counter-clockwise: x = up the clipboard, y = away from it."""
    r, R = d / 2, d / 2 + WALL
    cy = R + 0.2
    a0 = -math.pi / 2 + math.acos((cy - FOOT) / R)                   # where the outside of the C leaves the foot (right side)
    a1 = math.pi / 2 - math.asin(GAP)                                # the lip (right side)
    arc = lambda rad, a, b, n: [(rad * math.cos(a + (b - a) * i / n), cy + rad * math.sin(a + (b - a) * i / n)) for i in range(n + 1)]
    m = (r + R) / 2
    tip = lambda a, s: [(m * math.cos(a) + WALL / 2 * math.cos(a + s * t), cy + m * math.sin(a) + WALL / 2 * math.sin(a + s * t)) for t in (math.pi * i / 8 for i in range(1, 8))]
    pts = [(-R, 0), (R, 0), (R, FOOT)] + arc(R, a0, a1, 20) + tip(a1, 1) + arc(r, a1, -math.pi - a1, 60)
    pts += [(-x, y) for x, y in reversed(tip(a1, 1))] + [(-x, y) for x, y in reversed(arc(R, a0, a1, 20))] + [(-R, FOOT)]
    return pts


def ears(p):
    """Triangles of a simple counter-clockwise polygon."""
    cross = lambda a, b, c: (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    idx, out = list(range(len(p))), []
    while len(idx) > 3:
        for k in range(len(idx)):
            i, j, l = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            if cross(p[i], p[j], p[l]) <= 1e-9: continue
            if any(min(cross(p[i], p[j], p[q]), cross(p[j], p[l], p[q]), cross(p[l], p[i], p[q])) >= -1e-12 for q in idx if q not in (i, j, l)): continue
            out.append((i, j, l)); idx.pop(k); break
        else:
            raise RuntimeError("the outline crosses itself")
    return out + [tuple(idx)]


def solid(d, length, dx=0, dy=0):
    p = [(x + dx, y + dy) for x, y in profile(d)]
    t = ears(p); n = len(p); v = lambda i, z: (*p[i], z)
    tris = [(v(c, 0), v(b, 0), v(a, 0)) for a, b, c in t] + [(v(a, length), v(b, length), v(c, length)) for a, b, c in t]
    for i in range(n):
        j = (i + 1) % n
        tris += [(v(i, 0), v(j, 0), v(j, length)), (v(i, 0), v(j, length), v(i, length))]
    return tris


def save(name, tris):
    edges = Counter()
    for a, b, c in tris:
        for e in ((a, b), (b, c), (c, a)): edges[e] += 1
    assert all(n == 1 and edges[(b, a)] == 1 for (a, b), n in edges.items()), "the solid is not closed"
    vol = sum(a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]) for a, b, c in tris) / 6
    assert vol > 0
    with open(OUT / f"{name}.stl", "wb") as f:
        f.write(b"\0" * 80 + struct.pack("<I", len(tris)))
        for t in tris: f.write(struct.pack("<12fH", 0, 0, 0, *(q for p in t for q in p), 0))
    size = [round(max(p[k] for t in tris for p in t) - min(p[k] for t in tris for p in t), 1) for k in range(3)]
    print(f"{name}.stl", size, "mm", round(vol / 1000 * 1.24, 1), "g")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    everything = []
    for k, (name, (d, length)) in enumerate(SIZES.items()):
        pair = solid(d, length, 0, 0) + solid(d, length, 18, 0)
        save(f"2_pair-{name}", pair)
        everything += solid(d, length, 0, k * 18) + solid(d, length, 18, k * 18)
    save("1_try-all-3-sizes", everything)
    im = Image.new("RGB", (1500, 560), "#e9e1cc"); dr = ImageDraw.Draw(im); s = 38
    for k, (name, (d, length)) in enumerate(SIZES.items()):
        ox, oy = 250 + 500 * k, 440; q = lambda x, y: (ox + x * s, oy - y * s)
        dr.rectangle([ox - 230, oy, ox + 230, oy + 40], fill="#a9825a")
        dr.polygon([q(*p) for p in profile(d)], fill="#1b1f3a")
        cy = d / 2 + WALL + .2; dr.ellipse([*q(-3.25, cy + 3.25 - (d - 6.5) / 2), *q(3.25, cy - 3.25 - (d - 6.5) / 2)], outline="#d7263d", width=5)
        dr.text((ox - 60, 30), f"{name} mm, {length} mm long", fill="#1b1f3a")
    im.save(OUT / "profiles.png")


if __name__ == "__main__":
    main()
