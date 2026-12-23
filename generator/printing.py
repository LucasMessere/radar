"""`print`: files to print and cut, at real size.

grids_J6.pdf ... grids_J0.pdf  one grid per page, squares of cell_mm (default 20 mm)
pieces.svg                     laser cutting: red 0.1 mm cut line, black = engraved symbol, coloured strips = sides to paint
pieces.pdf                     same at real size, to glue on cardboard and cut by hand
pieces.stl (--stl)             3D printing, symbol raised 1 mm
photo_cards.pdf                postcards: photo (--dither = 1-bit Atkinson) + stamped rule
solutions.pdf                  OWNER ONLY: every solution, visible squares highlighted
"""
from __future__ import annotations

import math
import struct
from pathlib import Path

from reportlab.lib.colors import Color, HexColor, black, white
from reportlab.lib.pagesizes import A4, A5, A6, landscape
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parent.parent
FONT = "VT323"
pdfmetrics.registerFont(TTFont(FONT, str(ROOT / "assets" / "fonts" / "VT323-Regular.ttf")))

INK = HexColor("#14161f")
SIGNAL = HexColor("#d7263d")
PAPER = HexColor("#f3ecdc")
SIDE_COLORS = {"red": "#d7263d", "blue": "#1b66d2", "yellow": "#e0a100", "green": "#1f9d55"}
GLYPH_TO_SYMBOL = {"▲": "triangle", "●": "circle", "—": "dash", "✚": "cross", "★": "star", "♥": "heart", "◆": "diamond", "☾": "moon", "♪": "note", "⚡": "bolt"}
PIXELS = {   # as in site/js/pieces3d.js
    "moon": ["..####..", ".####...", "####....", "###.....", "###.....", "####..##", ".######.", "..####.."],
    "note": ["...#####", "...#####", "...#...#", "...#...#", "...#...#", ".###.###", "####.###", ".##...#."],
    "bolt": ["....###.", "...###..", "..###...", ".######.", "...###..", "..###...", ".###....", ".#......"],
}


# ---------------- symbols (vector, so no font needs those glyphs) ----------------

def symbol_path(sym: str, cx: float, cy: float, size: float):
    """Polygons (list of point lists) for a symbol centred at (cx, cy), y up. size = width."""
    h = size / 2
    if sym == "triangle":
        return [[(cx - h, cy - h * 0.85), (cx + h, cy - h * 0.85), (cx, cy + h * 0.9)]]
    if sym == "circle":
        return [[(cx + h * 0.9 * math.cos(a * math.pi / 16), cy + h * 0.9 * math.sin(a * math.pi / 16))
                 for a in range(32)]]
    if sym == "dash":
        return [[(cx - h, cy - h * 0.22), (cx + h, cy - h * 0.22), (cx + h, cy + h * 0.22), (cx - h, cy + h * 0.22)]]
    if sym == "cross":
        t = h * 0.3
        return [[(cx - t, cy - h), (cx + t, cy - h), (cx + t, cy - t), (cx + h, cy - t), (cx + h, cy + t),
                 (cx + t, cy + t), (cx + t, cy + h), (cx - t, cy + h), (cx - t, cy + t), (cx - h, cy + t),
                 (cx - h, cy - t), (cx - t, cy - t)]]
    if sym in PIXELS:
        u = size / 8
        return [[(cx - h + i * u, cy + h - j * u), (cx - h + (i + 1) * u, cy + h - j * u),
                 (cx - h + (i + 1) * u, cy + h - (j + 1) * u), (cx - h + i * u, cy + h - (j + 1) * u)]
                for j, row in enumerate(PIXELS[sym]) for i, ch in enumerate(row) if ch == "#"]
    if sym == "diamond":
        return [[(cx, cy - h), (cx + h, cy), (cx, cy + h), (cx - h, cy)]]
    if sym == "heart":
        pts = [(16 * math.sin(a) ** 3 / 17, (13 * math.cos(a) - 5 * math.cos(2 * a) - 2 * math.cos(3 * a) - math.cos(4 * a) + 2.5) / 17)
               for a in (k * math.pi / 24 for k in range(48))]
        return [[(cx + h * px, cy + h * py) for px, py in pts]]
    if sym == "star":
        pts = []
        for k in range(10):
            r = h if k % 2 == 0 else h * 0.42
            a = math.pi / 2 + k * math.pi / 5
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
        return [pts]
    raise ValueError(sym)


def draw_symbol(c: canvas.Canvas, sym, cx, cy, size, color=INK):
    c.setFillColor(color)
    for poly in symbol_path(sym, cx, cy, size):
        p = c.beginPath()
        p.moveTo(*poly[0])
        for pt in poly[1:]:
            p.lineTo(*pt)
        p.close()
        c.drawPath(p, stroke=0, fill=1)


def draw_rich(c, x, y, text, size, color=INK):
    """Text with ▲●—✚★ drawn as vector symbols. Returns the width."""
    x0 = x
    c.setFillColor(color)
    for ch in text:
        if ch == "\ufe0e":
            continue
        if ch in GLYPH_TO_SYMBOL:
            draw_symbol(c, GLYPH_TO_SYMBOL[ch], x + size * 0.38, y + size * 0.3, size * 0.62, color)
            x += size * 0.8
        else:
            c.setFont(FONT, size)
            c.setFillColor(color)
            c.drawString(x, y, ch)
            x += pdfmetrics.stringWidth(ch, FONT, size)
    return x - x0


def rich_width(text, size):
    return sum(size * 0.8 if ch in GLYPH_TO_SYMBOL else pdfmetrics.stringWidth(ch, FONT, size) for ch in text)


# ---------------- outlines ----------------

def outline(cells) -> list[list[tuple[int, int]]]:
    """Boundary loops of a set of (row, col) cells, as lattice points (x=col, y=row)."""
    # a corner where two cells touch only diagonally starts two edges: keep a list per point
    edges: dict[tuple[int, int], list[tuple[int, int]]] = {}
    cs = set(map(tuple, cells))
    for r, c in cs:
        for (a, b), nb in ((((c, r), (c + 1, r)), (r - 1, c)), (((c + 1, r), (c + 1, r + 1)), (r, c + 1)),
                           (((c + 1, r + 1), (c, r + 1)), (r + 1, c)), (((c, r + 1), (c, r)), (r, c - 1))):
            if nb not in cs:
                edges.setdefault(a, []).append(b)

    def take(p):
        nxt = edges[p].pop()
        if not edges[p]:
            del edges[p]
        return nxt
    loops = []
    while edges:
        start = next(iter(edges))
        nxt = take(start)
        loop = [start]
        while nxt != start:
            loop.append(nxt)
            nxt = take(nxt)
        # drop collinear points
        simp = [p for i, p in enumerate(loop)
                if not ((loop[i - 1][0] == p[0] == loop[(i + 1) % len(loop)][0]) or
                        (loop[i - 1][1] == p[1] == loop[(i + 1) % len(loop)][1]))]
        loops.append(simp)
    return loops


# ---------------- grids ----------------

def page_for(paper, w_mm, h_mm):
    size = A4 if paper == "A4" else A5
    if w_mm + 30 > size[0] / mm or h_mm + 45 > size[1] / mm:
        return A4, paper != "A4"
    return size, False


def draw_pin(c, x, y, cell, color=INK):
    """Map pin in the square whose bottom-left corner is (x, y): same shape as site/js/puzzle/glyphs.js."""
    from reportlab.pdfgen.canvas import FILL_EVEN_ODD

    def pt(ux, uy):  # glyph units (y down, 0..1) -> page
        return x + (0.14 + ux * 0.72) * cell, y + cell - (0.10 + uy * 0.72) * cell
    cx, cy, r = 0.5, 0.406, 0.235
    p = c.beginPath()
    p.moveTo(*pt(0.5, 0.87))
    a0, a1 = math.atan2(0.52 - cy, 0.29 - cx), math.atan2(0.52 - cy, 0.71 - cx) + 2 * math.pi
    for i in range(41):
        a = a0 + (a1 - a0) * i / 40
        p.lineTo(*pt(cx + r * math.cos(a), cy + r * math.sin(a)))
    p.close()
    hx, hy = pt(0.5, 0.395)
    p.circle(hx, hy, 0.085 * 0.72 * cell)
    c.setFillColor(color)
    c.drawPath(p, stroke=0, fill=1, fillMode=FILL_EVEN_ODD)


def draw_char(c, ch, x, y, cell, color=INK):
    """One square's character: "@" is a map pin, "k" is "km"."""
    if ch == "@":
        draw_pin(c, x, y, cell, color)
        return
    c.setFillColor(color)
    if ch == "k":
        c.setFont(FONT, cell * 0.46)
        c.drawCentredString(x + cell / 2, y + cell * 0.32, "km")
    else:
        c.setFont(FONT, cell * 0.72)
        c.drawCentredString(x + cell / 2, y + cell * 0.25, ch)


def draw_grid(c, day, cell, x0, y_top, highlight=None, fills=None, show_chars=True):
    rows, cols = day["rows"], day["cols"]
    cells = {(r, cc) for r in range(rows) for cc in range(cols) if f"{chr(65 + cc)}{r + 1}" in day["chars"]}
    blocked = set(day.get("blocked") or [])
    for r, cc in cells:
        name = f"{chr(65 + cc)}{r + 1}"
        x, y = x0 + cc * cell, y_top - (r + 1) * cell
        if name in blocked:
            # blocked square: solid ink with a pale cross; no piece may cover it
            c.setFillColor(INK)
            c.rect(x, y, cell, cell, stroke=0, fill=1)
            c.setStrokeColor(white)
            c.setLineWidth(1.6)
            m = cell * 0.25
            c.line(x + m, y + m, x + cell - m, y + cell - m)
            c.line(x + m, y + cell - m, x + cell - m, y + m)
            continue
        if fills and name in fills:
            c.setFillColor(fills[name])
            c.rect(x, y, cell, cell, stroke=0, fill=1)
        c.setStrokeColor(INK)
        c.setLineWidth(0.6)
        c.rect(x, y, cell, cell, stroke=1, fill=0)
        if highlight and name in highlight:
            c.setFillColor(white)
            c.setStrokeColor(SIGNAL)
            c.setLineWidth(2.2)
            c.rect(x + 1.5, y + 1.5, cell - 3, cell - 3, stroke=1, fill=1)
        if show_chars:
            draw_char(c, day["chars"][name], x, y, cell)
    # thick outer border
    c.setLineWidth(2)
    for loop in outline(cells):
        p = c.beginPath()
        p.moveTo(x0 + loop[0][0] * cell, y_top - loop[0][1] * cell)
        for px, py in loop[1:]:
            p.lineTo(x0 + px * cell, y_top - py * cell)
        p.close()
        c.drawPath(p, stroke=1, fill=0)
    # labels
    c.setFont(FONT, min(cell * 0.5, 14))
    c.setFillColor(INK)
    for cc in range(cols):
        c.drawCentredString(x0 + cc * cell + cell / 2, y_top + 3 * mm, chr(65 + cc))
    for r in range(rows):
        c.drawRightString(x0 - 3 * mm, y_top - (r + 1) * cell + cell * 0.35, str(r + 1))


def make_grids(grids, out: Path, paper="A4"):
    cell = grids["cell_mm"] * mm
    files = []
    for day in grids["days"]:
        w, h = day["cols"] * grids["cell_mm"], day["rows"] * grids["cell_mm"]
        size, fell_back = page_for(paper, w, h)
        if fell_back:
            print(f"  {day['id']}: grid too big for {paper}, using A4")
        name = f"grids_J{day['n']}.pdf"
        c = canvas.Canvas(str(out / name), pagesize=size)
        c.setTitle(f"J-{day['n']}")
        x0 = (size[0] - day["cols"] * cell) / 2
        y_top = (size[1] + day["rows"] * cell) / 2
        draw_grid(c, day, cell, x0, y_top)
        c.setFont(FONT, 12)
        c.setFillColor(INK)
        c.drawRightString(size[0] - 10 * mm, 10 * mm, f"J-{day['n']}")
        c.showPage()
        c.save()
        files.append(name)
    return files


# ---------------- pieces ----------------

def piece_layout(pieces: dict, cell_mm: float, width_mm: float, gap_mm=5.0):
    """Place pieces left to right in rows. Returns [(name, x_mm, y_mm, piece)], total height."""
    x = y = gap_mm
    row_h = 0
    out = []
    for name, p in pieces.items():
        w = (max(c for _, c in p["cells"]) + 1) * cell_mm
        h = (max(r for r, _ in p["cells"]) + 1) * cell_mm
        if x + w + gap_mm > width_mm:
            x, y = gap_mm, y + row_h + gap_mm
            row_h = 0
        out.append((name, x, y, p))
        x += w + gap_mm
        row_h = max(row_h, h)
    return out, y + row_h + gap_mm


def side_rect(r, c, d, size, strip):
    """Coloured side as (x, y, w, h), y down: a strip inside the square (d: 0 top, 1 right, 2 bottom, 3 left)."""
    x, y = c * size + (size - strip if d == 1 else 0), r * size + (size - strip if d == 2 else 0)
    return (x, y, size, strip) if d % 2 == 0 else (x, y, strip, size)


def make_pieces_svg(grids, out: Path, width_mm=280.0):
    cm = grids["cell_mm"]
    lay, height = piece_layout(grids["pieces"], cm, width_mm)
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{width_mm}mm" height="{height}mm" '
             f'viewBox="0 0 {width_mm} {height}">',
             '<!-- red = CUT (0.1 mm), black = ENGRAVE (symbols). Units: mm. -->']
    for name, x, y, p in lay:
        for loop in outline(p["cells"]):
            d = "M " + " L ".join(f"{x + px * cm:.3f},{y + py * cm:.3f}" for px, py in loop) + " Z"
            parts.append(f'<path d="{d}" fill="none" stroke="#ff0000" stroke-width="0.1"/>')
        for (r, c), d, color in p.get("edges") or []:
            sx, sy, w, h = side_rect(r, c, d, cm, cm * 0.15)
            parts.append(f'<rect x="{x + sx:.3f}" y="{y + sy:.3f}" width="{w:.3f}" height="{h:.3f}" fill="{SIDE_COLORS[color]}"/>')
        for (r, c), sym in p["symbols"]:
            cx, cy = x + (c + 0.5) * cm, y + (r + 0.5) * cm
            for poly in symbol_path(sym, cx, -cy, cm * 0.55):
                d = "M " + " L ".join(f"{px:.3f},{-py:.3f}" for px, py in poly) + " Z"
                parts.append(f'<path d="{d}" fill="#000000" stroke="none"/>')
    parts.append("</svg>")
    (out / "pieces.svg").write_text("\n".join(parts), encoding="utf-8")


def make_pieces_pdf(grids, out: Path):
    cm = grids["cell_mm"]
    lay, height = piece_layout(grids["pieces"], cm, A4[0] / mm - 10)
    c = canvas.Canvas(str(out / "pieces.pdf"), pagesize=A4)
    c.setTitle("Pieces (100 %)")
    page_h = A4[1] / mm
    offset = 0.0
    for name, x, y, p in lay:
        h = (max(r for r, _ in p["cells"]) + 1) * cm
        if y + h - offset > page_h - 15:
            c.showPage()
            offset = y - 5
        yy = y - offset
        for (r, cc) in p["cells"]:
            c.setStrokeColor(Color(0.75, 0.75, 0.75))
            c.setLineWidth(0.3)
            c.rect((x + cc * cm) * mm, (page_h - yy - (r + 1) * cm) * mm, cm * mm, cm * mm, stroke=1, fill=0)
        for (r, cc), d, color in p.get("edges") or []:
            sx, sy, w, h = side_rect(r, cc, d, cm, cm * 0.15)
            c.setFillColor(HexColor(SIDE_COLORS[color]))
            c.rect((x + sx) * mm, (page_h - yy - sy - h) * mm, w * mm, h * mm, stroke=0, fill=1)
        c.setStrokeColor(SIGNAL)
        c.setLineWidth(0.8)
        for loop in outline(p["cells"]):
            path = c.beginPath()
            path.moveTo((x + loop[0][0] * cm) * mm, (page_h - yy - loop[0][1] * cm) * mm)
            for px, py in loop[1:]:
                path.lineTo((x + px * cm) * mm, (page_h - yy - py * cm) * mm)
            path.close()
            c.drawPath(path, stroke=1, fill=0)
        for (r, cc), sym in p["symbols"]:
            draw_symbol(c, sym, (x + (cc + 0.5) * cm) * mm, (page_h - yy - (r + 0.5) * cm) * mm, cm * 0.55 * mm)
    c.setFont(FONT, 11)
    c.setFillColor(INK)
    c.drawString(10 * mm, 6 * mm, f"Print at 100 % (actual size). One grey square = {cm} mm. Cut on the red line.")
    c.showPage()
    c.save()


def _box(x0, y0, z0, x1, y1, z1):
    v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    f = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5),
         (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
    return [(v[a], v[b], v[cc]) for a, b, cc in f]


def _prism(poly, z0, z1):
    """Extrude a convex-or-star polygon (fan from its centroid)."""
    cx = sum(p[0] for p in poly) / len(poly)
    cy = sum(p[1] for p in poly) / len(poly)
    tris = []
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        tris.append(((cx, cy, z1), (a[0], a[1], z1), (b[0], b[1], z1)))
        tris.append(((cx, cy, z0), (b[0], b[1], z0), (a[0], a[1], z0)))
        tris.append(((a[0], a[1], z0), (b[0], b[1], z0), (b[0], b[1], z1)))
        tris.append(((a[0], a[1], z0), (b[0], b[1], z1), (a[0], a[1], z1)))
    return tris


def make_pieces_stl(grids, out: Path, thick=4.0, relief=1.0):
    cm = grids["cell_mm"]
    lay, _ = piece_layout(grids["pieces"], cm, 200)
    tris = []
    for name, x, y, p in lay:
        cells = set(map(tuple, p["cells"]))
        for r, c in cells:
            x0, y0 = x + c * cm, -(y + (r + 1) * cm)
            x1, y1 = x0 + cm, y0 + cm
            tris += [((x0, y0, thick), (x1, y0, thick), (x1, y1, thick)), ((x0, y0, thick), (x1, y1, thick), (x0, y1, thick)),
                     ((x0, y0, 0), (x1, y1, 0), (x1, y0, 0)), ((x0, y0, 0), (x0, y1, 0), (x1, y1, 0))]
            for (dr, dc), (a, b) in (((1, 0), ((x0, y0), (x1, y0))), ((0, 1), ((x1, y0), (x1, y1))),
                                     ((-1, 0), ((x1, y1), (x0, y1))), ((0, -1), ((x0, y1), (x0, y0)))):
                if (r + dr, c + dc) not in cells:
                    tris += [((a[0], a[1], 0), (b[0], b[1], 0), (b[0], b[1], thick)),
                             ((a[0], a[1], 0), (b[0], b[1], thick), (a[0], a[1], thick))]
        for (r, c), sym in p["symbols"]:
            cx, cy = x + (c + 0.5) * cm, -(y + (r + 0.5) * cm)
            if sym == "cross":
                t, h = cm * 0.55 / 2 * 0.3, cm * 0.55 / 2
                tris += _box(cx - h, cy - t, thick, cx + h, cy + t, thick + relief)
                tris += _box(cx - t, cy - h, thick, cx + t, cy + h, thick + relief)
            else:
                for poly in symbol_path(sym, cx, cy, cm * 0.55):
                    tris += _prism(poly, thick, thick + relief)
    data = bytearray(b"radar pieces".ljust(80, b" "))
    data += struct.pack("<I", len(tris))
    for t in tris:
        data += struct.pack("<3f", 0, 0, 0)
        for v in t:
            data += struct.pack("<3f", *v)
        data += b"\0\0"
    (out / "pieces.stl").write_bytes(bytes(data))


# ---------------- photo cards ----------------

def atkinson(img, width_px):
    """1-bit Atkinson dithering (classic Macintosh look)."""
    from PIL import Image
    g = img.convert("L")
    g = g.resize((width_px, max(1, round(g.height * width_px / g.width))), Image.LANCZOS)
    w, h = g.size
    px = [float(v) for v in g.getdata()]
    for y in range(h):
        for x in range(w):
            i = y * w + x
            old = px[i]
            new = 255.0 if old >= 128 else 0.0
            px[i] = new
            err = (old - new) / 8
            for dx, dy in ((1, 0), (2, 0), (-1, 1), (0, 1), (1, 1), (0, 2)):
                xx, yy = x + dx, y + dy
                if 0 <= xx < w and yy < h:
                    px[yy * w + xx] += err
    out = Image.new("L", (w, h))
    out.putdata([int(v) for v in px])
    return out.convert("1")


def make_photo_cards(grids, plan, cfg_dir: Path, out: Path, dither=False):
    from reportlab.lib.utils import ImageReader
    from PIL import Image
    size = landscape(A6)
    W, H = size
    c = canvas.Canvas(str(out / "photo_cards.pdf"), pagesize=size)
    c.setTitle("Photo cards")
    days = {d["id"]: d for d in plan["days"]}
    for day in grids["days"]:
        pd = days[day["id"]]
        c.setFillColor(PAPER)
        c.rect(0, 0, W, H, stroke=0, fill=1)
        m = 5 * mm
        ph_x, ph_y, ph_w, ph_h = m, 16 * mm, W - 2 * m, H - 16 * mm - m
        photo = pd.get("photo")
        path = (cfg_dir / photo) if photo else None
        if path and path.exists():
            img = Image.open(path)
            img = img.convert("RGB")
            # crop to the frame ratio
            ratio = ph_w / ph_h
            iw, ih = img.size
            if iw / ih > ratio:
                nw = int(ih * ratio)
                img = img.crop(((iw - nw) // 2, 0, (iw - nw) // 2 + nw, ih))
            else:
                nh = int(iw / ratio)
                img = img.crop((0, (ih - nh) // 2, iw, (ih - nh) // 2 + nh))
            if dither:
                img = atkinson(img, 700).convert("RGB")
            c.drawImage(ImageReader(img), ph_x, ph_y, ph_w, ph_h)
        else:
            c.setFillColor(Color(0.85, 0.83, 0.78))
            c.rect(ph_x, ph_y, ph_w, ph_h, stroke=0, fill=1)
            c.setFillColor(INK)
            c.setFont(FONT, 18)
            c.drawCentredString(W / 2, ph_y + ph_h / 2, f"PHOTO {day['id']} (missing: {photo or 'not set'})")
        c.setStrokeColor(INK)
        c.setLineWidth(1)
        c.rect(ph_x, ph_y, ph_w, ph_h, stroke=1, fill=0)
        # stamp with the day's rule, over the photo corner
        rule = day["rule_fr"].upper() if not any(g in day["rule_fr"] for g in GLYPH_TO_SYMBOL) else day["rule_fr"]
        fs = 17
        tw = rich_width(rule, fs)
        while tw > ph_w - 20 * mm and fs > 10:
            fs -= 1
            tw = rich_width(rule, fs)
        sw, sh = tw + 8 * mm, fs * 1.1 + 6 * mm
        c.saveState()
        c.translate(ph_x + ph_w - sw / 2 - 6 * mm, ph_y + sh / 2 + 5 * mm)
        c.rotate(4)
        c.setFillColor(Color(1, 1, 1, alpha=0.85))
        c.setStrokeColor(SIGNAL)
        c.setLineWidth(2)
        c.roundRect(-sw / 2, -sh / 2, sw, sh, 2 * mm, stroke=1, fill=1)
        c.setLineWidth(0.6)
        c.roundRect(-sw / 2 + 1.2 * mm, -sh / 2 + 1.2 * mm, sw - 2.4 * mm, sh - 2.4 * mm, 1.5 * mm, stroke=1, fill=0)
        draw_rich(c, -tw / 2, -fs * 0.3, rule, fs, SIGNAL)
        c.restoreState()
        c.setFillColor(INK)
        c.setFont(FONT, 20)
        c.drawString(m, 6 * mm, f"TRANSMISSION J-{day['n']}")
        c.setFont(FONT, 12)
        c.drawRightString(W - m, 6 * mm, f"{len(day['constraints'])} règle(s) en vigueur")
        c.showPage()
    c.save()


# ---------------- solutions ----------------

PIECE_TINTS = ["#8ecae6", "#ffb703", "#90be6d", "#f28482", "#cdb4db", "#f4a261", "#a8dadc", "#e9c46a", "#b5e48c", "#ffafcc"]


def make_solutions(grids, out: Path):
    cell = 12 * mm
    c = canvas.Canvas(str(out / "solutions.pdf"), pagesize=A4)
    c.setTitle("SOLUTIONS - owner only")
    W, H = A4
    for day in grids["days"]:
        fills, labels = {}, {}
        for k, p in enumerate(day["solution"]["pieces"]):
            for name in p["cells"]:
                fills[name] = HexColor(PIECE_TINTS[k % len(PIECE_TINTS)])
                labels[name] = p["piece"]
        c.setFont(FONT, 26)
        c.setFillColor(SIGNAL)
        c.drawString(15 * mm, H - 20 * mm, "SOLUTION - DO NOT SHOW")
        c.setFillColor(INK)
        c.setFont(FONT, 20)
        msg = day["message"]
        from .gridgen import display_message
        c.drawString(15 * mm, H - 30 * mm, f"{day['id']}  visible: {display_message(msg)}   difficulty {day['difficulty']}")
        x0 = (W - day["cols"] * cell) / 2
        y_top = H - 45 * mm
        draw_grid(c, day, cell, x0, y_top, highlight=set(day["solution"]["holes"]), fills=fills)
        for p in day["solution"]["pieces"]:
            for name, d, color in p.get("edges") or []:
                sx, sy, w, h = side_rect(int(name[1:]) - 1, ord(name[0]) - 65, d, cell, cell * 0.15)
                c.setFillColor(HexColor(SIDE_COLORS[color]))
                c.rect(x0 + sx, y_top - sy - h, w, h, stroke=0, fill=1)
            for name, sym in p["symbols"].items():
                cc, r = ord(name[0]) - 65, int(name[1:]) - 1
                draw_symbol(c, sym, x0 + cc * cell + cell * 0.8, y_top - r * cell - cell * 0.2, cell * 0.25)
        y = y_top - day["rows"] * cell - 12 * mm
        c.setFont(FONT, 14)
        c.drawString(15 * mm, y, "Pieces: " + ", ".join(day["pieces"]))
        y -= 7 * mm
        c.drawString(15 * mm, y, "Rules of the day (the icon labels are on the board):")
        for k, rtxt in enumerate(day["rules_fr"], 1):
            y -= 6 * mm
            draw_rich(c, 20 * mm, y, f"{k}. {rtxt}", 14)
        c.showPage()
    c.save()


def make_all(grids, plan, cfg_dir: Path, out: Path, dither=False, stl=False, paper="A4"):
    files = make_grids(grids, out, paper)
    make_pieces_svg(grids, out)
    make_pieces_pdf(grids, out)
    files += ["pieces.svg", "pieces.pdf"]
    if stl:
        make_pieces_stl(grids, out)
        files.append("pieces.stl")
    make_photo_cards(grids, plan, cfg_dir, out, dither)
    make_solutions(grids, out)
    files += ["photo_cards.pdf", "solutions.pdf (OWNER ONLY)"]
    print("Wrote in", out)
    for f in files:
        print("  ", f)
