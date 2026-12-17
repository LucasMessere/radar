// Checks a folder built by tools/make_netlify.py with the REAL (date-locked) game, served locally.
// Usage: node tools/netlify-check.mjs <baseUrl> [screenshot.png]
// It checks: the page starts without errors, test modes are ignored (?test=1 shows no "Test" tag,
// no answers in the menu), holding the "Radar" title does not open the settings page,
// days are locked until their date (tablet), the phone shows only the countdown with a greyed
// "Utiliser une trace" button, and the settings page / test game are not in the folder.
import { chromium } from "playwright-core";

const base = process.argv[2] || "http://127.0.0.1:8767/";
const shot = process.argv[3];
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error" && !/tile|arcgis|openstreetmap/i.test(m.text())) errors.push(m.text()); });

await page.goto(base + "?test=1");
await page.click("#boot-go", { timeout: 20000 });
await page.waitForTimeout(1500);
const testTag = await page.isVisible("#hud-test");
const dayText = (await page.locator("body").innerText()).match(/s'ouvre le [^\n]+/g) || [];

// hold the title 3.5 s: the owner's door must stay shut
const box = await page.locator(".hud__name").boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down(); await page.waitForTimeout(3500); await page.mouse.up();
await page.waitForTimeout(500);
const stayed = !page.url().includes("settings");

const status = async (p) => (await page.request.get(base + p)).status();
const missing = {
  settings: await status("settings.html"), testGame: await status("data/game.test.enc.json"),
  generator: await status("js/puzzle/solver.js"), game: await status("data/game.enc.json"),
};
// the phone: countdown in hours, button greyed until the last piece arrives; ?device= is ignored
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
phone.on("pageerror", (e) => errors.push("phone: " + e));
await phone.goto(base + "?device=tablet");
await phone.click("#boot-go", { timeout: 20000 });
await phone.waitForSelector("text=Utiliser une trace");
await phone.waitForTimeout(1200);
const phoneClock = await phone.textContent("#countdown").catch(() => null);
const phoneLocked = await phone.isDisabled("text=Utiliser une trace");
const phoneList = await phone.isVisible(".tx");
if (shot) await phone.screenshot({ path: shot });
await browser.close();

const ok = !errors.length && !testTag && stayed && dayText.length >= 1 && phoneLocked && !phoneList && /\d+ h \d\d min/.test(phoneClock || "") &&
  missing.settings === 404 && missing.testGame === 404 && missing.generator === 404 && missing.game === 200;
console.log(JSON.stringify({ ok, errors, testTag, stayedOnGame: stayed, lockedDays: dayText.length, firstLock: dayText[0], phoneClock, phoneLocked, files: missing }));
process.exit(ok ? 0 : 1);
