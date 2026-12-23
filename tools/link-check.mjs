// Checks the live link iPad -> phone with the real server function, run on this PC by Netlify's own tool.
// Usage: node tools/link-check.mjs     (first time: npm install in tools/netlify)
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = fileURLToPath(new URL("..", import.meta.url)), nl = join(root, "tools", "netlify");
const out = join(root, "output", "checks"); mkdirSync(out, { recursive: true });
const PORT = 8893, base = `http://localhost:${PORT}/`;
const srv = spawn(process.execPath, [join(nl, "node_modules", "netlify-cli", "bin", "run.js"), "dev", "--offline", "--no-open", "--port", String(PORT),
  "--dir", join(root, "site"), "--functions", join(nl, "functions")], { cwd: nl, env: { ...process.env, CI: "1", NETLIFY_TELEMETRY_DISABLED: "1" } });
let log = ""; for (const s of [srv.stdout, srv.stderr]) s.on("data", (d) => { log += d; });
const stop = () => { if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(srv.pid), "/t", "/f"]); else srv.kill(); };
const checks = {};
let browser;
try {
  let up = false;
  for (let i = 0; i < 80 && !up; i++) {
    up = await fetch(`${base}api/link?id=0123456789abcdef`).then((r) => [200, 204].includes(r.status), () => false);
    if (!up) await new Promise((r) => setTimeout(r, 500));
  }
  checks.serverUp = up;
  if (!up) throw new Error("server did not start");
  checks.refusesJunk = (await fetch(`${base}api/link?id=0123456789abcdef`, { method: "PUT", body: "<script>" })).status === 400
    && (await fetch(`${base}api/link?id=nope`)).status === 400;

  const game = JSON.parse(readFileSync(join(root, "site", "data", "game.test.enc.json"), "utf8"));
  const radii = game.test_answers.map((a) => String(Number(a.radius)));
  const state = (n) => JSON.stringify({ radii: radii.map((r, k) => (k < n ? r : null)), found: radii.map((_, k) => k < n), boxes: [], route: false, sound: false, booted: true });
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const errors = [];
  const open = async (device, n, size) => {
    const ctx = await browser.newContext({ viewport: size, serviceWorkers: "block" });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`${device}: ${e}`));
    await page.addInitScript(([key, v]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, v); }, [device === "phone" ? "radar.test.phone.v1" : "radar.test.v1", state(n)]);
    await page.goto(`${base}?test=1&link=1&device=${device}`);
    return page;
  };
  const rows = (p) => p.locator("#sheet .tx li").count();
  const phone = await open("phone", 0, { width: 390, height: 844 });
  await phone.waitForSelector("text=Entrer la clé");
  checks.phoneStartsEmpty = (await rows(phone)) === 0;
  await open("tablet", 2, { width: 1180, height: 820 });
  const until = async (n) => { for (let i = 0; i < 50; i++) { if ((await rows(phone)) === n) return true; await phone.waitForTimeout(500); } return false; };
  checks.phoneGetsTwoDays = await until(2);
  checks.circlesOnMap = (await phone.evaluate(() => window.__radar.circles.length)) === 2;
  await phone.waitForTimeout(2500);
  await phone.screenshot({ path: join(out, "link-phone.png") });
  await phone.reload(); await phone.waitForSelector("text=Entrer la clé");
  checks.keptAfterReload = (await rows(phone)) === 2;
  // every day solved on the tablet: the phone gets 6 circles, never the last one (it needs the key)
  await phone.click("text=Entrer la clé"); await phone.fill("#trace-in", "ABCD");
  await open("tablet", 7, { width: 1180, height: 820 });
  for (let i = 0; i < 50 && (await phone.evaluate(() => window.__radar.circles.length)) < 6; i++) await phone.waitForTimeout(500);
  await phone.waitForTimeout(500);
  const saved = await phone.evaluate(() => JSON.parse(localStorage.getItem("radar.test.phone.v1")));
  checks.sixDaysNotTheLast = saved.found.filter(Boolean).length === 6 && !saved.found[6] && !saved.radii[6];
  checks.keyBeingTypedIsKept = (await phone.inputValue("#trace-in")) === "ABCD";
  checks.noErrors = !errors.length; if (errors.length) console.error(errors);
} catch (e) { checks.finished = false; console.error(String(e), "\n", log.slice(-1500)); }
finally { await browser?.close(); stop(); writeFileSync(join(out, "link-server.log"), log); }
const ok = Object.values(checks).every(Boolean);
console.log(JSON.stringify({ ok, ...checks }));
process.exit(ok ? 0 : 1);
