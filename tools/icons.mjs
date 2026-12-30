// The pixel icons of the pieces, read from the 3D file maker (which needs a browser to be imported).
import { readFileSync } from "node:fs";
const js = readFileSync(new URL("../site/js/pieces3d.js", import.meta.url), "utf8");
export const ICONS = Object.fromEntries([...js.matchAll(/^  (\w+): \[((?:"[.#]{8}"(?:, )?){8})\]/gm)].map((m) => [m[1], JSON.parse(`[${m[2]}]`)]));
