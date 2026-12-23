// Daily grid generation: grid shape, solution, message + decoys, icon labels and rules of the day.
// (The Python generator/gridgen.py is an older version, with one lasting rule a day.)
import { candidates, check, textFr } from "./constraints.js";
import { COLORS, Grid, cellName, colLetter, colOf, rc, rowOf } from "./polyomino.js";
import { Problem } from "./solver.js";
import { radiusText } from "../radius.js";

export const MAX_COLS = 9, MAX_ROWS = 12;      // the most any board can take
let maxRows = MAX_ROWS;                        // what fits on the owner's board
export const setMaxRows = (n) => { maxRows = Math.min(MAX_ROWS, n || MAX_ROWS); };
// J, minus, countdown, pin, the distance in 5 squares, km (one square): 10 visible squares
export const DEFAULT_FORMAT = "J-{n}@{r}k";
// decoys: at least this many of each special square in the whole grid (the message holds one)
export const MIN_COUNTS = { J: 3, "-": 3, "@": 3, ".": 3, k: 3 };
const DIGITS = new Set("0123456789");

export class RuleError extends Error {}         // the owner's rule is the problem: retrying won't help

/** Fill the template: {n} = countdown, {r} = radius in 5 squares ("1.304", "24.65", "309.4").
 *  Returns [message, pattern]. (`digits` is ignored: kept so older callers still work.) */
export function formatMessage(n, radiusKm, digits = 4, fmt = DEFAULT_FORMAT) {
  if (!fmt.includes("{r}")) throw new Error("the message format must contain {r} (the radius)");
  const whole = radiusText(radiusKm);
  let msg = "";
  const pattern = [];
  for (const part of fmt.split(/(\{n\}|\{r\})/)) {
    if (!part) continue;
    const text = part === "{n}" ? String(n) : part === "{r}" ? whole : part;
    if (text.includes(" ")) throw new Error("the message format cannot contain spaces (every character is one square)");
    msg += text;
    for (const ch of text) pattern.push(part === "{r}" && DIGITS.has(ch) ? DIGITS : new Set([ch]));
  }
  return [msg, pattern];
}
export { messageText as displayMessage } from "./glyphs.js";

// ---------- grid shapes ----------

function connected(cells) {
  if (!cells.size) return false;
  const start = cells.values().next().value, seen = new Set([start]), todo = [start];
  while (todo.length) {
    const k = todo.pop();
    for (const d of [16, -16, 1, -1]) {
      const m = k + d;
      if (cells.has(m) && !seen.has(m)) { seen.add(m); todo.push(m); }
    }
  }
  return seen.size === cells.size;
}
function normalise(cells) {
  const r0 = Math.min(...[...cells].map(rowOf)), c0 = Math.min(...[...cells].map(colOf));
  return new Grid([...cells].map((k) => rc(rowOf(k) - r0, colOf(k) - c0)));
}
function removeCells(cells, k, rng, edgeOnly) {
  cells = new Set(cells);
  for (let i = 0; i < k; i++) {
    const g = new Grid([...cells]);
    const pool = rng.shuffle([...cells].filter((x) => !edgeOnly || g.isEdge(x)));
    let done = false;
    for (const x of pool) {
      const trial = new Set(cells); trial.delete(x);
      if (connected(trial)) { cells = trial; done = true; break; }
    }
    if (!done) return null;
  }
  return cells;
}
const box = (h, w) => { const s = new Set(); for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) s.add(rc(r, c)); return s; };

/** Random grid shape of exactly `area` cells, at least minRows x minCols (grids only grow).
 *  cols: a fixed width (the grid slides into a holder of that width; only the rows may grow). */
export function makeShape(area, style, rng, minRows = 3, minCols = 3, cols = null) {
  const g = makeShape0(area, style, rng, minRows, minCols, cols);
  return g && g.rows >= minRows && g.cols >= minCols && (!cols || g.cols === cols) ? g : null;
}
function makeShape0(area, style, rng, minRows, minCols, cols) {
  if (style === "mixed") style = rng.choice(["rectangle", "holes", "holes", "irregular", "irregular"]);
  const dims = [];
  if (cols) for (let h = minRows; h <= maxRows; h++) dims.push([h, cols]);
  else for (let h = minRows; h <= maxRows; h++) for (let w = minCols; w <= MAX_COLS; w++) if (Math.max(h, w) <= 2 * Math.min(h, w)) dims.push([h, w]);
  const slack = cols ? Math.max(4, cols - 1) : 4;  // a fixed width may need up to a row's worth of gaps
  if (style === "rectangle") {
    const opts = dims.filter(([h, w]) => h * w === area);
    if (!opts.length) style = "holes";
    else return Grid.rectangle(...rng.choice(opts));
  }
  if (style === "holes") {
    const opts = dims.filter(([h, w]) => area < h * w && h * w <= area + slack);
    if (!opts.length) return null;
    const [h, w] = rng.choice(opts);
    const cells = removeCells(box(h, w), h * w - area, rng, false);
    return cells ? normalise(cells) : null;
  }
  if (style === "irregular") {
    const opts = dims.filter(([h, w]) => area + 3 <= h * w && h * w <= Math.floor(area * 1.45) + 1);
    if (!opts.length) return null;
    const [h, w] = rng.choice(opts);
    const cells = removeCells(box(h, w), h * w - area, rng, true);
    return cells ? normalise(cells) : null;
  }
  throw new Error(`unknown grid style ${style}`);
}

// ---------- decoys ----------

/** Message in the visible cells (reading order), decoys everywhere else. Returns Map cell -> char. */
export function assignChars(grid, holes, message, rng, minCounts = MIN_COUNTS) {
  const chars = new Map(holes.map((k, i) => [k, message[i]]));
  const covered = grid.cells.filter((k) => !chars.has(k));
  let pool = [];
  for (const [ch, need] of Object.entries(minCounts)) {
    const have = [...message].filter((x) => x === ch).length;
    for (let i = Math.max(0, need - have) + rng.int(0, 1); i > 0; i--) pool.push(ch);
  }
  while (pool.length < covered.length) pool.push(rng.choice("0123456789"));
  pool = rng.shuffle(pool.slice(0, covered.length));
  covered.forEach((k, i) => chars.set(k, pool[i]));
  return chars;
}

// ---------- the puzzle of a day ----------
// Two kinds of clues:
//  - labels: the icon of each new piece replaces the name of one column or one row ("♥" instead of "B").
//    They stay on the board all week. An icon gets one label only, never both its row and its column.
//  - rules of the day: 1 to 3 rules of different kinds, for that day only.
// Labels + rules of the day leave exactly ONE way to place the pieces, whatever the visible squares read.

const CAP = 600;                       // more arrangements than this before the rules of the day: too hard, draw again
const MAX_RULES = 3;
const AIM = { easier: 15, normal: 45, harder: 150 };   // arrangements the rules of the day should rule out
const FAMILY = { sides_meet: "glue", sides_apart: "glue", side_border: "side", side_not_border: "side", side_visible: "side", side_not_visible: "side",
  adjacent: "icons", not_adjacent: "icons", row_pieces: "count", col_pieces: "count" };
const WEIGHT = { glue: 1, side: 1.5, icons: 1.6, count: 2.6 };

const labelOf = (c) => (c.type === "col_has" ? c.col : String(c.row));
const wait = (used, f) => WEIGHT[f] + 0.7 * (used[f] || 0);

/** One icon label for each new piece that has an icon, on a row or column still free (null when impossible). */
function newLabels(fresh, target, labels, rng) {
  const taken = new Set(labels.map(labelOf)), known = new Set(labels.map((c) => c.symbol)), out = [];
  for (const p of rng.shuffle([...fresh])) {
    const s = p.shape.symbols.map((x) => x[2]).find((x) => !COLORS[x]);
    if (!s || known.has(s)) continue;
    const k = target.symCells[s][0];
    const free = rng.shuffle([{ type: "col_has", symbol: s, col: colLetter(colOf(k)) }, { type: "row_has", symbol: s, row: rowOf(k) + 1 }])
      .filter((c) => !taken.has(labelOf(c)));
    if (!free.length) return null;
    out.push(free[0]); taken.add(labelOf(free[0])); known.add(s);
  }
  return out;
}

/** Rules of the day, mixed kinds, until one arrangement is left (null when three are not enough). */
function rulesOfDay(sols, target, imposed, used, rng) {
  const rules = [...imposed], pool = candidates(target, []).filter((c) => FAMILY[c.type]);
  while (sols.length > 1 || !rules.length) {
    if (rules.length >= MAX_RULES + imposed.length) return null;
    const scored = pool.map((c) => {
      const f = FAMILY[c.type], twice = rules.some((r) => FAMILY[r.type] === f) ? (f === "glue" ? 0.8 : 3) : 0;
      const left = sols.filter((s) => check(c, s)).length;
      return [left === sols.length ? Infinity : (left / sols.length + 0.25) * (wait(used, f) + twice) * (0.8 + 0.4 * rng.random()), c];
    }).sort((a, b) => a[0] - b[0]);
    if (!scored.length || scored[0][0] === Infinity) return null;
    rules.push(scored[0][1]);
    sols = sols.filter((s) => check(scored[0][1], s));
  }
  return rules;
}

/** One day: draw grids until `pool` good ones are found (or `attempts` draws), keep the one closest to the difficulty asked. */
export function generateDay(o) {
  const { dayId, pieces, fresh, message, labels, used, rng, style = "mixed", imposed = [], minCounts, minDims = [3, 3], blocked = 0,
          level = "normal", cols = null, attempts = 1500, pool = 5 } = o;
  const H = message.length, area = pieces.reduce((a, p) => a + p.area, 0) + H + blocked, found = [];
  let reason = `no grid shape of ${area} squares fits (at most ${maxRows} rows)`;
  // compact grids: a tall one now would leave no room for the pieces of the next days (grids never get shorter)
  const tallest = cols ? Math.max(minDims[0], Math.ceil(area / cols) + 1) : Infinity;
  for (let n = 0; n < attempts && found.length < pool; n++) {
    const full = makeShape(area, style, rng, ...minDims, cols);
    if (!full || full.area !== area || full.rows > tallest) continue;
    // blocked squares: no piece may cover them, so they stay visible (they carry no character)
    const blockedCells = blocked ? rng.shuffle([...full.cells]).slice(0, blocked).sort((a, b) => a - b) : [];
    const grid = blocked ? new Grid(full.cells.filter((k) => !blockedCells.includes(k))) : full;
    const target = new Problem(grid, pieces, H, false, [...labels, ...imposed]).place({ cap: 1, rng, nodeLimit: 3000 }).solutions[0];
    if (!target) { reason = imposed.length ? "your rules and the icon labels do not fit together" : "the icon labels do not fit the grids tried"; continue; }
    const more = newLabels(fresh, target, labels, rng);
    if (!more) { reason = "no free row or column for the new icon"; continue; }
    const all = [...labels, ...more, ...imposed];
    const open = new Problem(grid, pieces, H, false, all).place({ cap: CAP, nodeLimit: 300_000 });
    if (open.aborted || open.truncated) { reason = "too many arrangements"; continue; }
    const rules = rulesOfDay(open.solutions, target, imposed, used, rng);
    if (!rules) { reason = "three rules are not enough"; continue; }
    const inForce = [...labels, ...more, ...rules];
    const fin = new Problem(grid, pieces, H, false, inForce).place({ cap: 2 });
    if (fin.count !== 1) throw new Error("internal error: the rules did not leave exactly one arrangement");
    const chars = assignChars(grid, target.holes, message, rng, minCounts);
    for (const k of blockedCells) chars.set(k, "■");
    found.push({ dayId, grid: full, blocked: blockedCells, chars, solution: fin.solutions[0], message, rules, newLabels: more, labels: [...labels, ...more],
                 allConstraints: inForce, solutionsBefore: open.count });
  }
  if (!found.length) return { reason };
  const off = (d) => Math.abs(Math.log(d.solutionsBefore / AIM[level]));
  return found.sort((a, b) => off(a) - off(b))[0];
}

/** Every day in order. If a day gets stuck (the labels of the first days leave it no room), start the week again.
 *  days: [{id, pieces:[Piece], message, constraints?, blocked?, level?}] */
export function generateAll(days, rng, { style = "mixed", restarts = 40, cols = null, minCounts, log = () => {} } = {}) {
  const stuck = {};
  for (let t = 0; t < restarts; t++) {
    const out = [], used = {};
    let labels = [], dims = [3, 3];
    for (const [k, d] of days.entries()) {
      const before = k ? new Set(days[k - 1].pieces.map((p) => p.name)) : new Set();
      const r = generateDay({ dayId: d.id, pieces: d.pieces, fresh: d.pieces.filter((p) => !before.has(p.name)), message: d.message, labels, used, rng,
        style: d.style || style, imposed: d.constraints || [], minCounts, minDims: dims, blocked: d.blocked || 0, level: d.level || "normal", cols,
        attempts: k < 5 ? 400 : 900 });
      if (r.reason) {
        stuck[d.id] = (stuck[d.id] || 0) + 1;
        log(`${d.id}: ${r.reason}, starting the week again (${t + 1})`);
        // the owner's own rules on an early day fail again and again: say so instead of trying for minutes
        if (d.constraints?.length && stuck[d.id] >= 8) throw new RuleError(`${d.id}: ${r.reason}. Change or remove one of your rules for that day.`);
        break;
      }
      log(`${d.id}: ${r.grid.rows} rows, ${r.solutionsBefore} arrangements before the rules of the day, 1 after`);
      out.push(r); labels = r.labels; dims = [r.grid.rows, 3];
      for (const c of r.rules) used[FAMILY[c.type]] = (used[FAMILY[c.type]] || 0) + 1;
    }
    if (out.length === days.length) return out;
  }
  throw new Error("no complete week found. Press “Other puzzles” to try again.");
}

/** JSON for one generated day. */
export function dayToJson(r, names) {
  const text = (l) => l.map((c) => textFr(c, names)), map = (l) => Object.fromEntries(l.map((c) => [labelOf(c), c.symbol]));
  return {
    id: r.dayId, grid: r.grid.toText(), rows: r.grid.rows, cols: r.grid.cols, blocked: r.blocked.map(cellName),
    chars: Object.fromEntries([...r.chars].map(([k, ch]) => [cellName(k), ch])),
    message: r.message, solution: r.solution.toDict(), constraints: r.allConstraints,
    labels: map(r.labels), new_labels: map(r.newLabels), difficulty: r.solutionsBefore, solutions_before: r.solutionsBefore,
    rule_fr: text(r.rules).join(" + "), rules_fr: text(r.rules), labels_fr: text(r.labels),
  };
}
