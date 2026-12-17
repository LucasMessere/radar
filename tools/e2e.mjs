// End-to-end test of the site in test mode, driving the installed Microsoft Edge.
// Usage: node tools/e2e.mjs <outdir> [baseUrl]
// The place search (Nominatim) is mocked so tests never hit the real service.
import { chromium } from "playwright-core";
import { readFileSync, mkdirSync } from "node:fs";

const out = process.argv[2] || "e2e-shots";
const base = process.argv[3] || "http://127.0.0.1:8765/";
const [vw, vh] = (process.argv[4] || "390x844").split("x").map(Number); // e.g. 1366x900 (PC), 1180x820 (iPad)
mkdirSync(out, { recursive: true });
// E2E_TEST=rehearsal plays the private rehearsal test game instead of the public example
const NAME = process.env.E2E_TEST === "rehearsal" ? "rehearsal" : "test";
const plan = JSON.parse(readFileSync(new URL(`../output/${NAME}/plan.json`, import.meta.url)));
const game = JSON.parse(readFileSync(new URL(`../site/data/game.${NAME}.enc.json`, import.meta.url)));
const answers = game.test_answers;

const browser = await chromium.launch({ channel: "msedge", headless: true });
const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: Number(process.argv[5] || 2),
  geolocation: { latitude: plan.boxes[0].lat + 0.002, longitude: plan.boxes[0].lon }, permissions: ["geolocation"] });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
await page.route("https://nominatim.openstreetmap.org/**", (route) => {
  const q = new URL(route.request().url()).searchParams.get("q");
  const day = plan.days.find((d) => d.name === q);
  const body = day ? [{ display_name: `${day.name}, Belgique`, lat: String(day.lat + 0.003), lon: String(day.lon) }]
    : [{ display_name: "Ailleurs, Somewhere, France", lat: "48.85", lon: "2.35" },
       { display_name: "Autre endroit, Bruxelles, Belgique", lat: "50.85", lon: "4.35" }];
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
});

await page.route("https://photon.komoot.io/**", (route) =>
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ features: [] }) }));

let n = 0;
const shot = async (name, wait = 600) => {
  await page.waitForTimeout(wait);
  n++;
  await page.screenshot({ path: `${out}/${String(n).padStart(2, "0")}-${name}.png` });
};
const step = async (k, { wrongRadius, wrongPlace, shots } = {}) => {
  await page.locator(".tx .is-active button").click();
  if (wrongRadius) {
    await page.fill("#radius", wrongRadius);
    await page.click("text=Déchiffrer");
    await page.waitForSelector(".sys--bad");
    if (shots) await shot("signal-brouille", 900);
  }
  await page.fill("#radius", answers[k].radius.replace(".", ","));
  await page.click("text=Déchiffrer");
  await page.waitForSelector("#place", { timeout: 20000 });
  if (shots) await shot("decoded", 1000);
  if (wrongPlace) {
    await page.fill("#place", wrongPlace);
    await page.click("text=Chercher");
    await page.waitForSelector(".sys--bad");
    if (shots) await shot("no-match");
  }
  await page.fill("#place", answers[k].place);
  await page.click("text=Chercher");
};

await page.goto(base + (NAME === "rehearsal" ? "?test=rehearsal" : "?test=1"));
await page.waitForSelector("#boot-go:not([hidden])", { timeout: 15000 });
await shot("boot", 300);
await page.click("#boot-go");
await page.waitForSelector(".tx");
await shot("transmissions", 2500);
await step(0, { wrongRadius: (Number(answers[0].radius) + 3.3).toFixed(1).replace(".", ","), wrongPlace: "Paris", shots: true });
await shot("first-circle", 2600);
await page.waitForSelector(".tx", { timeout: 15000 });
for (let k = 1; k < 6; k++) {
  await step(k);
  await page.waitForTimeout(3600);
  if (k === 1) await shot("crossing", 400);
  await page.waitForSelector(".tx", { timeout: 15000 });
}
await shot("six-days", 1500);
await page.click("#menu-btn");
await shot("menu", 300);
await page.click("#menu-close");
await step(6);
await page.waitForTimeout(5000);
await shot("analysis-running", 0);
await page.waitForSelector(".scan-end:not([hidden])", { timeout: 30000 });
await shot("analysis-done", 1200);
// reload in the middle of day 7: the analysis must come back, ready to compute
await page.reload();
await page.waitForSelector(".scan-end:not([hidden])", { timeout: 20000 });
await page.click("text=Calculer l'itinéraire optimal");
await page.waitForSelector("#route:not([hidden])", { timeout: 20000 });
await shot("route", 3000);
await page.waitForSelector("#route", { state: "hidden", timeout: 20000 });
await page.waitForSelector("text=Prochaine", { timeout: 15000 });
await shot("walk", 6000);
await page.click("text=Me localiser");
await shot("walk-gps", 6000);
for (let b = 0; b < plan.boxes.length; b++) await page.click("text=trouvée ✓");
// the end plays once: log, heart, typed message, then the button appears
await page.waitForSelector("#final-map", { state: "visible", timeout: 60000 });
await shot("final", 1800);
// reload: progress must come back
await page.reload();
await page.waitForSelector("#final:not([hidden]), .boxes", { timeout: 20000 });
// E2E_HER_COPY=1: the folder built by make_netlify.py (test modes off, progress saved as "radar.v1")
const KEY = process.env.E2E_HER_COPY ? "radar.v1" : `radar.${NAME}.v1`;
const resumed = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);
// resume code: carry the progress to a fresh browser (empty storage) with the code only
const resumeCode = await page.evaluate((key) => import("./js/state.js")
  .then((m) => m.encodeResume(JSON.parse(localStorage.getItem(key)))), KEY);
const ctx2 = await browser.newContext({ viewport: { width: vw, height: vh } });
const p2 = await ctx2.newPage();
p2.on("pageerror", (e) => errors.push("fresh browser: " + e));
await p2.goto(page.url());
await p2.click("text=Allumer le radar");
await p2.waitForTimeout(1500);
await p2.click("#menu-btn");
await p2.fill("#resume-in", resumeCode.slice(0, -1) + (resumeCode.endsWith("A") ? "B" : "A"));
await p2.click("#resume-go");
const badMsg = await p2.textContent("#resume-msg");
await p2.fill("#resume-in", resumeCode.toLowerCase());
await Promise.all([p2.waitForEvent("load"), p2.click("#resume-go")]);
await p2.waitForTimeout(1500);
const moved = await p2.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);
const same = JSON.stringify([moved.found, moved.boxes]) === JSON.stringify([resumed.found, resumed.boxes]);
console.log(JSON.stringify({ errors, resumedBoxes: resumed.boxes, found: resumed.found,
  resumeCode, typoRejected: /invalide/i.test(badMsg), resumeCodeWorks: same }));
await browser.close();
