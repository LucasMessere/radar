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

**Before the game is ready** (countdown to 7 January, 12:00, no game inside):
`.venv\Scripts\python tools\make_netlify.py --waiting` builds `output\netlify-waiting\`. Drag it onto her Netlify site.
Later, drag `output\netlify` onto the same site: she still sees the same countdown, and the game opens at the hour.
Check that both look the same: `node tools/gate-check.mjs <waiting address> <game address> <folder for pictures>`.

**Her instruction sheet** (A5, QR code): `.venv\Scripts\python tools\make_sheet.py <address of her site>` writes `output\sheet\`.
```

then open http://127.0.0.1:8765/?test=1 (the Menu shows the test answers).

Tablet or phone: the site picks by screen size. The tablet (iPad or PC) plays the 7 days and, at the
end, finds the 3 signals and gives a **key**. The phone only shows the countdown to the last piece and
"Entrer la clé". The key shows the home circle and its 3 boxes: she picks one (any order), an arrow
points at it with the straight-line distance, and at the box a button gives its hint. After the 3 boxes
the circle closes on home, the last stop. No route and no GPX file. To move without walking: Menu >
"Simuler ma position", then tap the map (test game and previews only). To try both on
the PC, add `&device=tablet` or `&device=phone` to the address (each keeps its own progress). The
settings page has the same two buttons: "Play it now (tablet)" and "Her phone".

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

## Her own website (separate from this test site)

This GitHub site is the workshop: set up and test the game on the settings page here.
Her copy goes on a separate website that holds only what she needs.

1. Settings page: finish every step (all 7 puzzles up to date), then press **Export game**.
   The message must say "ready to put online". Keep that file private: it contains every answer.
2. `.venv\Scripts\python tools\make_netlify.py <the exported file>` builds `output\netlify\`:
   the game page and the encrypted game only. No settings page, no puzzle generator, no test
   games, test modes (`?test=...`) switched off, hidden door to the settings page switched off.
   It refuses a test game or a game without the date lock, and it stops if any place name
   or accepted word is readable in the folder.
3. Drag the `output\netlify` folder onto Netlify (your site > Deploys > drag and drop).
4. Check: `node tools\netlify-check.mjs <address of her site>`.

### Test copy for the owner (the real game, before her)

`.venv\Scripts\python tools\make_netlify.py <the exported file> --rehearsal` builds
`output\netlify-rehearsal\`: exactly her copy, but every envelope is already open (her copy stays
locked until 7 January 12:00). Optional quick schedule instead: `--start 20:00 --every 20m` opens
them at 20:00, 20:20, 20:40... (`1d` gives one a day). It keeps its own progress, so playing it on
her iPad or phone leaves nothing behind for the real game. Drag it onto a **separate** Netlify site
(Add new site > Deploy manually, which gives a random xxx.netlify.app address), never onto her real
address. Delete that site afterwards.

### Grids for Illustrator

`.venv\Scripts\python tools\make_grids_svg.py <the exported file>` writes `output\grids-svg\`: for each
day `J-6_grid.svg` (what she gets) and `J-6_solution.svg` (pieces placed, the 10 visible squares
in red), at actual size (squares as chosen on the settings page, 16 mm by default), one named group per kind of thing; plus `pieces.svg` and
`answers.txt` (visible squares, icon labels, rules of the day, where each piece goes, holder size). Private: they
hold the answers.

## Checks

`node tools\check-all.mjs [address]` runs every check below at the same time (about a minute and a half;
set `SETTINGS_CODE` to the settings page code first). It must end with "ALL CHECKS PASS".

`.venv\Scripts\python -m pytest -q` runs the automatic tests (solver, geometry, encryption).
`node tools\e2e.mjs <folder> [address] [1180x820]` plays the whole test game in Edge (tablet up to
the key, then a phone that takes the key and walks) and saves screenshots (the local server must be running).

## Credits

Map: Esri World Light Gray Base, OpenStreetMap (day 7). Font: VT323 (SIL Open Font Licence).
Leaflet, geographiclib.

## Coloured sides

Each piece has 1 or 2 coloured sides (red, yellow, green: the owner has no blue filament), listed in `PIECE_LIB` in `site/js/settings.js`.
Some also carry an icon. The Python `grids` command still uses icons only.
Each new piece with an icon (7 of the 9) brings an icon label: its icon replaces the name of one row or column on the board, all week.
Each day also has 1 to 3 rules for that day only. Together they leave exactly one arrangement, whatever the
visible squares read. (The Python `grids` command still works the old way, with one lasting rule a day.)
`node tools/rules-check.mjs <exported-game.json>` recounts the solutions with separate code.

## Live link iPad -> phone

After each solved day the iPad sends its progress to a small function on her own Netlify site
(`tools/netlify/functions/link.mjs`); her phone reads it every 15 s and shows the circles.
Day 7 is never sent: it needs the key. Without the function (test site, or a folder dragged onto
Netlify by hand) the game works as before, without live circles.

- Check on this PC: `npm install` in `tools/netlify` once, then `node tools/link-check.mjs`.
- Upload (from `tools/netlify`, after `npx netlify login` once):
  `npx netlify deploy --prod --no-build --site <site name> --dir ../../output/netlify --functions functions`

## Pieces to print in 3D

Settings page, step 4 "Pieces": 3D view and STL files, always made from the pieces chosen in step 3
(`site/js/pieces3d.js` makes the shapes, `pieces-view.js` shows them; three.js and manifold are in `site/vendor/`).
`1_test-piece.stl` (the first piece, to try the printer), `1_test-edges.stl` (its coloured edges), `2_other-pieces.stl` (the rest, on one plate), one file per colour of edge.
The coloured edges are L-shaped strips glued over the edge of a piece: nothing has to fit. Their width is a setting of step 4; other sizes are at the top of `pieces3d.js` (`LEG` = thickness, `GLUE` = room for glue, `GAP` = play between pieces).
Checks: `node tools/pieces-check.mjs <outDir> [address]`, then `python tools/check_stl.py <outDir>/stl/all.zip`.

The grids are made for an A5 board (up to 8 squares of 18 mm, the rules below the grid): `tools/make_grids_svg.py` also writes one A5 sheet per day.
