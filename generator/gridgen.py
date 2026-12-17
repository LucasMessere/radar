"""Daily grid generation: grid shape, solution, message + decoys, uniqueness, day's rule."""
from __future__ import annotations

import random
import re
from dataclasses import dataclass

from . import constraints as C
from .polyomino import Grid, Piece, cell_name
from .solver import Problem, message_pattern
from .radius import radius_text

MAX_COLS, MAX_ROWS = 9, 12          # fits A4 portrait with 20 mm squares
COUNT_CAP = 20000
DEBUG = False                   # above this many solutions a grid is too loose: try another


# J, minus, countdown, pin ("@"), the distance in 5 squares, km ("k", one square): 10 visible squares
DEFAULT_FORMAT = "J-{n}@{r}k"
# decoys: at least this many of each special square in the whole grid (the message holds one)
MIN_COUNTS = {"J": 3, "-": 3, "@": 3, ".": 3, "k": 3}
PIN, KM = "@", "k"


def format_message(n: int, radius_km: float, digits: int = 4, fmt: str = DEFAULT_FORMAT) -> str:
    """Fill the message template: {n} = countdown, {r} = radius in 5 squares (radius.py).
    Default 'J-{n}@{r}k' gives J-4@12.40k (always 10 squares: @ = pin, k = km). `digits` is ignored."""
    return format_message_pattern(n, radius_km, digits, fmt)[0]


def format_message_pattern(n: int, radius_km: float, digits: int = 4, fmt: str = DEFAULT_FORMAT):
    """(message, pattern): pattern = allowed characters per visible square, as the player knows
    them (fixed text and countdown known; radius digits unknown)."""
    if "{r}" not in fmt:
        raise ValueError(f"message_format {fmt!r} must contain {{r}} (the radius)")
    whole = radius_text(radius_km)
    any_digit = set("0123456789")
    msg, pattern = "", []
    for part in re.split(r"(\{n\}|\{r\})", fmt):
        if part == "{n}":
            text, unknown = str(n), False
        elif part == "{r}":
            text, unknown = whole, True
        else:
            text, unknown = part, False
        if " " in text:
            raise ValueError("message_format cannot contain spaces (every character is one square)")
        msg += text
        pattern += [any_digit if (unknown and ch.isdigit()) else {ch} for ch in text]
    return msg, pattern


def display_message(msg: str) -> str:
    """'J-6@24.65k' -> 'J-6 (pin) 24.65 km'."""
    out = msg.replace(PIN, " (pin) ", 1)
    return out[:-1] + " km" if out.endswith(KM) else out


# ---------- grid shapes ----------

def _connected(cells) -> bool:
    cells = set(cells)
    if not cells:
        return False
    start = next(iter(cells))
    seen, todo = {start}, [start]
    while todo:
        r, c = todo.pop()
        for d in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            n = (r + d[0], c + d[1])
            if n in cells and n not in seen:
                seen.add(n)
                todo.append(n)
    return len(seen) == len(cells)


def _normalise(cells) -> Grid:
    r0 = min(r for r, _ in cells)
    c0 = min(c for _, c in cells)
    return Grid(frozenset((r - r0, c - c0) for r, c in cells))


def _remove_cells(cells: set, k: int, rng, edge_only: bool) -> set | None:
    cells = set(cells)
    for _ in range(k):
        g = Grid(frozenset(cells))
        pool = [rc for rc in cells if (g.is_edge(rc) or not edge_only)]
        rng.shuffle(pool)
        for rc in pool:
            trial = cells - {rc}
            if _connected(trial):
                cells = trial
                break
        else:
            return None
    return cells


def make_shape(area: int, style: str, rng: random.Random, min_rows=3, min_cols=3, cols=None) -> Grid | None:
    """Random grid shape of exactly `area` cells, at least min_rows x min_cols (grids only grow,
    so yesterday's rules like "column F" still make sense). cols: a fixed width (the grid slides
    into a holder of that width; only the rows may grow)."""
    g = _make_shape(area, style, rng, min_rows, min_cols, cols)
    if g is None or g.rows < min_rows or g.cols < min_cols or (cols and g.cols != cols):
        return None
    return g


def _make_shape(area, style, rng, min_rows, min_cols, cols=None):
    if style == "mixed":
        style = rng.choice(["rectangle", "holes", "holes", "irregular", "irregular"])
    dims = []
    if cols:
        dims = [(h, cols) for h in range(min_rows, MAX_ROWS + 1)]
    else:
        for h in range(min_rows, MAX_ROWS + 1):
            for w in range(min_cols, MAX_COLS + 1):
                if max(h, w) <= 2 * min(h, w):
                    dims.append((h, w))
    slack = max(4, cols - 1) if cols else 4  # a fixed width may need up to a row's worth of gaps
    if style == "rectangle":
        opts = [(h, w) for h, w in dims if h * w == area]
        if not opts:
            style = "holes"
        else:
            return Grid.rectangle(*rng.choice(opts))
    if style == "holes":
        opts = [(h, w) for h, w in dims if area < h * w <= area + slack]
        if not opts:
            return None
        h, w = rng.choice(opts)
        cells = _remove_cells({(r, c) for r in range(h) for c in range(w)}, h * w - area, rng, False)
        return _normalise(cells) if cells else None
    if style == "irregular":
        opts = [(h, w) for h, w in dims if area + 3 <= h * w <= int(area * 1.45) + 1]
        if not opts:
            return None
        h, w = rng.choice(opts)
        cells = _remove_cells({(r, c) for r in range(h) for c in range(w)}, h * w - area, rng, True)
        return _normalise(cells) if cells else None
    raise ValueError(f"unknown shape_style {style!r}")


# ---------- decoys ----------

def assign_chars(grid: Grid, holes, message: str, rng, min_counts=None) -> dict:
    """Message in the visible cells (reading order), decoys everywhere else."""
    min_counts = min_counts or MIN_COUNTS
    chars = {rc: ch for rc, ch in zip(holes, message)}
    covered = [rc for rc in grid.order() if rc not in chars]
    pool = []
    for ch, need in min_counts.items():
        have = message.count(ch)
        extra = max(0, need - have) + rng.randint(0, 1)
        pool += [ch] * extra
    while len(pool) < len(covered):
        pool.append(rng.choice("0123456789"))
    pool = pool[:len(covered)]
    rng.shuffle(pool)
    chars.update(zip(covered, pool))
    return chars


class RuleError(RuntimeError):
    """A rule the owner imposed is the problem: restarting with other random grids will not help."""


# ---------- one day ----------

@dataclass
class DayResult:
    day_id: str
    grid: Grid
    chars: dict
    solution: C.Solution
    message: str
    constraint: dict          # the day's new rule
    all_constraints: list
    difficulty: int           # solver nodes to solve the final puzzle
    solutions_before: int     # solutions with the earlier rules only
    alternatives: list        # other rules that would also have made it unique
    extra_rules: list = None  # --auto: rules added because the imposed one was not enough

    def to_dict(self):
        return {
            "id": self.day_id,
            "grid": self.grid.to_text(),
            "rows": self.grid.rows, "cols": self.grid.cols,
            "chars": {cell_name(rc): ch for rc, ch in self.chars.items()},
            "message": self.message,
            "solution": self.solution.to_dict(),
            "constraint": self.constraint,
            "constraints": self.all_constraints,
            "difficulty": self.difficulty,
            "solutions_before": self.solutions_before,
            "alternatives": self.alternatives[:10],
            "extra_rules": self.extra_rules or [],
        }


def count_solutions(grid, pieces, message, chars, cons, n, allow_flip, format_rule=True,
                    cap=COUNT_CAP, node_limit=3_000_000, pattern=None):
    if format_rule:
        pattern = pattern or message_pattern(message)
    else:
        pattern = None
    pr = Problem(grid, pieces, len(message), allow_flip, cons, chars if format_rule else None, pattern)
    return pr.solve(cap=cap, node_limit=node_limit)


def generate_day(day_id: str, pieces: list[Piece], message: str, n: int, prev: list[dict],
                 rng: random.Random, style="mixed", allow_flip=False, imposed: dict | None = None,
                 fixed_grid: Grid | None = None, format_rule=True, attempts=1500, pool=6,
                 min_difficulty=0, min_counts=None, rule_needed=True, min_dims=(3, 3),
                 pattern=None, auto=False, labels=None, cols=None, log=print) -> DayResult:
    """Try up to `attempts` grids, keep up to `pool` valid ones, return the best.

    Best = nicest rule type first (symbol rules before "cell stays visible"), then a difficulty
    at least `min_difficulty` (yesterday's, so it rises), then the hardest.
    """
    H = len(message)
    area = sum(p.area for p in pieces) + H
    names = [p.name for p in pieces]
    base = prev + ([imposed] if imposed else [])
    last_reason = "no grid shape found"
    labels = labels or {p.name: p.name for p in pieces}
    not_enough = None          # (solutions left, [rules that would finish the job]) for the imposed rule
    found = []
    for attempt in range(attempts):
        if len(found) >= pool:
            break
        grid = fixed_grid or make_shape(area, style, rng, *min_dims, cols=cols)
        if grid is None or grid.area != area:
            continue
        # 1) a random solution that respects every earlier rule (and the imposed one)
        draw = Problem(grid, pieces, H, allow_flip, base).solve(cap=1, rng=rng, node_limit=6000)
        if not draw.solutions:
            last_reason = "no placement satisfies the earlier rules on the shapes tried"
            if DEBUG: log(f"    skip: no draw ({draw.nodes} nodes)")
            continue
        target = draw.solutions[0]
        chars = assign_chars(grid, target.holes, message, rng, min_counts)
        # 2) how many solutions with the rules known so far?
        before = count_solutions(grid, pieces, message, chars, base, n, allow_flip, format_rule,
                                 pattern=pattern)
        if before.aborted or before.truncated:
            last_reason = f"too many solutions (grid too loose, {before.nodes} nodes)"
            if DEBUG: log("    skip: " + last_reason)
            continue
        sols = before.solutions
        extras = []
        if imposed:
            if len(sols) == 1:
                rule, alts = imposed, []
            else:
                fixes = _unique_rules(sols, target, names, rng)
                last_reason = f"the imposed rule leaves {len(sols)} solutions"
                if not fixes:
                    continue
                if not auto:
                    if not_enough is None or len(sols) < not_enough[0]:
                        not_enough = (len(sols), fixes)
                    continue
                rule, alts, extras = imposed, fixes[1:], [fixes[0]]
        else:
            if rule_needed and len(sols) < 2:
                last_reason = "already unique without a new rule"
                continue
            scored = _unique_rules(sols, target, names, rng)
            if not scored:
                last_reason = f"{len(sols)} solutions and no single new rule makes it unique"
                continue
            rule, alts = scored[0], scored[1:]
        rules = prev + [rule] + extras
        final = count_solutions(grid, pieces, message, chars, rules, n, allow_flip, format_rule,
                                pattern=pattern)
        assert final.count == 1, "internal error: rule did not make the grid unique"
        found.append(DayResult(day_id, grid, chars, final.solutions[0], message, rule, rules,
                               final.nodes, len(sols), alts, extras))
        if fixed_grid is not None and imposed:
            break
    if not found:
        name = lambda c: C.text_fr(c, labels)
        if not_enough:
            count, fixes = not_enough
            raise RuleError(
                f"{day_id}: your rule \"{name(imposed)}\" is not enough: at best it still leaves {count} "
                f"solutions. Together with yours, any of these would make it unique: "
                f"{'; '.join(name(c) for c in fixes[:6])}. Run `grids --auto` to keep your rule and add "
                f"the best of them (both go on the photo card), or remove your constraint and let the "
                f"generator choose one.")
        if last_reason.startswith("no placement"):
            blocker = diagnose_block(area, pieces, H, allow_flip, prev, imposed, style, rng, min_dims, cols=cols)
            if blocker:
                explain, blamed = blocker
                err = RuleError if any(c is imposed for c in blamed) and imposed else RuntimeError
                raise err(f"{day_id}: 0 solutions. {explain(name)}")
        raise RuntimeError(f"{day_id}: could not make a unique grid ({last_reason}). "
                           "Try another shape_style, other pieces, or remove an imposed rule.")
    best = min(found, key=lambda d: (C.PREFERENCE[d.constraint["type"]],
                                     d.difficulty < min_difficulty, -d.difficulty))
    log(f"  {day_id}: {len(found)} valid grid(s) tried, kept {best.grid.rows}x{best.grid.cols}, "
        f"{best.solutions_before} solution(s) before the rule, difficulty {best.difficulty}")
    return best


def _unique_rules(sols, target, names, rng) -> list:
    """Candidate rules (true for `target`) that leave exactly one of `sols`, nicest type first."""
    scored = []
    for c in C.candidates(target, names):
        if sum(1 for s in sols if C.check(c, s)) == 1:
            scored.append((C.PREFERENCE[c["type"]], rng.random(), c))
    scored.sort(key=lambda t: (t[0], t[1]))
    return [t[2] for t in scored]


def diagnose_block(area, pieces, H, allow_flip, prev, imposed, style, rng, min_dims, shapes=40,
                   node_limit=60000, cols=None):
    """Find which rule makes the day impossible: try the rules one by one on a few grid shapes.

    Returns (function(name) -> explanation, rules to blame), or None if nothing is clearly to blame (then the
    shapes or pieces are the problem)."""
    grids = [g for g in (make_shape(area, style, rng, *min_dims, cols=cols) for _ in range(shapes * 3))
             if g is not None and g.area == area][:shapes]
    if not grids:
        width = f"{cols} squares wide" if cols else f"at least {min_dims[1]} columns"
        return (lambda name: (f"No grid shape of {area} squares fits (at least {min_dims[0]} rows, {width}, "
                             f"at most {MAX_ROWS} rows). Use fewer or smaller pieces, or a wider grid."), [])

    def possible(rules):
        return any(Problem(g, pieces, H, allow_flip, rules).solve(cap=1, rng=rng, node_limit=node_limit).solutions
                   for g in grids)

    if not possible([]):
        return (lambda name: "Even without any rule, the pieces do not fit the grid shapes tried."), []
    rules = prev + ([imposed] if imposed else [])
    alone = [c for c in rules if not possible([c])]
    if alone:
        return (lambda name: ("This rule is impossible on its own with these pieces: "
                              + "; ".join(f'"{name(c)}"' for c in alone) + ".")), alone
    for k in range(1, len(rules)):
        if not possible(rules[:k + 1]):
            bad, earlier = rules[k], rules[:k]
            # the smallest earlier rule it clashes with
            for c in earlier:
                if not possible([c, bad]):
                    return (lambda name, c=c: (f'The rule "{name(bad)}" clashes with the earlier rule "{name(c)}" '
                                               "(they cannot both be true). Change or remove one of them.")), [c, bad]
            return (lambda name: (f'The rule "{name(bad)}" cannot be satisfied together with the earlier rules '
                                  f'({"; ".join(name(c) for c in earlier)}). Change or remove it.')), rules[:k + 1]
    return None


def generate_all(days: list[dict], pieces: dict, rng: random.Random, style="mixed", allow_flip=False,
                 format_rule=True, restarts=12, log=print, **kw) -> list[DayResult]:
    """Generate every day in order (rules accumulate). If a day gets stuck, restart the chain.

    days: [{"id", "pieces": [names], "message", "n", "constraint" (optional), "grid" (optional)}]
    """
    last = None
    for attempt in range(restarts):
        if attempt:
            log(f"  restarting the whole chain (try {attempt + 1}/{restarts}): {last}")
        out, prev, md, dims = [], [], 0, (3, 3)
        try:
            for d in days:
                res = generate_day(d["id"], [pieces[p] for p in d["pieces"]], d["message"], d["n"],
                                   prev, rng, style=d.get("shape_style", style), allow_flip=allow_flip,
                                   imposed=d.get("constraint"), fixed_grid=d.get("grid"),
                                   format_rule=format_rule, min_difficulty=md, min_dims=dims,
                                   pattern=d.get("pattern"), log=log, **kw)
                out.append(res)
                prev, md = res.all_constraints, res.difficulty
                dims = (res.grid.rows, res.grid.cols) if d.get("grow", True) else (3, 3)
            return out
        except RuleError:
            raise
        except RuntimeError as e:
            last = e
    raise RuntimeError(f"gave up after {restarts} restarts: {last}")
