// Progress kept in localStorage, plus a resume code she can paste in another browser.
// The code holds the radii she entered (her own progress), places found, boxes found.

import { radiusCode, radiusFromCode } from "./radius.js";

const ALPHA = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32

export class Store {
  constructor(key, nDays) {
    this.key = key;
    this.n = nDays;
    this.data = { radii: Array(nDays).fill(null), found: Array(nDays).fill(false), boxes: [], route: false,
                  sound: true, palette: null, booted: false };
    try {
      const raw = localStorage.getItem(key);
      if (raw) Object.assign(this.data, JSON.parse(raw));
    } catch { /* private mode: progress lives only in memory, the resume code still works */ }
  }
  save() {
    try { localStorage.setItem(this.key, JSON.stringify(this.data)); } catch { /* ignore */ }
  }
  reset() {
    const { sound, palette } = this.data;
    this.data = { radii: Array(this.n).fill(null), found: Array(this.n).fill(false), boxes: [], route: false,
                  sound, palette, booted: true };
    this.save();
  }
}

function checksum(bytes) {
  let s = 0x5a;
  for (const b of bytes) s = (s * 31 + b) & 0xff;
  return s;
}

export function encodeResume(d) {
  const bytes = [3]; // 3: radii as in radius.js (5 squares)
  for (const r of d.radii) {
    const v = radiusCode(r);
    bytes.push(v >> 8, v & 0xff);
  }
  let f = 0;
  d.found.forEach((x, i) => { if (x) f |= 1 << i; });
  bytes.push(f, d.route ? 1 : 0);
  let b = 0;
  d.boxes.forEach((o) => { b |= 1 << (o - 1); });
  bytes.push(b);
  bytes.push(checksum(bytes));
  let bits = 0, acc = 0, out = "";
  for (const x of bytes) {
    acc = (acc << 8) | x; bits += 8;
    while (bits >= 5) { out += ALPHA[(acc >> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) out += ALPHA[(acc << (5 - bits)) & 31];
  return out.match(/.{1,4}/g).join("-");
}

export function decodeResume(code, nDays) {
  const clean = code.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  let bits = 0, acc = 0;
  const bytes = [];
  for (const ch of clean) {
    const v = ALPHA.indexOf(ch);
    if (v < 0) return null;
    acc = ((acc << 5) | v) & 0xffff; bits += 5;
    if (bits >= 8) { bytes.push((acc >> (bits - 8)) & 0xff); bits -= 8; }
  }
  const len = 1 + nDays * 2 + 4;
  if (bytes.length < len || bytes[0] !== 3) return null;
  const body = bytes.slice(0, len - 1);
  if (checksum(body) !== bytes[len - 1]) return null;
  const radii = [], found = [], boxes = [];
  for (let i = 0; i < nDays; i++) {
    const v = (bytes[1 + 2 * i] << 8) | bytes[2 + 2 * i];
    radii.push(radiusFromCode(v));
    found.push(!!(bytes[1 + 2 * nDays] & (1 << i)));
  }
  const route = !!bytes[2 + 2 * nDays];
  const b = bytes[3 + 2 * nDays];
  for (let i = 0; i < 8; i++) if (b & (1 << i)) boxes.push(i + 1);
  return { radii, found, route, boxes };
}
