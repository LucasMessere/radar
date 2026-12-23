// Second opinion on the puzzles of an exported game: recomputes the coloured-side rules with separate code, on
// every way to place the pieces with the icon labels only, and checks that exactly one placement obeys them.
// Usage: node tools/rules-check.mjs <exported-game.json> [days, default 5: the last days are long]
import { readFileSync } from "node:fs";
import { Grid, parseCellName, parsePiece } from "../site/js/puzzle/polyomino.js";
import { Problem } from "../site/js/puzzle/solver.js";
const data = JSON.parse(readFileSync(process.argv[2], "utf8")), days = data.grids?.days || data.days;
const js = readFileSync(new URL("../site/js/settings.js", import.meta.url), "utf8");
const lib = Object.fromEntries([...js.matchAll(/(P\d+): \{ label: "([^"]*)", shape: "([^"]*)", edges: "([^"]*)" \}/g)]
  .map((m) => [m[1], parsePiece(m[1], m[3].replaceAll("\\n", "\n"), m[2], m[4])]));
// each coloured side as a segment: "h|v, line, position" + which side of the line its square is on
const segs = (sol, color) => sol.placements.flatMap((p) => p.edges.filter((e) => e[2] === color).map(([k, d]) => {
  const r = Math.floor(k / 16), c = k % 16;
  return d % 2 ? { id: `v${c + (d === 1)}:${r}`, from: d, beyond: [r, d === 1 ? c + 1 : c - 1], r, c } : { id: `h${r + (d === 2)}:${c}`, from: d, beyond: [d === 2 ? r + 1 : r - 1, c], r, c };
}));
const key = ([r, c]) => `${r},${c}`;
function holds(c, sol, cells) {
  const icons = (s) => sol.placements.flatMap((p) => p.symbols.filter((x) => x[1] === s).map(([k]) => ({ r: Math.floor(k / 16), c: k % 16 })));
  const marks = (s) => (!s ? [] : ["red", "blue", "yellow", "green"].includes(s) ? segs(sol, s) : icons(s));
  const a = marks(c.symbol), b = marks(c.symbol2);
  const touch = () => a.some((x) => b.some((y) => Math.abs(x.r - y.r) + Math.abs(x.c - y.c) === 1));
  const glued = () => a.some((x) => b.some((y) => x.id === y.id && x.from !== y.from));
  const holes = new Set(sol.holes.map((k) => key([Math.floor(k / 16), k % 16])));
  const inCol = (s) => s.c === c.col.charCodeAt(0) - 65, inRow = (s) => s.r === c.row - 1;
  const pieces = (f) => sol.placements.filter((p) => p.cells.some(f)).length;
  return { adjacent: touch, not_adjacent: () => !touch(), sides_meet: glued, sides_apart: () => !glued(),
    side_border: () => a.some((x) => !cells.has(key(x.beyond))), side_not_border: () => a.every((x) => cells.has(key(x.beyond))),
    side_visible: () => a.some((x) => holes.has(key(x.beyond))), side_not_visible: () => !a.some((x) => holes.has(key(x.beyond))),
    col_has: () => a.some(inCol), col_not: () => !a.some(inCol), row_has: () => a.some(inRow), row_not: () => !a.some(inRow),
    row_pieces: () => pieces((k) => Math.floor(k / 16) === c.row - 1) === c.n,
    col_pieces: () => pieces((k) => k % 16 === c.col.charCodeAt(0) - 65) === c.n }[c.type]();
}
let ok = true;
for (const d of days.slice(0, Number(process.argv[3] || 5))) {
  const free = Object.keys(d.chars).filter((n) => !(d.blocked || []).includes(n)), grid = new Grid(free.map(parseCellName));
  const chars = new Map(free.map((n) => [parseCellName(n), d.chars[n]]));
  const labels = d.constraints.filter((c) => /^(col|row)_has$/.test(c.type));   // too many arrangements to list without them
  const all = new Problem(grid, d.pieces.map((p) => lib[p]), d.message.length, false, labels).solve({ cap: 200000, nodeLimit: 2e7 });
  const cells = new Set(grid.cells.map((k) => key([Math.floor(k / 16), k % 16])));
  const good = all.solutions.filter((s) => d.constraints.every((c) => holds(c, s, cells)));
  const same = good.length === 1 && good[0].holes.map((k) => chars.get(k)).join("") === d.message;
  if (all.aborted || all.truncated) console.log(d.id, "too many placements to list: not checked");
  else { console.log(d.id, `${all.count} arrangements with the icon labels only, ${good.length} with`, same ? "ok" : "WRONG"); ok &&= same; }
}
process.exit(ok ? 0 : 1);
