// "Accepted words" for a place: what she may type instead of finding the place on the map.
// Only salted SHA-256 fingerprints are published, never the words themselves.

/** "  Musée de l’Ours-Brun! " -> "musee de l ours brun" */
export function normWords(s) {
  return String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/['’`]/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
}

export async function wordHash(salt, words) {
  const data = new TextEncoder().encode(`${salt}|${normWords(words)}`);
  const h = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", data));
  return [...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Every run of 1 to 6 consecutive words of what she typed ("le musee des ours" -> "musee", "musee des", ...). */
export function wordRuns(input, maxLen = 6) {
  const w = normWords(input).split(" ").filter(Boolean), out = new Set();
  for (let i = 0; i < w.length; i++) for (let n = 1; n <= maxLen && i + n <= w.length; n++) out.add(w.slice(i, i + n).join(" "));
  return [...out];
}

/** True if what she typed is, or contains, one of the accepted words. */
export async function matchesWords(input, salt, hashes) {
  if (!hashes || !hashes.length) return false;
  const set = new Set(hashes);
  for (const run of wordRuns(input)) if (set.has(await wordHash(salt, run))) return true;
  return false;
}
