"""Command line: python -m generator <plan|grids|print|build-site> [--test]

--test uses the made-up example game in examples/ and writes to output/test/, so the owner can
try everything without seeing (or spoiling) the real settings in config/.
"""
from __future__ import annotations

import argparse
import json
import random
import sys
from pathlib import Path

import yaml

from . import constraints as C
from .polyomino import Grid, parse_piece

ROOT = Path(__file__).resolve().parent.parent


def paths(a):
    """examples/ for --test, config/rehearsal/ for --rehearsal (private test in the real area), else config/."""
    if getattr(a, "rehearsal", False):
        cfg, out = ROOT / "config" / "rehearsal", ROOT / "output" / "rehearsal"
    else:
        cfg = ROOT / ("examples" if a.test else "config")
        out = ROOT / "output" / ("test" if a.test else "")
    out.mkdir(parents=True, exist_ok=True)
    return cfg, out


def load_yaml(path: Path) -> dict:
    if not path.exists():
        sys.exit(f"Missing file: {path}\n(Copy the one in examples/ to config/ and fill it in.)")
    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f)


def load_json(path: Path, hint: str) -> dict:
    if not path.exists():
        sys.exit(f"Missing {path.name}: run `{hint}` first.")
    return json.loads(path.read_text(encoding="utf-8"))


# ---------------- plan ----------------

def cmd_plan(a):
    from . import plan as P
    cfg_dir, out = paths(a)
    cfg = load_yaml(cfg_dir / "places.yaml")
    if a.auto_pair:
        print("Trying every pairing of days to boxes...")
        best = P.auto_pair(cfg, cfg_dir)
        for gap, angle, assign in best:
            pairs = {}
            for d, b in assign.items():
                pairs.setdefault(b, []).append(d)
            txt = ", ".join(f"box {b}: {'+'.join(ds)}" for b, ds in sorted(pairs.items()))
            print(f"  nearest decoy {gap:.0f} m from the home circle, smallest angle {angle:.0f} deg -> {txt}")
        print("Copy the pairing you like into places.yaml (the `box:` of each day), then run plan again.")
        return
    try:
        p = P.compute(cfg, cfg_dir)
    except P.PlanError as e:
        sys.exit(f"PLAN ERROR:\n{e}")
    print(P.summary_table(p))
    (out / "plan.json").write_text(json.dumps(p, indent=1), encoding="utf-8")
    (out / "plan_preview.html").write_text(P.preview_html(p), encoding="utf-8")
    for w in p["warnings"]:
        print("WARNING:", w)
    for e in p["errors"]:
        print("ERROR:", e)
    print(f"\nWrote {out / 'plan.json'} and plan_preview.html (open it in a browser).")
    if p["errors"]:
        sys.exit(1)


# ---------------- grids ----------------

def load_pieces(pcfg: dict) -> dict:
    out = {}
    for name, spec in pcfg["pieces"].items():
        if isinstance(spec, str):
            spec = {"shape": spec}
        out[name] = parse_piece(name, spec["shape"], label=spec.get("label", name))
    return out


def day_specs(pcfg: dict, plan: dict) -> list[dict]:
    from .gridgen import DEFAULT_FORMAT, format_message_pattern
    radii = {d["id"]: d["radius_km"] for d in plan["days"]}
    specs = []
    n_days = len(pcfg["days"])
    for k, d in enumerate(pcfg["days"]):
        if d["id"] not in radii:
            sys.exit(f"Day {d['id']} is in puzzles.yaml but not in the plan.")
        n = n_days - 1 - k
        try:
            message, pattern = format_message_pattern(n, radii[d["id"]], plan["digits"],
                                                      pcfg.get("message_format", DEFAULT_FORMAT))
        except ValueError as e:
            sys.exit(f"message_format problem: {e}")
        spec = {"id": d["id"], "pieces": d["pieces"], "n": n, "message": message, "pattern": pattern}
        if d.get("constraint"):
            C.validate(d["constraint"])
            spec["constraint"] = d["constraint"]
        if d.get("grid"):
            spec["grid"] = Grid.parse(d["grid"])
        if d.get("shape_style"):
            spec["shape_style"] = d["shape_style"]
        specs.append(spec)
    return specs


def grid_text(day: dict) -> str:
    rows, cols = day["rows"], day["cols"]
    lines = ["     " + " ".join(chr(65 + c) for c in range(cols))]
    holes = set(day["solution"]["holes"])
    for r in range(rows):
        cells = []
        for c in range(cols):
            name = f"{chr(65 + c)}{r + 1}"
            ch = day["chars"].get(name)
            cells.append(" " if ch is None else ch)
        vis = "".join(day["chars"][h] for h in day["solution"]["holes"] if int(h[1:]) == r + 1)
        lines.append(f"  {r + 1:>2} " + " ".join(cells) + (f"    visible: {vis}" if vis else ""))
    return "\n".join(lines)


def cmd_grids(a):
    from .gridgen import RuleError, display_message, generate_all
    cfg_dir, out = paths(a)
    pcfg = load_yaml(cfg_dir / "puzzles.yaml")
    plan = load_json(out / "plan.json", "plan" + (" --test" if a.test else ""))
    pieces = load_pieces(pcfg)
    specs = day_specs(pcfg, plan)
    seed = a.seed if a.seed is not None else pcfg.get("seed", 2027)
    rng = random.Random(seed)
    kw = {}
    if pcfg.get("decoys"):
        kw["min_counts"] = pcfg["decoys"]
    kw["cols"] = pcfg.get("grid_cols", 8)  # fixed width: the grids slide into a holder
    labels = {k: p.label for k, p in pieces.items()}
    print(f"Generating {len(specs)} grids (seed {seed}); this can take a few minutes...")
    try:
        res = generate_all(specs, pieces, rng, style=pcfg.get("shape_style", "mixed"),
                           allow_flip=pcfg.get("allow_flip", False),
                           format_rule=pcfg.get("format_rule", True), auto=a.auto, labels=labels, **kw)
    except RuntimeError as e:
        sys.exit(f"GRIDS ERROR: {e}")
    days = []
    report = []
    for r, spec in zip(res, specs):
        d = r.to_dict()
        d["n"] = spec["n"]
        d["pieces"] = spec["pieces"]
        d["rule_fr"] = " + ".join(C.text_fr(c, labels) for c in [r.constraint] + (r.extra_rules or []))
        d["rules_fr"] = [C.text_fr(c, labels) for c in r.all_constraints]
        d["alternatives_fr"] = [C.text_fr(c, labels) for c in r.alternatives[:10]]
        days.append(d)
        report.append(f"=== {r.day_id}  message {display_message(r.message)}  "
                      f"difficulty {r.difficulty}  ({r.solutions_before} solutions before the rule)\n"
                      f"New rule (photo card): {d['rule_fr']}\n"
                      + (f"(--auto added: {'; '.join(C.text_fr(c, labels) for c in r.extra_rules)})\n"
                         if r.extra_rules else "") +
                      f"Other rules that would also work: {'; '.join(d['alternatives_fr'][:5]) or '-'}\n"
                      + grid_text(d))
    data = {"seed": seed, "cell_mm": pcfg.get("cell_mm", 20), "days": days,
            "pieces": {k: {"label": p.label, "cells": sorted(p.shape.cells),
                           "symbols": sorted([list(rc), s] for rc, s in p.shape.symbols)}
                       for k, p in pieces.items()}}
    (out / "grids.json").write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding="utf-8")
    (out / "grids.txt").write_text("\n\n".join(report), encoding="utf-8")
    print("\n\n".join(report))
    print(f"\nDifficulty by day: {' -> '.join(str(d['difficulty']) for d in days)}")
    cell = data["cell_mm"]
    tall = max(days, key=lambda d: d["rows"])
    print(f"Holder: every grid is {days[0]['cols']} squares wide ({days[0]['cols'] * cell} mm); tallest grid "
          f"{tall['rows']} rows ({tall['rows'] * cell} mm) on {tall['id']}. Rows by day: "
          + ", ".join(f"{d['id']} {d['rows']}" for d in days))
    print(f"Wrote {out / 'grids.json'} and grids.txt. Every grid has exactly one solution.")


# ---------------- print / build-site ----------------

def cmd_print(a):
    from . import printing
    cfg_dir, out = paths(a)
    if a.pack:
        # print pack downloaded from the website's settings page (plan + grids in one file)
        pack = json.loads(Path(a.pack).read_text(encoding="utf-8"))
        printing.make_all(pack["grids"], pack["plan"], cfg_dir, out, dither=a.dither, stl=a.stl, paper=a.paper)
        return
    grids = load_json(out / "grids.json", "grids" + (" --test" if a.test else ""))
    plan = load_json(out / "plan.json", "plan" + (" --test" if a.test else ""))
    printing.make_all(grids, plan, cfg_dir, out, dither=a.dither, stl=a.stl, paper=a.paper)


def cmd_build_site(a):
    from . import build_site
    cfg_dir, out = paths(a)
    plan = load_json(out / "plan.json", "plan" + (" --test" if a.test else ""))
    name = "game.rehearsal.enc.json" if a.rehearsal else "game.test.enc.json" if a.test else "game.enc.json"
    test = a.test or a.rehearsal
    target = ROOT / "site" / "data" / name
    build_site.build(plan, target, date_lock=not (a.no_date_lock or test), test=test)
    print(f"Wrote {target}")


def main(argv=None):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(prog="python -m generator", description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("plan", help="circle geometry, checks, preview map")
    p.add_argument("--test", action="store_true")
    p.add_argument("--rehearsal", action="store_true", help="private test game from config/rehearsal/ (never published)")
    p.add_argument("--auto-pair", action="store_true", help="suggest the safest pairing of days to boxes")
    p.set_defaults(fn=cmd_plan)
    p = sub.add_parser("grids", help="generate the 7 polyomino grids (unique solutions)")
    p.add_argument("--test", action="store_true")
    p.add_argument("--rehearsal", action="store_true", help="private test game from config/rehearsal/ (never published)")
    p.add_argument("--seed", type=int)
    p.add_argument("--auto", action="store_true",
                   help="if a rule you imposed is not enough for one solution, add the best extra rule")
    p.set_defaults(fn=cmd_grids)
    p = sub.add_parser("print", help="PDF/SVG files to print and cut")
    p.add_argument("--test", action="store_true")
    p.add_argument("--rehearsal", action="store_true", help="private test game from config/rehearsal/ (never published)")
    p.add_argument("--dither", action="store_true", help="1-bit dithered photos")
    p.add_argument("--stl", action="store_true", help="also 3D-printable pieces")
    p.add_argument("--paper", choices=["A4", "A5"], default="A4")
    p.add_argument("--pack", help="print pack downloaded from the website's settings page")
    p.set_defaults(fn=cmd_print)
    p = sub.add_parser("build-site", help="encrypted game data for the website")
    p.add_argument("--test", action="store_true")
    p.add_argument("--rehearsal", action="store_true", help="private test game from config/rehearsal/ (never published)")
    p.add_argument("--no-date-lock", action="store_true", help="all days open now (owner's full test)")
    p.set_defaults(fn=cmd_build_site)
    a = ap.parse_args(argv)
    a.fn(a)
