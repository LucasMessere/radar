"""Grids and solutions as SVG files, for the owner to redraw in Adobe Illustrator.

Usage (from the src folder):
    .venv\\Scripts\\python tools\\make_grids_svg.py <exported-game.json | grids.json> [--out output\\grids-svg]

<exported-game.json> is the package from the settings page's "Export game" button (it must hold the
puzzles: step 3 "Generate puzzles" done); a grids.json from `python -m generator grids` works too.

For each day, at actual size (squares as chosen on the settings page, 16 mm by default):
  J-6_A5.svg        the sheet for the A5 board: the grid, with the rules of the day below it (at its left when the grid is too tall)
  J-6_grid.svg      what she gets: every square and its character (decoys included)
  J-6_solution.svg  the same grid with the pieces placed: one group per piece (its colour, outline
                    and coloured sides), and the 10 squares that stay visible in red
  pieces.svg        every piece used, with its coloured sides
  answers.txt       per day: what the visible squares read, the rule for the photo card, every rule
                    in force, where each piece goes, and the grid as text
Each kind of thing is its own named group (layer in Illustrator): squares, characters, pieces...
Characters are real text in the VT323 font; the pin is a shape; "km" is text in one square.
These files contain the answers: keep them private.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import textwrap
from pathlib import Path
from xml.sax.saxutils import escape

SRC = Path(__file__).resolve().parent.parent
CELL = 16.0                       # mm; the exported game says its own size
A5_W, A5_H, CLIP, MARGIN, RULES, GAP = 148.0, 210.0, 30.0, 5.0, 35.0, 3.0   # the board; the metal clip covers the top CLIP mm; RULES = height kept for the rules below the grid; GAP = the same space between the grid and its letters, and its numbers
INK, SIGNAL, PAPER = "#1b1f3a", "#d7263d", "#ffffff"
TINTS = ["#d2eaf5", "#ffe29a", "#d3e5c5", "#facecd", "#ebe1f1", "#fbdac0", "#dcf0f1", "#f6e7c3",
         "#e1f4d1", "#ffdfeb", "#e5f3ff", "#eedac7"]
COLORS = {"red": "#d7263d", "blue": "#1b66d2", "yellow": "#e0a100", "green": "#1f9d55"}   # as in polyomino.js
SIDE = 3.0                        # mm: width of a coloured side
SYMBOLS = {"triangle": "▲", "circle": "●", "dash": "—", "cross": "✚", "star": "★", "heart": "♥", "diamond": "◆", "moon": "☾", "note": "♪", "bolt": "⚡\ufe0e"}
SHAPE_SYMBOLS = {"^": "triangle", "o": "circle", "-": "dash", "+": "cross", "*": "star", "v": "heart", "d": "diamond", "m": "moon", "n": "note", "z": "bolt"}
# map pin in a 1 x 1 square (same shape as site/js/puzzle/glyphs.js)
PIN_PATH = "M.5 .87L.29 .52A.235 .235 0 1 1 .71 .52Z M.415 .395a.085 .085 0 1 0 .17 0a.085 .085 0 1 0 -.17 0Z"


def fail(msg: str) -> None:
    sys.exit(f"STOP: {msg}")


def load(path: Path) -> list[dict]:
    data = json.loads(path.read_text(encoding="utf-8"))
    days = (data.get("grids") or {}).get("days") if "grids" in data else data.get("days")
    if not days or "solution" not in days[0]:
        fail(f"{path.name} holds no puzzles. On the settings page, step 3: press 'Generate puzzles', then 'Export game'.")
    return days


def piece_library() -> dict:
    """The settings page's pieces (label + shape), read from site/js/settings.js."""
    js = (SRC / "site" / "js" / "settings.js").read_text(encoding="utf-8")
    lib = {}
    for name, label, shape, edges in re.findall(r'(P\d+): \{ label: "([^"]*)", shape: "([^"]*)", edges: "([^"]*)" \}', js):
        lib[name] = {"label": label, "rows": shape.replace("\\n", "\n").split("\n"),
                     "edges": [(m[1], "nesw".index(m[2]), m[3]) for m in re.finditer(r"(\w\d+)([nesw]):(\w+)", edges)]}
    return lib


def cell_rc(name: str) -> tuple[int, int]:
    return int(name[1:]) - 1, ord(name[0]) - 65


def code(day: dict) -> str:
    return f"J-{day.get('n', '?')}"


def message_text(m: str) -> str:
    if re.fullmatch(r"J\d.{5}", m):
        return f"J-{m[1]} [pin] {m[2:]} km"
    return m.replace("@", " [pin] ", 1)[:-1] + " km" if m.endswith("k") else m.replace("@", " [pin] ", 1)


def char_svg(ch: str, x: float, y: float, color: str) -> str:
    if ch == "@":
        return (f'<path d="{PIN_PATH}" fill="{color}" fill-rule="evenodd" '
                f'transform="translate({x + CELL * 0.14:.2f} {y + CELL * 0.1:.2f}) scale({CELL * 0.72:.2f})"/>')
    if ch == "k":
        return (f'<text x="{x + CELL / 2:.2f}" y="{y + CELL * 0.66:.2f}" font-family="VT323" font-size="{CELL * 0.46:.2f}" '
                f'text-anchor="middle" fill="{color}">km</text>')
    if ch == "■":
        return ""
    esc = {"&": "&amp;", "<": "&lt;", ">": "&gt;"}.get(ch, ch)
    return (f'<text x="{x + CELL / 2:.2f}" y="{y + CELL * 0.75:.2f}" font-family="VT323" font-size="{CELL * 0.72:.2f}" '
            f'text-anchor="middle" fill="{color}">{esc}</text>')


def svg_doc(w_mm: float, h_mm: float, title: str, body: list[str]) -> str:
    return (f'<?xml version="1.0" encoding="UTF-8"?>\n'
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{w_mm}mm" height="{h_mm}mm" viewBox="0 0 {w_mm} {h_mm}">\n'
            f'<title>{title}</title>\n' + "\n".join(body) + "\n</svg>\n")


def piece_outline(cells: set[tuple[int, int]], x0=0.0, y0=0.0) -> str:
    """Boundary of a set of (row, col) cells as one SVG path (every edge not shared with the set)."""
    segs = []
    for r, c in cells:
        x, y = x0 + c * CELL, y0 + r * CELL
        if (r - 1, c) not in cells: segs.append(f"M{x:.2f} {y:.2f}H{x + CELL:.2f}")
        if (r + 1, c) not in cells: segs.append(f"M{x:.2f} {y + CELL:.2f}H{x + CELL:.2f}")
        if (r, c - 1) not in cells: segs.append(f"M{x:.2f} {y:.2f}V{y + CELL:.2f}")
        if (r, c + 1) not in cells: segs.append(f"M{x + CELL:.2f} {y:.2f}V{y + CELL:.2f}")
    return "".join(segs)


def side_svg(r: int, c: int, d: int, color: str, x0=0.0, y0=0.0) -> str:
    """A coloured side: a strip just inside the square (d: 0 top, 1 right, 2 bottom, 3 left)."""
    x, y = x0 + c * CELL, y0 + r * CELL
    if d == 1: x += CELL - SIDE
    if d == 2: y += CELL - SIDE
    w, h = (CELL, SIDE) if d % 2 == 0 else (SIDE, CELL)
    return f'<rect class="side-{color}" x="{x:.2f}" y="{y:.2f}" width="{w}" height="{h}" fill="{COLORS[color]}"/>'


def grid_svgs(day: dict, lib: dict) -> tuple[str, str]:
    rows, cols, chars = day["rows"], day["cols"], day["chars"]
    blocked = set(day.get("blocked") or [])
    holes = set(day["solution"]["holes"])
    w, h = cols * CELL, rows * CELL
    cells = {cell_rc(n) for n in chars}

    def squares():
        out = ['<g id="squares" fill="none" stroke="#1b1f3a" stroke-width="0.4">']
        for n in sorted(chars):
            r, c = cell_rc(n)
            fill = INK if n in blocked else "none"
            out.append(f'<rect id="sq-{n}" x="{c * CELL}" y="{r * CELL}" width="{CELL}" height="{CELL}" fill="{fill}"/>')
        out.append("</g>")
        out.append(f'<g id="outline"><path d="{piece_outline(cells)}" fill="none" stroke="{INK}" stroke-width="1" '
                   f'stroke-linecap="square"/></g>')
        return out

    # what she gets
    body = squares() + ['<g id="characters">']
    for n, ch in sorted(chars.items()):
        r, c = cell_rc(n)
        body.append(char_svg(ch, c * CELL, r * CELL, INK))
    body.append("</g>")
    grid = svg_doc(w, h, f"{code(day)} grid", body)

    # the solution
    body = ['<g id="piece-fills">']
    for i, p in enumerate(day["solution"]["pieces"]):
        label = lib.get(p["piece"], {}).get("label", p["piece"])
        body.append(f'<g id="piece-{p["piece"]}-{label}" fill="{TINTS[i % len(TINTS)]}">')
        for n in p["cells"]:
            r, c = cell_rc(n)
            body.append(f'<rect x="{c * CELL}" y="{r * CELL}" width="{CELL}" height="{CELL}"/>')
        body.append("</g>")
    body.append("</g>")
    body += squares()
    body.append('<g id="coloured-sides">')
    for p in day["solution"]["pieces"]:
        for n, d, color in p.get("edges") or []:
            body.append(side_svg(*cell_rc(n), d, color))
    body.append("</g>")
    body.append('<g id="piece-outlines" fill="none" stroke="#1b1f3a" stroke-width="1.2" stroke-linecap="square">')
    for p in day["solution"]["pieces"]:
        body.append(f'<path d="{piece_outline({cell_rc(n) for n in p["cells"]})}"/>')
    body.append("</g>")
    body.append('<g id="piece-symbols">')
    for p in day["solution"]["pieces"]:
        for n, sym in (p.get("symbols") or {}).items():
            r, c = cell_rc(n)
            body.append(f'<text x="{c * CELL + CELL / 2:.2f}" y="{r * CELL + CELL * 0.68:.2f}" font-size="{CELL * 0.55:.2f}" '
                        f'text-anchor="middle" fill="{INK}">{SYMBOLS.get(sym, sym)}</text>')
    body.append("</g>")
    body.append('<g id="visible-squares">')
    for n in day["solution"]["holes"]:
        r, c = cell_rc(n)
        body.append(char_svg(chars[n], c * CELL, r * CELL, SIGNAL))
    body.append("</g>")
    sol = svg_doc(w, h, f"{code(day)} solution: {message_text(day['message'])}", body)
    return grid, sol


def day_rules(day: dict) -> list[tuple[str, dict]]:
    """The rules of the day (not the icon labels): [(full sentence, {art, text} or None)]."""
    labels = day.get("labels") or {}
    rules = [c for c in day["constraints"] if not (c["type"] in ("col_has", "row_has") and labels.get(str(c.get("col") or c.get("row"))) == c["symbol"])]
    out = subprocess.run(["node", str(SRC / "tools/rule-pictos.mjs")], input=json.dumps(rules), capture_output=True, text=True, encoding="utf-8")
    if out.returncode or len(rules) != len(day["rules_fr"]):
        fail(f"{code(day)}: could not draw the rules. {out.stderr[-300:]}")
    return list(zip(day["rules_fr"], json.loads(out.stdout)))


def a5_svg(day: dict, grid: str, hole_note: bool = False) -> str:
    """A5 portrait sheet: nothing under the clip, the grid, the rules of the day below it (the icon labels go on the board).
    A tall and narrow grid keeps its rules at the left."""
    gw, gh = day["cols"] * CELL, day["rows"] * CELL
    x0, y0 = A5_W - MARGIN - gw, CLIP + 7
    if y0 + gh > A5_H - 3:
        fail(f"{code(day)}: the grid ({gh:.0f} mm high) does not fit the A5 board. Choose smaller squares in step 3.")
    below = y0 + gh + RULES <= A5_H
    if below:
        x0 = max((A5_W - gw) / 2, 3.0)      # centred, with at least 3 mm for the row numbers
        if x0 + gw > A5_W - 1:
            fail(f"{code(day)}: the grid ({gw:.0f} mm wide) does not fit the A5 board. Choose fewer or smaller squares in step 3.")
    room = A5_W - 2 * MARGIN if below else x0 - 2 * MARGIN - 4
    if room < 20:
        fail(f"{code(day)}: only {room:.0f} mm left for the rules. Choose fewer or smaller squares in step 3.")
    inner = re.sub(r"^.*?</title>|</svg>\s*$", "", grid, flags=re.S)
    size, lines, y = 6.0, [], y0 + (gh + 10 if below else 5)
    chars = max(8, int(room / (size * 0.4)))
    rules = day_rules(day) if below else [(r, None) for r in day.get("rules_fr") or []]
    if below:
        y = y0 + gh + 6
    for rule, short in rules:
        color = INK
        if short:                       # a drawing (18 x 9 units) and a few words
            lines.append(f'<g class="rule"><g transform="translate({x0:.2f} {y:.2f}) scale(.88)" font-family="VT323">{short["art"]}</g>'
                         f'<text x="{x0 + 21:.2f}" y="{y + 6:.2f}" font-family="VT323" font-size="7" fill="{color}">{escape(short["text"])}</text></g>')
            y += 9.7
            continue
        if below:
            y += 5
        for line in textwrap.wrap(rule, chars):
            lines.append(f'<text x="{MARGIN}" y="{y:.1f}" font-family="VT323" font-size="{size}" fill="{color}">{escape(line)}</text>')
            y += size * 0.95
        y += 1 if below else 3
    if hole_note:
        lines.append(f'<text x="{x0:.2f}" y="{y + 4:.2f}" font-family="VT323" font-size="6" fill="{INK}">Un trou dans la grille compte comme un bord.</text>')
        y += 6
    if y - size > A5_H - 3:
        print(f"Note: {code(day)}: the list of rules is longer than the sheet, shorten it in Illustrator.")
    names = ['<g id="column-letters-row-numbers">']
    gap = min(GAP, x0 - 2.5)                              # a very wide grid leaves less room
    size = min(6, (x0 - gap) / 0.4)
    for c in range(day["cols"]):
        names.append(f'<text x="{x0 + (c + 0.5) * CELL:.2f}" y="{y0 - GAP:.2f}" font-family="VT323" font-size="6" text-anchor="middle" fill="{INK}">{chr(65 + c)}</text>')
    for r in range(day["rows"]):
        names.append(f'<text x="{x0 - gap + 0.036 * size:.2f}" y="{y0 + (r + 0.5) * CELL + 0.28 * size:.2f}" font-family="VT323" font-size="{size:.1f}" text-anchor="end" fill="{INK}">{r + 1}</text>')
    dots = []                 # no square here: a dotted patch, like the website's map
    for r in range(day["rows"]):
        for c in range(day["cols"]):
            if f"{chr(65 + c)}{r + 1}" not in day["chars"]:
                dots += [f"M{(c + i / 12) * CELL:.2f} {(r + j / 12) * CELL:.2f}h{CELL / 12:.2f}v{CELL / 12:.2f}h-{CELL / 12:.2f}Z"
                         for j in range(12) for i in range(12) if (i + j) % 2]
    gaps = f'<path id="no-square" d="{"".join(dots)}" fill="{INK}"/>' if dots else ""
    return svg_doc(A5_W, A5_H, f"{code(day)} A5 sheet", ['<g id="rules">', *lines, "</g>", *names, "</g>",
                   f'<g id="grid" transform="translate({x0:.2f} {y0:.2f})">{gaps}{inner}</g>'])


def pieces_svg(names: list[str], lib: dict) -> str:
    gap, x, y, row_h, width = CELL / 2, 0.0, 0.0, 0.0, 8 * CELL
    body = []
    for name in names:
        shape = lib.get(name)
        if not shape:
            continue
        rows = shape["rows"]
        pw, ph = max(map(len, rows)) * CELL, len(rows) * CELL
        if x and x + pw > width:
            x, y, row_h = 0.0, y + row_h + gap * 2, 0.0
        cells = {(r, c) for r, line in enumerate(rows) for c, ch in enumerate(line) if ch != "."}
        body.append(f'<g id="piece-{name}-{shape["label"]}">')
        for r, c in sorted(cells):
            body.append(f'<rect x="{x + c * CELL}" y="{y + r * CELL}" width="{CELL}" height="{CELL}" fill="none" '
                        f'stroke="{INK}" stroke-width="0.4"/>')
        for n, d, color in shape["edges"]:
            body.append(side_svg(*cell_rc(n), d, color, x, y))
        body.append(f'<path d="{piece_outline(cells, x, y)}" fill="none" stroke="{INK}" stroke-width="1"/>')
        for r, line in enumerate(rows):
            for c, ch in enumerate(line):
                if ch in SHAPE_SYMBOLS:
                    body.append(f'<text x="{x + c * CELL + CELL / 2:.2f}" y="{y + r * CELL + CELL * 0.68:.2f}" '
                                f'font-size="{CELL * 0.55:.2f}" text-anchor="middle" fill="{INK}">'
                                f'{SYMBOLS[SHAPE_SYMBOLS[ch]]}</text>')
        body.append(f'<text x="{x:.2f}" y="{y + ph + gap * 0.9:.2f}" font-family="VT323" font-size="5" fill="{INK}">'
                    f'{name} {shape["label"]}</text>')
        body.append("</g>")
        x += pw + gap
        row_h = max(row_h, ph + gap)
    return svg_doc(width, y + row_h + gap, "Pieces", body)


def answers(days: list[dict], lib: dict) -> str:
    out = ["ANSWERS - keep private", ""]
    tall = max(days, key=lambda d: d["rows"])
    out.append(f"Holder: every grid is {days[0]['cols']} squares wide ({days[0]['cols'] * CELL:.0f} mm); tallest grid "
               f"{tall['rows']} rows ({tall['rows'] * CELL:.0f} mm) on {code(tall)}.")
    out.append("Squares are named like a chessboard: letter = column (A at the left), number = row (1 at the top).")
    for d in days:
        out += ["", "=" * 60, f"{code(d)}   {d['rows']} rows x {d['cols']} columns",
                f"Visible squares read: {message_text(d['message'])}   ({', '.join(d['solution']['holes'])})",
                "New icon labels, in this envelope (they stay all week): " + ", ".join(f"{SYMBOLS[s]} on {n}" for n, s in (d.get("new_labels") or {}).items()),
                "All icon labels in force: " + ", ".join(f"{SYMBOLS[s]} on {n}" for n, s in (d.get("labels") or {}).items()),
                "Rules of the day (this day only): " + "; ".join(d.get("rules_fr") or []),
                "Pieces:"]
        for p in d["solution"]["pieces"]:
            label = lib.get(p["piece"], {}).get("label", "")
            out.append(f"  {p['piece']} ({label}): {', '.join(p['cells'])}")
        if d.get("blocked"):
            out.append(f"Blocked squares (dark, no piece): {', '.join(d['blocked'])}")
        out.append("Grid (@ = pin, k = km, blank = no square):")
        out.append("     " + " ".join(chr(65 + c) for c in range(d["cols"])))
        for r in range(d["rows"]):
            line = [d["chars"].get(f"{chr(65 + c)}{r + 1}", " ") for c in range(d["cols"])]
            out.append(f"  {r + 1:>2} " + " ".join("#" if ch == "■" else ch for ch in line))
    return "\n".join(out) + "\n"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("game", type=Path, help="exported game (settings page) or grids.json")
    ap.add_argument("--out", type=Path, default=SRC / "output" / "grids-svg")
    a = ap.parse_args()
    global CELL
    CELL = float(json.loads(a.game.read_text(encoding="utf-8")).get("cell_mm") or CELL)
    days, lib = load(a.game), piece_library()
    a.out.mkdir(parents=True, exist_ok=True)
    used = []
    first_edge = next((d for d in days if any("border" in c["type"] for c in d["constraints"])), None)   # say once what an edge is
    for d in days:
        grid, sol = grid_svgs(d, lib)
        (a.out / f"{code(d)}_grid.svg").write_text(grid, encoding="utf-8")
        if d["cols"] * CELL <= A5_W - 4:
            (a.out / f"{code(d)}_A5.svg").write_text(a5_svg(d, grid, d is first_edge), encoding="utf-8")
        (a.out / f"{code(d)}_solution.svg").write_text(sol, encoding="utf-8")
        used += [p for p in d.get("pieces") or [x["piece"] for x in d["solution"]["pieces"]] if p not in used]
    (a.out / "pieces.svg").write_text(pieces_svg(sorted(used, key=lambda n: int(n[1:])), lib), encoding="utf-8")
    (a.out / "answers.txt").write_text(answers(days, lib), encoding="utf-8")
    print(f"Ready: {a.out} ({len(days)} grids + solutions, pieces.svg, answers.txt). Keep them private: they hold the answers.")


if __name__ == "__main__":
    main()
