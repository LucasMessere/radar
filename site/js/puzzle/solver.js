// Exact-cover solver with visible cells (port of generator/solver.py).
// Cells are decided in reading order: the first free cell is either visible or the first cell of
// a piece placement, so every solution is visited exactly once (exact count). Identical pieces
// form one "kind" with a count. Format rule: pattern[k] = characters allowed for the k-th
// visible cell; chars = printed character of each cell.
import { Solution, check, checkAll } from "./constraints.js";
import { parseCellName, placementsFor } from "./polyomino.js";

const STATIC = new Set(["cell_visible", "cell_is", "col_not", "row_not"]);

function staticViolation(c, pl) {
  switch (c.type) {
    case "cell_visible": return pl.cells.includes(parseCellName(c.cell));
    case "cell_is": {
      const k = parseCellName(c.cell);
      if (!pl.cells.includes(k)) return false;
      return !pl.symbols.some((x) => x[0] === k && x[1] === c.symbol);
    }
    case "col_not": {
      const col = c.col.toUpperCase().charCodeAt(0) - 65;
      return pl.symbols.some(([k, s]) => k % 16 === col && s === c.symbol);
    }
    case "row_not": return pl.symbols.some(([k, s]) => Math.floor(k / 16) === c.row - 1 && s === c.symbol);
    default: return false;
  }
}

export class Problem {
  /** chars: Map cell -> char (or null); pattern: array of Sets (or null). */
  constructor(grid, pieces, nHoles, allowFlip = false, constraints = [], chars = null, pattern = null) {
    this.grid = grid; this.pieces = pieces; this.nHoles = nHoles;
    this.constraints = [...constraints]; this.chars = chars; this.pattern = pattern;
    this.order = grid.cells;
    this.index = new Map(this.order.map((k, i) => [k, i]));
    const area = pieces.reduce((a, p) => a + p.area, 0) + nHoles;
    if (area !== grid.area) throw new Error(`grid area ${grid.area} != pieces ${area - nHoles} + visible ${nHoles}`);

    const sigs = [], kindShapes = [];
    this.kindNames = []; this.kindCount = [];
    for (const p of pieces) {
      const sig = p.signature(allowFlip);
      const k = sigs.indexOf(sig);
      if (k >= 0) { this.kindNames[k].push(p.name); this.kindCount[k]++; }
      else { sigs.push(sig); this.kindNames.push([p.name]); this.kindCount.push(1); kindShapes.push(p.orientations(allowFlip)); }
    }
    // early checks: a rule is checked as soon as every piece kind it mentions is placed
    const kindSyms = kindShapes.map((shapes) => new Set(shapes[0].symbols.map((s) => s[2])));
    this.early = kindShapes.map(() => []);
    for (const c of this.constraints) {
      if (STATIC.has(c.type)) continue;
      let need;
      if (c.type.startsWith("piece_") || c.type.startsWith("pieces_")) {
        need = this.kindNames.map((n, k) => (n.includes(c.piece) || n.includes(c.piece2) ? k : -1)).filter((k) => k >= 0);
      } else if (c.type === "row_pieces" || c.type === "col_pieces" || c.type.endsWith("_visible")) continue;  // checked on the full solution
      else {
        const syms = [c.symbol, c.symbol2].filter(Boolean);
        need = kindSyms.map((ks, k) => (syms.some((s) => ks.has(s)) ? k : -1)).filter((k) => k >= 0);
      }
      for (const k of need) this.early[k].push([c, need]);
    }
    const stat = this.constraints.filter((c) => STATIC.has(c.type));
    // a mark that exists only once must itself be in the row / column asked: the other places can be skipped at once
    const total = {};
    for (const p of pieces) for (const [, , s] of p.shape.symbols) total[s] = (total[s] || 0) + 1;
    const only = this.constraints.filter((c) => (c.type === "col_has" || c.type === "row_has") && total[c.symbol] === 1);
    const misplaced = (c, pl) => pl.symbols.some(([k, s]) => s === c.symbol &&
      (c.type === "col_has" ? k % 16 !== c.col.toUpperCase().charCodeAt(0) - 65 : Math.floor(k / 16) !== c.row - 1));
    this.forbidden = new Set(stat.filter((c) => c.type === "cell_is").map((c) => parseCellName(c.cell)));
    this.at = this.order.map(() => []);
    kindShapes.forEach((shapes, k) => {
      for (const pl of placementsFor(grid, k, shapes)) {
        if (stat.some((c) => staticViolation(c, pl)) || only.some((c) => misplaced(c, pl))) continue;
        pl.idx = pl.cells.map((cell) => this.index.get(cell));
        this.at[Math.min(...pl.idx)].push(pl);
      }
    });
  }

  /** Every arrangement, piece by piece: always the piece with the fewest places left. What stays uncovered is visible.
   *  Same result as solve(), much faster with many visible squares. rng = random order (to draw one arrangement). */
  place({ cap = 2, nodeLimit = 0, rng = null } = {}) {
    const { order, early, grid, kindNames, constraints } = this, STOP = {};
    const res = { solutions: [], count: 0, truncated: false, nodes: 0, aborted: false };
    const remaining = [...this.kindCount], chosen = [], start = kindNames.map(() => []);
    for (const list of this.at) for (const pl of list) {
      pl.lo = pl.mid = pl.hi = 0;                              // the squares it covers, 30 per number
      for (const j of pl.idx) if (j < 30) pl.lo |= 1 << j; else if (j < 60) pl.mid |= 1 << (j - 30); else pl.hi |= 1 << (j - 60);
      start[pl.kind].push(pl);
    }
    if (order.length > 90) throw new Error("grid too large for this solver");
    if (rng) for (const list of start) rng.shuffle(list);
    const fits = (pl) => early[pl.kind].every(([c, need]) => need.some((k) => remaining[k]) || check(c, new Solution(grid, chosen, [], kindNames)));
    const rec = (free) => {
      if (nodeLimit && ++res.nodes > nodeLimit) { res.aborted = true; throw STOP; }
      let k = -1;
      for (let i = 0; i < free.length; i++) if (remaining[i]) {
        if (free[i].length < remaining[i]) return;
        if (k < 0 || free[i].length < free[k].length) k = i;
      }
      if (k < 0) {
        const covered = new Set(chosen.flatMap((pl) => pl.idx));
        const sol = new Solution(grid, [...chosen], order.filter((_, i) => !covered.has(i)), kindNames);
        if (!checkAll(constraints, sol)) return;
        res.count++; res.solutions.push(sol);
        if (res.count >= cap) { res.truncated = true; throw STOP; }
        return;
      }
      const list = free[k];
      for (let n = 0; n < list.length; n++) {
        const pl = list[n];
        remaining[k]--; chosen.push(pl);
        if (remaining[k] || fits(pl)) {
          const open = (q) => !(q.lo & pl.lo) && !(q.mid & pl.mid) && !(q.hi & pl.hi);
          // two identical pieces: the second one only takes later places, so each arrangement counts once
          rec(free.map((l, i) => (!remaining[i] ? [] : (i === k ? l.slice(n + 1) : l).filter(open))));
        }
        chosen.pop(); remaining[k]++;
      }
    };
    try { rec(start); } catch (e) { if (e !== STOP) throw e; }
    return res;
  }

  /** Enumerate solutions (stop after cap). rng = random order (to draw a random solution). */
  solve({ cap = 2, nodeLimit = 0, rng = null } = {}) {
    const res = { solutions: [], count: 0, truncated: false, nodes: 0, aborted: false };
    const n = this.order.length, H = this.nHoles;
    const covered = new Uint8Array(n);
    const remaining = [...this.kindCount];
    const chosen = [], holes = [];
    const { order, chars, pattern, at, forbidden, early, grid, kindNames, constraints } = this;
    const STOP = {};

    const earlyOk = (kind) => {
      let sol = null;
      for (const [c, need] of early[kind]) {
        if (need.some((k) => remaining[k])) continue;
        sol ||= new Solution(grid, chosen, [], kindNames);
        if (!check(c, sol)) return false;
      }
      return true;
    };
    const leaf = () => {
      const sol = new Solution(grid, [...chosen], holes.map((i) => order[i]), kindNames);
      if (!checkAll(constraints, sol)) return;
      res.count++; res.solutions.push(sol);
      if (res.count >= cap) { res.truncated = true; throw STOP; }
    };
    const rec = (from) => {
      res.nodes++;
      if (nodeLimit && res.nodes > nodeLimit) { res.aborted = true; throw STOP; }
      let i = from;
      while (i < n && covered[i]) i++;
      if (i === n) { leaf(); return; }
      const options = [];
      if (holes.length < H && !forbidden.has(order[i]) && (!pattern || pattern[holes.length].has(chars.get(order[i])))) options.push(null);
      for (const pl of at[i]) if (remaining[pl.kind] && pl.idx.every((j) => !covered[j])) options.push(pl);
      if (rng) rng.shuffle(options);
      for (const opt of options) {
        if (opt === null) {
          holes.push(i); covered[i] = 1;
          rec(i + 1);
          covered[i] = 0; holes.pop();
        } else {
          remaining[opt.kind]--; chosen.push(opt);
          if (!remaining[opt.kind] && early[opt.kind].length && !earlyOk(opt.kind)) {
            chosen.pop(); remaining[opt.kind]++;
            continue;
          }
          for (const j of opt.idx) covered[j] = 1;
          rec(i + 1);
          for (const j of opt.idx) covered[j] = 0;
          chosen.pop(); remaining[opt.kind]++;
        }
      }
    };
    try { rec(0); } catch (e) { if (e !== STOP) throw e; }
    return res;
  }
}
