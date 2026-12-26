// The front page until the first transmission: a radar scope whose rings are the time left (days, hours,
// minutes, seconds from the centre out). It looks exactly the same whether the game is already online or not.

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const TURN = Math.PI * 2;
const RINGS = [                       // from, to (share of the radius), number of marks
  { key: "d", a: 0.34, b: 0.47, n: 14 }, { key: "h", a: 0.54, b: 0.63, n: 24 },
  { key: "m", a: 0.70, b: 0.79, n: 60 }, { key: "s", a: 0.86, b: 0.95, n: 60 }];
const pad = (v) => String(v).padStart(2, "0");

export function timeLeft(until) {
  const t = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  return { d: Math.floor(t / 86400), h: Math.floor(t / 3600) % 24, m: Math.floor(t / 60) % 60, s: t % 60 };
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Draws the scope in big square pixels, 2 colours + the signal colour. */
function scope(canvas, colors) {
  const ink = rgb(colors.ink), red = rgb(colors.signal), ctx = canvas.getContext("2d");
  let n = 0, dist, turn, img;
  const fit = () => {
    const size = Math.round(canvas.clientWidth / 2);   // one drawn pixel = 2 screen pixels
    if (!size || size === n) return;
    n = canvas.width = canvas.height = size;
    img = ctx.createImageData(n, n); dist = new Float32Array(n * n); turn = new Float32Array(n * n);
    for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i++) {
      const dx = x + 0.5 - n / 2, dy = y + 0.5 - n / 2;
      dist[i] = Math.hypot(dx, dy) / (n / 2); turn[i] = ((Math.atan2(dx, -dy) + TURN) % TURN) / TURN;   // 0 at the top, clockwise
    }
  };
  return (left, ms, still) => {
    fit();
    if (!n) return;
    const px = img.data, one = 2 / n, beam = still ? 0.12 : (ms / 6000) % 1, beat = still || ms % 1000 < 500;
    px.fill(0);
    for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i++) {
      const r = dist[i];
      if (r > 1) continue;
      const t = turn[i], level = BAYER[(y % 4) * 4 + (x % 4)] / 16;
      let c = r > 1 - 1.6 * one ? ink : null;                              // the rim
      const ring = RINGS.find((g) => r >= g.a && r < g.b);
      if (ring) {
        const at = t * ring.n, mark = Math.floor(at), edge = Math.min(at - mark, mark + 1 - at) / ring.n * TURN * r;
        if (edge > one * 0.75) {                                           // a gap between two marks
          if (mark < left[ring.key]) c = ring.key === "s" && mark === left.s - 1 ? red : ink;
          else if (level < 0.13) c = ink;
        }
      } else if (!c) {
        const behind = (beam - t + 1) % 1;                                 // the sweep: dense in front, thin behind
        if (behind < 0.3 && level < 0.62 * (1 - behind / 0.3)) c = ink;
        if (r < 0.34 && (Math.abs(x + 0.5 - n / 2) < 0.6 || Math.abs(y + 0.5 - n / 2) < 0.6) && (x + y) % 4 < 2) c = ink;
      }
      if (r < 0.055) c = beat ? red : null; else if (r < 0.085) c = null;  // the signal to come
      if (c) { px[i * 4] = c[0]; px[i * 4 + 1] = c[1]; px[i * 4 + 2] = c[2]; px[i * 4 + 3] = 255; }
    }
    ctx.putImageData(img, 0, 0);
  };
}

/** Shows the page until `until` (ms), then calls `onOpen` once. */
export function showGate(until, { colors, reduced, onOpen }) {
  const $ = (id) => document.getElementById(id), draw = scope($("gate-scope"), colors);
  const when = new Date(until), day = when.toLocaleDateString("fr-BE", { weekday: "long", day: "numeric", month: "long" });
  $("gate-when").textContent = `${day[0].toUpperCase()}${day.slice(1)} à ${when.getHours()}\u00a0h${when.getMinutes() ? ` ${pad(when.getMinutes())}` : ""}`;
  $("gate").hidden = false;
  for (const s of ["#map", ".hud", "#sheet"]) document.querySelector(s).inert = true;
  let shown = "", drawn = -1e9, open = false;
  const step = () => {
    if (open) return;
    if (Date.now() >= until) { open = true; onOpen(); return; }
    const left = timeLeft(until), text = JSON.stringify(left);
    if (text !== shown) {
      shown = text;
      for (const k of ["d", "h", "m", "s"]) $(`gate-${k}`).textContent = k === "d" ? left.d : pad(left[k]);
      if (reduced) draw(left, 0, true);
    }
    const now = performance.now();
    if (!reduced && !document.hidden && now - drawn > 66) { drawn = now; draw(left, now, false); }
  };
  step();
  if (reduced) addEventListener("resize", () => draw(timeLeft(until), 0, true));
  setInterval(step, reduced ? 250 : 70);
}
