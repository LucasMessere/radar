// End-to-end test of the site in test mode, driving the installed Microsoft Edge.
// Usage: node tools/e2e.mjs <outdir> [baseUrl]
// The place search (Nominatim) is mocked so tests never hit the real service.
import { chromium } from "playwright-core";
import { readFileSync, mkdirSync } from "node:fs";
import { radiusText } from "../site/js/radius.js";
import { encodeTrace } from "../site/js/trace.js";

const out = process.argv[2] || "e2e-shots";
const base = process.argv[3] || "http://127.0.0.1:8765/";
const [vw, vh] = (process.argv[4] || "390x844").split("x").map(Number); // e.g. 1366x900 (PC), 1180x820 (iPad)
mkdirSync(out, { recursive: true });
// E2E_TEST=rehearsal plays the private rehearsal test game instead of the public example
const NAME = process.env.E2E_TEST === "rehearsal" ? "rehearsal" : "test";
// E2E_PLAN / E2E_GAME: read copies instead (check-all.mjs does, because pytest rewrites the originals)
const plan = JSON.parse(readFileSync(process.env.E2E_PLAN || new URL(`../output/${NAME}/plan.json`, import.meta.url)));
const game = JSON.parse(readFileSync(process.env.E2E_GAME || new URL(`../site/data/game.${NAME}.enc.json`, import.meta.url)));
// E2E_PART=tablet or phone plays one half, so both can run at the same time; default: both in a row.
// The phone half types the key worked out from the answers; the tablet half checks the iPad shows that same key.
const PART = process.env.E2E_PART || "both";
if (!["both", "tablet", "phone"].includes(PART)) throw new Error("E2E_PART must be tablet, phone or both");
const answers = game.test_answers;
const expectedKey = encodeTrace(answers.map((a) => String(a.radius)));
let key = expectedKey;
const result = {};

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
  // typed exactly as the grid shows it (4 squares: "0118", "2,00"), like she will
  await page.fill("#radius", radiusText(Number(answers[k].radius)).replace(".", ","));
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

const QS = NAME === "rehearsal" ? "?test=rehearsal" : "?test=1";
// E2E_HER_COPY=1: the folder built by make_netlify.py (test modes off, progress saved as "radar.v1")
const KEY = process.env.E2E_HER_COPY ? "radar.v1" : `radar.${NAME}.v1`;
if (PART !== "phone") {
// the tablet plays days 1 to 7 and makes the key; ?device= forces the layout (test copy only)
await page.goto(base + QS + "&device=tablet");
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
await page.waitForSelector("text=Calculer les intersections", { timeout: 20000 });
await shot("home-circle", 1200);
// reload in the middle of day 7: it must come back, ready to compute
await page.reload();
await page.click("text=Calculer les intersections", { timeout: 20000 });
await page.waitForSelector("#route:not([hidden])", { timeout: 20000 });
await shot("intersections", 3000);
await page.waitForSelector("#route", { state: "hidden", timeout: 30000 });
await shot("replay", 3500);
await page.waitForSelector("text=Relier les signaux", { timeout: 30000 });
await shot("signals", 1500);
await page.locator(".signals button").first().click();
await page.waitForSelector(".found-h");
await shot("clue", 1800);
await page.click("text=‹ Signaux");
await page.waitForTimeout(1600);
await page.locator(".sig-hit").nth(1).click();   // the red dot on the map works too
await page.waitForSelector("text=Signal suivant");
const clue2 = await page.textContent(".coords");
await page.click("text=‹ Signaux");
await page.click("text=Relier les signaux");
await page.waitForSelector("#route:not([hidden])", { timeout: 20000 });
await page.waitForSelector("#route", { state: "hidden", timeout: 30000 });
await page.waitForSelector("text=Suivre la trace", { timeout: 15000 });
await shot("trace", 5500);
await page.click("text=Suivre la trace");
await page.waitForSelector("#key-actions:not([hidden])", { timeout: 30000 });
await shot("key", 600);
key = await page.getAttribute("#key-out", "data-key");
await page.click("#key-close");
await page.reload();
await page.waitForSelector("text=Revoir la clé", { timeout: 20000 });
await shot("key-done", 1500);
const tablet = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);
// resume code: carry the tablet's progress to a fresh browser (empty storage) with the code only
const resumeCode = await page.evaluate((key) => import("./js/state.js")
  .then((m) => m.encodeResume(JSON.parse(localStorage.getItem(key)))), KEY);
const ctx2 = await browser.newContext({ viewport: { width: vw, height: vh } });
const p2 = await ctx2.newPage();
p2.on("pageerror", (e) => errors.push("fresh browser: " + e));
await p2.goto(page.url());
await p2.click("text=Allumer le radar");
await p2.waitForTimeout(1500);
await p2.click("#menu-btn");
await p2.fill("#resume-in", resumeCode.slice(0, 1) + (resumeCode[1] === "A" ? "B" : "A") + resumeCode.slice(2));
await p2.click("#resume-go");
const badMsg = await p2.textContent("#resume-msg");
await p2.fill("#resume-in", resumeCode.toLowerCase());
await Promise.all([p2.waitForEvent("load"), p2.click("#resume-go")]);
await p2.waitForTimeout(1500);
const moved = await p2.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);
const same = JSON.stringify(moved.found) === JSON.stringify(tablet.found);
Object.assign(result, { clue2, keyAsExpected: key === expectedKey, tabletStage: tablet.d7, resumeCode,
  typoRejected: /invalide/i.test(badMsg), resumeCodeWorks: same });
}

if (PART !== "tablet") {
// the phone: only the countdown and "Utiliser une trace"; the key opens the walk, which starts at home
const home = plan.home || plan.days[plan.days.length - 1];
const ctx3 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  geolocation: { latitude: home.lat + 0.01, longitude: home.lon }, permissions: ["geolocation"] });
const p3 = await ctx3.newPage();
p3.on("pageerror", (e) => errors.push("phone: " + e));
p3.on("console", (m) => { if (m.type() === "error") errors.push("phone: " + m.text()); });
const pshot = async (name, wait = 600) => {
  await p3.waitForTimeout(wait); n++;
  await p3.screenshot({ path: `${out}/${String(n).padStart(2, "0")}-${name}.png` });
};
await p3.goto(base + QS + "&device=phone");
await p3.click("#boot-go", { timeout: 15000 });
await p3.waitForSelector("text=Utiliser une trace");
const phoneResumeHidden = await p3.evaluate(() => { document.getElementById("menu-btn").click();
  const h = document.getElementById("resume-sec").hidden; document.getElementById("menu").close(); return h; });
await pshot("phone-start", 1200);
await p3.click("text=Utiliser une trace");
await p3.fill("#trace-in", key.slice(0, 3) + (key[3] === "A" ? "B" : "A") + key.slice(4));
await p3.click("text=Charger");
await p3.waitForSelector("text=CLÉ INVALIDE");
await pshot("phone-bad-key", 400);
await p3.fill("#trace-in", key.toLowerCase());
await p3.click("text=Charger");
await p3.waitForSelector("text=Destination 0", { timeout: 30000 });
await pshot("phone-walk-home", 3000);
await p3.click("text=Activer le GPS");
await p3.waitForTimeout(1500);
await ctx3.setGeolocation({ latitude: home.lat, longitude: home.lon });   // she reaches the house
await p3.waitForSelector("text=Destination 1", { timeout: 15000 });
await pshot("phone-walk-box1", 2000);
// her position must be visible: above the panel, not behind it
const meVisible = await p3.evaluate(() => { const r = window.__radar; if (!r) return null; const p = r.map.latLngToContainerPoint([r.me.lat, r.me.lon]);
  return p.y > 60 && p.y < document.getElementById("sheet").getBoundingClientRect().top; });
// she moves the map: the "back to my position" button comes, and works
await p3.mouse.move(150, 250); await p3.mouse.down(); await p3.mouse.move(220, 330, { steps: 8 }); await p3.mouse.up();
const recenterShown = await p3.isVisible("#recenter");
await p3.click("#recenter");
const recenterGone = !(await p3.isVisible("#recenter"));
// a reload during the walk brings the GPS back by itself
await p3.reload();
await p3.waitForSelector("text=Couper le GPS", { timeout: 20000 });
await p3.waitForSelector("#compass:not([hidden])", { timeout: 10000 });
// far from the box: one tap asks to confirm and changes nothing
await p3.click("#reached");
const oneTap = await p3.evaluate(() => [document.getElementById("reached").textContent, document.querySelectorAll(".boxes .done").length]);
await pshot("phone-confirm", 1600);
await p3.click("#reached");
// at the box: one tap is enough
for (const b of [...plan.boxes].sort((x, y) => x.order - y.order).slice(1)) {
  await ctx3.setGeolocation({ latitude: b.lat, longitude: b.lon });
  await p3.waitForFunction(() => /à portée/.test(document.getElementById("compass-text")?.textContent || ""), null, { timeout: 15000 });
  await p3.click("#reached");
}
// the end plays once: log, heart, typed message, then the button appears
await p3.waitForSelector("#final-map", { state: "visible", timeout: 60000 });
await pshot("final", 1800);
await p3.reload();
await p3.waitForSelector("#final:not([hidden]), .boxes", { timeout: 20000 });
const phone = await p3.evaluate((key) => JSON.parse(localStorage.getItem(key)), process.env.E2E_HER_COPY ? KEY : KEY.replace(".v1", ".phone.v1"));
Object.assign(result, { phoneBoxes: phone.boxes, phoneHome: phone.home, meVisible, recenterShown, recenterGone, oneTap, phoneResumeHidden });
}
console.log(JSON.stringify({ errors, key, ...result }));
await browser.close();
// fail loudly: an error on the page, or a check that is not true
const bad = Object.entries(result).filter(([, v]) => v === false || v === null || v === undefined).map(([k]) => k);
if (result.oneTap && result.oneTap[1] !== 0) bad.push("oneTap");
if (result.phoneBoxes && result.phoneBoxes.length !== plan.boxes.length) bad.push("phoneBoxes");
if (errors.length || bad.length) { console.error("FAILED:", bad.join(", "), errors.join(" | ")); process.exitCode = 1; }
