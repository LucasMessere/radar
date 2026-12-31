"""The A5 instruction sheet she receives before the game: QR code of her website + when the transmissions arrive.

Usage (from the src folder):
    .venv\\Scripts\\python tools\\make_sheet.py <address of her site, e.g. radar.example.com> [--turn] [--short]   (--short: 192 mm high instead of 210, nothing in the top 15 mm, for the clipboard; --turn: "look behind" symbol, when something is printed on the back)

Writes output/sheet/consignes.pdf (white background: print it on white or cream paper, at 100 %) and
consignes-cream.pdf (cream background, for a print shop), plus a picture of each. The words are in TITLE, FIRST and LINES below.
"""
import base64
import io
import math
import subprocess
import sys
from pathlib import Path

import pypdfium2
from PIL import Image
from reportlab.graphics.barcode import qrencoder

SRC = Path(__file__).resolve().parent.parent
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
HIGH = 192 if "--short" in sys.argv else 210
INK, CREAM, RED = "#1b1f3a", "#e9e1cc", "#d7263d"
BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
TITLE = "Communication cryptée"
FIRST = "7 janvier, 10 h 43"
LINES = ["<b>Première transmission.</b>", "Puis une par jour, à la même heure.", "Toujours sous pli scellé."]

# "Turn the sheet over", bottom right corner: a page whose corner is folded up, and an arrow (r = red, # = ink).
TURN = ["###################.....",
        "#.................#.....",
        "#.................#.....",
        "#.................#.....",
        "#.................#.....",
        "#.................#.....",
        "#.................#.....",
        "#.................#.....",
        "#.................#.....",
        "#.................#.....",
        "#.................#.....",
        "#.................#.....",
        "#.................#.....",
        "#.......###########..rr.",
        "#.......##.#.#.#.#..rrrr",
        "#.......#.#.#.#.#..rrrrr",
        "#.......##.#.#.#.....rr.",
        "#.......#.#.#.#......rr.",
        "#.......##.#.#.......rr.",
        "#.......#.#.#........rr.",
        "#.......##.#........rrr.",
        "#.......#.#......rrrr...",
        "#.......##.......rrr....",
        "#########..............."]


def turn() -> str:
    dots = {k: "".join(f"M{x} {y}h1v1h-1z" for y, row in enumerate(TURN) for x, c in enumerate(row) if c == k) for k in "#r"}
    return (f'<svg class="turn" viewBox="0 0 24 24" shape-rendering="crispEdges"><path fill="{INK}" d="{dots["#"]}"/>'
            f'<path fill="{RED}" d="{dots["r"]}"/></svg>')


def qr(text: str) -> list[list[bool]]:
    code = qrencoder.QRCode(None, qrencoder.QRErrorCorrectLevel.Q)
    code.addData(text)
    code.make()
    n = code.getModuleCount()
    return [[bool(code.isDark(r, c)) for c in range(n)] for r in range(n)]


def scope(n: int, hole: float) -> str:
    """The radar of the countdown page as a small pixel picture; the square in the middle stays empty for the QR code."""
    im = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    ink, red = tuple(bytes.fromhex(INK[1:])) + (255,), tuple(bytes.fromhex(RED[1:])) + (255,)
    for y in range(n):
        for x in range(n):
            dx, dy = (x + 0.5) / n * 2 - 1, (y + 0.5) / n * 2 - 1
            r, t = math.hypot(dx, dy), (math.atan2(dx, -dy) / math.tau) % 1
            if r > 1 or max(abs(dx), abs(dy)) < hole:
                continue
            level = BAYER[y % 4 * 4 + x % 4] / 16
            behind = (0.13 - t) % 1
            on = r > 1 - 3 / n or (behind < 0.42 and level < 0.7 * (1 - behind / 0.42))
            for a, b, marks, lit in ((0.87, 0.95, 60, 60), (0.71, 0.79, 24, 12)):
                if a <= r < b:
                    at = t * marks
                    gap = min(at % 1, 1 - at % 1) / marks * math.tau * r
                    on = gap > 1.6 / n and (int(at) < lit or level < 0.13)
            if on:
                im.putpixel((x, y), ink)
    # one red signal on the way in
    bx, by = round(n * 0.79), round(n * 0.245)
    for y in range(n):
        for x in range(n):
            d = math.hypot(x - bx, y - by)
            if d < n * 0.034:
                im.putpixel((x, y), red if d < n * 0.021 else (0, 0, 0, 0))
    buf = io.BytesIO()
    im.resize((n * 8, n * 8), Image.NEAREST).save(buf, "PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def page(address: str, paper: str) -> str:
    m = qr(f"https://{address}")
    n = len(m)
    dots = "".join(f"M{c} {r}h1v1h-1z" for r, row in enumerate(m) for c, on in enumerate(row) if on)
    font = base64.b64encode((SRC / "site/fonts/VT323-Regular.ttf").read_bytes()).decode()
    side, size = (92 if HIGH == 210 else 88), 40                                      # mm: radar, QR code
    hole = (size / 2 + size / n * 4) / (side / 2)            # 4 empty modules around the code, as the norm asks
    lines = "".join(f"<p>{t}</p>" for t in LINES)
    return f"""<!doctype html><html lang="fr"><meta charset="utf-8"><title>{TITLE}</title><style>
@font-face {{ font-family: VT323; src: url(data:font/ttf;base64,{font}); }}
@page {{ size: 148mm {HIGH}mm; margin: 0; }}
* {{ box-sizing: border-box; margin: 0; -webkit-print-color-adjust: exact; }}
body {{ width: 148mm; height: {HIGH - .5}mm; padding: {14 if HIGH == 210 else 17}mm 11mm {8 if HIGH == 210 else 5}mm; background: {paper}; color: {INK}; font: 5.2mm/1.08 VT323; display: flex; flex-direction: column; overflow: hidden; }}
html {{ background: {paper}; height: {HIGH - .5}mm; overflow: hidden; }}
h1 {{ font-size: 12mm; line-height: .8; font-weight: normal; letter-spacing: .02em; text-align: center; border-bottom: .6mm solid; padding-bottom: 4mm; }}
.scope {{ position: relative; width: {side}mm; height: {side}mm; margin: {11 if HIGH == 210 else 6}mm auto; flex: none; }}
.scope img {{ width: 100%; height: 100%; image-rendering: pixelated; }}
.scope svg {{ position: absolute; left: {(side - size) / 2}mm; top: {(side - size) / 2}mm; width: {size}mm; height: {size}mm; }}
.when {{ flex: 1; border-top: .6mm solid; padding-top: {10 if HIGH == 210 else 6}mm; text-align: center; font-size: 7mm; line-height: 1.2; }}
.when em {{ display: inline-block; font-style: normal; font-size: 13mm; line-height: 1; background: {INK}; color: {paper}; padding: .5mm 4mm 1mm; margin-bottom: 4mm; white-space: nowrap; }}
.turn {{ position: absolute; right: 7mm; bottom: 7mm; width: 12mm; height: 12mm; }}
.when b {{ font-weight: normal; color: {RED}; }}
</style><h1>{TITLE}</h1>
<div class="scope"><img src="{scope(200, hole)}" alt=""><svg viewBox="0 0 {n} {n}" shape-rendering="crispEdges"><path fill="{INK}" d="{dots}"/></svg></div>
<div class="when"><em>{FIRST}</em>{lines}</div>{turn() if "--turn" in sys.argv else ""}</html>"""


def main() -> None:
    if len([a for a in sys.argv if a not in ("--turn", "--short")]) != 2 or sys.argv[1] == "--turn":
        sys.exit(__doc__)
    address = sys.argv[1].removeprefix("https://").strip("/")
    out = SRC / "output/sheet"
    out.mkdir(parents=True, exist_ok=True)
    for name, paper in (("consignes", "#ffffff"), ("consignes-cream", CREAM)):
        html, pdf = out / f"{name}.html", out / f"{name}.pdf"
        html.write_text(page(address, paper), encoding="utf-8")
        pdf.unlink(missing_ok=True)
        subprocess.run([EDGE, "--headless=new", "--disable-gpu", "--no-pdf-header-footer", f"--print-to-pdf={pdf}", html.as_uri()], check=True, capture_output=True, timeout=90)
        doc = pypdfium2.PdfDocument(pdf)
        w, h = doc[0].get_size()
        if len(doc) != 1 or abs(w / 72 * 25.4 - 148) > 1 or abs(h / 72 * 25.4 - HIGH) > 1:
            sys.exit(f"STOP: {pdf.name} is not one A5 page ({len(doc)} pages).")
        doc[0].render(scale=2.7).to_pil().save(out / f"{name}.png")
        doc.close()
        html.unlink()
        print(f"Ready: {pdf} (QR code: https://{address})")


if __name__ == "__main__":
    main()
