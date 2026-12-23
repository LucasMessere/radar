// Puzzle rules drawn on the photo cards (port of generator/constraints.py).
// A rule is a plain object, e.g. {type: "col_has", symbol: "triangle", col: "B"}.
import { COLOR_FR, DIRS, SYMBOL_FR, SYMBOL_GLYPHS, cellName, colLetter, colOf, parseCellName, rowOf } from "./polyomino.js";

export class Solution {
  constructor(grid, placements, holes, kindNames) {
    this.grid = grid;
    this.placements = placements;
    this.holes = [...holes];              // visible cells, reading order
    this.holeSet = new Set(holes);
    this.kindNames = kindNames;
    this.symCells = {};
    this.sides = {};                      // colour -> [[cell, direction]...]
    for (const p of placements) {
      for (const [k, s] of p.symbols) (this.symCells[s] ||= []).push(k);
      for (const [k, d, s] of p.edges || []) (this.sides[s] ||= []).push([k, d]);
    }
  }
  pieceCells(name) {
    const kinds = new Set(this.kindNames.map((n, i) => (n.includes(name) ? i : -1)).filter((i) => i >= 0));
    return this.placements.filter((p) => kinds.has(p.kind)).flatMap((p) => p.cells);
  }
  toDict() {
    return {
      holes: this.holes.map(cellName),
      pieces: this.placements.map((p) => ({
        piece: this.kindNames[p.kind][0], cells: p.cells.map(cellName),
        symbols: Object.fromEntries(p.symbols.filter(([, s]) => !COLOR_FR[s]).map(([k, s]) => [cellName(k), s])),
        edges: (p.edges || []).map(([k, d, s]) => [cellName(k), d, s]),
      })),
    };
  }
}

const colIdx = (c) => c.col.toUpperCase().charCodeAt(0) - 65;
const sc = (s, sym) => s.symCells[sym] || [];
function adjacent(a, b) {
  const bs = new Set(b);
  return a.some((k) => [16, -16, 1, -1].some((d) => {
    if ((d === 1 && colOf(k) === 15) || (d === -1 && colOf(k) === 0)) return false;
    return bs.has(k + d);
  }));
}
const rowsOf = (cells) => new Set(cells.map(rowOf));
const colsOf = (cells) => new Set(cells.map(colOf));
const meets = (a, b) => [...a].some((x) => b.has(x));

// ---- coloured sides ----
const step = (k, d) => {   // the square on the other side (null outside the paper)
  const r = rowOf(k) + DIRS[d][0], c = colOf(k) + DIRS[d][1];
  return r < 0 || c < 0 || c > 15 ? null : r * 16 + c;
};
const sidesOf = (s, color) => s.sides[color] || [];
/** Two coloured sides are glued when they lie on the same line, one on each side of it. */
function glued(s, a, b) {
  const other = new Set(sidesOf(s, b).map(([k, d]) => k * 4 + d));
  return sidesOf(s, a).some(([k, d]) => { const n = step(k, d); return n != null && other.has(n * 4 + (d + 2) % 4); });
}
const atBorder = (s, color) => sidesOf(s, color).some(([k, d]) => { const n = step(k, d); return n == null || !s.grid.has(n); });
const byHole = (s, color) => sidesOf(s, color).some(([k, d]) => { const n = step(k, d); return n != null && s.holeSet.has(n); });

export const CHECKS = {
  sides_meet: (c, s) => glued(s, c.symbol, c.symbol2),
  sides_apart: (c, s) => !glued(s, c.symbol, c.symbol2),
  side_border: (c, s) => atBorder(s, c.symbol),
  side_not_border: (c, s) => !atBorder(s, c.symbol),
  side_visible: (c, s) => byHole(s, c.symbol),
  side_not_visible: (c, s) => !byHole(s, c.symbol),
  col_has: (c, s) => sc(s, c.symbol).some((k) => colOf(k) === colIdx(c)),
  row_has: (c, s) => sc(s, c.symbol).some((k) => rowOf(k) === c.row - 1),
  col_not: (c, s) => !sc(s, c.symbol).some((k) => colOf(k) === colIdx(c)),
  row_not: (c, s) => !sc(s, c.symbol).some((k) => rowOf(k) === c.row - 1),
  cell_is: (c, s) => sc(s, c.symbol).includes(parseCellName(c.cell)),
  adjacent: (c, s) => adjacent(sc(s, c.symbol), sc(s, c.symbol2)),
  not_adjacent: (c, s) => !adjacent(sc(s, c.symbol), sc(s, c.symbol2)),
  same_row: (c, s) => meets(rowsOf(sc(s, c.symbol)), rowsOf(sc(s, c.symbol2))),
  same_col: (c, s) => meets(colsOf(sc(s, c.symbol)), colsOf(sc(s, c.symbol2))),
  piece_touches_edge: (c, s) => s.pieceCells(c.piece).some((k) => s.grid.isEdge(k)),
  piece_not_edge: (c, s) => !s.pieceCells(c.piece).some((k) => s.grid.isEdge(k)),
  cell_visible: (c, s) => s.holeSet.has(parseCellName(c.cell)),
  // how many different pieces cover at least one square of that row / column
  row_pieces: (c, s) => s.placements.filter((p) => p.cells.some((k) => rowOf(k) === c.row - 1)).length === c.n,
  col_pieces: (c, s) => s.placements.filter((p) => p.cells.some((k) => colOf(k) === colIdx(c))).length === c.n,
  pieces_touch: (c, s) => adjacent(s.pieceCells(c.piece), s.pieceCells(c.piece2)),
  pieces_apart: (c, s) => !adjacent(s.pieceCells(c.piece), s.pieceCells(c.piece2)),
};

export function check(c, sol) {
  const fn = CHECKS[c.type];
  if (!fn) throw new Error(`unknown rule type ${c.type}`);
  return fn(c, sol);
}
export const checkAll = (cs, sol) => cs.every((c) => check(c, sol));

// Preference when several rules work: symbol rules first, "cell stays visible" last (gives a lot away).
// Coloured sides come before everything.
export const PREFERENCE = { sides_meet: -1, sides_apart: -1, side_visible: -0.5, side_border: -0.5, side_not_border: 0, side_not_visible: 0, col_has: 0, row_has: 0, row_pieces: 0, col_pieces: 0, same_row: 1, same_col: 1, adjacent: -0.75,
  pieces_touch: 1, col_not: 2, row_not: 2, not_adjacent: 0.5, pieces_apart: 2, cell_is: 3, piece_not_edge: 3,
  piece_touches_edge: 3, cell_visible: 5 };

/** Every rule that is TRUE for this solution (the day's rule is picked among them). */
export function candidates(sol, pieceNames) {
  const out = [], g = sol.grid;
  const syms = Object.keys(sol.symCells).sort();
  for (const s of syms) {
    const cells = sol.symCells[s];
    const cols = [...colsOf(cells)].sort((a, b) => a - b), rows = [...rowsOf(cells)].sort((a, b) => a - b);
    for (const k of cols) out.push({ type: "col_has", symbol: s, col: colLetter(k) });
    for (const r of rows) out.push({ type: "row_has", symbol: s, row: r + 1 });
    for (let k = 0; k < g.cols; k++) if (!cols.includes(k)) out.push({ type: "col_not", symbol: s, col: colLetter(k) });
    for (let r = 0; r < g.rows; r++) if (!rows.includes(r)) out.push({ type: "row_not", symbol: s, row: r + 1 });
    if (cells.length === 1) out.push({ type: "cell_is", symbol: s, cell: cellName(cells[0]) });
  }
  syms.forEach((a, i) => syms.slice(i + 1).forEach((b) => {
    // "touches" would be unclear for a colour: glued sides have their own rules
    for (const t of COLOR_FR[a] || COLOR_FR[b] ? ["same_row", "same_col"] : ["adjacent", "not_adjacent", "same_row", "same_col"]) {
      const c = { type: t, symbol: a, symbol2: b };
      if (check(c, sol)) out.push(c);
    }
  }));
  const colors = Object.keys(sol.sides).sort();
  colors.forEach((a, i) => {
    for (const t of ["side_border", "side_not_border", "side_visible", "side_not_visible"]) {
      const c = { type: t, symbol: a };
      if (check(c, sol)) out.push(c);
    }
    for (const b of colors.slice(i)) {
      if (a === b && sol.sides[a].length < 2) continue;
      for (const t of ["sides_meet", "sides_apart"]) {
        const c = { type: t, symbol: a, symbol2: b };
        if (check(c, sol)) out.push(c);
      }
    }
  });
  for (const name of pieceNames) for (const t of ["piece_touches_edge", "piece_not_edge"]) {
    const c = { type: t, piece: name };
    if (check(c, sol)) out.push(c);
  }
  for (let r = 0; r < g.rows; r++) {
    const n = sol.placements.filter((p) => p.cells.some((k) => rowOf(k) === r)).length;
    if (n) out.push({ type: "row_pieces", row: r + 1, n });
  }
  for (let k = 0; k < g.cols; k++) {
    const n = sol.placements.filter((p) => p.cells.some((x) => colOf(x) === k)).length;
    if (n) out.push({ type: "col_pieces", col: colLetter(k), n });
  }
  pieceNames.forEach((a, i) => pieceNames.slice(i + 1).forEach((b) => {
    for (const t of ["pieces_touch", "pieces_apart"]) {
      const c = { type: t, piece: a, piece2: b };
      if (check(c, sol)) out.push(c);
    }
  }));
  for (const k of sol.holes) out.push({ type: "cell_visible", cell: cellName(k) });
  return out;
}

/** The rule as written on the photo card (French, for the player). */
export function textFr(c, labels = {}) {
  const a = SYMBOL_FR[c.symbol] || "", b = SYMBOL_FR[c.symbol2] || "", g = SYMBOL_GLYPHS[c.symbol] || "";
  const col = COLOR_FR[c.symbol], col2 = COLOR_FR[c.symbol2];
  if (col2 && !col) return textFr({ ...c, symbol: c.symbol2, symbol2: c.symbol }, labels);   // the colour first
  if (col) {
    const other = col2 ? `un côté ${col2}` : b;
    const one = `un côté ${col}`, none = `aucun côté ${col}`, same = col === col2;
    const t = {
      sides_meet: same ? `deux côtés ${col}s sont collés l'un à l'autre` : `${one} est collé à un côté ${col2}`,
      sides_apart: same ? `les côtés ${col}s ne sont jamais collés entre eux` : `${none} n'est collé à un côté ${col2}`,
      side_border: `${one} est au bord de la grille`, side_not_border: `${none} n'est au bord de la grille`,
      side_visible: `${one} donne sur une case visible`, side_not_visible: `${none} ne donne sur une case visible`,
      col_has: `${one} en colonne ${c.col}`, row_has: `${one} en ligne ${c.row}`,
      col_not: `${none} en colonne ${c.col}`, row_not: `${none} en ligne ${c.row}`, cell_is: `${one} sur la case ${c.cell}`,
      same_row: `${one} et ${other} sont sur la même ligne`, same_col: `${one} et ${other} sont dans la même colonne`,
    }[c.type];
    if (t) return t;
  }
  const piece = labels[c.piece] || c.piece || "", piece2 = labels[c.piece2] || c.piece2 || "";
  return ({
    col_has: `${g} en colonne ${c.col}`, row_has: `${g} en ligne ${c.row}`,
    col_not: `pas de ${g} en colonne ${c.col}`, row_not: `pas de ${g} en ligne ${c.row}`,
    cell_is: `${a} est en ${c.cell}`, adjacent: `${a} touche ${b}`, not_adjacent: `${a} ne touche pas ${b}`,
    same_row: `${a} et ${b} sont sur la même ligne`, same_col: `${a} et ${b} sont dans la même colonne`,
    piece_touches_edge: `la pièce ${piece} touche le bord`, piece_not_edge: `la pièce ${piece} ne touche pas le bord`,
    cell_visible: `la case ${c.cell} reste visible`,
    row_pieces: `${c.n} pièce${c.n > 1 ? "s" : ""} en ligne ${c.row}`, col_pieces: `${c.n} pièce${c.n > 1 ? "s" : ""} en colonne ${c.col}`,
    pieces_touch: `la pièce ${piece} touche la pièce ${piece2}`, pieces_apart: `la pièce ${piece} ne touche pas la pièce ${piece2}`,
  })[c.type] || JSON.stringify(c);
}
