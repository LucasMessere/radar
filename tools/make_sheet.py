"""The A5 instruction sheet she receives before the game: QR code of her website + how the transmissions work.

Usage (from the src folder):
    .venv\\Scripts\\python tools\\make_sheet.py <address of her site, e.g. radar.example.com>

Writes output/sheet/consignes.pdf (white background: print it on white or cream paper, at 100 %) and
consignes-cream.pdf (cream background, for a print shop), plus a picture of each. The words are in RULES below.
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
INK, CREAM, RED = "#1b1f3a", "#e9e1cc", "#d7263d"
BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
RULES = [
    ("Mise en veille", "Scanne le code. Un compte à rebours s'affiche : le radar est prêt, il attend."),
    ("Première transmission", "<em>Jeudi 7 janvier, à 12 h.</em> Le radar s'allume tout seul."),
    ("Ensuite", "Une nouvelle transmission chaque jour, à la même heure : <em>12 h.</em>"),
    ("Réception", "Chaque transmission arrive dans une enveloppe scellée. Le radar sert à la déchiffrer."),
    ("Matériel", "Déchiffre toujours sur la même tablette. Garde ton téléphone : il servira plus tard."),
]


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
    side, size = 92, 40                                      # mm: radar, QR code
    hole = (size / 2 + size / n * 4) / (side / 2)            # 4 empty modules around the code, as the norm asks
    fr = lambda t: t.replace(" :", "\u00a0:").replace("12 h", "12\u00a0h").replace("7 janvier", "7\u00a0janvier")
    rules = "".join(f"<dt>{fr(a)}</dt><dd>{fr(b)}</dd>" for a, b in RULES)
    return f"""<!doctype html><html lang="fr"><meta charset="utf-8"><title>Radar</title><style>
@font-face {{ font-family: VT323; src: url(data:font/ttf;base64,{font}); }}
@page {{ size: 148mm 210mm; margin: 0; }}
* {{ box-sizing: border-box; margin: 0; -webkit-print-color-adjust: exact; }}
body {{ width: 148mm; height: 209.5mm; padding: 9mm 11mm 8mm; background: {paper}; color: {INK}; font: 5.2mm/1.08 VT323; display: flex; flex-direction: column; overflow: hidden; }}
html {{ background: {paper}; height: 209.5mm; overflow: hidden; }}
header {{ display: flex; justify-content: space-between; align-items: baseline; border-bottom: .6mm solid; padding-bottom: 1.5mm; }}
h1 {{ font-size: 11mm; line-height: .8; font-weight: normal; letter-spacing: .04em; }}
.scope {{ position: relative; width: {side}mm; height: {side}mm; margin: 5mm auto 3mm; }}
.scope img {{ width: 100%; height: 100%; image-rendering: pixelated; }}
.scope svg {{ position: absolute; left: {(side - size) / 2}mm; top: {(side - size) / 2}mm; width: {size}mm; height: {size}mm; }}
.url {{ text-align: center; font-size: 7mm; margin-bottom: 4mm; }}
dl {{ display: grid; grid-template-columns: 35mm 1fr; border-top: .6mm solid; flex: 1; align-content: space-between; padding-top: 2.2mm; }}
dt, dd {{ padding: 0 0 1.4mm; }}
dt {{ color: {RED}; }}
em {{ font-style: normal; background: {INK}; color: {paper}; padding: 0 1mm; white-space: nowrap; }}
</style><header><h1>Radar</h1><span>Consignes de réception</span></header>
<div class="scope"><img src="{scope(200, hole)}" alt=""><svg viewBox="0 0 {n} {n}" shape-rendering="crispEdges"><path fill="{INK}" d="{dots}"/></svg></div>
<p class="url">{address}</p><dl>{rules}</dl></html>"""


def main() -> None:
    if len(sys.argv) != 2:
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
        if len(doc) != 1 or abs(w / 72 * 25.4 - 148) > 1 or abs(h / 72 * 25.4 - 210) > 1:
            sys.exit(f"STOP: {pdf.name} is not one A5 page ({len(doc)} pages).")
        doc[0].render(scale=2.7).to_pil().save(out / f"{name}.png")
        doc.close()
        html.unlink()
        print(f"Ready: {pdf} (QR code: https://{address})")


if __name__ == "__main__":
    main()
