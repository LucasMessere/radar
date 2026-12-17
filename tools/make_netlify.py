"""Build the folder for her own website (Netlify), from the game exported on the settings page.

Usage (from the src folder):
    .venv\\Scripts\\python tools\\make_netlify.py <exported-game.json> [--out output\\netlify]

<exported-game.json> is the file from the settings page's "Export game" button (it must say
"ready to put online"), or a bare game.enc.json from "Download game file".

The folder holds only what she needs to play: the game page, its styles, scripts, fonts, map
library and the encrypted game. Left out: the settings page, the puzzle generator, the test
games, the test modes (?test=...) and the hidden door to the settings page.
Then drag the folder onto Netlify (Sites > your site > Deploys > "drag and drop").
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
import unicodedata
from pathlib import Path

SRC = Path(__file__).resolve().parent.parent
SITE = SRC / "site"
GAME_JS = ["app.js", "audio.js", "crypto.js", "dither.js", "geo.js", "radar.js", "search.js", "state.js", "trace.js", "words.js"]
COPY = ["index.html", "manifest.webmanifest", "sw.js", "icons/icon-192.png", "icons/icon-512.png",
        "icons/icon-maskable-512.png", "icons/apple-touch-icon.png", "css/app.css", "css/theme.css", "fonts/VT323-subset.woff2", "fonts/VT323-Regular.ttf",
        "fonts/OFL-VT323.txt", "vendor/leaflet.js", "vendor/leaflet.css", "vendor/geographiclib-geodesic.min.js",
        *[f"js/{n}" for n in GAME_JS]]
SWITCH_ON, SWITCH_OFF = "const OWNER_TOOLS = true;", "const OWNER_TOOLS = false;"


def fail(msg: str) -> None:
    sys.exit(f"STOP: {msg}")


def load_game(path: Path) -> tuple[dict, dict | None]:
    """Return (encrypted game, exported settings or None)."""
    data = json.loads(path.read_text(encoding="utf-8"))
    if "kdf" in data and "days" in data:  # a bare game.enc.json
        return data, None
    if "home" in data and "days" in data:  # an export from the settings page
        if not data.get("game_file"):
            fail("this export is not ready to put online. On the settings page, finish every step "
                 "(all 7 puzzles up to date), then press 'Export game' again.")
        return data["game_file"], data
    fail(f"{path.name} is neither an exported game nor a game file.")


def check_game(game: dict) -> None:
    if game.get("test") or game.get("test_answers"):
        fail("this is a test game (it shows the answers). Export the real game.")
    if not game.get("date_lock"):
        fail("the date lock is off: she could open every day at once. Export the real game.")
    if len(game.get("days", [])) != 7:
        print(f"Note: the game has {len(game['days'])} days (expected 7).")


def norm(t: str) -> str:
    t = unicodedata.normalize("NFD", t.lower())
    return "".join(c for c in t if unicodedata.category(c) != "Mn")


CIPHER = re.compile(r"^[A-Za-z0-9+/=_-]{16,}$")


def readable(v) -> list[str]:
    """Every key and text of the game file except the scrambled blocks, which are random letters
    (a short word can appear in them by pure chance and reveals nothing)."""
    if isinstance(v, dict):
        return [x for k, w in v.items() for x in (k, *readable(w))]
    if isinstance(v, list):
        return [x for w in v for x in readable(w)]
    return [] if isinstance(v, str) and CIPHER.match(v) else [str(v)]


def secrets_from(export: dict | None) -> list[str]:
    """Words that must never be readable in the published folder (place names and accepted words)."""
    if not export:
        return []
    out = []
    home = export.get("home") or {}
    for d in [*export.get("days", []), {"label": home.get("label"), "words": home.get("words")}]:
        for k in ("name", "label"):
            v = d.get(k)
            if isinstance(v, str) and len(v.strip()) >= 4:
                out.append(v.strip())
        words = d.get("words") or ""
        for w in (words.split(",") if isinstance(words, str) else words):
            if isinstance(w, str) and len(w.strip()) >= 4:
                out.append(w.strip())
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("game", type=Path, help="exported game (settings page) or game.enc.json")
    ap.add_argument("--out", type=Path, default=SRC / "output" / "netlify")
    ap.add_argument("--allow-test", action="store_true", help="(for tests only) accept a test game")
    a = ap.parse_args()

    game, export = load_game(a.game)
    if not a.allow_test:
        check_game(game)

    out = a.out
    if out.exists():
        shutil.rmtree(out)
    for rel in COPY:
        dst = out / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(SITE / rel, dst)

    app = (out / "js/app.js").read_text(encoding="utf-8")
    if app.count(SWITCH_ON) != 1:
        fail("could not switch off the owner tools in app.js.")
    (out / "js/app.js").write_text(app.replace(SWITCH_ON, SWITCH_OFF), encoding="utf-8")

    (out / "data").mkdir()
    (out / "data/game.enc.json").write_text(json.dumps(game, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (out / "robots.txt").write_text("User-agent: *\nDisallow: /\n", encoding="utf-8")

    # Safety scan: nothing private may be readable in the folder.
    texts = {p: norm(p.read_text(encoding="utf-8", errors="ignore")) for p in out.rglob("*")
             if p.is_file() and p.suffix in {".html", ".js", ".css", ".txt", ".webmanifest"}}
    texts[out / "data/game.enc.json"] = norm(" ".join(readable(game)))
    # A word already in the website's own code (e.g. "maison" in a French sentence) reveals nothing.
    def original(p: Path) -> str:
        src = SITE / p.relative_to(out)
        return norm(src.read_text(encoding="utf-8", errors="ignore")) if src.exists() else ""
    leaks = [(s, p.relative_to(out)) for s in secrets_from(export) for p, t in texts.items()
             if norm(s) in t and norm(s) not in original(p)]
    for bad in ("settings.html", "js/settings.js", "js/puzzle", "data/game.test.enc.json"):
        if (out / bad).exists():
            leaks.append((bad, Path(".")))
    if leaks:
        shutil.rmtree(out)
        fail("private text found, folder deleted: " + "; ".join(f"'{s}' in {p}" for s, p in leaks[:5]))

    n = sum(1 for p in out.rglob("*") if p.is_file())
    size = sum(p.stat().st_size for p in out.rglob("*") if p.is_file()) / 1024
    print(f"Ready: {out} ({n} files, {size:.0f} KB). Safety scan passed.")
    print("Next: drag this folder onto Netlify (your site > Deploys > drag and drop).")


if __name__ == "__main__":
    main()
