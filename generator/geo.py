"""Geodesy on the WGS84 ellipsoid (Karney's geographiclib: exact to the nanometre).

Points are (lat, lon) tuples in degrees; distances in metres.
The website uses the same library (JavaScript port), so circles drawn on the map match.
"""
from __future__ import annotations

import math

from geographiclib.geodesic import Geodesic

G = Geodesic.WGS84
R_EARTH = 6371008.8


def dist(a, b) -> float:
    return G.Inverse(a[0], a[1], b[0], b[1])["s12"]


def azimuth(a, b) -> float:
    return G.Inverse(a[0], a[1], b[0], b[1])["azi1"]


def dest(a, az_deg: float, s: float):
    d = G.Direct(a[0], a[1], az_deg, s)
    return (d["lat2"], d["lon2"])


def exact_sides(radius_m: float) -> int:
    """Sides needed for a drawn circle to stay within 10 cm of the true one (same as site/js/geo.js)."""
    return max(180, math.ceil(math.pi * math.sqrt(radius_m / 0.2)))


def circle_points(center, radius_m: float, n: int = 180):
    return [dest(center, 360.0 * k / n, radius_m) for k in range(n + 1)]


def snap_to_circle(center, point, radius_m: float):
    """Move `point` along the line from `center` so it lies exactly at radius_m."""
    return dest(center, azimuth(center, point), radius_m)


def _vec(p):
    la, lo = math.radians(p[0]), math.radians(p[1])
    return (math.cos(la) * math.cos(lo), math.cos(la) * math.sin(lo), math.sin(la))


def _unvec(v):
    x, y, z = v
    n = math.sqrt(x * x + y * y + z * z)
    return (math.degrees(math.asin(z / n)), math.degrees(math.atan2(y, x)))


def _sphere_intersections(c1, r1, c2, r2):
    """Small-circle intersections on a sphere (initial guess for the ellipsoid)."""
    p1, p2 = _vec(c1), _vec(c2)
    a1, a2 = r1 / R_EARTH, r2 / R_EARTH
    d = max(-1.0, min(1.0, sum(x * y for x, y in zip(p1, p2))))
    denom = 1 - d * d
    if denom < 1e-18:
        return []
    alpha = (math.cos(a1) - d * math.cos(a2)) / denom
    beta = (math.cos(a2) - d * math.cos(a1)) / denom
    x0 = tuple(alpha * u + beta * v for u, v in zip(p1, p2))
    n = (p1[1] * p2[2] - p1[2] * p2[1], p1[2] * p2[0] - p1[0] * p2[2], p1[0] * p2[1] - p1[1] * p2[0])
    nn = sum(x * x for x in n)
    x0n = sum(x * x for x in x0)
    if x0n > 1:
        return []
    t = math.sqrt((1 - x0n) / nn)
    return [_unvec(tuple(x + s * t * k for x, k in zip(x0, n))) for s in (1, -1)]


def _refine(p, c1, r1, c2, r2, iters=12):
    """Newton steps on the ellipsoid: find p with dist(p,c1)=r1 and dist(p,c2)=r2."""
    for _ in range(iters):
        g1 = G.Inverse(c1[0], c1[1], p[0], p[1])
        g2 = G.Inverse(c2[0], c2[1], p[0], p[1])
        f1, f2 = g1["s12"] - r1, g2["s12"] - r2
        if abs(f1) < 1e-4 and abs(f2) < 1e-4:
            break
        # gradient of distance-from-centre at p = unit vector along the arrival azimuth
        a1, a2 = math.radians(g1["azi2"]), math.radians(g2["azi2"])
        j = ((math.sin(a1), math.cos(a1)), (math.sin(a2), math.cos(a2)))  # (east, north)
        det = j[0][0] * j[1][1] - j[0][1] * j[1][0]
        if abs(det) < 1e-12:
            break
        de = (-f1 * j[1][1] + f2 * j[0][1]) / det
        dn = (-f2 * j[0][0] + f1 * j[1][0]) / det
        step = math.hypot(de, dn)
        p = dest(p, math.degrees(math.atan2(de, dn)), step)
    return p


def _sphere_radius(c, r, toward):
    """Radius on the sphere that matches the ellipsoid circle (c, r) in the direction of `toward`.
    Without this, a big circle (200 km+) can be off by ~1 km on the sphere, and its crossing
    with a small circle (a few km) is missed entirely."""
    q = dest(c, azimuth(c, toward), r)
    p1, p2 = _vec(c), _vec(q)
    d = max(-1.0, min(1.0, sum(x * y for x, y in zip(p1, p2))))
    return math.acos(d) * R_EARTH


def circle_intersections(c1, r1, c2, r2):
    """Points where the two geodesic circles cross (0 or 2 points)."""
    out = []
    s1, s2 = _sphere_radius(c1, r1, c2), _sphere_radius(c2, r2, c1)
    for guess in _sphere_intersections(c1, s1, c2, s2):
        p = _refine(guess, c1, r1, c2, r2)
        if abs(dist(p, c1) - r1) < 0.05 and abs(dist(p, c2) - r2) < 0.05:
            out.append(p)
    return out


def crossing_angle(p, c1, c2) -> float:
    """Angle (0-90 degrees) between two circles at their crossing p. Near 0 = almost tangent."""
    a1 = G.Inverse(c1[0], c1[1], p[0], p[1])["azi2"]
    a2 = G.Inverse(c2[0], c2[1], p[0], p[1])["azi2"]
    d = abs(a1 - a2) % 180
    return min(d, 180 - d)


def dist_to_polyline(p, line) -> float:
    """Shortest distance (m) from p to a polyline of (lat, lon) points (local flat projection,
    precise to well under a metre at walk scale)."""
    k = math.cos(math.radians(p[0]))
    m = 111320.0

    def xy(q):
        return ((q[1] - p[1]) * m * k, (q[0] - p[0]) * m)

    best = float("inf")
    pts = [xy(q) for q in line]
    for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
        dx, dy = x2 - x1, y2 - y1
        L = dx * dx + dy * dy
        t = 0.0 if L == 0 else max(0.0, min(1.0, -(x1 * dx + y1 * dy) / L))
        best = min(best, math.hypot(x1 + t * dx, y1 + t * dy))
    if len(pts) == 1:
        best = math.hypot(*pts[0])
    return best


def polyline_length(line) -> float:
    return sum(dist(a, b) for a, b in zip(line, line[1:]))
