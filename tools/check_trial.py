"""Checks the New Year trial files (after tools/make-trial.mjs): one A5 page each, and pictures of the real PDFs."""
import pypdfium2 as p
for n in ("essai", "essai-cream", "essai-court", "essai-court-cream", "solution", "pieces-papier"):
    d = p.PdfDocument(f"output/essai/{n}.pdf")
    size = [round(x / 72 * 25.4, 1) for x in d[0].get_size()]
    assert len(d) == 1 and abs(size[0] - 148) < 1 and abs(size[1] - 210) < 1, (n, len(d), size)
    d[0].render(scale=2).to_pil().save(f"output/essai/{n}.png")
    print("ok", n, size)
