"""One A4 PDF from A5 (or other small) sheets: one per page, centred at actual size, with cut marks and 3 mm of extra cream all around.

Usage (from the src folder): .venv\\Scripts\\python tools\\a4_sheets.py [--width=154] <out.pdf> <a5.pdf | cream> [...]
"back:<file.pdf>" = a printed back, already 5 mm larger than its sheet on every side.
"cream" = a plain cream page for the back of the sheet before it (5 mm extra instead of 3, no cut marks: a printer never lines up both sides exactly).
"""
import io
import sys

import pypdfium2 as pdfium
from reportlab.lib.colors import HexColor
from reportlab.lib.units import mm
from reportlab.pdfgen.canvas import Canvas

W, H, w, h = 210, 297, 148, 210
args = sys.argv[1:]
wide = float(args.pop(0).split("=")[1]) if args[0].startswith("--width=") else None   # wider paper for the sheets narrower than this: they stay centred on it
out, sheets = args[0], args[1:]
buf, guides = io.BytesIO(), io.BytesIO()
c = Canvas(buf, pagesize=(W * mm, H * mm))
g = Canvas(guides, pagesize=(W * mm, H * mm))      # very pale line on the cut itself, over the sheet: still there once a strip with the corner marks is gone
for sheet in sheets:
    if sheet.startswith("back:"):
        c.showPage(); g.showPage()
        continue
    if sheet != "cream":                     # a cream back has the size of the sheet before it
        w, h = (round(x / 72 * 25.4) for x in pdfium.PdfDocument(sheet)[0].get_size())
        w = max(w, wide or 0)
    x0, y0 = (W - w) / 2, (H - h) / 2
    BLEED = 5 if sheet == "cream" else 3
    c.setFillColor(HexColor("#e9e1cc"))
    c.rect((x0 - BLEED) * mm, (y0 - BLEED) * mm, (w + 2 * BLEED) * mm, (h + 2 * BLEED) * mm, stroke=0, fill=1)
    if sheet == "cream":
        c.showPage(); g.showPage()
        continue
    c.setStrokeColor(HexColor("#000000")); c.setLineWidth(0.4)
    for x in (x0, x0 + w):
        for a, b in ((y0 - 14, y0 - 5), (y0 + h + 5, y0 + h + 14)):
            c.line(x * mm, a * mm, x * mm, b * mm)
    for y in (y0, y0 + h):
        for a, b in ((x0 - 14, x0 - 5), (x0 + w + 5, x0 + w + 14)):
            c.line(a * mm, y * mm, b * mm, y * mm)
    g.setStrokeColor(HexColor("#b5a988")); g.setLineWidth(0.35)
    for x in (x0, x0 + w):
        g.line(x * mm, (y0 - 5) * mm, x * mm, (y0 + h + 5) * mm)
    for y in (y0, y0 + h):
        g.line((x0 - 5) * mm, y * mm, (x0 + w + 5) * mm, y * mm)
    c.showPage(); g.showPage()
c.save(); g.save()
doc = pdfium.PdfDocument(buf.getvalue())
lines = pdfium.PdfDocument(guides.getvalue())


def lay(page, src, index, x, y):
    form = src.page_as_xobject(index, doc) if hasattr(src, "page_as_xobject") else src[index].as_xobject(doc)
    form = form.as_pageobject()
    form.set_matrix(pdfium.PdfMatrix().translate(x, y))          # no scaling
    page.insert_obj(form)


for i, path in enumerate(sheets):
    if path == "cream":
        continue
    src = pdfium.PdfDocument(path.removeprefix("back:"))
    sw, sh = src[0].get_size()
    page = doc[i]
    lay(page, src, 0, W * mm / 2 - sw / 2, H * mm / 2 - sh / 2)
    if not path.startswith("back:"):
        lay(page, lines, i, 0, 0)
    page.gen_content()
doc.save(out)
print("Ready:", out, len(doc), "pages")
