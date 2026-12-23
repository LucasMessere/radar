// Runs every check at the same time: automatic tests, tablet and phone play-throughs, settings page, offline.
// Usage: node tools/check-all.mjs [address]     (default: the live test site)
// Set SETTINGS_CODE to the settings page code first. Logs and screenshots go to output/checks/ (private).
import { spawn } from "node:child_process";
import { copyFileSync, createWriteStream, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const base = process.argv[2] || "https://lucasmessere.github.io/radar/";
if (!process.env.SETTINGS_CODE) { console.error("Set SETTINGS_CODE (the settings page code) first."); process.exit(2); }
const out = join(root, "output", "checks");
mkdirSync(out, { recursive: true });

// pytest rebuilds the test game while the browsers play: give the browsers a copy, and put the file back after
const gameFile = join(root, "site", "data", "game.test.enc.json");
const before = readFileSync(gameFile);
const env = { ...process.env, E2E_PLAN: join(out, "plan.json"), E2E_GAME: join(out, "game.json") };
copyFileSync(join(root, "output", "test", "plan.json"), env.E2E_PLAN);
copyFileSync(gameFile, env.E2E_GAME);

const run = (name, cmd, args, extra = {}) => new Promise((done) => {
  const t = Date.now();
  const log = createWriteStream(join(out, `${name}.log`));
  const p = spawn(cmd, args, { cwd: root, env: { ...env, ...extra } });
  const timer = setTimeout(() => p.kill(), 280000);
  let text = "";
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { text += d; log.write(d); });
  const end = (code) => {
    clearTimeout(timer); log.end();
    console.log(`${code === 0 ? "ok    " : "FAILED"} ${name} (${Math.round((Date.now() - t) / 1000)} s)`);
    if (code !== 0) console.log(text.slice(-1500));
    done(code === 0);
  };
  p.on("error", (e) => { text += e; end(1); });
  p.on("close", end);
});

const py = join(root, ".venv", "Scripts", "python.exe");
const node = process.execPath;
const jobs = [
  run("tests-chain", py, ["-m", "pytest", "-q", "-p", "no:cacheprovider", "tests/test_printing.py"]),
  run("tests-rest", py, ["-m", "pytest", "-q", "-p", "no:cacheprovider", "tests", "--ignore=tests/test_printing.py"]),
  run("phone-size", node, ["tools/e2e.mjs", join(out, "phone-size"), base, "390x844"], { E2E_PART: "tablet" }),
  run("tablet-size", node, ["tools/e2e.mjs", join(out, "tablet-size"), base, "1180x820"], { E2E_PART: "tablet" }),
  run("phone-walk", node, ["tools/e2e.mjs", join(out, "phone-walk"), base, "390x844"], { E2E_PART: "phone" }),
  run("pieces-3d", node, ["tools/pieces-check.mjs", join(out, "pieces"), base])
    .then((ok) => ok && run("stl-files", py, ["tools/check_stl.py", join(out, "pieces", "stl", "all.zip")])),
  run("settings", node, ["tools/settings-e2e.mjs", join(out, "settings"), base]),
];
// the offline check needs https
if (base.startsWith("https:")) jobs.push(run("offline", node, ["tools/offline-check.mjs", base, "?test=1"]));
const ok = (await Promise.all(jobs)).every(Boolean);
writeFileSync(gameFile, before);
console.log(ok ? "ALL CHECKS PASS" : "SOME CHECKS FAILED (logs in output/checks)");
process.exitCode = ok ? 0 : 1;
