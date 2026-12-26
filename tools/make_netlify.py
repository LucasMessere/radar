"""Build the folder for her own website (Netlify), from the game exported on the settings page.

Usage (from the src folder):
    .venv\\Scripts\\python tools\\make_netlify.py <exported-game.json> [--out output\\netlify]

<exported-game.json> is the file from the settings page's "Export game" button (it must say
"ready to put online"), or a bare game.enc.json from "Download game file".

The folder holds only what she needs to play: the game page, its styles, scripts, fonts, map
library and the encrypted game. Left out: the settings page, the puzzle generator, the test
games, the test modes (?test=...) and the hidden door to the settings page.
Then drag the folder onto Netlify (Sites > your site > Deploys > "drag and drop").

Before the game is ready (only the countdown to the first transmission, no game inside):
    .venv\\Scripts\\python tools\\make_netlify.py --waiting
She sees exactly the same page later, when the folder with the game replaces it on the same address. Output: output/netlify-waiting.

Rehearsal (the owner tests the REAL game before her, on their own devices):
    .venv\\Scripts\\python tools\\make_netlify.py <exported-game.json> --rehearsal [--start 20:00] [--every 20m]

Same folder, same game, but the envelopes are not locked until 7-13 January: by default every
envelope is open at once. Or a quick schedule: the first at --start ("HH:MM" today or
"YYYY-MM-DD HH:MM"; default now), then one every --every (e.g. 5m, 20m, 1h, 1d; default 0 = all open). Its progress is kept apart from the real game, so
playing it on her devices leaves nothing behind. Put it on a SEPARATE Netlify site (another
xxx.netlify.app address), never on her real address. Output: output/netlify-rehearsal.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
import unicodedata
from datetime import datetime, timedelta
from pathlib import Path

SRC = Path(__file__).resolve().parent.parent
SITE = SRC / "site"
GAME_JS = ["app.js", "audio.js", "crypto.js", "dither.js", "gate.js", "geo.js", "link.js", "radar.js", "radius.js", "search.js", "state.js", "trace.js", "words.js"]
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


def parse_start(text: str | None) -> datetime:
    now = datetime.now().replace(second=0, microsecond=0)
    if not text:
        return now - timedelta(minutes=1)  # already open
    for fmt in ("%Y-%m-%d %H:%M", "%H:%M"):
        try:
            t = datetime.strptime(text, fmt)
        except ValueError:
            continue
        return t if fmt != "%H:%M" else now.replace(hour=t.hour, minute=t.minute)
    fail(f"--start '{text}': write it as HH:MM (today) or YYYY-MM-DD HH:MM.")


def parse_every(text: str) -> timedelta:
    if text.strip() == "0":
        return timedelta(0)
    m = re.fullmatch(r"(\d+)\s*([mhd])", text.strip().lower())
    if not m:
        fail(f"--every '{text}': write it like 5m, 20m, 1h or 1d.")
    return timedelta(**{{"m": "minutes", "h": "hours", "d": "days"}[m.group(2)]: int(m.group(1))})


def rehearse(game: dict, start: datetime, every: timedelta) -> None:
    """Move the opening times onto a quick schedule and give the game its own progress slot."""
    game["rehearsal"] = True
    print("Rehearsal schedule (your computer's time):")
    for k, d in enumerate(game["days"]):
        t = start + k * every
        d["date"] = t.strftime("%Y-%m-%dT%H:%M")
        print(f"  J-{d.get('n', 6 - k)}  opens {t.strftime('%a %d %b %H:%M')}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("game", type=Path, nargs="?", help="exported game (settings page) or game.enc.json")
    ap.add_argument("--out", type=Path, help="output folder (default output/netlify, or output/netlify-rehearsal)")
    ap.add_argument("--allow-test", action="store_true", help="(for tests only) accept a test game")
    ap.add_argument("--waiting", action="store_true", help="countdown only: no game in the folder")
    ap.add_argument("--rehearsal", action="store_true", help="quick schedule for the owner's dress rehearsal")
    ap.add_argument("--start", help="rehearsal: first envelope, HH:MM or YYYY-MM-DD HH:MM (default: now)")
    ap.add_argument("--every", default="0", help="rehearsal: time between envelopes, e.g. 20m (default 0: all open)")
    a = ap.parse_args()

    if a.waiting == bool(a.game):
        fail("give the exported game, or --waiting for the countdown alone (not both).")
    game, export = (None, None) if a.waiting else load_game(a.game)
    if game and not a.allow_test:
        check_game(game)
    if a.waiting and a.rehearsal:
        fail("--waiting has no game to rehearse.")
    if a.rehearsal:
        rehearse(game, parse_start(a.start), parse_every(a.every))
    elif a.start:
        fail("--start only works with --rehearsal.")

    out = a.out or SRC / "output" / ("netlify-waiting" if a.waiting else "netlify-rehearsal" if a.rehearsal else "netlify")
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

    start = re.search(r'const START = "([^"]+)"', app).group(1)
    if game:
        (out / "data").mkdir()
        (out / "data/game.enc.json").write_text(json.dumps(game, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        opens = f'{game["days"][0].get("date")}T{game.get("unlock_hour") or 0:02}:00'
        if not a.rehearsal and opens != start:
            print(f"WARNING: the game opens at {opens}, but the countdown she already sees says {start}. "
                  "Change the first day or the hour on the settings page, or START in app.js.")
    (out / "robots.txt").write_text("User-agent: *\nDisallow: /\n", encoding="utf-8")

    # Safety scan: nothing private may be readable in the folder.
    texts = {p: norm(p.read_text(encoding="utf-8", errors="ignore")) for p in out.rglob("*")
             if p.is_file() and p.suffix in {".html", ".js", ".css", ".txt", ".webmanifest"}}
    if game:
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
    if a.waiting:
        print(f"Countdown only, until {start}. Drag it onto her Netlify site; the folder with the game replaces it later.")
    elif a.rehearsal:
        print("REHEARSAL copy: drag it onto a SEPARATE Netlify site, never her real address.")
    else:
        print("Next: drag this folder onto Netlify (your site > Deploys > drag and drop).")


if __name__ == "__main__":
    main()
