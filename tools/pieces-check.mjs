// Checks the "Pieces" step of the settings page: 3D view, STL files, and that the list follows the pieces chosen.
// Usage: SETTINGS_CODE=<code> node tools/pieces-check.mjs <outDir> [baseUrl]    (the STL files stay in <outDir>/stl)
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { chromium } from "playwright-core";
const out = process.argv[2], base = process.argv[3] || "https://lucasmessere.github.io/radar/";
rmSync(`${out}/stl`, { recursive: true, force: true }); mkdirSync(`${out}/stl`, { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 900, height: 1000 }, acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (["error", "warning"].includes(m.type()) && /three|webgl|manifold|3d/i.test(m.text()) && !/GPU stall|swiftshader/i.test(m.text())) errors.push(m.text()); });
await page.goto(base + "settings.html", { waitUntil: "networkidle" });
await page.fill("#lock-code", process.env.SETTINGS_CODE); await page.click("text=Open");
await page.waitForSelector("#app:not([hidden])");
const open = async () => { await page.click("[data-tab=pieces]"); await page.waitForSelector("#print-list li", { timeout: 40000 }); await page.waitForTimeout(600); };
const rows = () => page.$$eval("#print-list li", (l) => l.map((x) => `${x.querySelector("b").textContent}|${x.querySelector(".print__state").textContent}`));
await open();
const checks = {}, first = await rows();
checks.testThenOthers = /^1_test-piece/.test(first[0]) && /^1_test-edges/.test(first[1]) && /^2_other-pieces/.test(first[2]) && first.length === 6 && !/blue/.test(first.join()) && first.every((r) => r.endsWith("|To print"));
await page.locator("#view3d").screenshot({ path: `${out}/pieces-all.png` });
await page.selectOption("#view-day", "j6"); await page.check("#view-apart"); await page.waitForTimeout(500);
await page.locator("#view3d").screenshot({ path: `${out}/pieces-j6.png` });
for (const li of await page.$$("#print-list li")) {
  const [d] = await Promise.all([page.waitForEvent("download"), (await li.$("button"))?.click() ?? li.click()]).catch(() => [null]);
  if (!d) break;
  await d.saveAs(`${out}/stl/${d.suggestedFilename()}`);
  break;   // the list is redrawn after each download: the zip below holds every file
}
checks.marksDownloaded = (await rows())[0].endsWith("|Downloaded");
const [z] = await Promise.all([page.waitForEvent("download"), page.click("#print-all")]);
await z.saveAs(`${out}/stl/all.zip`);
checks.zipIsZip = readFileSync(`${out}/stl/all.zip`).subarray(0, 2).toString() === "PK";
checks.allDownloaded = (await rows()).every((r) => r.endsWith("|Downloaded"));
// two pieces swapped in on day 2 and later: only the new one must be printed again
const what = () => page.$$eval("#print-list li", (l) => l[2].querySelector("span").textContent);
await page.click("[data-tab=puzzles]");
for (let i = 0; i < 6; i++) await page.click("#day-j5 >> text=Add a piece");   // P5 to P9 come earlier, P10 is new
await open();
const later = await rows();
checks.followsStep3 = later[2].endsWith("Changed: print again") && /P10/.test(await what());
checks.printedNotAgain = !/P[2-9]\)/.test(await what()) && later[0].endsWith("|Downloaded");
await page.screenshot({ path: `${out}/pieces-list.png`, fullPage: true });
await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(500);
checks.phoneNoSideScroll = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
await page.screenshot({ path: `${out}/pieces-phone.png` });
checks.noErrors = !errors.length;
await browser.close();
const ok = Object.values(checks).every(Boolean);
console.log(JSON.stringify({ ok, ...checks, errors, later }, null, 1));
process.exit(ok ? 0 : 1);
