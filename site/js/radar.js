// The radar layer: a canvas over the map, at the screen's real resolution (sharp on iPad and
// retina screens), drawing circles, place points with their day label, each day's own radar
// sweep (centred on its place, clipped to its circle), blurred crossing patches, the boxes,
// the straight line to the box she picked and her GPS position. Fills are 1-bit dither patterns (1 dot = 1 CSS pixel) whose
// density "breathes": that is the beep, visually.

import { circlePoint, circlePoints } from "./geo.js";

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

const ease = (t) => (t >= 1 ? 1 : 1 - Math.pow(1 - t, 3));

export class Radar {
  constructor(map, canvas) {
    this.map = map;
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.circles = []; // {id, lat, lon, r, home, label, born, pts}
    this.blobs = [];   // {id, lat, lon, r, born, fade (1 = visible), to: {lat, lon, t0}}
    this.boxes = [];   // {order, lat, lon, done, born, sel, near}
    this.line = null;  // [[lat, lon], [lat, lon]]: from her to the box she picked
    this.dots = [];    // day 7 on the tablet: the real box spots, pulsing red {lat, lon, born, sel}
    this.dim = null;   // time when every circle starts fading into the background (day 7 replay)
    this.me = null;    // {lat, lon, acc}
    this.sweep = true; // per-circle sweeps on/off (off on the way to the boxes)
    this.last = 0;
    this.resize();
    addEventListener("resize", () => { this.resize(); if (this.col) this.setColors(this.col); });
    map.on("move zoom resize", () => this.draw(performance.now()));
  }

  /** canvas pixels per CSS pixel */
  get u() { return this.S; }

  pattern(color, level) {
    const u = this.S;
    const c = document.createElement("canvas");
    c.width = c.height = 4 * u;
    const x = c.getContext("2d");
    x.fillStyle = color;
    for (let i = 0; i < 16; i++) if (BAYER4[i] < level) x.fillRect((i % 4) * u, (i >> 2) * u, u, u);
    return this.ctx.createPattern(c, "repeat");
  }

  setColors({ ink, paper, signal }) {
    this.col = { ink, paper, signal };
    this.pat = { ink: [], signal: [] };
    for (let l = 0; l <= 16; l++) {
      this.pat.ink.push(this.pattern(ink, l));
      this.pat.signal.push(this.pattern(signal, l));
    }
  }

  resize() {
    this.S = Math.min(3, Math.max(1, Math.round(window.devicePixelRatio || 1)));
    this.canvas.width = Math.ceil(innerWidth * this.S);
    this.canvas.height = Math.ceil(innerHeight * this.S);
  }

  addCircle(c) {
    c.pts = circlePoints(c.lat, c.lon, c.r);
    c.born = c.born ?? performance.now();
    c.phase = Math.random() * Math.PI * 2;
    this.circles = this.circles.filter((x) => x.id !== c.id).concat(c);
  }

  /** Is the map being moved right now (by her, or by an animation)? */
  moving() { return performance.now() - (this.movedAt ?? -1e9) < 250; }

  start() {
    this.map.on("move zoom", () => { this.movedAt = performance.now(); });
    const loop = (t) => {
      // slow: while the GPS guides her, to save battery; full speed again while the map moves
      if (t - this.last > (this.moving() ? 30 : reduced ? 250 : this.slow ? 125 : 40)) { this.last = t; this.draw(t); }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  px(lat, lon) {
    const p = this.map.latLngToContainerPoint([lat, lon]);
    return [Math.round(p.x * this.S), Math.round(p.y * this.S)];
  }

  metersToPx(lat, lon, m) {
    const a = this.px(lat, lon), b = this.px(lat + m / 111320, lon);
    return Math.abs(a[1] - b[1]);
  }

  /** Screen path of a circle (growing from its centre while it is being drawn). */
  circlePath(c, g) {
    const ctx = this.ctx;
    const [cx, cy] = this.px(c.lat, c.lon);
    // The circle is stored with 256 sides. Zoomed in, a side of a big circle would run metres beside
    // the true circle, so the sides on screen are cut finer, until the gap is under a third of a pixel.
    const n = c.pts.length - 1, W = this.canvas.width, H = this.canvas.height;
    const gap = this.metersToPx(c.lat, c.lon, c.r) * (1 - Math.cos(Math.PI / n));
    const cut = g < 1 || gap <= 0.3 ? 1 : Math.min(64, 2 ** Math.ceil(Math.log2(Math.sqrt(gap / 0.3))));
    if (c.cut !== cut) { c.cut = cut; c.fine = new Map(); }
    ctx.beginPath();
    let px = 0, py = 0;
    c.pts.forEach(([la, lo], i) => {
      const [x, y] = this.px(la, lo);
      if (i && cut > 1 && Math.max(x, px) > -gap && Math.min(x, px) < W + gap && Math.max(y, py) > -gap && Math.min(y, py) < H + gap) {
        if (!c.fine.has(i)) c.fine.set(i, Array.from({ length: cut - 1 }, (_, j) =>
          circlePoint(c.lat, c.lon, c.r, (360 * (i - 1 + (j + 1) / cut)) / n)));
        for (const p of c.fine.get(i)) ctx.lineTo(...this.px(...p));
      }
      const X = cx + (x - cx) * g, Y = cy + (y - cy) * g;
      i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
      px = x; py = y;
    });
    ctx.closePath();
    return [cx, cy];
  }

  label(text, x, y, color) {
    const ctx = this.ctx, u = this.S;
    ctx.font = `${18 * u}px VT323, monospace`;
    const w = ctx.measureText(text).width + 8 * u, h = 20 * u;
    ctx.fillStyle = this.col.paper;
    ctx.fillRect(x, y - h, w, h);
    ctx.lineWidth = u;
    ctx.strokeStyle = color;
    ctx.strokeRect(x + u / 2, y - h + u / 2, w - u, h - u);
    ctx.fillStyle = color;
    ctx.textBaseline = "alphabetic";
    ctx.fillText(text, x + 4 * u, y - 5 * u);
  }

  draw(t) {
    if (!this.col) return;
    const ctx = this.ctx, u = this.S, W = this.canvas.width, H = this.canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = false;
    const breathe = reduced ? 0.5 : (Math.sin(t / 380) + 1) / 2;
    const newest = this.circles.length ? this.circles[this.circles.length - 1].id : null;
    const fadeK = this.dim == null ? 0 : ease(Math.max(0, t - this.dim) / 1500);
    const live = this.circles.filter((c) => t >= c.born); // not yet drawn during the replay

    // 1) each day's own radar sweep, centred on its place and clipped to its circle
    if (this.sweep && !reduced && fadeK < 1) {
      ctx.globalAlpha = 1 - fadeK;
      for (const c of live) {
        const g = ease((t - c.born) / 1800);
        ctx.save();
        const [cx, cy] = this.circlePath(c, g);
        ctx.clip();
        const strong = c.id === newest;
        const a = c.phase + (t / (strong ? 3600 : 5200)) * Math.PI * 2;
        const R = Math.hypot(W, H) * 2;
        const levels = strong ? [6, 4, 3, 2, 1, 1] : [3, 2, 1, 1];
        levels.forEach((lvl, i) => {
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.arc(cx, cy, R, a - (i + 1) * 0.08, a - i * 0.08);
          ctx.closePath();
          ctx.fillStyle = (c.home ? this.pat.signal : this.pat.ink)[lvl];
          ctx.fill();
        });
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        ctx.strokeStyle = c.home ? this.col.signal : this.col.ink;
        ctx.lineWidth = u;
        ctx.stroke();
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    // 2) circles
    for (const c of live) {
      let g = ease((t - c.born) / 1800);
      if (c.shrink) { const k = Math.min(1, (t - c.shrink.t0) / c.shrink.dur); g *= 1 - k * k; if (g < 0.004) continue; } // the end: closes in on the house
      ctx.globalAlpha = 1 - fadeK * (c.home ? 0.55 : 0.8);
      this.circlePath(c, g);
      ctx.lineWidth = (c.home ? 3 : 2) * u;
      ctx.strokeStyle = c.home ? this.col.signal : this.col.ink;
      ctx.setLineDash(c.home ? [] : [6 * u, 4 * u]);
      ctx.stroke();
      ctx.setLineDash([]);
      const age = t - c.born;
      if (age < 9000) { // breathing band on new circles
        ctx.lineWidth = 6 * u;
        ctx.strokeStyle = this.pat.ink[Math.round(2 + 6 * breathe * (1 - age / 9000))];
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    // 3) blurred crossings
    for (const b of this.blobs) {
      if (b.fade <= 0) continue;
      let lat = b.lat, lon = b.lon, k = 0;
      if (b.to) {
        k = ease((t - b.to.t0) / 2200);
        lat += (b.to.lat - lat) * k; lon += (b.to.lon - lon) * k;
      }
      const [x, y] = this.px(lat, lon);
      let r = Math.max(5 * u, this.metersToPx(b.lat, b.lon, b.r));
      if (b.to) r = r + (5 * u - r) * k;
      r *= ease((t - b.born) / 900);
      // analysis on day 7: decoys dim, crossings on the home circle light up
      const dim = b.dim !== undefined && !b.to ? 1 - 0.7 * ease((t - b.dim) / 600) : 1;
      ctx.globalAlpha = b.fade * dim;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(u, r), 0, Math.PI * 2);
      const lit = b.hot !== undefined && !b.to;
      ctx.fillStyle = this.pat.signal[lit ? Math.round(10 + 6 * breathe) : Math.round(3 + 6 * breathe)];
      ctx.fill();
      if (lit) {
        const age = t - b.hot;
        const on = ease(age / 500);
        // solid core + a ring that keeps pulsing outwards
        ctx.fillStyle = this.col.signal;
        const cr = 4 * u * on;
        ctx.fillRect(x - cr, y - cr, cr * 2, cr * 2);
        if (!reduced) {
          const ph = ((t - b.hot) % 1400) / 1400;
          ctx.beginPath();
          ctx.arc(x, y, Math.max(u, r) + (6 + 22 * ph) * u, 0, Math.PI * 2);
          ctx.lineWidth = 2 * u;
          ctx.strokeStyle = this.pat.signal[Math.round(16 * (1 - ph))];
          ctx.stroke();
        }
      }
      ctx.setLineDash([2 * u, 3 * u]);
      ctx.lineWidth = 1.5 * u;
      ctx.strokeStyle = this.col.signal;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    // 4) straight line from her to the box she picked
    if (this.line) {
      const [a, b] = this.line.map((q) => this.px(...q));
      ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b);
      ctx.lineWidth = 5 * u; ctx.strokeStyle = this.col.paper; ctx.stroke();   // paper casing: stands out from the roads
      ctx.lineWidth = 2 * u; ctx.strokeStyle = this.col.signal;
      ctx.setLineDash([8 * u, 6 * u]); ctx.lineDashOffset = reduced ? 0 : -(t / 60) * u; ctx.stroke();
      ctx.setLineDash([]); ctx.lineDashOffset = 0;
    }

    // 4b) day 7 on the tablet: the real box spots, pulsing red
    for (const d of this.dots) {
      if (t < d.born) continue;
      const [x, y] = this.px(d.lat, d.lon);
      const on = ease((t - d.born) / 500);
      if (!reduced) {
        const ph = ((t - d.born) % 1600) / 1600;
        ctx.beginPath();
        ctx.arc(x, y, (8 + 30 * ph) * u, 0, Math.PI * 2);
        ctx.lineWidth = 2 * u;
        ctx.strokeStyle = this.pat.signal[Math.round(16 * (1 - ph))];
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(x, y, 11 * u * on, 0, Math.PI * 2);
      ctx.fillStyle = this.pat.signal[Math.round(8 + 6 * breathe)];
      ctx.fill();
      const cr = 5 * u * on;
      ctx.fillStyle = this.col.signal;
      ctx.fillRect(x - cr, y - cr, cr * 2, cr * 2);
      if (d.sel) { // corner brackets around the one she is looking at
        const s = 22 * u, l = 8 * u;
        ctx.fillStyle = this.col.ink;
        for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          ctx.fillRect(x + sx * s - (sx > 0 ? 2 * u : 0), y + sy * s - (sy > 0 ? l : 0), 2 * u, l);
          ctx.fillRect(x + sx * s - (sx > 0 ? l : 0), y + sy * s - (sy > 0 ? 2 * u : 0), l, 2 * u);
        }
      }
    }

    // 5) place points + day labels (above the circles); places on the same spot of the screen share one label
    const tags = [];
    for (const c of live) {
      if (c.home || !c.label) continue;
      const [x, y] = this.px(c.lat, c.lon), near = tags.find((g) => Math.abs(g.x - x) < 44 * u && Math.abs(g.y - y) < 22 * u);
      if (near) near.list.push(c); else tags.push({ id: c.id, x, y, list: [c] });
    }
    const tagOf = new Map(tags.map((g) => [g.id, g.list.sort((a, b) => a.id - b.id).map((c) => c.label).join(" ")]));
    for (const c of live) {
      const age = t - c.born;
      const [cx, cy] = this.px(c.lat, c.lon);
      ctx.globalAlpha = c.home ? 1 : 1 - fadeK * 0.7;
      const pr = (3 + (age < 6000 ? Math.round(2 * breathe) : 0)) * u;
      ctx.fillStyle = c.home ? this.col.signal : this.col.ink;
      ctx.fillRect(cx - pr, cy - pr, pr * 2, pr * 2);
      ctx.fillRect(cx - 12 * u, cy - u / 2, 5 * u, u); ctx.fillRect(cx + 7 * u, cy - u / 2, 5 * u, u);
      ctx.fillRect(cx - u / 2, cy - 12 * u, u, 5 * u); ctx.fillRect(cx - u / 2, cy + 7 * u, u, 5 * u);
      if (age < 2400 && !reduced) { // ping ring
        const rr = (age / 2400) * 36 * u;
        ctx.strokeStyle = this.pat.ink[Math.round(12 * (1 - age / 2400))];
        ctx.lineWidth = 3 * u;
        ctx.strokeRect(cx - rr, cy - rr, rr * 2, rr * 2);
      }
      const tag = c.home ? c.label : tagOf.get(c.id);
      if (tag) this.label(tag, cx + 9 * u, cy - 9 * u, c.home ? this.col.signal : this.col.ink);
      ctx.globalAlpha = 1;
    }

    // 6) boxes
    ctx.textAlign = "center";
    for (const b of this.boxes) {
      if (t < b.born) continue;
      const [x, y] = this.px(b.lat, b.lon);
      const s = (b.sel ? 15 : 12) * u;
      if (b.sel && !b.done && !reduced) { // the box she picked pulses, faster when she is close
        const ph = (t % (b.near ? 700 : 1600)) / (b.near ? 700 : 1600);
        ctx.beginPath(); ctx.arc(x, y, (14 + 30 * ph) * u, 0, Math.PI * 2);
        ctx.lineWidth = 3 * u; ctx.strokeStyle = this.pat.signal[Math.round(16 * (1 - ph))]; ctx.stroke();
      }
      ctx.fillStyle = b.done ? this.col.ink : this.col.paper;
      ctx.fillRect(x - s, y - s, s * 2, s * 2);
      ctx.lineWidth = 2 * u;
      ctx.strokeStyle = b.done ? this.col.ink : this.col.signal;
      ctx.strokeRect(x - s + u, y - s + u, s * 2 - 2 * u, s * 2 - 2 * u);
      ctx.font = `${20 * u}px VT323, monospace`;
      ctx.fillStyle = b.done ? this.col.paper : this.col.signal;
      ctx.fillText(String(b.order), x, y + 6 * u);
    }
    ctx.textAlign = "start";

    // 7) her position
    if (this.me) {
      const [x, y] = this.px(this.me.lat, this.me.lon);
      const ar = this.metersToPx(this.me.lat, this.me.lon, this.me.acc || 0);
      if (ar > 8 * u) {
        ctx.beginPath(); ctx.arc(x, y, ar, 0, Math.PI * 2);
        ctx.fillStyle = this.pat.ink[2]; ctx.fill();
      }
      ctx.beginPath(); ctx.arc(x, y, 14 * u, 0, Math.PI * 2);
      ctx.fillStyle = this.col.paper; ctx.fill();
      ctx.lineWidth = 2 * u; ctx.strokeStyle = this.col.ink; ctx.stroke();
      if (reduced || Math.floor(t / 500) % 2 === 0) {
        ctx.fillStyle = this.col.signal;
        ctx.fillRect(x - 10 * u, y - 2 * u, 20 * u, 4 * u); ctx.fillRect(x - 2 * u, y - 10 * u, 4 * u, 20 * u);
      }
    }
  }
}
