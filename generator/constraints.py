"""Puzzle constraints (the rules drawn on the photo cards).

A constraint is a plain dict, e.g. {"type": "col_has", "symbol": "triangle", "col": "B"}.
Each type has: a check on a full solution, an optional early "violated" check on a partial
search state, and a French text for the photo card (the player reads French).
New types: add a check function to CHECKS and a text to TEXTS.
"""
from __future__ import annotations

from .polyomino import SYMBOL_FR, SYMBOL_GLYPHS, cell_name, col_letter, parse_cell_name


class Solution:
    """A full placement of all pieces on a grid."""

    def __init__(self, grid, placements, holes, kind_names):
        self.grid = grid
        self.placements = placements
        self.holes = list(holes)                      # visible cells, reading order
        self.hole_set = set(holes)
        self.kind_names = kind_names
        self.sym_cells: dict[str, list] = {}
        self.owner: dict = {}
        for p in placements:
            for rc in p.cells:
                self.owner[rc] = p.kind
            for rc, s in p.symbols:
                self.sym_cells.setdefault(s, []).append(rc)

    def key(self):
        """Canonical form: identical pieces swapped give the same key."""
        return tuple(sorted((p.kind, p.cells, p.symbols) for p in self.placements))

    def piece_cells(self, name):
        kinds = [k for k, n in enumerate(self.kind_names) if name in n]
        return [rc for p in self.placements if p.kind in kinds for rc in p.cells]

    def to_dict(self):
        return {
            "holes": [cell_name(rc) for rc in self.holes],
            "pieces": [{"piece": self.kind_names[p.kind][0],
                        "cells": [cell_name(rc) for rc in p.cells],
                        "symbols": {cell_name(rc): s for rc, s in p.symbols}}
                       for p in self.placements],
        }


def _col(c):
    return ord(c["col"].upper()) - ord("A")


def _adjacent(a_cells, b_cells):
    bs = set(b_cells)
    return any((r + dr, cc + dc) in bs for r, cc in a_cells
               for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)))


CHECKS = {
    "col_has": lambda c, s: any(rc[1] == _col(c) for rc in s.sym_cells.get(c["symbol"], [])),
    "row_has": lambda c, s: any(rc[0] == c["row"] - 1 for rc in s.sym_cells.get(c["symbol"], [])),
    "col_not": lambda c, s: not any(rc[1] == _col(c) for rc in s.sym_cells.get(c["symbol"], [])),
    "row_not": lambda c, s: not any(rc[0] == c["row"] - 1 for rc in s.sym_cells.get(c["symbol"], [])),
    "cell_is": lambda c, s: parse_cell_name(c["cell"]) in s.sym_cells.get(c["symbol"], []),
    "adjacent": lambda c, s: _adjacent(s.sym_cells.get(c["symbol"], []), s.sym_cells.get(c["symbol2"], [])),
    "not_adjacent": lambda c, s: not _adjacent(s.sym_cells.get(c["symbol"], []), s.sym_cells.get(c["symbol2"], [])),
    "same_row": lambda c, s: bool({r for r, _ in s.sym_cells.get(c["symbol"], [])}
                                  & {r for r, _ in s.sym_cells.get(c["symbol2"], [])}),
    "same_col": lambda c, s: bool({k for _, k in s.sym_cells.get(c["symbol"], [])}
                                  & {k for _, k in s.sym_cells.get(c["symbol2"], [])}),
    "piece_touches_edge": lambda c, s: any(s.grid.is_edge(rc) for rc in s.piece_cells(c["piece"])),
    "piece_not_edge": lambda c, s: not any(s.grid.is_edge(rc) for rc in s.piece_cells(c["piece"])),
    "cell_visible": lambda c, s: parse_cell_name(c["cell"]) in s.hole_set,
}


def check(c: dict, sol: Solution) -> bool:
    try:
        fn = CHECKS[c["type"]]
    except KeyError:
        raise ValueError(f"unknown constraint type {c['type']!r}") from None
    return fn(c, sol)


def check_all(cs, sol) -> bool:
    return all(check(c, sol) for c in cs)


def first_failing(cs, sol):
    for c in cs:
        if not check(c, sol):
            return c
    return None


def violated_early(c: dict, covered: dict, holes: set) -> bool:
    """Cheap test on a partial state: True = this branch can never satisfy c.

    covered maps cell -> symbol name (or None) for covered cells; holes are visible cells.
    Only constraints that can be refuted early are handled; the others return False.
    """
    t = c["type"]
    if t == "cell_visible":
        return parse_cell_name(c["cell"]) in covered
    if t == "cell_is":
        rc = parse_cell_name(c["cell"])
        return rc in holes or (rc in covered and covered[rc] != c["symbol"])
    if t == "col_not":
        col = _col(c)
        return any(rc[1] == col and s == c["symbol"] for rc, s in covered.items())
    if t == "row_not":
        row = c["row"] - 1
        return any(rc[0] == row and s == c["symbol"] for rc, s in covered.items())
    return False


def text_fr(c: dict, labels: dict | None = None) -> str:
    """Rule as written on the photo card (French, for the player)."""
    labels = labels or {}
    t = c["type"]
    a = SYMBOL_FR.get(c.get("symbol", ""), "")
    b = SYMBOL_FR.get(c.get("symbol2", ""), "")
    g = SYMBOL_GLYPHS.get(c.get("symbol", ""), "")
    piece = labels.get(c.get("piece"), c.get("piece", ""))
    return {
        "col_has": f"{g} en colonne {c.get('col')}",
        "row_has": f"{g} en ligne {c.get('row')}",
        "col_not": f"pas de {g} en colonne {c.get('col')}",
        "row_not": f"pas de {g} en ligne {c.get('row')}",
        "cell_is": f"{a} est en {c.get('cell')}",
        "adjacent": f"{a} touche {b}",
        "not_adjacent": f"{a} ne touche pas {b}",
        "same_row": f"{a} et {b} sont sur la même ligne",
        "same_col": f"{a} et {b} sont dans la même colonne",
        "piece_touches_edge": f"la pièce {piece} touche le bord",
        "piece_not_edge": f"la pièce {piece} ne touche pas le bord",
        "cell_visible": f"la case {c.get('cell')} reste visible",
    }.get(t, str(c))


# Preference when several candidate rules work: symbol rules first (like the spec's examples),
# "cell_visible" last because it gives a lot away.
PREFERENCE = {"col_has": 0, "row_has": 0, "same_row": 1, "same_col": 1, "adjacent": 1,
              "col_not": 2, "row_not": 2, "not_adjacent": 2, "cell_is": 3,
              "piece_not_edge": 3, "piece_touches_edge": 3, "cell_visible": 5}


def candidates(sol: Solution, piece_names: list[str]) -> list[dict]:
    """All constraints that are TRUE for this solution (the day's rule is chosen among them)."""
    out = []
    g = sol.grid
    syms = sorted(sol.sym_cells)
    for s in syms:
        cells = sol.sym_cells[s]
        cols = {rc[1] for rc in cells}
        rows = {rc[0] for rc in cells}
        for k in sorted(cols):
            out.append({"type": "col_has", "symbol": s, "col": col_letter(k)})
        for r in sorted(rows):
            out.append({"type": "row_has", "symbol": s, "row": r + 1})
        for k in range(g.cols):
            if k not in cols:
                out.append({"type": "col_not", "symbol": s, "col": col_letter(k)})
        for r in range(g.rows):
            if r not in rows:
                out.append({"type": "row_not", "symbol": s, "row": r + 1})
        if len(cells) == 1:
            out.append({"type": "cell_is", "symbol": s, "cell": cell_name(cells[0])})
    for i, a in enumerate(syms):
        for b in syms[i + 1:]:
            for t in ("adjacent", "not_adjacent", "same_row", "same_col"):
                c = {"type": t, "symbol": a, "symbol2": b}
                if check(c, sol):
                    out.append(c)
    for name in piece_names:
        for t in ("piece_touches_edge", "piece_not_edge"):
            c = {"type": t, "piece": name}
            if check(c, sol):
                out.append(c)
    for rc in sol.holes:
        out.append({"type": "cell_visible", "cell": cell_name(rc)})
    return out


def validate(c: dict):
    if c.get("type") not in CHECKS:
        raise ValueError(f"unknown constraint type {c.get('type')!r}")
