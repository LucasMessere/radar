// Radii: the grid always shows the radius in exactly 4 squares (the dot is a square too),
// as precise as 4 squares allow:
//   under 10 km   "1.35"  (10 m)
//   10 to 99 km   "24.6"  (100 m)
//   100 km +      "0310"  (1 km)
// The lock uses the plain number ("1.35", "24.6", "310"), so any way she writes it works:
// "1,35", "01.3" = "1.3", "0310" = "310".
// Same rules in generator/radius.py.

const decimals = (km) => (km < 9.995 ? 2 : km < 99.95 ? 1 : 0);

/** km -> the value the game uses (rounded to the 4-square precision). */
export function roundRadius(km) {
  const d = decimals(km), f = 10 ** d;
  return Math.round(km * f) / f;
}

/** km -> the 4 squares of the grid ("1.35", "24.6", "0310"). */
export function radiusText(km) {
  const v = roundRadius(km);
  const t = v.toFixed(decimals(v)).padStart(4, "0");
  if (t.length !== 4) throw new Error(`radius ${km} km does not fit in 4 squares`);
  return t;
}

/** km -> the lock's text ("1.35", "1.3", "310"). */
export const radiusKey = (km) => String(roundRadius(km));

/** What she typed ("1,35", "01.3", " 0310 ") -> the lock's text, or null if it is not a number. */
export function normRadius(input) {
  const s = String(input).trim().replace(",", ".").replace(/\s+/g, "");
  if (!/^\d{1,4}(\.\d{0,3})?$/.test(s)) return null;
  const v = Number(s);
  if (!isFinite(v) || v <= 0 || v >= 9999.5) return null;
  return radiusKey(v);
}

/** Lock text -> a number 1..11999 (2 bytes, for the day-7 key and the resume code); 0 = none. */
export function radiusCode(r) {
  if (!r) return 0;
  const v = Number(r);
  return v < 10 ? Math.round(v * 100) : v < 100 ? 1000 + Math.round(v * 10) : 2000 + Math.round(v);
}

/** The reverse of radiusCode. */
export function radiusFromCode(c) {
  if (!c) return null;
  return radiusKey(c < 1000 ? c / 100 : c < 2000 ? (c - 1000) / 10 : c - 2000);
}
