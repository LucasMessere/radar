import json
import subprocess
import sys
from pathlib import Path

from generator.printing import outline

ROOT = Path(__file__).resolve().parent.parent


def test_outline_square_and_L():
    assert len(outline([(0, 0)])) == 1 and len(outline([(0, 0)])[0]) == 4
    L = outline([(0, 0), (1, 0), (2, 0), (2, 1)])
    assert len(L) == 1 and len(L[0]) == 6


def test_full_test_chain(tmp_path):
    """plan -> grids -> print -> build-site on the example game, through the real CLI."""
    py = sys.executable
    for cmd in (["plan", "--test"], ["grids", "--test"], ["print", "--test", "--stl"], ["build-site", "--test"]):
        r = subprocess.run([py, "-m", "generator", *cmd], cwd=ROOT, capture_output=True, text=True,
                           encoding="utf-8")
        assert r.returncode == 0, r.stdout + r.stderr
    out = ROOT / "output" / "test"
    for f in ["grids_J6.pdf", "grids_J0.pdf", "pieces.svg", "pieces.pdf", "pieces.stl",
              "photo_cards.pdf", "solutions.pdf"]:
        assert (out / f).stat().st_size > 1000, f
    game = json.loads((ROOT / "site" / "data" / "game.test.enc.json").read_text())
    assert len(game["days"]) == 7 and game["test"] and not game["date_lock"]
