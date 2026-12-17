// node tests/crypto_roundtrip.mjs <game.json> <answers.json>: decrypts every day with the site code.
import { readFileSync } from "node:fs";
import { decryptDay, normRadius, dayPassword } from "../site/js/crypto.js";
const game = JSON.parse(readFileSync(process.argv[2], "utf8"));
const radii = JSON.parse(readFileSync(process.argv[3], "utf8"));
const out = [];
for (let k = 0; k < game.days.length; k++) {
  const good = await decryptDay(game.days[k], dayPassword(k, radii, game.days.length), game.kdf);
  const bad = await decryptDay(game.days[k], k === game.days.length - 1 ? "x" : "99.9", game.kdf);
  out.push({ ok: !!good, id: good && good.id, wrongRejected: bad === null });
}
console.log(JSON.stringify({ days: out, norm: [normRadius("12,4"), normRadius("012.4"), normRadius("abc"), normRadius("2"), normRadius("01.3"), normRadius("1,35"), normRadius("0310"), normRadius("309.6")] }));
