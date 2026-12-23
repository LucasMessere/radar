// Daily grid generation (port of generator/gridgen.py): grid shape, solution, message + decoys,
// uniqueness check, the day's rule, and clear errors when a rule blocks.
import { PREFERENCE, candidates, check, textFr } from "./constraints.js";
import { COLORS, Grid, SYMBOL_GLYPHS, cellName, colOf, rc, rowOf } from "./polyomino.js";
import { Problem } from "./solver.js";
import { radiusText } from "../radius.js";

export const MAX_COLS = 9, MAX_ROWS = 12;      // the most any board can take
let maxRows = MAX_ROWS;                        // what fits on the owner's board
export const setMaxRows = (n) => { maxRows = Math.min(MAX_ROWS, n || MAX_ROWS); };
const COUNT_CAP = 20000;
const RISE_TRIES = 6;   // extra tries for a day that comes out easier than the day before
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

function countSolutions(grid, pieces, message, chars, cons, allowFlip, formatRule, pattern) {
  const pr = new Problem(grid, pieces, message.length, allowFlip, cons, formatRule ? chars : null, formatRule ? pattern : null);
  return pr.solve({ cap: COUNT_CAP, nodeLimit: 3_000_000 });
}

// variety: a rule type already used on an earlier day counts as a little less nice
// icons and coloured sides take turns: the kind of mark used more often so far counts as less nice
const kindOf = (c) => (!c.symbol ? 0 : COLORS[c.symbol] ? 1 : -1);      // 1 = coloured side, -1 = icon
// "ease" of a day: easy = say where an icon is (row or column); mixed = the nice, trickier rules (glued sides...).
// On easy days an icon already placed by an earlier rule counts as less nice, so every icon gets its turn.
const EASY = { col_has: 0, row_has: 0, col_not: 2, row_not: 2, row_pieces: 1.5, col_pieces: 1.5, side_border: 1.5, adjacent: 1.5, same_row: 2, same_col: 2 };
const isPlace = (c) => c.type === "col_has" || c.type === "row_has";
const easyPref = (c, used) => (EASY[c.type] ?? 4) + (kindOf(c) === 1 ? 0.6 : 0) + (isPlace(c) ? 0.4 * (used?.placed?.[c.symbol] || 0) : used?.has(c.type) ? 1 : 0);
/** One more easy rule that is true for the solution: the icon (or else the side) told about the least so far. */
function helperRule(sol, names, rules, rng) {
  const placed = {}, said = new Set(rules.map((c) => JSON.stringify([c.type, c.symbol])));
  for (const c of rules) if (isPlace(c)) placed[c.symbol] = (placed[c.symbol] || 0) + 1;
  const pool = candidates(sol, names).filter((c) => isPlace(c) && !said.has(JSON.stringify([c.type, c.symbol])))
    .map((c) => [(placed[c.symbol] || 0) + (kindOf(c) === 1 ? 1.5 : 0), rng.random(), c]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return pool[0]?.[2] || null;
}
const prefOf = (c, used) => used?.easy ? easyPref(c, used) : PREFERENCE[c.type] + (used?.has(c.type) ? 1.5 : 0) + Math.max(0, kindOf(c) * (used?.lean || 0));

function uniqueRules(sols, target, names, rng, allowed = null, used = null) {
  const scored = [];
  for (const c of candidates(target, names)) {
    if (allowed && !allowed.has(c.type)) continue;
    if (sols.filter((s) => check(c, s)).length === 1) scored.push([prefOf(c, used), rng.random(), c]);
  }
  scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return scored.map((t) => t[2]);
}

/** Which rule makes the day impossible? Returns [explain(name), blamed rules] or null. */
function diagnoseBlock(area, pieces, H, allowFlip, prev, imposed, style, rng, minDims, shapes = 40, cols = null) {
  // imposed: the owner's rules for this day (array)
  const grids = [];
  for (let i = 0; i < shapes * 3 && grids.length < shapes; i++) {
    const g = makeShape(area, style, rng, ...minDims, cols);
    if (g && g.area === area) grids.push(g);
  }
  if (!grids.length) return [() => cols
    ? `No grid shape of ${area} squares fits ${cols} squares wide (at most ${maxRows} rows). Use fewer or smaller pieces, or a wider grid.`
    : `No grid shape of ${area} squares fits (at most ${maxRows} x ${MAX_COLS}). Use fewer or smaller pieces.`, []];
  const possible = (rules) => grids.some((g) => new Problem(g, pieces, H, allowFlip, rules).solve({ cap: 1, rng, nodeLimit: 60000 }).solutions.length);
  if (!possible([])) return [() => "Even without any rule, the pieces do not fit the grid shapes tried.", []];
  const rules = [...prev, ...imposed];
  const alone = rules.filter((c) => !possible([c]));
  if (alone.length) return [(name) => `This rule is impossible on its own with these pieces: ${alone.map((c) => `"${name(c)}"`).join("; ")}.`, alone];
  for (let k = 1; k < rules.length; k++) {
    if (!possible(rules.slice(0, k + 1))) {
      const bad = rules[k], earlier = rules.slice(0, k);
      for (const c of earlier) if (!possible([c, bad])) return [(name) => `The rule "${name(bad)}" clashes with the earlier rule "${name(c)}" (they cannot both be true). Change or remove one of them.`, [c, bad]];
      return [(name) => `The rule "${name(bad)}" cannot be true together with the earlier rules (${earlier.map(name).join("; ")}). Change or remove it.`, rules.slice(0, k + 1)];
    }
  }
  return null;
}

/** One day: try up to `attempts` grids, keep up to `pool` valid ones, return the best.
 *  imposed: the owner's rules for this day (one rule object or an array). allowed: Set of rule
 *  types the generator may pick by itself (null = any). */
export function generateDay(o) {
  const { dayId, pieces, message, pattern, prev, rng, style = "mixed", allowFlip = false,
          formatRule = true, attempts = 1500, pool = 6, minDifficulty = 0, minCounts, minDims = [3, 3],
          auto = false, labels = {}, allowed = null, blocked = 0, level = "normal", cols = null, easy = false, extra = 0, log = () => {} } = o;
  const used = new Set(prev.map((c) => c.type));
  used.lean = prev.reduce((a, c) => a + kindOf(c), 0);
  used.easy = easy; used.placed = {};
  for (const c of prev) if (isPlace(c)) used.placed[c.symbol] = (used.placed[c.symbol] || 0) + 1;
  const imposed = o.imposed == null ? [] : [].concat(o.imposed);
  const H = message.length;
  // blocked squares: no piece may cover them, so they stay visible (they carry no character)
  const area = pieces.reduce((a, p) => a + p.area, 0) + H + blocked;
  const wanted = easy ? 3 : level === "harder" ? pool + 4 : pool;      // easy days: many rules, so valid grids are rarer
  const names = pieces.map((p) => p.name);
  const base = [...prev, ...imposed];
  const name = (c) => textFr(c, labels);
  let lastReason = "no grid shape found", notEnough = null;
  const found = [];
  for (let attempt = 0; attempt < attempts && found.length < wanted; attempt++) {
    const full = makeShape(area, style, rng, ...minDims, cols);
    if (!full || full.area !== area) continue;
    const blockedCells = blocked ? rng.shuffle([...full.cells]).slice(0, blocked).sort((a, b) => a - b) : [];
    const grid = blocked ? new Grid(full.cells.filter((k) => !blockedCells.includes(k))) : full;
    const draw = new Problem(grid, pieces, H, allowFlip, base).solve({ cap: 1, rng, nodeLimit: 6000 });
    if (!draw.solutions.length) { lastReason = "no placement satisfies the earlier rules on the shapes tried"; continue; }
    const target = draw.solutions[0];
    const chars = assignChars(grid, target.holes, message, rng, minCounts);
    const before = countSolutions(grid, pieces, message, chars, base, allowFlip, formatRule, pattern);
    if (before.aborted || before.truncated) { lastReason = "too many solutions (grid too loose)"; continue; }
    const sols = before.solutions;
    let rule, alts, extras = [];
    if (imposed.length) {
      rule = imposed[0]; extras = imposed.slice(1); alts = [];
      if (sols.length > 1) {
        const fixes = uniqueRules(sols, target, names, rng, allowed, used);
        lastReason = `your rules leave ${sols.length} solutions`;
        if (!fixes.length) continue;
        if (!auto) { if (!notEnough || sols.length < notEnough[0]) notEnough = [sols.length, fixes]; continue; }
        alts = fixes.slice(1); extras = [...extras, fixes[0]];
      }
    } else {
      if (sols.length < 2) { lastReason = "already unique without a new rule"; continue; }
      const scored = uniqueRules(sols, target, names, rng, allowed, used);
      if (!scored.length) { lastReason = `${sols.length} solutions and no single new rule makes it unique`; continue; }
      rule = scored[0]; alts = scored.slice(1);
    }
    for (let i = 0; i < extra; i++) {
      const more = helperRule(target, names, [...prev, rule, ...extras], rng);
      if (more) extras = [...extras, more];
    }
    const rules = [...prev, rule, ...extras];
    const fin = countSolutions(grid, pieces, message, chars, rules, allowFlip, formatRule, pattern);
    if (fin.count !== 1) throw new Error("internal error: the rule did not make the grid unique");
    for (const k of blockedCells) chars.set(k, "■");
    found.push({ dayId, grid: full, blocked: blockedCells, chars, solution: fin.solutions[0], message, constraint: rule, extraRules: extras,
                 allConstraints: rules, difficulty: fin.nodes, solutionsBefore: sols.length, alternatives: alts });
  }
  if (!found.length) {
    if (notEnough) {
      const [count, fixes] = notEnough;
      throw new RuleError(`${dayId}: your rules (${imposed.map(name).join("; ")}) are not enough: at best it still leaves ${count} solutions. ` +
        `Together with yours, any of these would make it unique: ${fixes.slice(0, 6).map(name).join("; ")}. ` +
        "Tick \"add a rule automatically\" to keep yours and add the best one, or remove your rule.");
    }
    if (lastReason.startsWith("no placement")) {
      const b = diagnoseBlock(area, pieces, H, allowFlip, prev, imposed, style, rng, minDims, 40, cols);
      if (b) {
        const [explain, blamed] = b;
        const E = blamed.some((c) => imposed.includes(c)) ? RuleError : Error;
        throw new E(`${dayId}: 0 solutions. ${explain(name)}`);
      }
    }
    throw new Error(`${dayId}: could not make a unique grid (${lastReason}).`);
  }
  // nicest rule type first; then by the level asked: easier = easiest grid found,
  // normal = middle one (at least yesterday's difficulty when possible), harder = hardest
  const pref = (d) => prefOf(d.constraint, used);
  const top = found.filter((d) => pref(d) === Math.min(...found.map(pref)));
  top.sort((a, b) => a.difficulty - b.difficulty);
  let best;
  if (level === "easier") best = top[0];
  else if (level === "harder") best = top.at(-1);
  else {
    // harder than yesterday comes first, even if it needs a less nice rule type
    const rising = top.filter((d) => d.difficulty > minDifficulty);
    const risingAny = found.filter((d) => d.difficulty > minDifficulty).sort((a, b) => a.difficulty - b.difficulty);
    const pick = rising.length ? rising : risingAny.length ? risingAny : top;
    best = pick[Math.floor((pick.length - 1) / 2)];
  }
  log(`${dayId}: ${found.length} valid grid(s), kept ${best.grid.rows}x${best.grid.cols}, ${best.solutionsBefore} solutions before the rule, difficulty ${best.difficulty}`);
  return best;
}

/** Every day in order (rules accumulate). If a day gets stuck, restart the chain.
 *  days: [{id, pieces:[Piece], message, pattern, constraint?}] */
export function generateAll(days, rng, { style = "mixed", allowFlip = false, formatRule = true, restarts = 12,
                                         auto = false, labels = {}, minCounts, allowed = null, cols = null, log = () => {} } = {}) {
  let last = null;
  for (let attempt = 0; attempt < restarts; attempt++) {
    if (attempt) log(`restarting the whole chain (try ${attempt + 1}/${restarts}): ${last.message}`);
    const out = [];
    let prev = [], md = 0, dims = [3, 3];
    try {
      for (const d of days) {
        const level = d.level || "normal";
        const one = (lv = level) => generateDay({ dayId: d.id, pieces: d.pieces, message: d.message, pattern: d.pattern, prev, rng,
          style: d.style || style, allowFlip, imposed: d.constraints || d.constraint || null, formatRule, minDifficulty: md,
          minDims: dims, auto, labels, minCounts, allowed, blocked: d.blocked || 0, level: lv, cols, easy: !!d.easy, extra: d.extra || 0, log });
        // difficulty must rise day after day: a day easier than yesterday is made again (a few tries),
        // keeping the first one that is harder, else the hardest found (the owner sees a warning)
        let r = one();
        for (let t = 0; t < (d.easy ? 2 : RISE_TRIES) && level !== "easier" && out.length && r.difficulty <= md; t++) {
          log(`${d.id}: difficulty ${r.difficulty} is not above yesterday's ${md}, trying again`);
          const again = one("harder");
          if (again.difficulty > r.difficulty) r = again;
        }
        out.push(r);
        prev = r.allConstraints; md = r.difficulty; dims = [r.grid.rows, r.grid.cols];
      }
      return out;
    } catch (e) {
      if (e instanceof RuleError) throw e;
      last = e;
    }
  }
  throw new Error(`gave up after ${restarts} restarts: ${last.message}`);
}

/** JSON for one generated day (same shape as the Python grids.json). */
export function dayToJson(r, labels) {
  return {
    id: r.dayId, grid: r.grid.toText(), rows: r.grid.rows, cols: r.grid.cols, blocked: (r.blocked || []).map(cellName),
    chars: Object.fromEntries([...r.chars].map(([k, ch]) => [cellName(k), ch])),
    message: r.message, solution: r.solution.toDict(), constraint: r.constraint, constraints: r.allConstraints,
    extra_rules: r.extraRules, difficulty: r.difficulty, solutions_before: r.solutionsBefore,
    alternatives: r.alternatives.slice(0, 10),
    rule_fr: [r.constraint, ...r.extraRules].map((c) => textFr(c, labels)).join(" + "),
    rules_fr: r.allConstraints.map((c) => textFr(c, labels)),
    alternatives_fr: r.alternatives.slice(0, 10).map((c) => textFr(c, labels)),
  };
}
