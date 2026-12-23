// Generates the 7 grids in the background so the page stays responsive.
// In: {lib: {P1: {label, shape, edges}}, days: [{id, n, radius_km, pieces:[names]}], digits, format, seed, style, cols}
// Out: {log: "..."} messages, then {done: [day json...]} or {error: "..."}
import { Rng } from "./rng.js";
import { parsePiece } from "./polyomino.js";
import { DEFAULT_FORMAT, dayToJson, formatMessage, generateAll, setMaxRows } from "./gridgen.js";

self.onmessage = (e) => {
  const { lib, days, digits = 2, format = DEFAULT_FORMAT, seed = 2027, style = "mixed", allowed = null, cols = null, rows = null } = e.data;
  setMaxRows(rows);
  try {
    const pieces = Object.fromEntries(Object.entries(lib).map(([k, p]) => [k, parsePiece(k, p.shape, p.label, p.edges)]));
    const labels = Object.fromEntries(Object.entries(lib).map(([k, p]) => [k, p.label]));
    const specs = days.map((d) => {
      const [message, pattern] = formatMessage(d.n, d.radius_km, digits, format);
      return { id: d.id, pieces: d.pieces.map((p) => pieces[p]), message, pattern, constraints: d.rules || [],
               blocked: d.blocked || 0, level: d.level || "normal", easy: d.easy, extra: d.extra };
    });
    const t = Date.now();
    const res = generateAll(specs, new Rng(seed), { style, labels, auto: true, allowed: allowed && new Set(allowed), cols,
                                                     log: (m) => self.postMessage({ log: m }) });
    self.postMessage({ log: `done in ${((Date.now() - t) / 1000).toFixed(1)} s` });
    self.postMessage({ done: res.map((r, i) => ({ ...dayToJson(r, labels), n: days[i].n, pieces: days[i].pieces })) });
  } catch (err) {
    self.postMessage({ error: String(err.message || err) });
  }
};
