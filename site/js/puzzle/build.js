// The encrypted game file read by the website (port of generator/build_site.py).
// Each day: AES-256-GCM, key = PBKDF2-SHA256 (200 000 rounds) of that day's radius ("12.4");
// the last day uses every radius joined with "|". Nothing secret is stored in clear.
import { dest } from "./plan.js";
import { normWords, wordHash } from "../words.js";

export const ITERATIONS = 200000;
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const rand = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
import { radiusKey as normRadius } from "../radius.js";
export { normRadius };

async function encryptBlock(obj, password, iterations) {
  const subtle = globalThis.crypto.subtle, salt = rand(16), iv = rand(12);
  const base = await subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base,
    { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const ct = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(obj))));
  return { salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

function blobFor(point, blur) {
  const off = blur * 0.75 * Math.sqrt(Math.random());
  const c = dest(point, Math.random() * 360, off);
  return { lat: +c[0].toFixed(6), lon: +c[1].toFixed(6), r_m: blur };
}

/** Accepted words "station, gare, Guillemins" -> {salt, hashes} */
async function wordsBlock(text) {
  const list = String(text || "").split(",").map(normWords).filter(Boolean);
  if (!list.length) return {};
  const salt = b64(rand(12));
  return { words_salt: salt, words: await Promise.all([...new Set(list)].map((w) => wordHash(salt, w))) };
}

/** plan: from computePlan; extra: {words: {dayId: "a, b"}, start_date, final_message, blur_m, zoom_cap} */
export async function buildGame(plan, extra = {}, { dateLock = true, test = false, iterations = ITERATIONS } = {}) {
  const blur = Number(extra.blur_m || 300), days = plan.days, order = days.map((d) => d.id);
  const blocks = [], forBox = {};
  let xid = 0;
  for (let k = 0; k < days.length - 1; k++) {
    const d = days[k], crossings = [];
    for (const c of plan.crossings) {
      if (Math.max(order.indexOf(c.days[0]), order.indexOf(c.days[1])) !== k) continue;   // shown on the later of its two days
      xid++;
      if (c.box) forBox[c.box] = xid;
      crossings.push({ id: xid, days: c.days, blob: blobFor([c.lat, c.lon], blur) });
    }
    blocks.push({ id: d.id, name: d.name, lat: d.lat, lon: d.lon, match_km: d.match_km, radius_m: +d.radius_m.toFixed(4),
                  radius_km: d.radius_km, crossings, ...(await wordsBlock(extra.words?.[d.id])) });
  }
  const h = days.at(-1);
  blocks.push({ id: h.id, name: h.name, lat: h.lat, lon: h.lon, match_km: h.match_km, radius_m: h.radius_m, radius_km: h.radius_km,
    crossings: [], final: true, ...(await wordsBlock(extra.words?.[h.id])),
    boxes: plan.boxes.map((b) => ({ id: b.id, order: b.order, lat: +b.lat.toFixed(7), lon: +b.lon.toFixed(7), hint: b.hint || "", crossing: forBox[b.id] ?? null })),
    walk: (plan.walk || []).map((p) => [+p[0].toFixed(6), +p[1].toFixed(6)]),
    final_message: extra.final_message || "Bravo !" });
  const radii = days.map((d) => normRadius(d.radius_km));
  const pws = [...radii.slice(0, -1), radii.join("|")];
  const start = new Date(`${extra.start_date || "2027-01-07"}T12:00:00Z`);
  const outDays = [];
  for (let k = 0; k < blocks.length; k++) {
    const date = new Date(start.getTime() + k * 86400000).toISOString().slice(0, 10);
    outDays.push({ n: blocks.length - 1 - k, date, ...(await encryptBlock(blocks[k], pws[k], iterations)) });
  }
  const data = { v: 1, kdf: { name: "PBKDF2", hash: "SHA-256", iterations }, date_lock: dateLock,
                 zoom_cap: extra.zoom_cap || 13, digits: plan.digits, test, days: outDays,
                 unlock_hour: extra.unlock_hour ?? 12 };  // each envelope opens at this hour, local time
  if (test) data.test_answers = days.map((d) => ({ radius: normRadius(d.radius_km), place: d.name }));
  return data;
}
