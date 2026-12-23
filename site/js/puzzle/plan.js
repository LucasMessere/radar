// Circle geometry with the final-day twist (port of generator/plan.py + geo.py).
// Days 1-6: one place each; each pair of days points to one box (their circles cross there).
// Day 7: home. The home circle passes exactly through every box;
// boxes are snapped onto it. Every other crossing is a decoy and must stay away from that circle.
// Needs geographiclib (globalThis.geodesic), the same library as the Python generator.

import { roundRadius } from "../radius.js";

const G = () => globalThis.geodesic.Geodesic.WGS84;
const R_EARTH = 6371008.8;
const rad = (d) => (d * Math.PI) / 180, deg = (r) => (r * 180) / Math.PI;

export const dist = (a, b) => G().Inverse(a[0], a[1], b[0], b[1]).s12;
export const azimuth = (a, b) => G().Inverse(a[0], a[1], b[0], b[1]).azi1;
export function dest(a, az, s) { const d = G().Direct(a[0], a[1], az, s); return [d.lat2, d.lon2]; }
export const snapToCircle = (c, p, r) => dest(c, azimuth(c, p), r);

const vec = (p) => [Math.cos(rad(p[0])) * Math.cos(rad(p[1])), Math.cos(rad(p[0])) * Math.sin(rad(p[1])), Math.sin(rad(p[0]))];
const unvec = ([x, y, z]) => { const n = Math.hypot(x, y, z); return [deg(Math.asin(z / n)), deg(Math.atan2(y, x))]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function sphereIntersections(c1, r1, c2, r2) {
  const p1 = vec(c1), p2 = vec(c2), a1 = r1 / R_EARTH, a2 = r2 / R_EARTH;
  const d = Math.max(-1, Math.min(1, dot(p1, p2))), den = 1 - d * d;
  if (den < 1e-18) return [];
  const al = (Math.cos(a1) - d * Math.cos(a2)) / den, be = (Math.cos(a2) - d * Math.cos(a1)) / den;
  const x0 = p1.map((u, i) => al * u + be * p2[i]);
  const n = [p1[1] * p2[2] - p1[2] * p2[1], p1[2] * p2[0] - p1[0] * p2[2], p1[0] * p2[1] - p1[1] * p2[0]];
  const x0n = dot(x0, x0);
  if (x0n > 1) return [];
  const t = Math.sqrt((1 - x0n) / dot(n, n));
  return [1, -1].map((s) => unvec(x0.map((x, i) => x + s * t * n[i])));
}
function refine(p, c1, r1, c2, r2) {
  for (let it = 0; it < 12; it++) {
    const g1 = G().Inverse(c1[0], c1[1], p[0], p[1]), g2 = G().Inverse(c2[0], c2[1], p[0], p[1]);
    const f1 = g1.s12 - r1, f2 = g2.s12 - r2;
    if (Math.abs(f1) < 1e-4 && Math.abs(f2) < 1e-4) break;
    const a1 = rad(g1.azi2), a2 = rad(g2.azi2);
    const j = [[Math.sin(a1), Math.cos(a1)], [Math.sin(a2), Math.cos(a2)]];
    const det = j[0][0] * j[1][1] - j[0][1] * j[1][0];
    if (Math.abs(det) < 1e-12) break;
    const de = (-f1 * j[1][1] + f2 * j[0][1]) / det, dn = (-f2 * j[0][0] + f1 * j[1][0]) / det;
    p = dest(p, deg(Math.atan2(de, dn)), Math.hypot(de, dn));
  }
  return p;
}
function sphereRadius(c, r, toward) {
  const q = dest(c, azimuth(c, toward), r);
  return Math.acos(Math.max(-1, Math.min(1, dot(vec(c), vec(q))))) * R_EARTH;
}
/** Points where two geodesic circles cross (0 or 2). */
export function circleIntersections(c1, r1, c2, r2) {
  const out = [];
  for (const g of sphereIntersections(c1, sphereRadius(c1, r1, c2), c2, sphereRadius(c2, r2, c1))) {
    const p = refine(g, c1, r1, c2, r2);
    if (Math.abs(dist(p, c1) - r1) < 0.05 && Math.abs(dist(p, c2) - r2) < 0.05) out.push(p);
  }
  return out;
}
export function crossingAngle(p, c1, c2) {
  const a1 = G().Inverse(c1[0], c1[1], p[0], p[1]).azi2, a2 = G().Inverse(c2[0], c2[1], p[0], p[1]).azi2;
  const d = Math.abs(a1 - a2) % 180;
  return Math.min(d, 180 - d);
}
export function distToPolyline(p, line) {
  const k = Math.cos(rad(p[0])), m = 111320;
  const pts = line.map((q) => [(q[1] - p[1]) * m * k, (q[0] - p[0]) * m]);
  if (pts.length === 1) return Math.hypot(...pts[0]);
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1], dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
    const t = L === 0 ? 0 : Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / L));
    best = Math.min(best, Math.hypot(x1 + t * dx, y1 + t * dy));
  }
  return best;
}

// decoy_gap_m: null = follow the home circle's size (see decoyGap); a number forces that distance.
export const DEFAULTS = { decoy_gap_m: null, min_angle_deg: 20, max_snap_m: 25, walk_max_m: 20, match_km: 1.5 };
/** How far fake crossings must stay from the home circle: 15 % of its radius, between 50 and 300 m,
 *  so a small circle is as easy to set up as a big one and fakes look equally far off it on screen. */
export const decoyGap = (homeRadius) => Math.round(Math.max(50, Math.min(300, 0.15 * homeRadius)));
/** Closer than this, a fake looks like it is ON the circle: 4 % of the radius, between 25 and 80 m. Only this blocks;
 *  between the two it is advice (on day 7 the site hides the fakes and marks the real boxes itself). */
export const decoyMin = (homeRadius) => Math.round(Math.max(25, Math.min(80, 0.04 * homeRadius)));
export const radiusDigits = (radii) => (radii.some((r) => Math.round(r * 10) / 10 >= 100) ? 3 : 2);
const round1 = (x) => Math.round(x * 10) / 10;

/** cfg: {home:{lat,lon,name}, boxes:[{id,lat,lon,hint}], days:[{id,name,lat,lon,box,match_km}], settings, walk?}
 *  Returns the plan (same shape as the Python plan.json) with errors and warnings. */
export function computePlan(cfg) {
  const s = { ...DEFAULTS, ...(cfg.settings || {}) };
  const home = [cfg.home.lat, cfg.home.lon];
  const errors = [], warnings = [];
  const byBox = {};
  for (const d of cfg.days) (byBox[d.box] ||= []).push(d.id);
  for (const b of cfg.boxes) if (!byBox[b.id]) errors.push(`box ${b.id}: no day points to it`);
  for (const [bid, ids] of Object.entries(byBox)) {
    if (!cfg.boxes.some((b) => b.id === bid)) errors.push(`days ${ids.join(", ")} point to an unknown box ${bid}`);
    else if (ids.length < 2) errors.push(`box ${bid}: only one day (${ids[0]}) points to it; a crossing needs two`);
  }
  if (errors.length) return { errors, warnings, fatal: true };

  // 1) home radius (the owner's, or the boxes' average), kept exact; boxes snapped onto that circle.
  //    Every radius_m is exact and is what the map draws; radius_km is the short number in the grid.
  const raw = cfg.boxes.map((b) => dist(home, [b.lat, b.lon]));
  const R7 = cfg.home_radius_m || raw.reduce((a, b) => a + b, 0) / raw.length;
  s.decoy_min_m = s.decoy_gap_m ?? decoyMin(R7);   // a distance set by hand is strict
  s.decoy_gap_m ??= decoyGap(R7);
  const snapped = {};
  cfg.boxes.forEach((b, i) => {
    const p = snapToCircle(home, [b.lat, b.lon], R7), shift = Math.abs(raw[i] - R7);
    snapped[b.id] = { id: b.id, lat: p[0], lon: p[1], shift_m: round1(shift), chosen: [b.lat, b.lon], hint: b.hint || "" };
    if (shift > s.max_snap_m) warnings.push(`box ${b.id} moves ${Math.round(shift)} m to reach the home circle (more than ${s.max_snap_m} m): pick a spot closer to the home circle`);
  });
  // 2) day radii to their box
  const days = cfg.days.map((d) => {
    const b = snapped[d.box], r = dist([d.lat, d.lon], [b.lat, b.lon]);
    return { id: d.id, name: d.name, lat: d.lat, lon: d.lon, match_km: d.match_km ?? s.match_km, box: d.box,
             radius_m: r, radius_km: roundRadius(r / 1000) };
  });
  const homeDay = { id: cfg.home.id || "j0", name: cfg.home.name || "Maison", lat: home[0], lon: home[1],
                    match_km: cfg.home.match_km ?? s.match_km, box: null, radius_m: R7, radius_km: roundRadius(R7 / 1000) };
  // 3) every crossing between day circles
  const crossings = [];
  for (let i = 0; i < days.length; i++) for (let j = i + 1; j < days.length; j++) {
    const a = days[i], b = days[j];
    for (const p of circleIntersections([a.lat, a.lon], a.radius_m, [b.lat, b.lon], b.radius_m)) {
      let real = null;
      if (a.box === b.box) { const bx = snapped[a.box]; if (dist(p, [bx.lat, bx.lon]) < 1) real = a.box; }
      crossings.push({ days: [a.id, b.id], lat: p[0], lon: p[1], box: real,
                       home_gap_m: round1(Math.abs(dist(home, p) - R7)),
                       angle_deg: round1(crossingAngle(p, [a.lat, a.lon], [b.lat, b.lon])) });
    }
  }
  // 4) checks
  for (const bid in snapped) if (!crossings.some((c) => c.box === bid)) errors.push(`box ${bid}: its two circles do not cross there`);
  for (const c of crossings) {
    if (c.box && c.angle_deg < s.min_angle_deg) warnings.push(`box ${c.box}: the circles of ${c.days.join(" + ")} cross at a shallow angle (${c.angle_deg}°): the crossing will look blurry; pair places in more different directions`);
    if (!c.box && c.home_gap_m < s.decoy_min_m) errors.push(`the fake crossing of ${c.days.join(" + ")} is only ${Math.round(c.home_gap_m)} m from the home circle (needs ${s.decoy_min_m} m): it looks like it is on the circle. Try "Best pairing" (step 1), or move a box.`);
  }
  const near = crossings.filter((c) => !c.box && c.home_gap_m >= s.decoy_min_m && c.home_gap_m < s.decoy_gap_m).map((c) => Math.round(c.home_gap_m)).sort((a, b) => a - b);
  if (near.length) warnings.push(`${near.length} fake crossing${near.length > 1 ? "s are" : " is"} rather close to the home circle (${near.join(", ")} m; ${s.decoy_gap_m} m or more looks cleaner). You can keep your spots: on day 7 the site hides the fakes and marks the real boxes itself.`);
  for (const d of [...days, homeDay]) if (d.radius_km < 0.1) errors.push(`${d.id}: radius under 0.1 km`);
  // walk: box order along it
  const walk = cfg.walk && cfg.walk.length > 1 ? cfg.walk : null;
  if (walk) {
    const along = (b) => { let best = Infinity, idx = 0; walk.forEach((q, k) => { const dd = dist([b.lat, b.lon], q); if (dd < best) { best = dd; idx = k; } }); return idx; };
    for (const b of Object.values(snapped)) {
      b.walk_gap_m = round1(distToPolyline([b.lat, b.lon], walk));
      if (b.walk_gap_m > s.walk_max_m) errors.push(`the walk passes ${Math.round(b.walk_gap_m)} m from box ${b.id} (max ${s.walk_max_m} m)`);
    }
    Object.keys(snapped).sort((x, y) => along(snapped[x]) - along(snapped[y])).forEach((bid, n) => { snapped[bid].order = n + 1; });
  } else Object.keys(snapped).forEach((bid, n) => { snapped[bid].order = n + 1; });
  return {
    days: [...days, homeDay], home: { lat: home[0], lon: home[1], radius_m: R7 },
    boxes: Object.values(snapped).sort((a, b) => a.order - b.order), crossings, walk,
    digits: radiusDigits([...days, homeDay].map((d) => d.radius_km)), settings: s, errors, warnings,
  };
}

/** Try every way to give each box at least two days; best first (fake crossings far from the home circle). */
export function autoPair(cfg, top = 3) {
  const ids = cfg.days.map((d) => d.id), boxIds = cfg.boxes.map((b) => b.id), nb = boxIds.length;
  if (!nb || ids.length < 2 * nb) throw new Error(`each box needs at least 2 places (${ids.length} places, ${nb} boxes)`);
  const minAngle = { ...DEFAULTS, ...(cfg.settings || {}) }.min_angle_deg;
  const results = [];
  for (let code = 0; code < nb ** ids.length; code++) {
    const assign = {}, count = new Array(nb).fill(0);
    let c = code;
    for (const id of ids) { const b = c % nb; c = Math.floor(c / nb); assign[id] = boxIds[b]; count[b]++; }
    if (count.some((n) => n < 2)) continue;
    const p = computePlan({ ...cfg, walk: null, days: cfg.days.map((d) => ({ ...d, box: assign[d.id] })) });
    if (p.fatal) continue;
    const gaps = p.crossings.filter((c) => !c.box).map((c) => c.home_gap_m), angles = p.crossings.filter((c) => c.box).map((c) => c.angle_deg);
    results.push({ gap: gaps.length ? Math.min(...gaps) : 1e9, angle: angles.length ? Math.min(...angles) : 0, assign });
  }
  results.sort((a, b) => ((a.angle < minAngle) - (b.angle < minAngle)) || (b.gap - a.gap) || (b.angle - a.angle));
  return results.slice(0, top);
}

/** Smallest moves of the boxes along the home circle (with the pairing that goes with them) that pass every check.
 *  Tries every pairing with every box moved up to `reach` metres each way. Returns up to 3 clearly different options,
 *  smallest move first: {boxes:[{id,lat,lon,move_m,dir}], assign, gap, angle, max_move}. Needs 1 to 3 boxes. */
export async function suggestSpots(cfg, { reach = 600, step = 50, margin = 15, onProgress = null } = {}) {
  const s = { ...DEFAULTS, ...(cfg.settings || {}) };
  const home = [cfg.home.lat, cfg.home.lon], nb = cfg.boxes.length, nd = cfg.days.length;
  if (nb < 1 || nb > 3 || nd < 2 * nb) return [];
  const raw = cfg.boxes.map((b) => dist(home, [b.lat, b.lon]));
  const R = cfg.home_radius_m || raw.reduce((a, b) => a + b, 0) / nb;
  const need = (s.decoy_gap_m ?? decoyGap(R)) + margin, needAngle = s.min_angle_deg + 1;
  reach = Math.min(reach, R);   // about 57 degrees each way at most on a small circle
  const half = Math.round(reach / step), n = 2 * half + 1;
  const az0 = cfg.boxes.map((b) => azimuth(home, [b.lat, b.lon]));
  const spots = az0.map((az) => Array.from({ length: n }, (_, k) => dest(home, az + deg(((k - half) * step) / R), R)));
  const places = cfg.days.map((d) => [d.lat, d.lon]);
  const radii = places.map((p) => spots.map((row) => row.map((q) => dist(p, q))));
  const gapOf = (p) => Math.abs(dist(home, p) - R);
  // tables: is this pair of days fine when day i points to box a (moved to ka) and day j to box b (moved to kb)?
  const T = new Map(), key = (i, j, a, b) => ((i * nd + j) * nb + a) * nb + b;
  const total = (nd * (nd - 1)) / 2;
  let done = 0;
  for (let i = 0; i < nd; i++) for (let j = i + 1; j < nd; j++) {
    for (let a = 0; a < nb; a++) for (let b = 0; b < nb; b++) {
      const t = new Float32Array(a === b ? n * 2 : n * n);   // worst gap (and, same box, the crossing angle)
      for (let ka = 0; ka < n; ka++) {
        if (a === b) {
          const q = spots[a][ka];
          const pts = circleIntersections(places[i], radii[i][a][ka], places[j], radii[j][b][ka]).filter((p) => dist(p, q) >= 1);
          t[ka] = pts.length ? Math.min(...pts.map(gapOf)) : 1e9;
          t[n + ka] = crossingAngle(q, places[i], places[j]);
        } else for (let kb = 0; kb < n; kb++) {
          const pts = circleIntersections(places[i], radii[i][a][ka], places[j], radii[j][b][kb]);
          t[ka * n + kb] = pts.length ? Math.min(...pts.map(gapOf)) : 1e9;
        }
      }
      T.set(key(i, j, a, b), t);
    }
    onProgress?.(++done / total);
    await new Promise((r) => setTimeout(r));   // keep the page alive
  }
  // every pairing x every move
  const found = [], ks = new Array(nb).fill(0);
  // boxes stay at least half a radius apart, or as close as the owner already put them
  let apart = 0.5 * R;
  for (let a = 0; a < nb; a++) for (let b = a + 1; b < nb; b++) apart = Math.min(apart, dist(spots[a][half], spots[b][half]) - 1);
  for (let code = 0; code < nb ** nd; code++) {
    const as = [], count = new Array(nb).fill(0);
    for (let c = code, i = 0; i < nd; i++, c = Math.floor(c / nb)) { as.push(c % nb); count[c % nb]++; }
    if (count.some((x) => x < 2)) continue;
    const pairs = [];
    for (let i = 0; i < nd; i++) for (let j = i + 1; j < nd; j++) pairs.push([as[i], as[j], T.get(key(i, j, as[i], as[j]))]);
    let best = null;
    for (let m = 0; m < n ** nb; m++) {
      let c = m, max = 0, sum = 0;
      for (let b = 0; b < nb; b++, c = Math.floor(c / n)) { ks[b] = c % n; const v = Math.abs(ks[b] - half); sum += v; if (v > max) max = v; }
      const cost = max * 100 + sum;
      if (best && cost > best.cost) continue;
      let gap = 1e9, angle = 90, ok = true;
      for (const [a, b, t] of pairs) {
        const g = a === b ? t[ks[a]] : t[ks[a] * n + ks[b]];
        if (g < need) { ok = false; break; }
        if (g < gap) gap = g;
        if (a === b) { const an = t[n + ks[a]]; if (an < needAngle) { ok = false; break; } if (an < angle) angle = an; }
      }
      if (!ok || (best && cost === best.cost && gap <= best.gap)) continue;
      for (let a = 0; a < nb && ok; a++) for (let b = a + 1; b < nb; b++) if (dist(spots[a][ks[a]], spots[b][ks[b]]) < apart) { ok = false; break; }
      if (ok) best = { cost, gap, angle, ks: [...ks], as };
    }
    if (best) found.push(best);
  }
  found.sort((x, y) => x.cost - y.cost || y.gap - x.gap);
  const picked = [];
  for (const f of found) {
    if (picked.length === 3) break;
    if (picked.some((p) => Math.max(...p.ks.map((k, b) => Math.abs(k - f.ks[b]))) * step < 100)) continue;
    picked.push(f);
  }
  const NAMES = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
  return picked.map((f) => ({
    boxes: cfg.boxes.map((b, i) => {
      const from = spots[i][half], to = spots[i][f.ks[i]], stay = f.ks[i] === half;
      // on the circle even when it stays: that is where the plan puts it anyway
      return { id: b.id, lat: +to[0].toFixed(6), lon: +to[1].toFixed(6), move_m: stay ? 0 : Math.round(dist(from, to)),
               dir: stay ? "" : NAMES[(Math.round(azimuth(from, to) / 45) + 8) % 8] };
    }),
    assign: Object.fromEntries(cfg.days.map((d, i) => [d.id, cfg.boxes[f.as[i]].id])),
    gap: f.gap, angle: f.angle, max_move: Math.max(...f.ks.map((k) => Math.abs(k - half))) * step,
  }));
}

/** Points where the walk crosses the circle of radius R around home (each on the walk and on the circle). */
export function walkCrossings(home, walk, R, minGap = 40) {
  const k = Math.cos(rad(home[0])), m = 111320, out = [];
  const pts = walk.map((q) => [(q[1] - home[1]) * m * k, (q[0] - home[0]) * m]);
  for (let i = 0; i + 1 < pts.length; i++) {
    const [x, y] = pts[i], dx = pts[i + 1][0] - x, dy = pts[i + 1][1] - y;
    const a = dx * dx + dy * dy, b = 2 * (x * dx + y * dy), c = x * x + y * y - R * R, disc = b * b - 4 * a * c;
    if (!a || disc < 0) continue;
    for (const s of [-1, 1]) {
      const t = (-b + s * Math.sqrt(disc)) / (2 * a);
      if (t < 0 || t > 1) continue;
      const p = snapToCircle(home, [home[0] + (y + t * dy) / m, home[1] + (x + t * dx) / (m * k)], R);
      if (out.every((q) => dist(p, q) >= minGap)) out.push(p);
    }
  }
  return out;
}

/** Box spots that stay ON THE WALK: tries every size of home circle, every set of points where the walk crosses it
 *  and every pairing. Returns up to 3 different options, smallest move from the owner's spots first (ok: true);
 *  if none passes every check, the one with the fakes furthest away (ok: false); [] if the walk never fits. */
export async function suggestOnWalk(cfg, { step = 10, minR = 300, margin = 5, onProgress = null } = {}) {
  const s = { ...DEFAULTS, ...(cfg.settings || {}) };
  const home = [cfg.home.lat, cfg.home.lon], nb = cfg.boxes.length, nd = cfg.days.length, walk = cfg.walk;
  if (!walk || walk.length < 2 || nb < 1 || nb > 3 || nd < 2 * nb) return [];
  const own = cfg.boxes.map((b) => (cfg.home_radius_m ? snapToCircle(home, [b.lat, b.lon], cfg.home_radius_m) : [b.lat, b.lon])), places = cfg.days.map((d) => [d.lat, d.lon]);
  let ownApart = Infinity;
  for (let a = 0; a < nb; a++) for (let b = a + 1; b < nb; b++) ownApart = Math.min(ownApart, dist(own[a], own[b]));
  const maxR = Math.min(5000, Math.max(...walk.map((q) => dist(home, q))));
  const assigns = [];
  for (let code = 0; code < nb ** nd; code++) {
    const as = [], count = new Array(nb).fill(0);
    for (let c = code, i = 0; i < nd; i++, c = Math.floor(c / nb)) { as.push(c % nb); count[c % nb]++; }
    if (count.every((x) => x >= 2)) assigns.push(as);
  }
  const sets = (m) => {   // which crossing point each box takes, in order: all the arrangements
    let r = [[]];
    for (let b = 0; b < nb; b++) r = r.flatMap((x) => Array.from({ length: m }, (_, i) => i).filter((i) => !x.includes(i)).map((i) => [...x, i]));
    return r;
  };
  const found = [];
  let closest = null;
  const first = Math.ceil(minR / step) * step;
  for (let R = first; R <= maxR; R += step) {
    if ((R / step) % 4 === 0) { onProgress?.((R - first) / (maxR - first || 1)); await new Promise((r) => setTimeout(r)); }
    const pts = walkCrossings(home, walk, R).slice(0, 14), m = pts.length;
    if (m < nb) continue;
    const need = (s.decoy_gap_m ?? decoyGap(R)) + margin, apart = Math.min(0.5 * R, ownApart * 0.8);
    const rr = places.map((p) => pts.map((q) => dist(p, q)));
    const gapOf = (p) => Math.abs(dist(home, p) - R);
    const memo = new Map();
    const pairInfo = (i, j, a, b) => {   // day i goes to point a, day j to point b
      const key = ((i * nd + j) * m + a) * m + b;
      let v = memo.get(key);
      if (!v) {
        let x = circleIntersections(places[i], rr[i][a], places[j], rr[j][b]);
        if (a === b) x = x.filter((p) => dist(p, pts[a]) >= 1);
        v = { gap: x.length ? Math.min(...x.map(gapOf)) : 1e9, angle: a === b ? crossingAngle(pts[a], places[i], places[j]) : 90 };
        memo.set(key, v);
      }
      return v;
    };
    for (const set of sets(m)) {
      if (set.some((x, a) => set.some((y, b) => b > a && dist(pts[x], pts[y]) < apart))) continue;
      const moves = set.map((x, b) => dist(own[b], pts[x])), cost = Math.max(...moves) + 0.1 * moves.reduce((x, y) => x + y, 0);
      let best = null;
      for (const as of assigns) {
        // below this gap the arrangement is of no use, neither as a solution nor as the closest one
        const floor = Math.min(need, closest ? closest.ratio * need : 0);
        let gap = 1e9, angle = 90, good = true;
        for (let i = 0; i < nd && good; i++) for (let j = i + 1; j < nd; j++) {
          const v = pairInfo(i, j, set[as[i]], set[as[j]]);
          if (v.gap < gap) gap = v.gap;
          if (v.angle < angle) angle = v.angle;
          if (gap < floor || angle < s.min_angle_deg + 0.5) { good = false; break; }
        }
        if (good && (!best || gap > best.gap)) best = { R, cost, gap, angle, as, moves, pts: set.map((x) => pts[x]), ratio: gap / need, ok: gap >= need };
      }
      if (!best) continue;
      if (best.ok) found.push(best);
      if (!closest || best.ratio > closest.ratio) closest = best;
    }
  }
  found.sort((x, y) => x.cost - y.cost);
  const picked = [];
  for (const f of found) {
    if (picked.length === 3) break;
    if (picked.every((p) => Math.max(...p.pts.map((q, b) => dist(q, f.pts[b]))) >= 100)) picked.push(f);
  }
  if (!picked.length && closest) picked.push(closest);
  const NAMES = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
  return picked.map((f) => ({
    ok: f.ok, radius_m: f.R, gap: f.gap, angle: f.angle, need: s.decoy_gap_m ?? decoyGap(f.R),
    boxes: cfg.boxes.map((b, i) => ({ id: b.id, lat: +f.pts[i][0].toFixed(6), lon: +f.pts[i][1].toFixed(6), move_m: Math.round(f.moves[i]),
      dir: NAMES[(Math.round(azimuth(own[i], f.pts[i]) / 45) + 8) % 8] })),
    assign: Object.fromEntries(cfg.days.map((d, i) => [d.id, cfg.boxes[f.as[i]].id])),
  }));
}
