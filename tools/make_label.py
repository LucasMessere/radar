"""The A5 label glued on an envelope: her name, when to open it, and a radar drawn as a clock (icons of the pieces as hours).

Usage (from the src folder): .venv\\Scripts\\python tools\\make_label.py "<name>" "<when>" <out.pdf> [day, 6 to 0]

With a day, the centre shows J-6 ... J-0 instead of the padlock, and the outer ring fills up from J-6 (1/7) to J-0 (full).
"""
import base64
import io
import math
import re
import subprocess
import sys
from html import escape
from pathlib import Path

import pypdfium2
from PIL import Image, ImageDraw, ImageFont

from make_sheet import BAYER, CREAM, EDGE, INK, RED, SRC

ABOVE = "Accès réservé à"             # the words above her name
LOCK = ["...######...", "..########..", ".###....###.", ".##......##.", ".##......##.", "############", "############", "#####..#####",
        "#####..#####", "#####..#####", "############", "############"]


def dial(n: int, day: int | None = None) -> str:
    js = (SRC / "site/js/pieces3d.js").read_text(encoding="utf-8")
    icons = {k: re.findall(r'"([.#]{8})"', v) for k, v in re.findall(r"^  (\w+): (\[(?:\"[.#]{8}\"(?:, )?){8}\])", js, re.M)}
    hours = dict(zip((1, 2, 4, 5, 7, 8, 10, 11), ("moon", "star", "triangle", "bolt", "circle", "note", "diamond", "cross")))
    ink, red = (tuple(bytes.fromhex(c[1:])) + (255,) for c in (INK, RED))
    im = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    for y in range(n):
        for x in range(n):
            dx, dy = (x + 0.5) / n * 2 - 1, (y + 0.5) / n * 2 - 1
            r, t = math.hypot(dx, dy), (math.atan2(dx, -dy) / math.tau) % 1
            if r > 1:
                continue
            level, on = BAYER[y % 4 * 4 + x % 4] / 16, r > 1 - 3 / n
            if 0.88 <= r < 0.95:                                   # the minutes, all of them used up
                at = t * 60
                lit = day is None or int(at) < round(60 * (7 - day) / 7)
                on |= min(at % 1, 1 - at % 1) / 60 * math.tau * r > 1.6 / n and (lit or level < 0.13)
            elif r < 0.84 and r > 0.33:                            # the sweep, arriving at midnight
                on |= t > 0.55 and level < 0.62 * ((t - 0.55) / 0.45) ** 1.3
            on |= 0.315 < r < 0.33
            if on:
                im.putpixel((x, y), ink)

    def stamp(rows, cx, cy, k, color, clear):
        h, w = len(rows) * k, len(rows[0]) * k
        x0, y0 = round(cx - w / 2), round(cy - h / 2)
        for y in range(n):
            for x in range(n):
                if math.hypot(x + 0.5 - cx, y + 0.5 - cy) < clear:
                    im.putpixel((x, y), (0, 0, 0, 0))
        for j in range(h):
            for i in range(w):
                if rows[j // k][i // k] == "#":
                    im.putpixel((x0 + i, y0 + j), color)

    c, far = n / 2, n / 2 * 0.62
    for hour in range(1, 13):
        a = hour / 12 * math.tau
        x, y = c + far * math.sin(a), c - far * math.cos(a)
        if hour == 12:
            stamp(["..####..", ".######.", "########", "########", "########", "########", ".######.", "..####.."], x, y, 2, red, 14)
        elif hour in hours:
            stamp(icons[hours[hour]], x, y, 2, ink, 14)
        else:
            stamp(["####"] * 4, x, y, 2, ink, 8)
    if day is None:
        stamp(LOCK, c, c, 3, ink, 0)
    else:
        text = Image.new("1", (n, n))
        ImageDraw.Draw(text).text((c - 19, c + 9), f"J-{day}", font=ImageFont.truetype(str(SRC / "site/fonts/VT323-Regular.ttf"), 32), fill=1, anchor="ls")
        im.paste(red if day == 0 else ink, (0, 0), text)
    buf = io.BytesIO()
    im.resize((n * 6, n * 6), Image.NEAREST).save(buf, "PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def main() -> None:
    if len(sys.argv) not in (4, 5):
        sys.exit(__doc__)
    name, when, pdf = sys.argv[1], sys.argv[2], Path(sys.argv[3]).resolve()
    day = int(sys.argv[4]) if len(sys.argv) == 5 else None
    font = base64.b64encode((SRC / "site/fonts/VT323-Regular.ttf").read_bytes()).decode()
    fit = lambda text, most: min(most, 124 / (len(text) * 0.4))    # VT323: every letter is 0.4 of its height wide
    html = pdf.with_suffix(".html")
    html.write_text(f"""<!doctype html><html lang="fr"><meta charset="utf-8"><title>Pli scellé</title><style>
@font-face {{ font-family: VT323; src: url(data:font/ttf;base64,{font}); }}
@page {{ size: 148mm 210mm; margin: 0; }}
* {{ box-sizing: border-box; margin: 0; -webkit-print-color-adjust: exact; }}
html, body {{ background: {CREAM}; height: 209.5mm; overflow: hidden; }}
body {{ width: 148mm; padding: 14mm 11mm 12mm; color: {INK}; font: 6.5mm/1 VT323; display: flex; flex-direction: column; align-items: center; justify-content: space-between; text-align: center; }}
h1 {{ font-size: {fit(name, 25):.1f}mm; line-height: .8; font-weight: normal; white-space: nowrap; }}
img {{ width: 100mm; height: 100mm; image-rendering: pixelated; }}
.red {{ color: {RED}; font-size: 8mm; margin-bottom: 2.5mm; }}
.over {{ margin-bottom: 5mm; }}
.when {{ font-size: {fit(when, 20):.1f}mm; line-height: .95; background: {INK}; color: {CREAM}; padding: 0 4mm 1.5mm; white-space: nowrap; }}
</style><div><p class="red over">{ABOVE}</p><h1>{escape(name)}</h1></div><img src="{dial(200, day)}" alt="">
<div><p class="red">Ouverture autorisée à</p><p class="when">{escape(when)}</p></div></html>""", encoding="utf-8")
    pdf.unlink(missing_ok=True)
    subprocess.run([EDGE, "--headless=new", "--disable-gpu", "--no-pdf-header-footer", f"--print-to-pdf={pdf}", html.as_uri()], check=True, capture_output=True, timeout=90)
    html.unlink()
    doc = pypdfium2.PdfDocument(pdf)
    if len(doc) != 1:
        sys.exit("STOP: the label is not one page.")
    print("Ready:", pdf)


if __name__ == "__main__":
    main()
