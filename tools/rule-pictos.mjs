// The rules of the day as a small drawing + a few words, instead of a sentence.
// From Python: node tools/rule-pictos.mjs < rules.json  -> [{art, text}], or null for a rule without a drawing.
// "1 vert" = at least one green side; "jamais" = none of them. picto(rule) -> SVG (18 x 9 mm), short(rule) -> words.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { ICONS } from "./icons.mjs";
import { COLORS, COLOR_FR, SYMBOL_GLYPHS } from "../site/js/puzzle/polyomino.js";
const INK = "#1b1f3a", Q = 8, E = 2.2;
const box = (x, dash) => `<rect x="${x}" y=".5" width="${Q}" height="${Q}" fill="none" stroke="${INK}" stroke-width=".5"${dash ? ' stroke-dasharray="1 .8"' : ""}/>`;
const strip = (x, color) => `<rect x="${x}" y=".5" width="${E}" height="${Q}" fill="${COLORS[color]}"/>`;
const icon = (name, x, y, s) => `<path fill="${INK}" d="${ICONS[name].flatMap((r, j) => [...r].map((c, i) => (c === "#" ? `M${x + i * s / 8} ${y + j * s / 8}h${s / 8}v${s / 8}h-${s / 8}z` : ""))).join("")}"/>`;
// pixel art: the bar is a staircase, the eye a small bitmap
const stairs = (w, fill) => `<path fill="${fill}" shape-rendering="crispEdges" d="${Array.from({ length: 14 }, (_, i) => `M${(2.4 + i * .95 - w / 2 + .45).toFixed(2)} ${(9.2 - i * .75).toFixed(2)}h${w}v.8h-${w}z`).join("")}"/>`;
const no = stairs(4, "#fff") + stairs(2.1, INK);
const EYE = ["....#####....", "..##.....##..", ".#...###...#.", "#...#####...#", ".#...###...#.", "..##.....##..", "....#####...."];
const eye = (x, y, p) => `<path fill="${INK}" shape-rendering="crispEdges" d="${EYE.flatMap((r, j) => [...r].map((c, i) => (c === "#" ? `M${(x + i * p).toFixed(2)} ${(y + j * p).toFixed(2)}h${p}v${p}h-${p}z` : ""))).join("")}"/>`;
const FLIP = { sides_apart: "sides_meet", side_not_border: "side_border", side_not_visible: "side_visible", not_adjacent: "adjacent" };

export const drawn = (c) => /^(sides_(meet|apart)|side_(not_)?(border|visible)|(not_)?adjacent|(row|col)_pieces)$/.test(c.type);
export const picto = (c) => `<svg class="picto" viewBox="0 -1 18 11">${drawing(c)}</svg>`;
export function drawing(c) {
  const kind = FLIP[c.type] || c.type, L = 1, M = L + Q;
  const art = {
    sides_meet: () => strip(M - E, c.symbol) + strip(M, c.symbol2) + box(L) + box(M),
    side_border: () => strip(M - E, c.symbol) + box(L) + `<rect x="${M}" y="-.5" width="1.4" height="10" fill="${INK}"/>`,
    side_visible: () => strip(M - E, c.symbol) + box(L) + box(M, true) + eye(M + .75, 2.75, .5),
    adjacent: () => box(L) + box(M) + icon(c.symbol, L + 1.75, 2.25, 4.5) + icon(c.symbol2, M + 1.75, 2.25, 4.5),
    row_pieces: () => count(c.row, c.n), col_pieces: () => count(c.col, c.n),
  }[kind];
  if (!art) throw new Error(`no drawing for the rule ${c.type}`);
  return art() + (FLIP[c.type] ? no : "");
}
/** The name of the row or column, then one small piece for each piece that goes through it. */
function count(name, n) {
  const one = (x, y) => `<path d="M${x} ${y}h1.4v2.8h1.4v1.4h-2.8z" fill="${INK}"/>`;
  return `<rect x="1" y=".5" width="7" height="8" fill="${INK}"/><text x="4.5" y="6.7" font-size="8" text-anchor="middle" fill="#fff">${name}</text>`
    + Array.from({ length: n }, (_, i) => one(9.4 + (i % 2) * 4, (n > 2 ? 0 : 2.4) + Math.floor(i / 2) * 5)).join("");
}
export function short(c) {
  const a = COLOR_FR[c.symbol] || SYMBOL_GLYPHS[c.symbol], b = COLOR_FR[c.symbol2] || SYMBOL_GLYPHS[c.symbol2], same = c.symbol === c.symbol2;
  const Up = a && a[0].toUpperCase() + a.slice(1);
  return {
    sides_meet: () => (same ? `2 ${a}s collés` : `1 ${a} collé à 1 ${b}`), sides_apart: () => (same ? `${Up}s jamais collés` : `${Up} jamais collé à ${b}`),
    side_border: () => `1 ${a} au bord`, side_not_border: () => `${Up} jamais au bord`,
    side_visible: () => `1 ${a} face à une case visible`, side_not_visible: () => `${Up} jamais face à une case visible`,
    adjacent: () => `${a} à côté de ${b}`, not_adjacent: () => `${a} jamais à côté de ${b}`,
    row_pieces: () => `Ligne ${c.row} : ${c.n} pièce${c.n > 1 ? "s" : ""}`, col_pieces: () => `Colonne ${c.col} : ${c.n} pièce${c.n > 1 ? "s" : ""}`,
  }[c.type]();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(JSON.stringify(JSON.parse(readFileSync(0, "utf8")).map((c) => (drawn(c) ? { art: drawing(c), text: short(c) } : null))));
