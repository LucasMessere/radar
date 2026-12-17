"""Exact-cover solver with visible cells ("holes").

Every piece must be placed once, without overlap, inside the grid; exactly n_holes cells stay
visible. Cells are decided in reading order: the first undecided cell is either a visible cell
or the first cell (in reading order) of a piece placement. This visits each solution exactly
once, so the count is exact. Identical pieces are grouped into one "kind" with a count, so
swapping two identical pieces is not counted as a new solution.

Format rule (optional): `pattern[k]` = set of characters allowed for the k-th visible cell, and
`chars` = the character printed in each cell. A visible cell is only allowed if its printed
character fits, which prunes the search a lot.
"""
from __future__ import annotations

import random
from dataclasses import dataclass, field

from . import constraints as C
from .polyomino import Grid, Piece, placements_for, parse_cell_name

STATIC_TYPES = {"cell_visible", "cell_is", "col_not", "row_not"}


@dataclass
class Result:
    solutions: list = field(default_factory=list)
    count: int = 0
    truncated: bool = False   # True = stopped at the cap (there may be more)
    nodes: int = 0            # search nodes explored = difficulty indicator
    aborted: bool = False     # True = node limit reached


class Problem:
    def __init__(self, grid: Grid, pieces: list[Piece], n_holes: int, allow_flip=False,
                 constraints=(), chars=None, pattern=None):
        self.grid = grid
        self.pieces = pieces
        self.n_holes = n_holes
        self.constraints = list(constraints)
        self.chars = chars          # dict (r,c) -> char, or None
        self.pattern = pattern      # list of sets, or None
        self.order = grid.order()
        self.index = {rc: i for i, rc in enumerate(self.order)}
        area = sum(p.area for p in pieces) + n_holes
        if area != grid.area:
            raise ValueError(f"grid area {grid.area} != pieces {area - n_holes} + visible {n_holes}")

        # group identical pieces
        sigs, self.kind_names, self.kind_count, kind_shapes = [], [], [], []
        for p in pieces:
            sig = p.signature(allow_flip)
            if sig in sigs:
                k = sigs.index(sig)
                self.kind_names[k].append(p.name)
                self.kind_count[k] += 1
            else:
                sigs.append(sig)
                self.kind_names.append([p.name])
                self.kind_count.append(1)
                kind_shapes.append(p.orientations(allow_flip))

        # Early checks: a rule about symbols/pieces can be checked as soon as every piece kind it
        # mentions is fully placed (the check only looks at those pieces' cells).
        kind_syms = [{s for _, s in shapes[0].symbols} for shapes in kind_shapes]
        self.early = [[] for _ in kind_shapes]   # kind -> [(constraint, kinds needed)]
        for c in self.constraints:
            if c["type"] in STATIC_TYPES:
                continue
            if c["type"].startswith("piece_"):
                need = {k for k, names in enumerate(self.kind_names) if c["piece"] in names}
            else:
                syms = {c.get("symbol"), c.get("symbol2")} - {None}
                need = {k for k, ks in enumerate(kind_syms) if ks & syms}
            for k in need:
                self.early[k].append((c, frozenset(need)))

        static = [c for c in self.constraints if c["type"] in STATIC_TYPES]
        self.forbidden_holes = set()
        for c in static:
            if c["type"] == "cell_is":
                self.forbidden_holes.add(parse_cell_name(c["cell"]))

        n = len(self.order)
        self.at = [[] for _ in range(n)]
        for k, shapes in enumerate(kind_shapes):
            for pl in placements_for(grid, k, shapes, self.index):
                if any(self._static_violation(c, pl) for c in static):
                    continue
                anchor = (pl.mask & -pl.mask).bit_length() - 1
                self.at[anchor].append(pl)

    @staticmethod
    def _static_violation(c, pl) -> bool:
        t = c["type"]
        syms = dict(pl.symbols)
        if t == "cell_visible":
            return parse_cell_name(c["cell"]) in pl.cells
        if t == "cell_is":
            rc = parse_cell_name(c["cell"])
            return rc in pl.cells and syms.get(rc) != c["symbol"]
        if t == "col_not":
            col = ord(c["col"].upper()) - 65
            return any(rc[1] == col and s == c["symbol"] for rc, s in pl.symbols)
        if t == "row_not":
            return any(rc[0] == c["row"] - 1 and s == c["symbol"] for rc, s in pl.symbols)
        return False

    def solve(self, cap=2, node_limit=None, rng: random.Random | None = None,
              extra_check=None) -> Result:
        """Enumerate solutions (stop after `cap`). rng = random order (to draw a random solution)."""
        res = Result()
        n = len(self.order)
        full = (1 << n) - 1
        remaining = list(self.kind_count)
        chosen: list = []
        holes: list = []
        order, chars, pattern, H = self.order, self.chars, self.pattern, self.n_holes
        at, forbidden = self.at, self.forbidden_holes

        early = self.early

        class Stop(Exception):
            pass

        def early_ok(kind):
            sol = None
            for c, need in early[kind]:
                if any(remaining[k] for k in need):
                    continue
                if sol is None:
                    sol = C.Solution(self.grid, chosen, [], self.kind_names)
                if not C.check(c, sol):
                    return False
            return True

        def leaf():
            sol = C.Solution(self.grid, list(chosen), [order[i] for i in holes], self.kind_names)
            if not C.check_all(self.constraints, sol):
                return
            if extra_check and not extra_check(sol):
                return
            res.count += 1
            res.solutions.append(sol)
            if res.count >= cap:
                res.truncated = True
                raise Stop

        def rec(covered):
            res.nodes += 1
            if node_limit and res.nodes > node_limit:
                res.aborted = True
                raise Stop
            if covered == full:
                leaf()
                return
            free = full & ~covered
            low = free & -free
            i = low.bit_length() - 1
            options = []
            if len(holes) < H and order[i] not in forbidden and (
                    pattern is None or chars[order[i]] in pattern[len(holes)]):
                options.append(None)
            options.extend(pl for pl in at[i] if remaining[pl.kind] and not pl.mask & covered)
            if rng is not None:
                rng.shuffle(options)
            for opt in options:
                if opt is None:
                    holes.append(i)
                    rec(covered | low)
                    holes.pop()
                else:
                    remaining[opt.kind] -= 1
                    chosen.append(opt)
                    if not remaining[opt.kind] and early[opt.kind] and not early_ok(opt.kind):
                        chosen.pop()
                        remaining[opt.kind] += 1
                        continue
                    rec(covered | opt.mask)
                    chosen.pop()
                    remaining[opt.kind] += 1

        try:
            rec(0)
        except Stop:
            pass
        return res


def message_pattern(message: str, countdown_known=True) -> list[set]:
    """Allowed characters for each visible cell, from what the player knows of the format.

    The player knows the message reads 'J-n' (n = today's countdown, known) then 4 radius squares (digits, maybe one
    '.'); she does not know the digits of the radius.
    """
    digits = set("0123456789")
    out = []
    for k, ch in enumerate(message):
        if ch.isdigit() and not (countdown_known and k == 2):
            out.append(digits)
        else:
            out.append({ch})
    return out
