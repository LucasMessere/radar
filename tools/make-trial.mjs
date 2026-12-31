// Files for the New Year trial, from output/essai/puzzle.json (made by tools/trial-puzzle.mjs).
// Usage: node tools/make-trial.mjs [folder that holds puzzle.json, default output/essai]      -> output/essai/: essai.pdf (her A5 sheet, white), essai-cream.pdf (same, cream background), solution.pdf (owner only),
//   pieces-papier.pdf (pieces to cut out, spare plan) and pieces-3d.zip (the 3 pieces + their coloured edges)
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { picto, short } from "./rule-pictos.mjs";
import { COLORS, parseCellName, parsePiece } from "../site/js/puzzle/polyomino.js";

const root = fileURLToPath(new URL("..", import.meta.url)), out = process.argv[2] || `${root}/output/essai`;
const { cell_mm: S, days: [day] } = JSON.parse(readFileSync(`${out}/puzzle.json`, "utf8"));
const js = readFileSync(`${root}/site/js/settings.js`, "utf8");
const pieces = day.pieces.map((n) => {
  const m = new RegExp(`${n}: \\{ label: "([^"]*)", shape: "([^"]*)", edges: "([^"]*)" \\}`).exec(js);
  return parsePiece(n, m[2].replaceAll("\\n", "\n"), m[1], m[3]);
});
const PH = S > 16 ? 198 : 210;          // sheet height: at 18 mm the last 12 mm belong to the teeth of the daily sheets
const INK = "#1b1f3a", RED = "#d7263d", EDGE = 4;
const TRI = ["...##...", "...##...", "..####..", "..####..", ".######.", ".######.", "########", "########"];
const HEART = [".##..##.", "########", "########", "########", ".######.", "..####..", "...##...", "........"];
const pix = (rows, x, y, size, fill) => `<path fill="${fill}" d="${rows.flatMap((r, j) => [...r].map((c, i) => (c === "#" ? `M${x + i * size / 8} ${y + j * size / 8}h${size / 8}v${size / 8}h-${size / 8}z` : ""))).join("")}"/>`;
const text = (t, x, y, size, fill = INK, anchor = "middle") => `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" fill="${fill}">${t}</text>`;
const char = (ch, x, y, fill) => (ch === "♥" ? pix(HEART, x + S * 0.27, y + S * 0.29, S * 0.46, fill) : text(ch, x + S / 2, y + S * 0.75, S * 0.72, fill));
const cell = (name) => { const k = parseCellName(name); return [k >> 4, k % 16]; };
const side = (r, c, d, color) => { const w = d % 2 ? EDGE : S, h = d % 2 ? S : EDGE;
  return `<rect x="${c * S + (d === 1 ? S - EDGE : 0)}" y="${r * S + (d === 2 ? S - EDGE : 0)}" width="${w}" height="${h}" fill="${COLORS[color]}"/>`; };
const outline = (cells, w) => { const has = new Set(cells.map(String)), d = [];
  for (const [r, c] of cells) {
    if (!has.has(`${r - 1},${c}`)) d.push(`M${c * S} ${r * S}h${S}`); if (!has.has(`${r + 1},${c}`)) d.push(`M${c * S} ${(r + 1) * S}h${S}`);
    if (!has.has(`${r},${c - 1}`)) d.push(`M${c * S} ${r * S}v${S}`); if (!has.has(`${r},${c + 1}`)) d.push(`M${(c + 1) * S} ${r * S}v${S}`);
  }
  return `<path d="${d.join("")}" fill="none" stroke="${INK}" stroke-width="${w}" stroke-linecap="square"/>`; };

const W = day.cols * S, H = day.rows * S, X = (148 - W) / 2, Y = S > 16 ? 34 : 37;      // like the real days: nothing under the metal clip, the rules below the grid
const GAP = 3;                       // the same space between the grid and its letters, and its numbers
const names = Array.from({ length: day.cols }, (_, c) => { const l = String.fromCharCode(65 + c), x = X + (c + 0.5) * S;
  return day.labels[l] ? pix(TRI, x - 2, Y - GAP - 4, 4, RED) : text(l, x, Y - GAP, 6); }).join("")
  + Array.from({ length: day.rows }, (_, r) => (day.labels[r + 1] ? pix(TRI, X - GAP - 4, Y + (r + 0.5) * S - 2, 4, RED) : text(r + 1, X - GAP + 0.036 * 6, Y + (r + 0.5) * S + 1.68, 6, INK, "end"))).join("");
const holes = new Set(day.solution.holes);
const grid = (solved) => {
  let g = "";
  if (solved) for (const [i, p] of day.solution.pieces.entries()) {
    const cs = p.cells.map(cell);
    g += cs.map(([r, c]) => `<rect x="${c * S}" y="${r * S}" width="${S}" height="${S}" fill="${["#d2eaf5", "#ffe29a", "#d3e5c5"][i]}"/>`).join("") + p.edges.map(([n, d, c]) => side(...cell(n), d, c)).join("");
    for (const n of Object.keys(p.symbols)) { const [r, c] = cell(n); if (p.symbols[n] === "triangle") g += pix(TRI, c * S + 4, r * S + 4, S - 8, INK); }
  }
  for (const [n, ch] of Object.entries(day.chars)) {
    const [r, c] = cell(n);
    g += `<rect x="${c * S}" y="${r * S}" width="${S}" height="${S}" fill="none" stroke="${INK}" stroke-width=".4"/>`;
    if (!solved || holes.has(n)) g += char(ch, c * S, r * S, solved ? RED : INK);
  }
  if (solved) g += day.solution.pieces.map((p) => outline(p.cells.map(cell), 1.2)).join("");
  return g + `<rect width="${W}" height="${H}" fill="none" stroke="${INK}" stroke-width="1"/>`;
};
// "collé": two edges against each other
const glued = `<svg class="fig" viewBox="-1 -1 34 18"><rect width="16" height="16" fill="none" stroke="${INK}" stroke-width=".5"/><rect x="16" width="16" height="16" fill="none" stroke="${INK}" stroke-width=".5"/><rect x="12" width="4" height="16" fill="${COLORS.green}"/><rect x="16" width="4" height="16" fill="${COLORS.yellow}"/></svg>`;
const tri = `<svg class="ic" viewBox="0 0 8 8">${pix(TRI, 0, 0, 8, RED)}</svg>`;
// this grid has no gap inside: the words "(ou d'un trou)" would only confuse
const rules = day.rules_fr.map((t) => t.replace(/ \(ou d'un trou\)| \(ni d'un trou\)/, "")).map((t) => t[0].toUpperCase() + t.slice(1) + ".");
const where = Object.keys(day.labels)[0], kind = /\d/.test(where) ? "ligne" : "colonne";
const font = readFileSync(`${root}/site/fonts/VT323-Regular.ttf`).toString("base64");
const html = (body, paper = "#ffffff") => `<!doctype html><html lang="fr"><meta charset="utf-8"><title>Essai</title><style>
@font-face{font-family:VT;src:url(data:font/ttf;base64,${font})}@page{size:148mm ${PH}mm;margin:0}
html{background:${paper}}*{box-sizing:border-box;margin:0;-webkit-print-color-adjust:exact}body{width:148mm;height:${PH - 0.5}mm;position:relative;overflow:hidden;color:${INK};font:6mm/1 VT}
svg{font-family:VT;shape-rendering:crispEdges}.main{position:absolute;left:0;top:0;width:148mm;height:210mm}
.rules{position:absolute;left:${X}mm;top:${Y + H + 5}mm;line-height:.95}.rules p{margin-bottom:2mm}
.how{position:absolute;left:5mm;right:5mm;top:${Y + H + 24}mm;border-top:.6mm solid;padding-top:5mm}
h1{font-size:9mm;font-weight:normal;line-height:1;margin-bottom:5mm}ol{list-style:none;padding:0;counter-reset:n}
li{counter-increment:n;position:relative;padding-left:10mm;margin-bottom:4mm;min-height:6.5mm;line-height:1.05}
li:before{content:counter(n);position:absolute;left:0;top:0;width:6.5mm;height:6.5mm;background:${INK};color:${paper};text-align:center;line-height:6.5mm}
.ic{width:4mm;height:4mm;vertical-align:-.3mm}.fig{width:17mm;height:9mm;vertical-align:middle;margin-left:2mm}</style>${body}</html>`;
const sheet = (solved, paper) => html(`<svg class="main" viewBox="0 0 148 210">${names}<g transform="translate(${X} ${Y})">${grid(solved)}</g></svg>
<div class="rules">${rules.map((t) => `<p>${t}</p>`).join("")}</div>
<div class="how"><h1>${solved ? "SOLUTION (à garder pour toi)" : "Transmission d'essai"}</h1><ol>
<li>Place les 3 pièces sur la grille. Tu peux les tourner, pas les retourner.</li>
<li>${tri} remplace le nom d'une ${kind}&nbsp;: le ${tri} de la pièce va dans cette ${kind}.</li>
<li>Respecte les règles écrites sous la grille. «&nbsp;Collé&nbsp;»&nbsp;:${glued}</li>
<li>Une seule solution est possible. Lis alors les cases encore visibles, ligne par ligne.</li></ol></div>`, paper);

// the same sheet with drawings and few words
const today = day.constraints.filter((c) => !/^(col|row)_has$/.test(c.type));
const brief = (paper) => html(`<style>.picto{width:22mm;height:13.4mm}.r{display:flex;align-items:center;gap:5mm;margin-bottom:1.5mm;font-size:8mm}.rules{top:${Y + H + 6}mm}.how{top:${Y + H + (PH < 210 ? 36 : 40)}mm;padding-top:${PH < 210 ? 3.5 : 4.5}mm}h1{margin-bottom:${PH < 210 ? 2.5 : 4}mm}li{font-size:7mm;margin-bottom:${PH < 210 ? 1.2 : 2.3}mm}.keep{margin-top:${PH < 210 ? 3 : 4}mm;background:${INK};color:${paper};font-size:7mm;line-height:1;text-align:center;padding:1.6mm 0 2mm}</style>
<svg class="main" viewBox="0 0 148 210">${names}<g transform="translate(${X} ${Y})">${grid(false)}</g></svg>
<div class="rules">${today.map((c) => `<div class="r">${picto(c).replaceAll("#fff", paper)}<span>${short(c)}</span></div>`).join("")}</div>
<div class="how"><h1>Transmission d'essai</h1><ol><li>Place les 3 pièces, sans les retourner.</li><li>${tri} va dans la ${kind} ${tri}.</li>
<li>Respecte les ${today.length} règles (1 = au moins 1).</li><li>Entoure au crayon les cases visibles.</li><li>Retire les pièces et barre les autres cases.</li></ol>
<p class="keep">Garde les 3 pièces pour la première transmission</p></div>`, paper);

// spare plan: the pieces on paper
let px = 7, py = 26, body = "";
for (const p of pieces) {
  const cs = p.shape.cells.map(([r, c]) => [r, c]), w = (Math.max(...cs.map((x) => x[1])) + 1) * S;
  if (px + w > 144) { px = 7; py += 3 * S + 5; }
  body += `<g transform="translate(${px} ${py})">${p.shape.edges.map(([r, c, d, col]) => side(r, c, d, col)).join("")}${p.shape.symbols.filter((s) => s[2] === "triangle").map(([r, c]) => pix(TRI, c * S + 4, r * S + 4, S - 8, INK)).join("")}${outline(cs, 0.5)}</g>`;
  px += w + 3;
}
if ((body.match(/<g /g) || []).length !== pieces.length) throw new Error("the paper pieces do not fit on one line");
const paper = html(`<svg class="main" viewBox="0 0 148 210">${text("Pièces à découper (collées sur du carton)", 74, 18, 6.5)}${body}${text("Contrôle : ce trait mesure 5 cm", 74, 160, 6)}<path d="M49 165h50" stroke="${INK}" stroke-width=".6"/></svg>`);

const port = 8931, server = spawn(`${root}/.venv/Scripts/python.exe`, [`${root}/tools/serve.py`, String(port)]);
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  await new Promise((r) => setTimeout(r, 1500));
  const page = await browser.newPage({ viewport: { width: 560, height: 794 }, deviceScaleFactor: 2 });
  for (const [name, h] of [["essai", sheet(false)], ["essai-cream", sheet(false, "#e9e1cc")], ["essai-court", brief("#ffffff")], ["essai-court-cream", brief("#e9e1cc")], ["solution", sheet(true)], ["pieces-papier", paper]]) {
    await page.setContent(h); await page.evaluate(() => document.fonts.ready);
    await page.pdf({ path: `${out}/${name}.pdf`, width: "148mm", height: `${PH}mm`, printBackground: true, preferCSSPageSize: true });
    await page.screenshot({ path: `${out}/${name}.png` });
  }
  await page.goto(`http://127.0.0.1:${port}/robots-none`).catch(() => {});
  const list = pieces.map((p) => ({ name: p.name, cells: p.shape.cells, icons: p.shape.symbols.filter((s) => !COLORS[s[2]]), sides: p.shape.edges }));
  const b64 = await page.evaluate(async ([list, S, W]) => {
    const P3 = await import("/js/pieces3d.js"); await P3.load3d();
    const files = [{ name: "1_pieces-essai.stl", data: P3.stl(P3.plate(list.map((p) => P3.pieceSolids(p, S, W).body))) }];
    files.push({ name: "1_pieces-T+S-sans-le-L.stl", data: P3.stl(P3.plate(list.filter((p) => p.name !== "P1").map((p) => P3.pieceSolids(p, S, W).body))) });   // when the L is already printed
    const n = {}; for (const p of list) for (const s of p.sides) n[s[3]] = (n[s[3]] || 0) + 1;
    for (const c in n) files.push({ name: `2_edges-${c}.stl`, data: P3.stl(P3.plate(Array(n[c] + 1).fill(P3.sideSolid(S, W)), 90)) });   // one spare each
    const buf = new Uint8Array(await P3.zip(files).arrayBuffer());
    let s = ""; for (const x of buf) s += String.fromCharCode(x);
    return btoa(s);
  }, [list, S, EDGE]);
  writeFileSync(`${out}/pieces-3d.zip`, Buffer.from(b64, "base64"));
} finally { await browser.close(); server.kill(); }
console.log("Ready:", out);
