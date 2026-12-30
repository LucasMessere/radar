// The trial puzzle for New Year: pieces P1, P2, P3, 6 squares left visible.
// Usage: node tools/trial-puzzle.mjs <the 6 visible characters> [square size in mm, default 16] [characters for the squares the pieces hide, row by row]   -> output/essai/puzzle.json (private: it holds the answer)
// Same generator and same kinds of rules as the real days, exactly one solution. Fixed seeds: always the same puzzle.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { generateDay, dayToJson } from "../site/js/puzzle/gridgen.js";
import { parsePiece } from "../site/js/puzzle/polyomino.js";
import { Rng } from "../site/js/puzzle/rng.js";

const root = new URL("..", import.meta.url), names = ["P1", "P2", "P3"], message = process.argv[2];
if (!message || message.length !== 6) throw new Error("give the 6 visible characters");
const js = readFileSync(new URL("site/js/settings.js", root), "utf8");
const pieces = names.map((n) => {
  const m = new RegExp(`${n}: \\{ label: "([^"]*)", shape: "([^"]*)", edges: "([^"]*)" \\}`).exec(js);
  return parsePiece(n, m[2].replaceAll("\\n", "\n"), m[1], m[3]);
});
const good = [];
for (let seed = 1; seed <= 3000; seed++) {
  const r = generateDay({ dayId: "essai", pieces, fresh: pieces, message, labels: [], used: {}, rng: new Rng(seed), style: "rectangle",
    minCounts: { "♥": 5, 2: 4, 0: 3, 7: 3 }, minDims: [3, 6], level: "easier", cols: 6, attempts: 30, pool: 1 });
  if (r.reason) continue;
  // a good first lesson: the icon label, two edges glued together, and one easy rule
  const types = r.rules.map((c) => c.type);
  if (r.rules.length !== 2 || !types.includes("sides_meet")) continue;
  if (!types.some((t) => ["side_border", "row_pieces", "col_pieces"].includes(t))) continue;
  const h = r.solution.holes, rows = new Set(h.map((k) => k >> 4)).size;
  const digitsTogether = h.slice(1, 5).every((k, i, a) => !i || k === a[i - 1] + 1);
  good.push([rows + (digitsTogether ? -1 : 0), Math.abs(r.solutionsBefore - 12), seed, r]);
}
good.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
if (!good.length) throw new Error("no good trial puzzle found");
for (const [a, b, seed, r] of good.slice(0, 6)) console.log(seed, a, b, dayToJson(r).rules_fr, r.solution.holes.map((k) => `${String.fromCharCode(65 + k % 16)}${(k >> 4) + 1}`).join(" "), JSON.stringify(r.grid.toText()));
const day = { ...dayToJson(good[0][3]), pieces: names };
if (process.argv[4]) {                 // other characters under the pieces, so the answer can't be guessed from the grid
  const hidden = Object.keys(day.chars).filter((n) => !day.solution.holes.includes(n)).sort((a, b) => a.slice(1) - b.slice(1) || a.localeCompare(b)), put = [...process.argv[4]];
  if (put.length !== hidden.length) throw new Error(`give ${hidden.length} hidden characters`);
  hidden.forEach((n, i) => { day.chars[n] = put[i]; });
}
mkdirSync(new URL("output/essai/", root), { recursive: true });
writeFileSync(new URL("output/essai/puzzle.json", root), JSON.stringify({ cell_mm: Number(process.argv[3] || 16), days: [day] }, null, 1));
console.log(good.length, "candidates; kept seed", good[0][2]);
