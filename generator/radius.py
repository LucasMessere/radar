"""Radii: every grid shows the distance in exactly 5 squares (the dot is a square too),
as precise as 5 squares allow: under 10 km "1.304" (1 m), 10 to 99 km "24.65" (10 m),
100 to 999 km "309.4" (100 m), 1000 km + "01234". The lock uses the plain number
("1.304", "24.65", "309.4"). Same rules as site/js/radius.js (rounding half up, like
JavaScript's Math.round)."""

from __future__ import annotations

import math

SQUARES = 5


def _decimals(km: float) -> int:
    return 3 if km < 9.9995 else 2 if km < 99.995 else 1 if km < 999.95 else 0


def round_radius(km: float) -> float:
    f = 10 ** _decimals(km)
    return math.floor(km * f + 0.5) / f


def radius_text(km: float) -> str:
    """The 5 squares of the grid."""
    v = round_radius(km)
    t = f"{v:.{_decimals(v)}f}".rjust(SQUARES, "0")
    if len(t) != SQUARES:
        raise ValueError(f"radius {km} km does not fit in {SQUARES} squares")
    return t


def radius_key(km: float) -> str:
    """The lock's text, like JavaScript's String(number): 1.304 -> "1.304", 1.3 -> "1.3", 310 -> "310"."""
    v = round_radius(km)
    t = f"{v:.{_decimals(v)}f}"
    return t.rstrip("0").rstrip(".") if "." in t else t
