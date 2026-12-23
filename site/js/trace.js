// The "trace key": what the tablet gives her at the end of day 7, to type on her phone.
// It carries the 7 radii she found (the phone needs them to decrypt the walk), scrambled so
// it looks random and every character depends on the ones before it, plus a check so a typo
// is caught. It is not the real lock: the walk only opens if the radii decrypt day 7.

import { radiusCode, radiusFromCode } from "./radius.js";

const ALPHA = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32: no I, L, O, U
const VERSION = 9; // 9: radii as in radius.js (5 squares)

function keystream(n) {
  let s = 0x2f6b9a1d;
  const out = [];
  for (let i = 0; i < n; i++) {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    out.push(s & 0xff);
  }
  return out;
}

function check16(bytes) {
  let h = 0x811c;
  for (const b of bytes) h = ((h ^ b) * 0x0193 + 0x5bd1) & 0xffff;
  return [h >> 8, h & 0xff];
}

/** radii: ["12.4", "1.35", "310", ...] -> "7KQ2-XH9M-..." (groups of 4). */
export function encodeTrace(radii) {
  const body = [VERSION];
  for (const r of radii) {
    const v = radiusCode(r);
    body.push(v >> 8, v & 0xff);
  }
  const plain = [...check16(body), ...body];
  const ks = keystream(plain.length);
  let prev = 0x5d;
  const bytes = plain.map((b, i) => (prev = (b ^ ks[i] ^ prev) & 0xff));
  let bits = 0, acc = 0, out = "";
  for (const x of bytes) {
    acc = ((acc << 8) | x) & 0xffff; bits += 8;
    while (bits >= 5) { out += ALPHA[(acc >> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) out += ALPHA[(acc << (5 - bits)) & 31];
  return out.match(/.{1,4}/g).join("-");
}

/** Typed key -> radii (strings like "12.4"), or null if it is not a valid key for nDays.
 *  partial: the live progress of the tablet, where the days not solved yet are null. */
export function decodeTrace(code, nDays, partial = false) {
  const clean = String(code).toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  const len = 3 + nDays * 2;
  let bits = 0, acc = 0;
  const bytes = [];
  for (const ch of clean) {
    const v = ALPHA.indexOf(ch);
    if (v < 0) return null;
    acc = ((acc << 5) | v) & 0xffff; bits += 5;
    if (bits >= 8) { bytes.push((acc >> (bits - 8)) & 0xff); bits -= 8; }
  }
  if (bytes.length !== len) return null;
  const ks = keystream(len);
  let prev = 0x5d;
  const plain = bytes.map((x, i) => { const b = (x ^ ks[i] ^ prev) & 0xff; prev = x; return b; });
  const body = plain.slice(2);
  const [c1, c2] = check16(body);
  if (plain[0] !== c1 || plain[1] !== c2 || body[0] !== VERSION) return null;
  const radii = [];
  for (let i = 0; i < nDays; i++) {
    const v = (body[1 + 2 * i] << 8) | body[2 + 2 * i];
    if (!v && !partial) return null;
    radii.push(radiusFromCode(v));
  }
  return radii;
}
