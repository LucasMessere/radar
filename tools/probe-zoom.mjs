// Screenshots of the dithered map at several zoom levels (test mode). Dev tool.
// Usage: node tools/probe-zoom.mjs <outdir> [lat] [lon]
import { chromium } from "playwright-core";

const out = process.argv[2] || ".";
const lat = Number(process.argv[3] || 50.492), lon = Number(process.argv[4] || 5.864);
const b = await chromium.launch({ channel: "msedge", headless: true });
const p = await b.newPage({ viewport: { width: 390, height: 844 } });
await p.goto("http://127.0.0.1:8765/?test=" + (process.env.E2E_TEST || "1"));
await p.click("#boot-go");
await p.waitForTimeout(1200);
await p.evaluate(() => document.getElementById("sheet-handle").click());
if (process.argv[5] === "detail") await p.evaluate(() => window.__detail());
for (const z of [8, 11, 13, 15, 17]) {
  await p.evaluate(([la, lo, z]) => { window.__map.setMaxZoom(18); window.__map.setView([la, lo], z, { animate: false }); }, [lat, lon, z]);
  await p.waitForTimeout(3000);
  await p.screenshot({ path: `${out}/z${z}.png` });
}
await b.close();
