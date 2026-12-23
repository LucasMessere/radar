// The live link (only on her own website, where the small server function exists): the tablet leaves
// its progress, the phone picks it up. Without a connection or without the function, nothing happens
// and nothing is shown: the day-7 key works on its own.
const URL_ = "/api/link";
let id = null;

/** One id per game build: taken from the public random salts of the encrypted game. */
export async function openLink(game) {
  const text = game.days.map((d) => d.salt).join("") + (game.rehearsal ? "rehearsal" : "");
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  id = [...h.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const call = (opt) => fetch(`${URL_}?id=${id}`, { cache: "no-store", signal: AbortSignal.timeout(10000), ...opt });

/** true when the code is stored */
export async function send(code) {
  try { return (await call({ method: "PUT", body: code })).ok; } catch { return false; }
}
/** the last code sent by the tablet, or null */
export async function receive() {
  try { const r = await call(); return r.status === 200 ? (await r.text()).trim() : null; } catch { return null; }
}
