// "Play this puzzle": the owner solves a day's grid himself (without seeing the solution) to
// judge how hard it is. Tap a piece, rotate it, tap the grid: the piece's first square (top
// row, leftmost) lands on the square tapped. Tap a placed piece to take it back.
import { Grid, parsePiece, rc, rowOf, colOf, parseCellName, COLORS, SYMBOL_GLYPHS, sideLine } from "./puzzle/polyomino.js";
import { Solution, check, textFr } from "./puzzle/constraints.js";
import { glyph, messageText } from "./puzzle/glyphs.js";

const NS = "http://www.w3.org/2000/svg";
const TINTS = ["#d2eaf5", "#ffe29a", "#d3e5c5", "#facecd", "#ebe1f1", "#fbdac0", "#dcf0f1", "#f6e7c3", "#e1f4d1", "#ffdfeb", "#e5f3ff", "#eedac7"];

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
}
function svgEl(tag, attrs, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** day: the generated day (grids JSON); lib: {P1: {label, shape}}; k: day index.
 *  onSolved(seconds) is called once when the grid is solved. */
export function openPlay(day, k, lib, onSolved) {
  const blocked = new Set((day.blocked || []).map(parseCellName));
  const cells = Object.keys(day.chars).map(parseCellName);
  const playable = new Grid(cells.filter((c) => !blocked.has(c)));
  const chars = new Map(Object.entries(day.chars).map(([n, ch]) => [parseCellName(n), ch]));
  const pieces = day.pieces.map((name, i) => {
    const p = parsePiece(name, lib[name].shape, lib[name].label, lib[name].edges);
    return { name, label: p.label, tint: TINTS[i % TINTS.length], orients: p.orientations(false), o: 0, at: null };
  });
  const labels = Object.fromEntries(pieces.map((p) => [p.name, p.label]));
  let selected = pieces[0], ghost = null, done = false;
  const t0 = Date.now();

  const dlg = el("dialog", { class: "play", "aria-labelledby": "play-h" });
  const timer = el("span", { class: "play__time", "aria-label": "Time" }, "0:00");
  const status = el("p", { class: "play__status", role: "status" });
  const board = svgEl("svg", { viewBox: `-34 -34 ${day.cols * 40 + 36} ${day.rows * 40 + 36}`, class: "play__board", role: "application",
                               "aria-label": "Grid: tap a square to place the selected piece there" });
  const tray = el("div", { class: "play__tray", role: "group", "aria-label": "Pieces" });
  const rot = el("button", { class: "btn btn--small btn--ghost", type: "button", onclick: () => rotate() }, "Rotate (R)");
  const clear = el("button", { class: "btn btn--small btn--ghost", type: "button", onclick: () => { for (const p of pieces) p.at = null; done = false; status.textContent = ""; draw(); } }, "Take all back");
  const close = el("button", { class: "btn btn--small", type: "button", onclick: () => dlg.close() }, "Close");

  /** Cells of piece p in orientation o with its first square on cell `at`. */
  function cellsOf(p, o = p.o, at = p.at) {
    const sh = p.orients[o], [r0, c0] = sh.cells[0];
    return sh.cells.map(([r, c]) => rc(rowOf(at) + r - r0, colOf(at) + c - c0));
  }
  function symbolsOf(p) {
    const sh = p.orients[p.o], [r0, c0] = sh.cells[0];
    return sh.symbols.map(([r, c, s]) => [rc(rowOf(p.at) + r - r0, colOf(p.at) + c - c0), s]);
  }
  function edgesOf(p) {
    const sh = p.orients[p.o], [r0, c0] = sh.cells[0];
    return sh.edges.map(([r, c, d, s]) => [rc(rowOf(p.at) + r - r0, colOf(p.at) + c - c0), d, s]);
  }
  const owner = () => {
    const m = new Map();
    for (const p of pieces) if (p.at != null) for (const c of cellsOf(p)) m.set(c, p);
    return m;
  };
  /** Can p go there? Every square inside the grid, not blocked, not taken by another piece. */
  function fits(p, at) {
    const own = owner();
    return cellsOf(p, p.o, at).every((c) => colOf(c) >= 0 && colOf(c) < 16 && playable.has(c) && (!own.has(c) || own.get(c) === p));
  }

  function rotate() {
    if (!selected) return;
    const next = (selected.o + 1) % selected.orients.length;
    if (selected.at != null) {
      const o = selected.o;
      selected.o = next;
      if (!fits(selected, selected.at)) { selected.o = o; status.textContent = "No room to rotate it here: take it back first."; return; }
    } else selected.o = next;
    draw();
  }

  function tap(cell) {
    if (done) return;
    const own = owner();
    if (own.has(cell)) {               // take a placed piece back
      const p = own.get(cell);
      p.at = null; selected = p; status.textContent = "";
      draw(); return;
    }
    if (!selected || selected.at != null) { status.textContent = "Pick a piece below first."; return; }
    if (blocked.has(cell)) { status.textContent = "Blocked square: nothing can go there."; return; }
    if (!fits(selected, cell)) { status.textContent = "It does not fit there (the piece's top-left square goes where you tap)."; return; }
    selected.at = cell;
    status.textContent = "";
    selected = pieces.find((p) => p.at == null) || null;
    draw();
    if (pieces.every((p) => p.at != null)) verdict();
  }

  function verdict() {
    const own = owner();
    const holes = playable.cells.filter((c) => !own.has(c));
    const sol = new Solution(playable, pieces.map((p, i) => ({ kind: i, cells: cellsOf(p), symbols: symbolsOf(p), edges: edgesOf(p) })),
                             holes, pieces.map((p) => [p.name]));
    const broken = day.constraints.filter((c) => !check(c, sol));
    const read = holes.map((c) => chars.get(c)).join("");
    if (broken.length) { status.textContent = `All pieces placed, but this rule is broken: ${textFr(broken[0], labels)}.`; return; }
    const old = day.message[1] === "-", prefix = day.message.slice(0, old ? 3 : 2);      // old = puzzles made before 31 December
    if (!read.startsWith(prefix) || !(old ? /^J-\d@(\d\.\d{3}|\d\d\.\d\d|\d{3}\.\d|\d{5})k$/ : /^J\d(\d\.\d{3}|\d\d\.\d\d|\d{3}\.\d|\d{5})$/).test(read)) {
      status.textContent = `All rules hold, but the visible squares read “${messageText(read)}”: they should read ${prefix}, then a distance.`;
      return;
    }
    done = true;
    const secs = (Date.now() - t0) / 1000;
    status.textContent = read === day.message ? `Solved in ${fmtTime(secs)}: ${messageText(read)}.`
      : `Valid but different from the expected answer (${read}): tell me, this should not happen.`;
    if (read === day.message) onSolved?.(secs);
    draw();
  }

  function draw() {
    board.replaceChildren();
    const own = owner(), S = 40;
    // names of the columns and rows; an icon replaces the name it was given
    const name = (l, x, y) => { const s = day.labels?.[l];
      board.append(svgEl("text", { x, y, "text-anchor": "middle", "font-size": s ? 26 : 22, "font-family": "VT323, monospace", fill: s ? "var(--signal)" : "var(--ink)", "data-label": l }, s ? SYMBOL_GLYPHS[s] : l)); };
    for (let c = 0; c < day.cols; c++) name(String.fromCharCode(65 + c), c * S + S / 2, -10);
    for (let r = 0; r < day.rows; r++) name(String(r + 1), -18, r * S + S * 0.68);
    for (const c of cells) {
      const x = colOf(c) * S, y = rowOf(c) * S;
      if (blocked.has(c)) {
        board.append(svgEl("rect", { x, y, width: S, height: S, fill: "var(--ink)" }));
        board.append(svgEl("path", { d: `M${x + 11} ${y + 11}L${x + 29} ${y + 29}M${x + 29} ${y + 11}L${x + 11} ${y + 29}`, stroke: "var(--paper)", "stroke-width": 3 }));
        continue;
      }
      const p = own.get(c);
      const g = svgEl("g", { "data-cell": c, class: "play__cell" });
      g.append(svgEl("rect", { x, y, width: S, height: S, fill: p ? p.tint : "var(--paper)", stroke: "var(--ink)", "stroke-width": 1.5 }));
      if (p) {
        const sym = symbolsOf(p).find(([k, s]) => k === c && SYMBOL_GLYPHS[s]);
        if (sym) g.append(svgEl("text", { x: x + S / 2, y: y + S * 0.7, "text-anchor": "middle", "font-size": 26, fill: "var(--ink)" }, SYMBOL_GLYPHS[sym[1]]));
        for (const [k, d, color] of edgesOf(p)) if (k === c) {
          const [x1, y1, x2, y2] = sideLine(x, y, S, d, 4);
          g.append(svgEl("line", { x1, y1, x2, y2, stroke: COLORS[color], "stroke-width": 7, "data-side": `${d}${color}` }));
        }
      } else {
        g.append(glyph(svgEl, chars.get(c), x, y, S, done ? "var(--signal)" : "var(--ink)"));
      }
      board.append(g);
    }
    // ghost of the selected piece under the mouse (computers only)
    if (ghost != null && selected && selected.at == null && !done) {
      const ok = fits(selected, ghost);
      for (const c of cellsOf(selected, selected.o, ghost)) {
        if (colOf(c) < 0 || rowOf(c) < 0) continue;
        board.append(svgEl("rect", { x: colOf(c) * S + 3, y: rowOf(c) * S + 3, width: S - 6, height: S - 6, fill: "none",
                                     stroke: ok ? "var(--ink)" : "var(--signal)", "stroke-width": 3, "stroke-dasharray": "5 4", "pointer-events": "none" }));
      }
    }
    tray.replaceChildren(...pieces.map((p) => {
      const sh = p.orients[p.o], S2 = 14;
      const h = Math.max(...sh.cells.map((q) => q[0])) + 1, w = Math.max(...sh.cells.map((q) => q[1])) + 1;
      const svg = svgEl("svg", { viewBox: `-1 -1 ${w * S2 + 2} ${h * S2 + 2}`, width: w * S2 + 2, height: h * S2 + 2, "aria-hidden": "true" });
      for (const [r, c] of sh.cells) svg.append(svgEl("rect", { x: c * S2, y: r * S2, width: S2, height: S2, fill: p.tint, stroke: "var(--ink)" }));
      for (const [r, c, s] of sh.symbols) if (SYMBOL_GLYPHS[s]) svg.append(svgEl("text", { x: c * S2 + S2 / 2, y: r * S2 + S2 * 0.8, "text-anchor": "middle", "font-size": 12, fill: "var(--ink)" }, SYMBOL_GLYPHS[s]));
      for (const [r, c, d, color] of sh.edges) {
        const [x1, y1, x2, y2] = sideLine(c * S2, r * S2, S2, d, 1.5);
        svg.append(svgEl("line", { x1, y1, x2, y2, stroke: COLORS[color], "stroke-width": 4 }));
      }
      return el("button", { type: "button", class: "play__piece", "aria-pressed": String(p === selected), disabled: p.at != null || done,
                            "aria-label": `Piece ${p.label}${p.at != null ? " (placed)" : ""}`, onclick: () => { selected = p; status.textContent = ""; draw(); } },
        svg, el("span", {}, p.label));
    }));
    rot.disabled = !selected || done;
  }

  board.addEventListener("click", (e) => {
    const g = e.target.closest("[data-cell]");
    if (g) tap(Number(g.dataset.cell));
  });
  board.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    const g = e.target.closest("[data-cell]");
    const c = g ? Number(g.dataset.cell) : null;
    if (c !== ghost) { ghost = c; draw(); }
  });
  board.addEventListener("pointerleave", () => { ghost = null; draw(); });
  dlg.addEventListener("keydown", (e) => { if (e.key === "r" || e.key === "R") { e.preventDefault(); rotate(); } });

  const tick = setInterval(() => { if (!done) timer.textContent = fmtTime((Date.now() - t0) / 1000); }, 500);
  dlg.addEventListener("close", () => { clearInterval(tick); dlg.remove(); });

  dlg.append(
    el("div", { class: "play__head" }, el("h2", { id: "play-h" }, `Day ${k + 1}: your turn`), timer, close),
    el("details", { class: "play__rules", open: true }, el("summary", {}, `Rules of the day (${day.rules_fr.length})`),
      el("ul", {}, day.rules_fr.map((r) => el("li", {}, r)))),
    el("p", { class: "hint" }, `Place every piece. A red icon beside the grid: this icon must be in that row or column. ${blocked.size ? "Dark squares are blocked. " : ""}The squares left visible must read ${day.message.slice(0, 3)}, a pin, the distance and km.`),
    board, status, tray, el("div", { class: "row" }, rot, clear));
  document.body.append(dlg);
  draw();
  dlg.showModal();
  return dlg;
}
