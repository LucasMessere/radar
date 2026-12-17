// Checks the offline helper on a live https address: load once, cut the network, reload.
// Usage: node tools/offline-check.mjs <baseUrl> [query]   e.g. https://.../radar/ "?test=1"
import { chromium } from "playwright-core";
const base = process.argv[2]; const q = process.argv[3] || "";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
// automated browsers say so (navigator.webdriver), and the site then skips the helper: hide it here
await ctx.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(base + q);
await page.waitForFunction(() => navigator.serviceWorker?.controller || null, null, { timeout: 30000 }).catch(() => null);
const controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
// one more visit while online, so every file has passed through the helper once
await page.reload(); await page.waitForTimeout(3000);
const manifest = await page.evaluate(async () => (await fetch("manifest.webmanifest")).ok);
await ctx.setOffline(true);
await page.reload();
await page.waitForTimeout(4000);
const status = await page.textContent("#hud-status");
const css = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
await page.screenshot({ path: process.env.TEMP + "/offline.png" });
await browser.close();
const ok = !/introuvables/i.test(status) && /VT323/.test(css);
console.log(JSON.stringify({ ok, controlled: controlled || "after reload", manifest, offlineStatus: status, errors }));
process.exit(ok ? 0 : 1);
