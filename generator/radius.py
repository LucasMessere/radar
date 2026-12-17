"""Radii: the grid always shows the radius in exactly 4 squares (the dot is a square too),
as precise as 4 squares allow: under 10 km "1.35" (10 m), 10 to 99 km "24.6" (100 m),
100 km and more "0310" (1 km). The lock uses the plain number ("1.35", "24.6", "310").
Same rules as site/js/radius.js (rounding half up, like JavaScript's Math.round)."""

from __future__ import annotations

import math


def _decimals(km: float) -> int:
    return 2 if km < 9.995 else 1 if km < 99.95 else 0


def round_radius(km: float) -> float:
    f = 10 ** _decimals(km)
    return math.floor(km * f + 0.5) / f


def radius_text(km: float) -> str:
    """The 4 squares of the grid."""
    v = round_radius(km)
    t = f"{v:.{_decimals(v)}f}".rjust(4, "0")
    if len(t) != 4:
        raise ValueError(f"radius {km} km does not fit in 4 squares")
    return t


def radius_key(km: float) -> str:
    """The lock's text, like JavaScript's String(number): 1.35 -> "1.35", 1.3 -> "1.3", 310 -> "310"."""
    v = round_radius(km)
    t = f"{v:.{_decimals(v)}f}"
    return t.rstrip("0").rstrip(".") if "." in t else t
