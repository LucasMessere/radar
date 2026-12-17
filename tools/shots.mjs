// Screenshots of single states for the previews. Usage: node tools/shots.mjs <outdir> <baseUrl> [WxH]
// Plays the test game quickly through its saved progress (no clicks needed), then captures:
// the final screen (fully played), the walk panel with a fake GPS position.
import { chromium } from "playwright-core";
import { readFileSync, mkdirSync } from "node:fs";
const out = process.argv[2] || "shots"; const base = process.argv[3] || "http://127.0.0.1:8765/";
const [vw, vh] = (process.argv[4] || "390x844").split("x").map(Number);
mkdirSync(out, { recursive: true });
const plan = JSON.parse(readFileSync(new URL("../output/test/plan.json", import.meta.url)));
const game = JSON.parse(readFileSync(new URL("../site/data/game.test.enc.json", import.meta.url)));
const radii = game.test_answers.map((a) => a.radius);
const n = radii.length;
const browser = await chromium.launch({ channel: "msedge", headless: true });
const errors = [];
async function open(data, geo) {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 2,
    ...(geo ? { geolocation: geo, permissions: ["geolocation"] } : {}) });
  await ctx.addInitScript((d) => localStorage.setItem("radar.test.v1", JSON.stringify(d)), data);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base + "?test=1");
  return page;
}
const done = { radii, found: Array(n).fill(true), route: true, booted: true, sound: false };
// final screen, played in full
const box = plan.boxes ?? [];
let p = await open({ ...done, boxes: box.map((b) => b.order) });
await p.waitForSelector("#final-map", { state: "visible", timeout: 60000 });
await p.waitForTimeout(1500);
await p.screenshot({ path: `${out}/final.png` });
await p.context().close();
// walk with GPS near box 1
const b1 = box.find((b) => (b.order ?? 1) === 1) || box[0];
p = await open({ ...done, boxes: [] }, b1 ? { latitude: b1.lat - 0.0012, longitude: b1.lon + 0.0009 } : undefined);
await p.waitForSelector("text=Activer le GPS", { timeout: 20000 });
await p.click("text=Activer le GPS");
await p.waitForTimeout(4000);
await p.screenshot({ path: `${out}/walk.png` });
await p.context().close();
await browser.close();
console.log(JSON.stringify({ errors }));
