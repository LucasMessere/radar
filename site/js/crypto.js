// Decrypts one day of game data (AES-256-GCM, key = PBKDF2-SHA256 of the radius).
// Works in browsers (WebCrypto) and in Node 20+ (globalThis.crypto) for tests.

const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** "12,4" / "012.4" / " 12.40 " -> "12.4". Returns null if it is not a number. */
export function normRadius(input) {
  const s = String(input).trim().replace(",", ".").replace(/\s+/g, "");
  if (!/^\d{1,4}(\.\d{0,3})?$/.test(s)) return null;
  const v = Number(s);
  if (!isFinite(v) || v <= 0) return null;
  return (Math.round(v * 10) / 10).toFixed(1);
}

/** Password of day k (0-based). The last day uses every radius. */
export function dayPassword(k, radii, nDays) {
  return k === nDays - 1 ? radii.slice(0, nDays).join("|") : radii[k];
}

export async function decryptDay(day, password, kdf) {
  const subtle = globalThis.crypto.subtle;
  const base = await subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await subtle.deriveKey(
    { name: "PBKDF2", hash: kdf.hash || "SHA-256", salt: b64(day.salt), iterations: kdf.iterations },
    base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  try {
    const pt = await subtle.decrypt({ name: "AES-GCM", iv: b64(day.iv) }, key, b64(day.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch {
    return null; // wrong radius -> "SIGNAL BROUILLE"
  }
}
