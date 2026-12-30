// Films the last-day replay with 3 huge and 3 small circles (made-up places), and checks that every circle is
// drawn at a readable size: at least 60 px in radius on screen, inside the map, when it appears.
// Usage: node tools/finale-check.mjs <outDir> [baseUrl] [WxH]     (baseUrl: a local copy, see tools/serve.py)
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
const out = process.argv[2], base = process.argv[3] || "http://127.0.0.1:8894/";
const [width, height] = (process.argv[4] || "1180x820").split("x").map(Number);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const url = `${base}?test=preview&device=tablet`;
await page.goto(url);
await page.evaluate(async () => {
  const P = await import("./js/puzzle/plan.js"), B = await import("./js/puzzle/build.js");
  const home = [50.46, 4.86], R = 860;                      // around Namur; [direction, km] from home
  const spot = (az, km) => { const [lat, lon] = P.dest(home, az, km * 1000); return { lat, lon }; };
  const boxes = [["A", 0], ["B", 215], ["C", 65]].map(([id, az]) => ({ id, ...spot(az, R / 1000), hint: "" }));
  const days = [["B", 160, 310], ["B", 2, 4.2], ["A", 347, 208], ["C", 2, 9.9], ["A", 16, 3.9], ["C", 269, 229]]
    .map(([box, az, km], i) => ({ id: `j${6 - i}`, name: `Lieu ${i + 1}`, ...spot(az, km), box }));
  const plan = P.computePlan({ home: { id: "j0", name: "Base", lat: home[0], lon: home[1] }, home_radius_m: R, boxes, days });
  if (plan.fatal) throw new Error(plan.errors.join());
  const game = await B.buildGame(plan, {}, { dateLock: false, test: true, iterations: 1000 });
  localStorage.setItem("radar.preview.game", JSON.stringify(game));
  localStorage.setItem("radar.preview.v1", JSON.stringify({ radii: game.test_answers.map((a) => String(a.radius)), found: Array(7).fill(true), booted: true, d7: 0 }));
});
await page.goto(url);
const go = page.locator("#boot-go");
await go.waitFor({ timeout: 15000 }).then(() => go.click()).catch(() => {});
await page.click("text=Calculer les intersections", { timeout: 20000 });
await page.waitForSelector("#route:not([hidden])");
await page.screenshot({ path: `${out}/0-before.png` });
await page.waitForSelector("#route", { state: "hidden", timeout: 40000 });
const seen = [], t0 = Date.now();
let shots = 0;
while (seen.length < 7 && Date.now() - t0 < 40000) {
  const c = await page.evaluate((done) => {
    const r = window.__radar, m = window.__map, now = performance.now();
    const c = r.circles.find((x) => !done.includes(x.id) && now > x.born + 700);
    if (!c) return null;
    const p = m.latLngToContainerPoint([c.lat, c.lon]);
    return { id: c.id, label: c.label, km: Math.round(c.r / 100) / 10, zoom: m.getZoom(), px: Math.round(r.metersToPx(c.lat, c.lon, c.r) / r.S), x: Math.round(p.x), y: Math.round(p.y) };
  }, seen.map((s) => s.id));
  if (c) { seen.push({ ...c, ms: Date.now() - t0 }); await page.screenshot({ path: `${out}/${++shots}-${c.label}.png` }); }
  await page.waitForTimeout(40);
}
await page.waitForSelector("text=Générer la clé", { timeout: 30000 });
await page.waitForTimeout(1800);
await page.screenshot({ path: `${out}/8-signals.png` });
await browser.close();
for (const s of seen) console.log(JSON.stringify(s));
const ok = seen.length === 7 && !errors.length && seen.every((s) => s.px >= 60 && s.x > 0 && s.x < width && s.y > 0 && s.y < height);
console.log(ok ? "ok: every circle is readable when it appears" : "FAILED", errors);
process.exit(ok ? 0 : 1);
