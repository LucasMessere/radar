// Drives the owner settings page in Edge with the made-up example places.
// Usage: SETTINGS_CODE=<access code> node tools/settings-e2e.mjs <outdir> [baseUrl] [WxH]
// (the code is never written in the repository)
import { chromium } from "playwright-core";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
await page.fill("#home-radius", "2,0");
await page.press("#home-radius", "Tab");
await page.click("#box-remove");
const boxesAfterRemove = await page.$$eval("#boxes-ed .place", (x) => x.length);
await page.click("#box-add");
const boxesAfterAdd = await page.$$eval("#boxes-ed .place", (x) => x.length);
await page.fill("#box-C-ll", "50.482985, 5.888465");
await page.press("#box-C-ll", "Tab");
await page.click("#best-pairing");
const pairing = await page.textContent("#pairing-msg");
await shot("02-places");
await page.click("[data-tab=circles]");
await page.waitForSelector("#radii tbody tr");
const radii = await page.$$eval("#radii td.num", (t) => t.map((x) => x.textContent));
await page.setInputFiles("#gpx-file", fileURLToPath(new URL("../examples/walk.gpx", import.meta.url)));
await page.waitForTimeout(500);
const walkMsg = await page.textContent("#walk-msg");
await shot("03-circles");
await page.click("[data-tab=puzzles]");
// day 2: add a piece (it must also appear on every later day) and a rule of my own
await page.click("#day-j5 >> text=Add a piece");
const piecesJ4 = await page.$$eval("#day-j4 .pchip input:checked", (x) => x.length);
const lockedJ4 = await page.$$eval("#day-j4 .pchip input:disabled", (x) => x.length);
await page.click("#day-j5 >> text=Add a rule");
await page.selectOption("#rule-j5-t", "row_not");
await page.selectOption("#rule-j5-s", "triangle");
await page.fill("#rule-j5-w", "99");
await page.click("#day-j5 >> text=Add this rule");
const badRowMsg = await page.textContent("#day-j5 .ruleform .err");
await page.fill("#rule-j5-w", "1");
await page.click("#day-j5 >> text=Add this rule");
const myRules = await page.$$eval("#day-j5 .myrules li .stamp", (x) => x.map((e) => e.textContent));
await page.selectOption("#blk-j6", "2");
await page.selectOption("#lvl-j1", "harder");
await page.click("#gen-btn");
await page.waitForSelector(".card", { timeout: 180000 });
const cards = await page.$$eval(".card .card__msg", (t) => t.map((x) => x.textContent));
const stamps = await page.$$eval(".card .card__rule > .stamp", (t) => t.map((x) => x.textContent));
const piecesPerDay = await page.$$eval(".dayblock", (b) => b.map((x) => x.querySelectorAll(".pchip input:checked").length));
const day1Meta = await page.textContent("#day-j6 .card__meta");
const solutionHidden = await page.$$eval(".card__grids figure", (f) => f.filter((x) => x.hidden).length);

// export the game, then play day 1 for real through the buttons, using the exported solution
const [ex] = await Promise.all([page.waitForEvent("download"), page.click("#export-btn")]);
await ex.saveAs(`${out}/exported-game.json`);
const exported = JSON.parse(readFileSync(`${out}/exported-game.json`, "utf8"));
const LABEL = { P1: "L", P2: "T", P3: "S", P4: "P", P5: "J", P6: "U", P7: "Y", P8: "I", P9: "V", P10: "Z", P11: "O", P12: "W" };
const cellNum = (n) => (Number(n.slice(1)) - 1) * 16 + (n.charCodeAt(0) - 65);
const d1 = exported.grids.days[0];
await page.click("#day-j6 >> text=Play this puzzle");
await page.waitForSelector("dialog.play[open]");
await page.waitForTimeout(400);
const blockedTap = d1.blocked.length ? cellNum(d1.blocked[0]) : null;
for (const sp of d1.solution.pieces) {
  const target = sp.cells.map(cellNum).sort((a, b) => a - b);
  await page.click(`dialog.play [aria-label="Piece ${LABEL[sp.piece]}"]`);
  for (let rot = 0; rot < 4; rot++) {
    await page.click(`dialog.play [data-cell="${target[0]}"]`);
    const syms = Object.entries(sp.symbols).map(([n, sy]) => [cellNum(n), { triangle: "▲", circle: "●", dash: "—", cross: "✚", star: "★" }[sy]]);
    const good = await page.evaluate(([t, sy]) => {
      const fill = (c) => document.querySelector(`dialog.play [data-cell="${c}"] rect`)?.getAttribute("fill");
      const f = fill(t[0]);
      return f !== "var(--paper)" && t.every((c) => fill(c) === f) &&
        [...document.querySelectorAll("dialog.play [data-cell] rect")].filter((r) => r.getAttribute("fill") === f).length === t.length &&
        sy.every(([c, g]) => document.querySelector(`dialog.play [data-cell="${c}"] text`)?.textContent === g);
    }, [target, syms]);
    if (good) break;
    const placed = await page.evaluate((c) => document.querySelector(`dialog.play [data-cell="${c}"] rect`).getAttribute("fill") !== "var(--paper)", target[0]);
    if (placed) await page.click(`dialog.play [data-cell="${target[0]}"]`);    // take it back
    await page.click("dialog.play >> text=Rotate (R)");
  }
}
await page.waitForTimeout(300);
const playStatus = await page.textContent("dialog.play .play__status");
await page.screenshot({ path: `${out}/04b-play.png` });
await page.click("dialog.play >> text=Close");
const bestTime = await page.textContent("#day-j6 .card__time");
await page.evaluate(() => document.querySelector("#day-j5").scrollIntoView());
await shot("04-puzzles");
await page.click("[data-tab=publish]");
await page.click("#gh-fold > summary");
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
// the day-1 radius as the preview game knows it (5 squares since 2026-12-17, e.g. 24.61)
const r1 = await pv.evaluate(() => JSON.parse(localStorage.getItem("radar.preview.game")).test_answers?.[0]?.radius);
await pv.fill("#radius", String(r1 || "24.61").replace(".", ","));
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
// another browser: import the exported game, everything comes back
await p2.fill("#lock-code", process.env.SETTINGS_CODE);
await p2.click("text=Open");
await p2.waitForSelector("#app:not([hidden])");
await p2.setInputFiles("#import-file", `${out}/exported-game.json`);
await p2.waitForTimeout(600);
const importMsg = await p2.textContent("#io-msg");
await p2.click("[data-tab=puzzles]");
const importedCards = await p2.$$eval(".card", (c) => c.length);
const importedStale = await p2.$$eval(".card.is-stale", (c) => c.length);
const importedRules = await p2.$$eval("#day-j5 .myrules li", (x) => x.length);
// a small home circle puts fake crossings too close: the page finds spots on the loaded walk, and can undo
await p2.click("[data-tab=places]");
await p2.fill("#home-radius", "0,857");
await p2.press("#home-radius", "Tab");
await p2.fill("#box-C-ll", "50.493337, 5.875894");   // 20 degrees from box B: fakes land near the circle
await p2.press("#box-C-ll", "Tab");
const llBefore = await p2.inputValue("#box-A-ll") + await p2.inputValue("#box-B-ll") + await p2.inputValue("#box-C-ll");
await p2.click("[data-tab=circles]");
// a made-up winding walk around the test home: in and out between 500 and 1200 m, all the way round
const wind = Array.from({ length: 73 }, (_, i) => { const a = (i * 5 * Math.PI) / 180, r = 850 + 350 * Math.sin(i * 0.9);
  return `<trkpt lat="${(50.492 + (r * Math.cos(a)) / 111320).toFixed(6)}" lon="${(5.864 + (r * Math.sin(a)) / 70820).toFixed(6)}"/>`; });
writeFileSync(`${out}/winding.gpx`, `<gpx version="1.1"><trk><trkseg>${wind.join("")}</trkseg></trk></gpx>`);
await p2.setInputFiles("#gpx-file", `${out}/winding.gpx`);
await p2.waitForFunction(() => /winding/.test(document.getElementById("walk-msg").textContent));
await p2.waitForSelector("#spots-btn", { state: "visible" });
const fakesBefore = await p2.$$eval("#plan-msg li", (x) => x.filter((e) => /fake crossing|shallow|walk passes/.test(e.textContent)).length);
await p2.click("#spots-btn");
await p2.waitForSelector(".spots__opt", { timeout: 30000 });
const spotOptions = await p2.$$eval(".spots__opt span", (x) => x.map((e) => e.textContent));
await p2.locator("#plan-msg").scrollIntoViewIfNeeded();
await p2.screenshot({ path: `${out}/07-spots.png`, fullPage: true });
await p2.click(".spots__opt button");
const fakesAfter = await p2.$$eval("#plan-msg li", (x) => x.filter((e) => /fake crossing|shallow|walk passes/.test(e.textContent)).length);
await p2.screenshot({ path: `${out}/08-spots-used.png`, fullPage: true });
await p2.click("#spots-undo");
const llAfter = await p2.inputValue("#box-A-ll") + await p2.inputValue("#box-B-ll") + await p2.inputValue("#box-C-ll");
const spotsUndone = llAfter === llBefore && /^0[.,]857$/.test(await p2.inputValue("#home-radius"));
if (!fakesBefore || fakesAfter || !spotsUndone) { console.error("FAILED: box spot finder", { fakesBefore, fakesAfter, spotsUndone }); process.exitCode = 1; }
console.log(JSON.stringify({ errors, spotOptions, fakesBefore, fakesAfter, spotsUndone, day1Meta, solutionHidden, playStatus, bestTime, importMsg, importedCards, importedStale, importedRules, wrong, loaded, boxesAfterRemove, boxesAfterAdd, walkMsg, piecesJ4, lockedJ4, badRowMsg, myRules, stamps, piecesPerDay, pairing, radii, cards, publishEnabled, previewOpened: test, wordFound, searchedMap: searched, shortPressStays, doorOpens, lockedAgain }));
await browser.close();
