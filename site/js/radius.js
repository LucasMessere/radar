// Radii: every grid shows the distance in exactly 5 squares (the dot is a square too),
// as precise as 5 squares allow:
//   under 10 km     "1.304"  (1 m)
//   10 to 99 km     "24.65"  (10 m)
//   100 to 999 km   "309.4"  (100 m)
//   1000 km +       "01234"  (1 km)
// The lock uses the plain number ("1.304", "24.65", "309.4"), so any way she writes it works:
// "1,304", "01.30" = "1.3", "309.4 km".
// Same rules in generator/radius.py.

export const SQUARES = 5;
const decimals = (km) => (km < 9.9995 ? 3 : km < 99.995 ? 2 : km < 999.95 ? 1 : 0);

/** km -> the value the game uses (rounded to the 5-square precision). */
export function roundRadius(km) {
  const f = 10 ** decimals(km);
  return Math.round(km * f) / f;
}

/** km -> the 5 squares of the grid ("1.304", "24.65", "309.4"). */
export function radiusText(km) {
  const v = roundRadius(km);
  const t = v.toFixed(decimals(v)).padStart(SQUARES, "0");
  if (t.length !== SQUARES) throw new Error(`radius ${km} km does not fit in ${SQUARES} squares`);
  return t;
}

/** km -> the lock's text ("1.304", "1.3", "309.4"). */
export const radiusKey = (km) => String(roundRadius(km));

/** What she typed ("1,304", "01.30", " 309.4 km") -> the lock's text, or null if it is not a number. */
export function normRadius(input) {
  const s = String(input).trim().replace(/\s*km$/i, "").replace(",", ".").replace(/\s+/g, "");
  if (!/^\d{1,5}(\.\d{0,4})?$/.test(s)) return null;
  const v = Number(s);
  if (!isFinite(v) || v <= 0 || v >= 35535) return null;
  return radiusKey(v);
}

/** Lock text -> a number 1..65535 (2 bytes, for the day-7 key and the resume code); 0 = none. */
export function radiusCode(r) {
  if (!r) return 0;
  const v = Number(r);
  return v < 10 ? Math.round(v * 1000) : v < 100 ? 10000 + Math.round(v * 100)
    : v < 1000 ? 20000 + Math.round(v * 10) : 30000 + Math.round(v);
}

/** The reverse of radiusCode. */
export function radiusFromCode(c) {
  if (!c) return null;
  return radiusKey(c < 10000 ? c / 1000 : c < 20000 ? (c - 10000) / 100 : c < 30000 ? (c - 20000) / 10 : c - 30000);
}
