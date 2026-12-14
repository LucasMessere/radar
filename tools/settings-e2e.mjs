// Drives the owner settings page in Edge with the made-up example places.
// Usage: SETTINGS_CODE=<access code> node tools/settings-e2e.mjs <outdir> [baseUrl] [WxH]
// (the code is never written in the repository)
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = process.argv[2] || "settings-shots";
const base = process.argv[3] || "http://127.0.0.1:8765/";
const [vw, vh] = (process.argv[4] || "390x844").split("x").map(Number);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true });
const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => { if (m.type() === "error" && !/tile|Failed to load resource/.test(m.text())) errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
const shot = async (name) => { await page.waitForTimeout(700); await page.screenshot({ path: `${out}/${name}.png`, fullPage: false }); };

await page.goto(base + "settings.html");
await page.fill("#lock-code", "wrong");
await page.click("text=Open");
const wrong = await page.textContent("#lock-msg");
await shot("01-lock");
if (!process.env.SETTINGS_CODE) throw new Error("set SETTINGS_CODE");
await page.fill("#lock-code", process.env.SETTINGS_CODE);
await page.click("text=Open");
await page.waitForSelector("#app:not([hidden])");
await page.setInputFiles("#import-file", fileURLToPath(new URL("./settings.example.json", import.meta.url)));
await page.waitForTimeout(500);
await page.click("[data-tab=publish]");
const loaded = await page.textContent("#backup-msg");
await page.click("[data-tab=places]");
await page.click("#best-pairing");
const pairing = await page.textContent("#pairing-msg");
await shot("02-places");
await page.click("[data-tab=circles]");
await page.waitForSelector("#radii tbody tr");
const radii = await page.$$eval("#radii td.num", (t) => t.map((x) => x.textContent));
await shot("03-circles");
await page.click("[data-tab=puzzles]");
await page.click("#gen-btn");
await page.waitForSelector(".card", { timeout: 180000 });
const cards = await page.$$eval(".card .card__msg", (t) => t.map((x) => x.textContent));
await page.evaluate(() => document.querySelector(".card").scrollIntoView());
await shot("04-puzzles");
await page.click("[data-tab=publish]");
await page.check("#default-check");
const publishEnabled = await page.isEnabled("#publish-btn");
const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#pack-btn")]);
await dl.saveAs(`${out}/radar-print-pack.json`);
const [dg] = await Promise.all([page.waitForEvent("download"), page.click("#download-game")]);
await dg.saveAs(`${out}/game.enc.json`);
await shot("05-publish");
const [pv] = await Promise.all([ctx.waitForEvent("page"), page.click("#preview-btn")]);
pv.on("pageerror", (e) => errors.push("preview: " + e));
await pv.waitForSelector("#boot-go:not([hidden])", { timeout: 30000 });
await pv.click("#boot-go");
await pv.waitForTimeout(1500);
const test = await pv.isVisible("#hud-test");
await pv.screenshot({ path: `${out}/06-preview.png` });
// day 1 with an accepted word only (no map search: Nominatim/Photon blocked)
let searched = false;
await pv.route(/nominatim|photon/, (r) => { searched = true; r.fulfill({ status: 200, contentType: "application/json", body: "[]" }); });
await pv.locator(".tx .is-active button").click();
await pv.fill("#radius", "24,6");
await pv.click("text=Déchiffrer");
await pv.fill("#place", "La Gare !");
await pv.click("text=Chercher");
await pv.waitForTimeout(2500);
const wordFound = await pv.evaluate(() => JSON.parse(localStorage.getItem("radar.preview.v1")).found[0]);
// hidden door: hold the "Radar" title 3 seconds
const t = pv.locator(".hud__name");
await t.hover();
await pv.mouse.down();
await pv.waitForTimeout(1200);
await pv.mouse.up();
const shortPressStays = !pv.url().includes("settings");
await pv.mouse.down();
await pv.waitForURL(/settings\.html/, { timeout: 6000 }).catch(() => {});
await pv.mouse.up();
const doorOpens = pv.url().includes("settings.html");
// relock: reload keeps the session; a new context asks the code again
const p2 = await (await browser.newContext()).newPage();
await p2.goto(base + "settings.html");
const lockedAgain = await p2.isVisible("#lock");
console.log(JSON.stringify({ errors, wrong, loaded, pairing, radii, cards, publishEnabled, previewOpened: test, wordFound, searchedMap: searched, shortPressStays, doorOpens, lockedAgain }));
await browser.close();
