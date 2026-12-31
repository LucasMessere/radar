"""The paper pocket glued on the back of the clipboard: it holds the photos and the pieces, and closes with a flap and Velcro.
Two A4 sheets, both sides (cream backs), printed at 100 %: the pocket, the flap.

Usage (from the src folder): .venv\\Scripts\\python tools\\make_pocket.py      -> output/pocket/pochette-A4.pdf
Front 126 x 190 mm, open at the top. Left and right: an accordion fold (2 x 12 mm), then a 13 mm tab to glue. Bottom: a 5 mm wall and a tab.
Flap: a strip glued on the clipboard first, behind the mouth of the pocket; two folds 12 mm apart, so it also closes when the pocket is full.
"""
import base64, io, math, subprocess
from pathlib import Path

import pypdfium2
from PIL import Image

SRC = Path(__file__).resolve().parent.parent
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
INK, CREAM, RED, YELLOW = "#1b1f3a", "#e9e1cc", "#d7263d", "#e0a100"
FW, FH, PLEAT, LOW, TAB, X, Y = 126, 190, 12, 5, 13, 42, 34            # X, Y = top left corner of the front on the A4 page
STRIP, SPINE, FLAP, TIP = 28, 12, 92, 90             # flap page: glued strip, thickness, flap; TIP = where the pin points, below the mouth
BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
PIN = ["....#######....", "..###########..", ".#############.", ".####.....####.", "####.......####", "###.........###", "###.........###", "###.........###", "####.......####", ".####.....####.",
       ".#############.", "..###########..", "..###########..", "...#########...", "...#########...", "....#######....", "....#######....", ".....#####.....", ".....#####.....", "......###......", "......###......", ".......#......."]
TRI = ["...##...", "...##...", "..####..", "..####..", ".######.", ".######.", "########", "########"]


def pix(rows, x, y, s, fill):
    return f'<path shape-rendering="crispEdges" fill="{fill}" d="{"".join(f"M{x + i * s:.2f} {y + j * s:.2f}h{s}v{s}h-{s}z" for j, r in enumerate(rows) for i, c in enumerate(r) if c == "#")}"/>'


def waves(w, h, cx, cy, x0, y0):
    """Dithered radar waves around the tip of the pin, 1 pixel = 1 mm."""
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    for y in range(h):
        for x in range(w):
            d = math.hypot(x - cx, y - cy)
            level = max(0, math.cos(d / 26 * math.tau)) ** 3 * max(0, 1 - d / 175) * .75
            if d > 14 and level > (BAYER[(y % 4) * 4 + x % 4] + .5) / 16:
                im.putpixel((x, y), (27, 31, 58, 255))
    b = io.BytesIO(); im.resize((w * 6, h * 6), Image.NEAREST).save(b, "PNG")
    return f'<image x="{x0}" y="{y0}" width="{w}" height="{h}" href="data:image/png;base64,{base64.b64encode(b.getvalue()).decode()}"/>'


def piece(x, y, s):
    """The L, like the real one: its triangle and its two coloured edges."""
    cells = [(0, 0), (0, 1), (1, 0), (2, 0)]
    o = [f'<rect x="{x + c * s - 4}" y="{y + r * s - 4}" width="{s + 8}" height="{s + 8}" fill="{CREAM}"/>' for r, c in cells]
    o += [f'<rect x="{x + c * s}" y="{y + r * s}" width="{s + .2}" height="{s + .2}" fill="{INK}"/>' for r, c in cells]
    o += [f'<path d="M{x + 2 * s - 6} {y}h6v{s}h-6z" fill="{RED}"/>', f'<path d="M{x} {y + s}h6v{s}h-6z" fill="{YELLOW}"/>', pix(TRI, x + s / 2 - 8, y + s / 2 - 8, 2, CREAM)]
    o += [f'<rect x="{x + c * s + s / 2 - 3}" y="{y + r * s + s / 2 - 3}" width="6" height="6" fill="{CREAM}"/>' for r, c in cells[1:]]
    return "".join(o)


def page():
    r, b, n = X + FW, Y + FH, 12                                  # right, bottom, radius of the thumb notch
    k, w = 2 * PLEAT + TAB, 2 * PLEAT
    cut = (f"M{X - k} {Y}H{X + FW / 2 - n}A{n} {n} 0 0 0 {X + FW / 2 + n} {Y}H{r + k}V{b - 6}L{r + w} {b}H{r}V{b + LOW}L{r - 6} {b + LOW + TAB}H{X + 6}L{X} {b + LOW}V{b}H{X - w}L{X - k} {b - 6}z")
    glue = "".join(f'<text transform="translate({x} {y}) rotate({a})" font-size="7" text-anchor="middle" fill="#a89f86">GLUE ON THIS SIDE</text>' for x, y, a in
                   ((X - w - 4.5, Y + FH / 2, -90), (r + w + 4.5, Y + FH / 2, 90), (X + FW / 2, b + LOW + 8.5, 0)))
    def fold(x, y, letter): return f'<text x="{x}" y="{y}" font-size="7" text-anchor="middle" fill="#555">{letter}</text>'
    marks = "".join(fold(x, Y - 2.5, l) for x, l in ((X, "A"), (X - PLEAT, "B"), (X - w, "A"), (r, "A"), (r + PLEAT, "B"), (r + w, "A"))) + fold(X - 5, b + 2.5, "A") + fold(X - 5, b + LOW + 3, "A")
    return f"""<svg viewBox="0 0 210 296.5"><path d="{cut}" fill="{CREAM}" stroke="{CREAM}" stroke-width="3"/>{waves(FW, FH, FW / 2, TIP, X, Y)}{piece(X + FW / 2 - 25, Y + 111, 25)}
<rect x="{X + FW / 2 - 14}" y="{Y + 68}" width="28" height="32" fill="{CREAM}"/><rect x="{X + FW / 2 - 10}" y="{Y + 72}" width="20" height="24" fill="none" stroke="{INK}" stroke-width=".4" stroke-dasharray="1.5 1.5"/>
<text x="{X + FW / 2}" y="{Y + 86}" font-size="6" text-anchor="middle" fill="#a89f86">VELCRO</text>
<path d="M{X + FW / 2 - n} {Y - 1.6}V{Y}A{n} {n} 0 0 0 {X + FW / 2 + n} {Y}V{Y - 1.6}z" fill="#fff"/>
<path d="M{X} {Y}V{b}H{r}V{Y}M{X - w} {Y}V{b}M{r + w} {Y}V{b}M{X} {b + LOW}H{r}" fill="none" stroke="{INK}" stroke-width=".3" stroke-dasharray="2 2"/>
<path d="M{X - PLEAT} {Y}V{b}M{r + PLEAT} {Y}V{b}" fill="none" stroke="{INK}" stroke-width=".35" stroke-dasharray=".5 1.5"/>
<path d="{cut}" fill="none" stroke="#000" stroke-width=".3"/>{glue}{marks}
<g font-size="6.5" fill="#555"><text x="105" y="12" text-anchor="middle">Print at 100 % on thick paper (about 160 g). Cut along the full line.</text>
<text x="105" y="20" text-anchor="middle">Lines A: fold backwards.   Lines B: fold the other way (accordion).</text>
<text x="105" y="266" text-anchor="middle">Check: this line is 10 cm</text></g><path d="M55 271h100M55 269v4M155 269v4" stroke="#555" stroke-width=".4"/></svg>"""


def flap():
    """Printed side = the glued side of the strip = the outside of the closed flap."""
    w, y1 = FW - 2, 40
    x, r = 105 - w / 2, 105 + w / 2
    y2, y3 = y1 + STRIP, y1 + STRIP + SPINE                         # first fold, second fold
    b = y3 + FLAP
    shape = f"V{y3 + 38}L{105 + 20} {b - 5}Q{105 + 15} {b} {105 + 8} {b}H{105 - 8}Q{105 - 15} {b} {105 - 20} {b - 5}L{x} {y3 + 38}"
    cut = f"M{x + 5} {y1}H{r - 5}L{r} {y1 + 5}{shape}V{y1 + 5}z"
    s = 3.2
    px, py = 105 - 7.5 * s, y3 + 13
    halo = "".join(f'<rect x="{px + i * s - 3:.2f}" y="{py + j * s - 3:.2f}" width="{s + 6}" height="{s + 6}" fill="{CREAM}"/>' for j, row in enumerate(PIN) for i, c in enumerate(row) if c == "#")
    hole = f'<circle cx="{px + 7.5 * s}" cy="{py + 6.5 * s}" r="{4.6 * s}" fill="{CREAM}"/>'
    return f"""<svg viewBox="0 0 210 296.5"><defs><clipPath id="f"><path d="M{x} {y3}H{r}{shape}z"/></clipPath></defs>
<path d="{cut}" fill="{CREAM}" stroke="{CREAM}" stroke-width="6"/><g clip-path="url(#f)">{waves(w, FLAP, w / 2, py + 22 * s - y3, x, y3)}{halo}{hole}{pix(PIN, px, py, s, RED)}
<path d="M{x} {y3}{shape}M{r} {y3}{shape}" fill="none"/><path d="M{r} {y3}{shape}V{y3}" fill="none" stroke="{INK}" stroke-width="2.4"/></g>
<path d="M{x} {y2}H{r}M{x} {y3}H{r}" stroke="{INK}" stroke-width=".3" stroke-dasharray="2 2"/><path d="{cut}" fill="none" stroke="#000" stroke-width=".3"/>
<text x="105" y="{y1 + STRIP / 2 + 2}" font-size="7" text-anchor="middle" fill="#a89f86">GLUE ON THIS SIDE</text>
<g font-size="7" fill="#555" text-anchor="middle"><text x="{x - 8}" y="{y2 + 2}">A</text><text x="{x - 8}" y="{y3 + 2}">A</text></g>
<g font-size="6.5" fill="#555" text-anchor="middle"><text x="105" y="14">The flap. Print at 100 % on the same thick paper. Cut along the full line.</text>
<text x="105" y="22">Lines A: fold backwards. Glue the strip on the clipboard BEFORE the pocket.</text>
<text x="105" y="{b + 24}">Velcro: behind the point of the flap.</text></g></svg>"""


CREAM_BACK = f'<svg viewBox="0 0 210 296.5"><rect x="6" y="24" width="198" height="232" fill="{CREAM}"/></svg>'


def main():
    out = SRC / "output/pocket"
    out.mkdir(parents=True, exist_ok=True)
    font = base64.b64encode((SRC / "site/fonts/VT323-Regular.ttf").read_bytes()).decode()
    html, pdf = out / "pochette-A4.html", out / "pochette-A4.pdf"
    html.write_text(f"""<!doctype html><meta charset="utf-8"><style>@font-face{{font-family:VT;src:url(data:font/ttf;base64,{font})}}@page{{size:210mm 297mm;margin:0}}
*{{margin:0;-webkit-print-color-adjust:exact}}svg{{display:block;width:210mm;height:296.5mm;font-family:VT;break-after:page}}svg:last-child{{break-after:auto}}</style>{page()}{CREAM_BACK}{flap()}{CREAM_BACK}""", encoding="utf-8")
    subprocess.run([EDGE, "--headless=new", "--disable-gpu", "--no-pdf-header-footer", f"--print-to-pdf={pdf}", html.as_uri()], check=True, capture_output=True, timeout=60)
    html.unlink()
    d = pypdfium2.PdfDocument(pdf)
    print("Ready:", pdf, len(d), "pages", [round(v / 72 * 25.4) for v in d[0].get_size()])
    ims = [d[i].render(scale=1.3).to_pil().convert("RGB") for i in range(len(d))]
    sheet = Image.new("RGB", (ims[0].width * 2, ims[0].height), "white")
    sheet.paste(ims[0], (0, 0)); sheet.paste(ims[2], (ims[0].width, 0)); sheet.save(out / "pochette-A4.png")


if __name__ == "__main__":
    main()
