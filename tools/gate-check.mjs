// Checks the countdown page she sees before the first transmission, on two folders made by tools/make_netlify.py:
// without the game (--waiting) and with it. They must look exactly the same until the hour, then the game starts.
// Usage: node tools/gate-check.mjs <waitingUrl> <gameUrl> <outDir>
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
const [waiting, withGame, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true });
const START = new Date(2027, 0, 7, 10, 43), checks = {}, errors = [];
const sizes = { phone: [390, 844], small: [360, 640], landscape: [844, 390], ipad: [1180, 820], ipadUp: [820, 1180], pc: [1600, 900] };
const open = async (url, at, size, more = {}) => {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 2, ...more });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.clock.install({ time: at });
  await page.goto(url);
  return page;
};
const look = (page) => page.evaluate(() => { const g = document.getElementById("gate"), c = g.cloneNode(true);
  c.querySelectorAll("b").forEach((b) => (b.textContent = "")); return !g.hidden && c.outerHTML; });
for (const [name, size] of Object.entries(sizes)) {
  const seen = [];
  for (const url of [waiting, withGame]) {
    const page = await open(url, new Date(2026, 11, 28, 9, 30, 0), size);
    await page.waitForSelector("#gate:not([hidden])");
    await page.waitForTimeout(500);
    seen.push(await look(page));
    if (url === waiting) {
      await page.screenshot({ path: `${out}/gate-${name}.png` });
      const text = (await page.innerText(".gate__clock")).replace(/\s+/g, " ");
      checks[`${name}Time`] = /^10 j 01 h (12|13) min \d\d s$/.test(text) || text;
      checks[`${name}Fits`] = await page.evaluate(() => { const g = document.getElementById("gate"), c = document.querySelector(".gate__clock");
        return g.scrollHeight <= innerHeight && g.scrollWidth <= innerWidth && c.scrollWidth <= c.clientWidth; });
    }
    await page.close();
  }
  checks[`${name}Same`] = !!seen[0] && seen[0] === seen[1];
}
// the hour comes while the page is open
for (const [name, url, want] of [["opens", withGame, "#boot-go:not([hidden])"], ["noGameYet", waiting, "text=Réessayer"]]) {
  const page = await open(url, new Date(START - 4000), sizes.phone);
  await page.waitForSelector("#gate:not([hidden])");
  checks[name] = await page.waitForSelector(want, { timeout: 20000 }).then(() => true, () => false) && await page.isHidden("#gate");
  await page.close();
}
// no movement when the device asks for it: the clock still ticks
const calm = await open(waiting, new Date(START - 90000), sizes.phone, { reducedMotion: "reduce" });
await calm.waitForSelector("#gate:not([hidden])");
const a = await calm.innerText(".gate__clock"); await calm.waitForTimeout(2500);
checks.calmTicks = a !== await calm.innerText(".gate__clock");
// how to put it on the home screen: iPhone and iPad steps, everything visible; once installed on the iPad, no button
const ua = (d) => `Mozilla/5.0 (${d}; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1`;
for (const [name, d, size] of [["Iphone", "iPhone", sizes.phone], ["IphoneSmall", "iPhone", [375, 667]], ["Ipad", "iPad", sizes.ipad]]) {
  const page = await open(waiting, new Date(2026, 11, 28, 9, 30, 0), size, { userAgent: ua(d), screen: { width: size[0], height: size[1] } });
  await page.click("#gate-install");
  checks[`steps${name}`] = await page.evaluate(() => { const h = document.getElementById("how"), r = h.getBoundingClientRect();
    return h.open && !document.getElementById("how-ios").hidden && document.getElementById("how-other").hidden && r.top >= 0 && r.bottom <= innerHeight && h.scrollHeight <= h.clientHeight + 1; });
  await page.screenshot({ path: `${out}/steps-${name}.png` });
  await page.click("#how button"); checks[`closes${name}`] = await page.isHidden("#how");
  await page.close();
}
const inst = await browser.newPage({ viewport: { width: 1180, height: 820 }, screen: { width: 1180, height: 820 }, userAgent: ua("iPad") });
await inst.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
await inst.clock.install({ time: new Date(2026, 11, 28, 9, 30, 0) }); await inst.goto(waiting);
await inst.waitForSelector("#gate:not([hidden])");
checks.installed = (await inst.isHidden("#gate-install")) && (await inst.innerText("#gate-need")).startsWith("Décodeur installé");
await inst.screenshot({ path: `${out}/installed.png` });
await browser.close();
const ok = !errors.length && Object.values(checks).every((v) => v === true);
console.log(JSON.stringify({ ok, errors, ...checks }, null, 1));
process.exit(ok ? 0 : 1);
