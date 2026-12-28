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
  // no real search knows "La maison" (day 7): it must pass as an accepted word
  const day = plan.days.slice(0, -1).find((d) => d.name === q);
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
await page.waitForSelector("text=Générer la clé", { timeout: 30000 });
await shot("signals", 1500);
await page.locator(".signals button").first().click();
await page.waitForSelector(".found-h");
// the hint must stay locked on the tablet: it is only for the phone, at the box
const hints = await page.evaluate(() => window.__game().boxes.map((b) => b.hint).filter(Boolean));
const hintHiddenOnTablet = hints.length > 0 && await page.evaluate((h) => h.every((x) => !document.body.textContent.includes(x)), hints);
await shot("clue", 1800);
await page.click("text=‹ Signaux");
await page.waitForTimeout(1600);
await page.locator(".sig-hit").nth(1).click();   // the red dot on the map works too
await page.waitForSelector("text=Signal suivant");
const clue2 = await page.textContent(".coords");
await page.click("text=‹ Signaux");
await page.click("text=Générer la clé");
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
await p2.click("text=Lancer le décodeur");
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
Object.assign(result, { clue2, hintHiddenOnTablet, keyAsExpected: key === expectedKey, tabletStage: tablet.d7, resumeCode,
  typoRejected: /invalide/i.test(badMsg), resumeCodeWorks: same });
}

if (PART !== "tablet") {
// the phone: only the countdown and "Entrer la clé"; the key shows the home circle and the boxes, picked in any order
const home = plan.home || plan.days[plan.days.length - 1];
const ctx3 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  geolocation: { latitude: home.lat, longitude: home.lon, accuracy: 6 }, permissions: ["geolocation"] });   // the compass is refused at first
const p3 = await ctx3.newPage();
p3.on("pageerror", (e) => errors.push("phone: " + e));
p3.on("console", (m) => { if (m.type() === "error") errors.push("phone: " + m.text()); });
const pshot = async (name, wait = 600) => {
  await p3.waitForTimeout(wait); n++;
  await p3.screenshot({ path: `${out}/${String(n).padStart(2, "0")}-${name}.png` });
};
const go = (lat, lon) => ctx3.setGeolocation({ latitude: lat, longitude: lon, accuracy: 6 });
const left = () => p3.evaluate(() => { const t = document.getElementById("next-dist")?.textContent || ""; const v = parseFloat(t.replace(",", ".")); return /km/.test(t) ? v * 1000 : v; });
const until = (f, arg) => p3.waitForFunction(f, arg, { timeout: 15000 });
await p3.goto(base + QS + "&device=phone");
await p3.click("#boot-go", { timeout: 15000 });
await p3.waitForSelector("text=Entrer la clé");
const phoneResumeHidden = await p3.evaluate(() => { document.getElementById("menu-btn").click();
  const h = document.getElementById("resume-sec").hidden; document.getElementById("menu").close(); return h; });
await pshot("phone-start", 1200);
await p3.click("text=Entrer la clé");
await p3.fill("#trace-in", key.slice(0, 3) + (key[3] === "A" ? "B" : "A") + key.slice(4));
await p3.click("text=Charger");
await p3.waitForSelector("text=CLÉ INVALIDE");
await pshot("phone-bad-key", 400);
await p3.fill("#trace-in", key.toLowerCase());
await p3.click("text=Charger");
await p3.waitForSelector("text=Choisis un signal", { timeout: 30000 });
await pshot("phone-choose", 3500);
const boxes = [...plan.boxes].sort((x, y) => x.order - y.order);
const allHints = await p3.evaluate(() => window.__game().boxes.map((b) => b.hint).filter(Boolean));
const noHintShown = () => p3.evaluate((h) => h.every((x) => !document.getElementById("sheet").textContent.includes(x)), allHints);
const R = home.radius_m, chip = (k) => p3.locator(".chips button").nth(k);
// at the house, box 2 first: the distance is the radius of the home circle
await chip(1).click();
await until(() => /\d/.test(document.getElementById("next-dist")?.textContent || ""));
const startLeft = await left();
const startsAtRadius = Math.abs(startLeft - R) < Math.max(10, R * 0.01);
await pshot("phone-arrow", 2200);
// the arrow really points at the box: with a compass, turning the phone turns the arrow
const angle = () => p3.evaluate(() => { const m = /rotate\((-?[\d.]+)deg/.exec(document.getElementById("compass-arrow").style.transform); return ((parseFloat(m[1]) % 360) + 360) % 360; });
const turn = (alpha) => p3.evaluate((a) => dispatchEvent(Object.assign(new Event("deviceorientationabsolute"), { absolute: true, alpha: a })), alpha);
const rad = Math.PI / 180, brg = (() => { const [a, b] = [home, boxes[1]], y = Math.sin((b.lon - a.lon) * rad) * Math.cos(b.lat * rad),
  x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lon - a.lon) * rad); return (Math.atan2(y, x) / rad + 360) % 360; })();
const off = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
const north = await angle();
const compassOffered = await p3.waitForSelector("#compass-on", { timeout: 5000 }).then(() => true, () => false);
await ctx3.grantPermissions(["geolocation", "accelerometer", "gyroscope", "magnetometer"]);
if (compassOffered) await p3.click("#compass-on");
await p3.waitForTimeout(300);
await turn(270); await p3.waitForTimeout(150);        // phone pointing east (alpha counts the other way round)
const east = await angle();
const arrowRight = off(north, brg) < 2 && off(east, brg - 90) < 2;
if (!arrowRight) console.error("arrow:", { north, east, brg });
// halfway: the distance halves, and both she and the box stay visible above the panel
const half = [(home.lat + boxes[1].lat) / 2, (home.lon + boxes[1].lon) / 2];
await go(...half);
await until((m) => { const t = document.getElementById("next-dist")?.textContent || ""; const v = parseFloat(t.replace(",", ".")) * (/km/.test(t) ? 1000 : 1); return v < m; }, R * 0.6);
await p3.waitForTimeout(1800);
const meVisible = await p3.evaluate(() => { const r = window.__radar, top = document.getElementById("sheet").getBoundingClientRect().top;
  const ok = (q) => { const p = r.map.latLngToContainerPoint(q); return p.y > 50 && p.y < top && p.x > 0 && p.x < innerWidth; };
  return ok([r.me.lat, r.me.lon]) && ok(r.line[1]); });
const mapShare = await p3.evaluate(() => +(document.getElementById("sheet").getBoundingClientRect().top / innerHeight).toFixed(2));
// she moves the map: the "back to my position" button comes, and works
await p3.mouse.move(150, 250); await p3.mouse.down(); await p3.mouse.move(220, 330, { steps: 8 }); await p3.mouse.up();
const recenterShown = await p3.isVisible("#recenter");
await p3.click("#recenter");
const recenterGone = !(await p3.isVisible("#recenter"));
// she may change her mind on the way
await chip(0).click(); await p3.waitForSelector("text=Signal 1"); await chip(1).click();
// a reload on the way brings the GPS and the chosen box back by itself
await p3.reload();
await p3.waitForSelector("#compass", { timeout: 20000 });
await until(() => /\d/.test(document.getElementById("next-dist")?.textContent || ""));
const hintHiddenOnTheWay = allHints.length > 0 && await noHintShown();
// 30 m away: it blips, no button yet
await go(boxes[1].lat + 30 / 111320, boxes[1].lon);
await until(() => /tout proche/.test(document.getElementById("guide-text")?.textContent || ""));
const blips = await p3.waitForSelector("#compass.blip", { timeout: 5000 }).then(() => true, () => false);
const noButtonYet = !(await p3.isVisible("#arrived"));
await pshot("phone-near", 1500);
// at the box: the distance becomes a button, the button gives the hint
await go(boxes[1].lat, boxes[1].lon);
await p3.waitForSelector("#arrived", { timeout: 15000 });
const distanceReplaced = !(await p3.isVisible("#next-dist")) && await noHintShown();
await pshot("phone-arrived", 1200);
await p3.click("#arrived");
await p3.waitForTimeout(1100);
const hintText = await p3.textContent("#hint-text");
const hintRight = await p3.evaluate((t) => window.__game().boxes.find((b) => b.order === 2).hint === t, hintText);
await pshot("phone-hint", 300);
await p3.click("#found");
await p3.waitForSelector("text=Choisis un signal");
await pshot("phone-one-found", 1800);
for (const k of [0, 2]) {
  await chip(k).click();
  await go(boxes[k].lat, boxes[k].lon);
  await p3.click("#arrived", { timeout: 15000 });
  await p3.click("#found");
}
// the circle closes in on the house, the last destination
await p3.waitForTimeout(3300); await pshot("phone-closing", 0);
await p3.waitForSelector("text=Dernier signal", { timeout: 15000 });
await p3.waitForSelector("#compass", { timeout: 15000 });
const circleGone = await p3.evaluate(() => window.__radar.circles.length === 0 && window.__radar.dots.length === 1);
await pshot("phone-to-house", 2200);
await p3.reload();                                     // still going home after a reload
await p3.waitForSelector("#compass", { timeout: 20000 });
const notOverYet = !(await p3.isVisible("#final"));
await go(home.lat, home.lon);
await p3.click("#arrived", { timeout: 15000 });
// the end plays once: log, heart, typed message, then the button appears
await p3.waitForSelector("#final-map", { state: "visible", timeout: 60000 });
await pshot("final", 1800);
await p3.reload();
await p3.waitForSelector("#final:not([hidden])", { timeout: 20000 });
const phone = await p3.evaluate((key) => JSON.parse(localStorage.getItem(key)), process.env.E2E_HER_COPY ? KEY : KEY.replace(".v1", ".phone.v1"));
Object.assign(result, { phoneBoxes: phone.boxes, phoneAtHome: phone.atHome, startsAtRadius, arrowRight, compassOffered, meVisible, mapShare, recenterShown, recenterGone,
  hintHiddenOnTheWay, blips, noButtonYet, distanceReplaced, hintRight, circleGone, notOverYet, phoneResumeHidden });
}
console.log(JSON.stringify({ errors, key, ...result }));
await browser.close();
// fail loudly: an error on the page, or a check that is not true
const bad = Object.entries(result).filter(([, v]) => v === false || v === null || v === undefined).map(([k]) => k);
if (result.phoneBoxes && result.phoneBoxes.length !== plan.boxes.length) bad.push("phoneBoxes");
if (errors.length || bad.length) { console.error("FAILED:", bad.join(", "), errors.join(" | ")); process.exitCode = 1; }
