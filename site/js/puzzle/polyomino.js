// Polyomino pieces, grids and placements (port of generator/polyomino.py).
// A cell is one integer: row * 16 + col (0-based; at most 12 rows x 9 columns).
// Pieces in ASCII: X = plain square, a symbol character = square with that symbol, . = empty.

export const W = 16;
export const rc = (r, c) => r * W + c;
export const rowOf = (k) => Math.floor(k / W);
export const colOf = (k) => k % W;
export const colLetter = (c) => String.fromCharCode(65 + c);
export const cellName = (k) => `${colLetter(colOf(k))}${rowOf(k) + 1}`;
export function parseCellName(name) {
  const s = String(name).trim().toUpperCase();
  return rc(Number(s.slice(1)) - 1, s.charCodeAt(0) - 65);
}

export const DEFAULT_SYMBOLS = { "^": "triangle", o: "circle", "-": "dash", "+": "cross", "*": "star", v: "heart", d: "diamond", m: "moon", n: "note", z: "bolt" };
export const SYMBOL_GLYPHS = { triangle: "▲", circle: "●", dash: "—", cross: "✚", star: "★", heart: "♥\uFE0E", diamond: "◆", moon: "☾", note: "♪", bolt: "⚡\uFE0E" };
export const SYMBOL_FR = { triangle: "le ▲", circle: "le ●", dash: "le —", cross: "le ✚", star: "l'★", heart: "le ♥\uFE0E", diamond: "le ◆", moon: "la ☾", note: "la ♪", bolt: "l'⚡\uFE0E" };

// Coloured sides: a side is [row, col, direction, colour] on the outline of a piece (0 top, 1 right,
// 2 bottom, 3 left). Its colour also counts as the "symbol" of its square, so the rules about rows,
// columns and squares work for colours too.
export const COLORS = { red: "#d7263d", blue: "#1b66d2", yellow: "#e0a100", green: "#1f9d55" };
export const COLOR_FR = { red: "rouge", blue: "bleu", yellow: "jaune", green: "vert" };
export const DIRS = [[-1, 0], [0, 1], [1, 0], [0, -1]];
/** The two ends of side d of a square of size S at (x, y), moved inwards by `inset`: [x1, y1, x2, y2]. */
export function sideLine(x, y, S, d, inset = 0) {
  return [[x, y + inset, x + S, y + inset], [x + S - inset, y, x + S - inset, y + S],
          [x, y + S - inset, x + S, y + S - inset], [x + inset, y, x + inset, y + S]][d];
}

/** One orientation: cells [[r,c]...] and symbols [[r,c,name]...], normalised to (0,0). */
function makeShape(cells, symbols, edges = []) {
  const r0 = Math.min(...cells.map((p) => p[0])), c0 = Math.min(...cells.map((p) => p[1]));
  const cs = cells.map(([r, c]) => [r - r0, c - c0]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const ss = symbols.map(([r, c, s]) => [r - r0, c - c0, s]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const es = edges.map(([r, c, d, s]) => [r - r0, c - c0, d, s]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  return { cells: cs, symbols: ss, edges: es, key: JSON.stringify([cs, ss, es]) };
}
const rotate = (s) => makeShape(s.cells.map(([r, c]) => [c, -r]), s.symbols.map(([r, c, x]) => [c, -r, x]),
  s.edges.map(([r, c, d, x]) => [c, -r, (d + 1) % 4, x]));
const flip = (s) => makeShape(s.cells.map(([r, c]) => [r, -c]), s.symbols.map(([r, c, x]) => [r, -c, x]),
  s.edges.map(([r, c, d, x]) => [r, -c, d % 2 ? 4 - d : d, x]));

export class Piece {
  constructor(name, shape, label) { this.name = name; this.shape = shape; this.label = label || name; }
  get area() { return this.shape.cells.length; }
  orientations(allowFlip = false) {
    const seen = [], keys = new Set();
    for (const base of allowFlip ? [this.shape, flip(this.shape)] : [this.shape]) {
      let s = base;
      for (let i = 0; i < 4; i++) {
        if (!keys.has(s.key)) { keys.add(s.key); seen.push(s); }
        s = rotate(s);
      }
    }
    return seen;
  }
  signature(allowFlip) { return this.orientations(allowFlip).map((s) => s.key).sort().join("|"); }
}

/** edges: coloured sides, e.g. "B1e:red A3s:blue" (square, side n/e/s/w, colour). */
export function parsePiece(name, text, label = "", edges = "", symbolChars = DEFAULT_SYMBOLS) {
  const cells = [], symbols = [];
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim());
  lines.forEach((line, r) => [...line].forEach((ch, c) => {
    if (ch === "." || ch === " ") return;
    cells.push([r, c]);
    if (symbolChars[ch]) symbols.push([r, c, symbolChars[ch]]);
    else if (!"Xx#".includes(ch)) throw new Error(`piece ${name}: unknown character ${ch}`);
  }));
  if (!cells.length) throw new Error(`piece ${name} is empty`);
  const sides = String(edges || "").split(/\s+/).filter(Boolean).map((t) => {
    const m = /^([A-I]\d+)([nesw]):(\w+)$/.exec(t);
    if (!m || !COLORS[m[3]]) throw new Error(`piece ${name}: unreadable side ${t}`);
    const k = parseCellName(m[1]), r = rowOf(k), c = colOf(k), d = "nesw".indexOf(m[2]);
    const on = (rr, cc) => cells.some((p) => p[0] === rr && p[1] === cc);
    if (!on(r, c) || on(r + DIRS[d][0], c + DIRS[d][1])) throw new Error(`piece ${name}: ${t} is not on its outline`);
    symbols.push([r, c, m[3]]);
    return [r, c, d, m[3]];
  });
  return new Piece(name, makeShape(cells, symbols, sides), label);
}

/** A grid shape: a set of cells. */
export class Grid {
  constructor(cells) {
    this.cells = [...new Set(cells)].sort((a, b) => a - b);   // reading order
    this.set = new Set(this.cells);
    this.rows = Math.max(...this.cells.map(rowOf)) + 1;
    this.cols = Math.max(...this.cells.map(colOf)) + 1;
  }
  static rectangle(rows, cols) {
    const out = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push(rc(r, c));
    return new Grid(out);
  }
  static parse(text) {
    const out = [];
    String(text).replace(/^\n+|\n+$/g, "").split("\n").forEach((line, r) =>
      [...line].forEach((ch, c) => { if (ch === "#") out.push(rc(r, c)); }));
    return new Grid(out);
  }
  get area() { return this.cells.length; }
  has(k) { return this.set.has(k); }
  isEdge(k) {
    const r = rowOf(k), c = colOf(k);
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dr, dc]) => {
      const rr = r + dr, cc = c + dc;
      return rr < 0 || cc < 0 || cc >= W || !this.set.has(rc(rr, cc));
    });
  }
  toText() {
    const lines = [];
    for (let r = 0; r < this.rows; r++) {
      let s = "";
      for (let c = 0; c < this.cols; c++) s += this.set.has(rc(r, c)) ? "#" : " ";
      lines.push(s);
    }
    return lines.join("\n");
  }
}

/** Every placement of a piece kind on the grid: {kind, cells:[k], symbols:[[k,name]]}. */
export function placementsFor(grid, kind, shapes) {
  const out = [];
  for (const shp of shapes) {
    const h = Math.max(...shp.cells.map((p) => p[0])) + 1, w = Math.max(...shp.cells.map((p) => p[1])) + 1;
    for (let dr = 0; dr <= grid.rows - h; dr++) {
      for (let dc = 0; dc <= grid.cols - w; dc++) {
        const cells = shp.cells.map(([r, c]) => rc(r + dr, c + dc));
        if (!cells.every((k) => grid.set.has(k))) continue;
        out.push({ kind, cells: cells.sort((a, b) => a - b),
                   symbols: shp.symbols.map(([r, c, s]) => [rc(r + dr, c + dc), s]).sort((a, b) => a[0] - b[0]),
                   edges: shp.edges.map(([r, c, d, s]) => [rc(r + dr, c + dc), d, s]) });
      }
    }
  }
  return out;
}
