# Radar: the birthday treasure hunt

Two tools in one folder:

- `generator/`: the preparation tool (Python). It computes the circles, makes the 7 puzzles, the
  files to print and the locked game data for the website.
- `site/`: the website she plays on, from her phone.

**Golden rule:** the real places, photos and coordinates live only in `config/`, which is never
published. The website only contains `site/data/game.enc.json`, which is locked (encrypted).

## One-time setup (already done on this PC)

The tool uses its own Python copy in `.venv`. Every command below runs from this folder
(the `src` folder of the project), in PowerShell.

## Try everything with the made-up test game

```powershell
.venv\Scripts\python -m generator plan --test        # circles + checks + preview map
.venv\Scripts\python -m generator grids --test       # the 7 puzzles (about 10 seconds)
.venv\Scripts\python -m generator print --test --dither --stl   # files to print
.venv\Scripts\python -m generator build-site --test  # locked game data for the website
```

Results are in `output\test\`. Open `plan_preview.html` in a browser to see the map.

To play the test game on the PC:

```powershell
cd site; ..\.venv\Scripts\python -m http.server 8765
```

then open http://127.0.0.1:8765/?test=1 (the Menu shows the test answers).

## The real game, step by step

1. **Places**: copy `examples\places.yaml` to `config\places.yaml` and fill in the 6 places,
   home, the 3 box spots and the photos (photos go in `config\photos\`).
2. **Circles**: `.venv\Scripts\python -m generator plan`
   - If it says a decoy is too close to the home circle:
     `.venv\Scripts\python -m generator plan --auto-pair` suggests which days to pair with which box.
   - The table shows each radius and the final box spots (moved a few metres onto the home circle).
3. **Puzzles**: copy `examples\puzzles.yaml` to `config\puzzles.yaml` (pieces, which piece on which
   day), then `.venv\Scripts\python -m generator grids`. Every grid is checked to have exactly one
   solution. Don't like a rule? Put another one under that day as `constraint:` (the output lists
   the alternatives) or change `seed:` and run again.
   If your rule is not enough (or makes the puzzle impossible), `grids` says which rule is the
   problem; `grids --auto` keeps your rule and adds the best extra one. The visible squares follow
   `message_format:` (default `J-{n}{r}`, e.g. `J-4 12.4`).
4. **Print**: `.venv\Scripts\python -m generator print --dither` (add `--stl` for 3D printing).
   Print at **100 % / actual size**. Keep `solutions.pdf` for yourself.
5. **Website data**: `.venv\Scripts\python -m generator build-site`, then publish (see below).
   For your own full test before the 7th: `build-site --no-date-lock`, test, then run
   `build-site` again (days then open only on their date).

## Checks

`.venv\Scripts\python -m pytest -q` runs the automatic tests (solver, geometry, encryption).
`node tools\e2e.mjs <folder>` plays the whole test game in Edge and saves screenshots
(the local server must be running).

## Credits

Map: Esri World Light Gray Base, OpenStreetMap (day 7). Font: VT323 (SIL Open Font Licence).
Leaflet, geographiclib.
