// 3D-printable pieces: each piece is a fragment of a radar screen, in pixels like the website.
// Layers, in mm: a body (0 to BASE), then the raised drawing (RELIEF) and the icon, a little higher, printed in one go.
// The coloured sides are separate strips with an L cross-section, glued over the edge of the piece: one leg on top, one leg down
// the outside. Nothing fits into anything, so the printer's precision does not matter. No supports. Rows go down, y goes up.
import Module from "../vendor/manifold/manifold.js";
import { DIRS } from "./puzzle/polyomino.js";

const N = 12;                       // pixels per square
export const BASE = 3, RELIEF = 0.6; // change the filament at BASE to get the drawing in another colour
const ICON_UP = 0.6;                // icons stand a little above the drawing
const GAP = 0.2;                    // taken off every side of a piece, so neighbours slide
const FOOT = 0.2;                   // the first layers spread on the printer plate: the bottom of a strip is this much smaller
export const SIDE_W = 4;            // default width of the coloured edge, seen from above (a setting of the page)
const LEG = 1.2;                    // thickness of both legs of the L
const GLUE = 0.3;                   // room for glue behind the outer leg
const SHORT = 1.5;                  // a strip is this much shorter than its square, at both ends
const LIFT = 0.4;                   // the outer leg stops above the table, so the piece lies flat
export const ICONS = {              // 8 x 8 pixels
  triangle: ["...##...", "...##...", "..####..", "..####..", ".######.", ".######.", "########", "########"],
  circle: ["..####..", ".######.", "########", "########", "########", "########", ".######.", "..####.."],
  heart: [".##..##.", "########", "########", "########", ".######.", "..####..", "...##...", "........"],
  diamond: ["...##...", "..####..", ".######.", "########", "########", ".######.", "..####..", "...##..."],
  moon: ["..####..", ".####...", "####....", "###.....", "###.....", "####..##", ".######.", "..####.."],
  note: ["...#####", "...#####", "...#...#", "...#...#", "...#...#", ".###.###", "####.###", ".##...#."],
  bolt: ["....###.", "...###..", "..###...", ".######.", "...###..", "..###...", ".###....", ".#......"],
  cross: ["..####..", "..####..", "########", "########", "########", "########", "..####..", "..####.."],
  star: ["...##...", "...##...", "########", ".######.", "..####..", ".######.", "###..###", "##....##"],
};
const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
const FONT = { P: "111101111100100", 0: "111101101101111", 1: "010110010010111", 2: "111001111100111", 3: "111001111001111", 4: "101101111001001",
  5: "111100111001111", 6: "111100111101111", 7: "111001010010010", 8: "111101111101111", 9: "111101111001111" };

let M = null;   // the solid-geometry engine, loaded once
export async function load3d() {
  if (M) return;
  const m = await Module();
  m.setup();
  M = m;
}
const rect = (x0, y0, x1, y1) => M.CrossSection.square([x1 - x0, y1 - y0]).translate([x0, y0]);
const join = (list) => M.CrossSection.union(list);
const solid = (shape, z0, z1) => shape.extrude(z1 - z0).translate([0, 0, z0]);

function maker(S, W) {
  const px = S / N;
  const pixel = (j, i) => rect(i * px - 0.03, -(j + 1) * px - 0.03, (i + 1) * px + 0.03, -j * px + 0.03);  // a hair bigger: corners join cleanly
  const at = (shape, r, c) => shape.translate([(c + 0.5) * S, -(r + 0.5) * S]);

  function icon(kind, grow = 0) {
    const on = [];
    ICONS[kind].forEach((row, j) => [...row].forEach((ch, i) => { if (ch === "#") on.push(pixel(j, i)); }));
    return join(on).translate([-4 * px, 4 * px]).offset(grow - 0.03, "Miter");
  }
  /** A band along side d of a square (0 top, 1 right, 2 bottom, 3 left), from the outside to `depth` inside the piece's edge. */
  const band = (d, depth, end = 0, out = 1) => rect(-S / 2 + end, S / 2 - GAP - depth, S / 2 - end, S / 2 - GAP + out).rotate(-90 * d);
  /** The piece seen from above, with stepped pixel corners. */
  function outline(cells) {
    const has = new Set(cells.map(String)), cut = [];
    for (const [r, c] of cells) for (const [dr, dc] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      if (has.has(`${r + dr},${c}`) || has.has(`${r},${c + dc}`)) continue;
      const x = (c + (dc > 0)) * S, y = -(r + (dr > 0)) * S, w = px + GAP;
      cut.push(rect(x - w, y - w, x + w, y + w));
    }
    const full = join(cells.map(([r, c]) => rect(c * S, -(r + 1) * S, (c + 1) * S, -r * S))).offset(-GAP, "Miter");
    return cut.length ? full.subtract(join(cut)) : full;
  }
  /** The raised pixels: a frame, rings around the icon and the dotted beam of the radar. */
  function drawing(p, body, keepOut) {
    const has = new Set(p.cells.map(String)), inP = (r, c) => has.has(`${r},${c}`);
    let centre = p.icons[0];
    if (!centre) {                    // no icon: the beam starts at one end, and nothing on the piece may look like an icon
      const far = (q) => Math.max(...p.cells.map((o) => Math.hypot(o[0] - q[0], o[1] - q[1])));
      centre = [...p.cells].sort((a, b) => far(b) - far(a))[0];
    }
    const [cr, cc] = centre, oj = (cr + 0.5) * N - 0.5, oi = (cc + 0.5) * N - 0.5;
    const end = [...p.cells].sort((a, b) => Math.hypot(b[0] - cr, b[1] - cc) - Math.hypot(a[0] - cr, a[1] - cc))[0];
    const far = Math.hypot(end[0] - cr, end[1] - cc) * N + 8, beam = Math.atan2(cr - end[0], end[1] - cc);
    const on = [];
    for (const [r, c] of p.cells) for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
      const j = r * N + a, i = c * N + b, dist = Math.hypot(j - oj, i - oi);
      const open = DIRS.map(([x, y]) => !inP(r + x, c + y)), from = [a, N - 1 - b, N - 1 - a, b];   // distance to each side
      const frame = open.some((o, d) => o && from[d] === 0), margin = open.some((o, d) => o && from[d] === 1);
      if (r === cr && c === cc && p.icons.length && !frame) continue;      // the icon's own square stays plain
      const joint = (!open[2] && a === N - 1 && b % 4 > 0 && b % 4 < 3) || (!open[1] && b === N - 1 && a % 4 > 0 && a % 4 < 3);
      const toRing = dist < 20 ? Math.abs(((dist - 8.5 + 4.5) % 9) - 4.5) : 9, ring = dist > 7 && toRing < 0.5;
      const behind = (((beam + 0.62 - Math.atan2(oj - j, i - oi)) % 6.2832) + 6.2832) % 6.2832;
      const light = 0.62 * Math.max(0, 1 - behind / 1.4) * (1 - (0.35 * dist) / far);
      if (frame || (!margin && (ring || joint || (dist > 5.5 && toRing > 1.7 && light > BAYER[j % 4][i % 4] / 16 + 0.06)))) on.push(pixel(j, i));
    }
    let shape = join(on).intersect(body);
    if (keepOut) shape = shape.subtract(keepOut);
    return join(shape.decompose().filter((g) => g.area() > 0.6 * px * px));   // no crumbs too small to print
  }
  function piece(name, p) {
    const back = [], bare = [];      // the edge is set back for the outer leg, and the top stays plain under the other leg
    const icons = p.icons.map(([r, c, kind]) => solid(at(icon(kind), r, c), BASE - 0.2, BASE + RELIEF + ICON_UP));
    for (const [r, c, d] of p.sides) { back.push(at(band(d, LEG + GLUE), r, c)); bare.push(at(band(d, W + 0.8), r, c)); }
    const full = outline(p.cells), body = back.length ? full.subtract(join(back)) : full;
    const top = drawing(p, body, bare.length ? join(bare) : null);
    const mesh = M.Manifold.union([solid(body, 0, BASE), solid(top, BASE - 0.2, BASE + RELIEF), ...icons]);
    // its number underneath, mirrored so it reads right when the piece is turned over
    const [r, c] = p.cells.at(-1), w = name.length * 4 - 1, dots = [];
    [...name].forEach((ch, n) => [...FONT[ch]].forEach((v, k) => {
      if (v === "1") { const x = w / 2 - (n * 4 + (k % 3)), y = 2.5 - Math.floor(k / 3); dots.push(rect(x - 1.02, y - 1.02, x + 0.02, y + 0.02)); }
    }));
    return mesh.subtract(solid(at(join(dots), r, c), -1, 0.4));
  }
  /** A coloured side in its place on the piece. */
  function side(d) {
    const top = band(0, W, SHORT, 0), leg = band(0, LEG, SHORT, 0), z = BASE + LEG;
    return M.Manifold.union([solid(top, BASE, z - 0.29), solid(top.offset(-FOOT, "Miter"), z - 0.3, z), solid(leg, LIFT, BASE + 0.1)]).rotate([0, 0, -90 * d]);
  }
  return { piece, side };
}

/** Triangles of a solid: Float32Array, 9 numbers per triangle. */
function triangles(m) {
  const g = m.getMesh(), out = new Float32Array(g.triVerts.length * 3);
  g.triVerts.forEach((v, i) => { for (let k = 0; k < 3; k++) out[i * 3 + k] = g.vertProperties[v * g.numProp + k]; });
  return out;
}

const cache = new Map();   // the same piece at the same size is only computed once
/** {name, cells, icons: [[r,c,kind]], sides: [[r,c,d,colour]]} -> {body, parts: [{color, tris}]}, all in place. */
export function pieceSolids(p, S, W = SIDE_W) {
  const key = signature(p, S, W);
  if (!cache.has(key)) {
    const k = maker(S, W);
    cache.set(key, { body: triangles(k.piece(p.name, p)), parts: [
      ...p.sides.map(([r, c, d, color]) => ({ color, tris: triangles(k.side(d).translate([(c + 0.5) * S, -(r + 0.5) * S, 0])) }))] });
  }
  return cache.get(key);
}
const DESIGN = 6;          // change it when the shapes change: the page then says "print again"
export const signature = (p, S, W = SIDE_W) => JSON.stringify([DESIGN, p.name, p.cells, p.icons, p.sides, S, W]);
/** A strip ready to print: upside down, its visible face on the plate, the outer leg pointing up. */
export const sideSolid = (S, W = SIDE_W) => triangles(maker(S, W).side(0).rotate([180, 0, 0]));
/** Lay parts side by side on the printer plate. */
export function plate(list, width = 170, gap = 4) {
  let x = 0, y = 0, row = 0;
  const out = [];
  for (const t of list) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < t.length; i++) { lo[i % 3] = Math.min(lo[i % 3], t[i]); hi[i % 3] = Math.max(hi[i % 3], t[i]); }
    const w = hi[0] - lo[0], h = hi[1] - lo[1];
    if (x && x + w > width) { x = 0; y += row + gap; row = 0; }
    const move = [x - lo[0], y - lo[1], -lo[2]];
    out.push(t.map((v, i) => v + move[i % 3]));
    x += w + gap; row = Math.max(row, h);
  }
  const all = new Float32Array(out.reduce((a, t) => a + t.length, 0));
  let o = 0;
  for (const t of out) { all.set(t, o); o += t.length; }
  return all;
}

/** Binary STL, in mm. */
export function stl(tris) {
  const n = tris.length / 9, buf = new ArrayBuffer(84 + n * 50), v = new DataView(buf);
  v.setUint32(80, n, true);
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50, p = tris.subarray(t * 9, t * 9 + 9);
    const [ax, ay, az, bx, by, bz] = [p[3] - p[0], p[4] - p[1], p[5] - p[2], p[6] - p[0], p[7] - p[1], p[8] - p[2]];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, l = Math.hypot(nx, ny, nz) || 1;
    [nx / l, ny / l, nz / l, ...p].forEach((f, k) => v.setFloat32(o + k * 4, f, true));
  }
  return new Uint8Array(buf);
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
/** A plain zip (no compression): [{name, data: Uint8Array}] -> Blob. */
export function zip(files) {
  const body = [], index = [], enc = new TextEncoder();
  let at = 0, dir = 0;
  for (const { name, data } of files) {
    const n = enc.encode(name);
    let crc = 0xffffffff;
    for (const b of data) crc = CRC[(crc ^ b) & 255] ^ (crc >>> 8);
    const head = new DataView(new ArrayBuffer(26));      // the fields shared by both records
    head.setUint16(0, 20, true); head.setUint16(8, 0x5c21, true);
    head.setUint32(10, (crc ^ 0xffffffff) >>> 0, true); head.setUint32(14, data.length, true); head.setUint32(18, data.length, true); head.setUint16(22, n.length, true);
    const tail = new DataView(new ArrayBuffer(14)); tail.setUint32(10, at, true);
    body.push(new Uint8Array([0x50, 0x4b, 3, 4]), head.buffer, n, data);
    index.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), head.buffer, tail.buffer, n);
    at += 30 + n.length + data.length; dir += 46 + n.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, dir, true); end.setUint32(16, at, true);
  return new Blob([...body, ...index, end.buffer], { type: "application/zip" });
}
