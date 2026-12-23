// Owner settings page: places -> circles -> puzzles -> publish.
// Everything is kept on this device, encrypted with the access code. Only the encrypted game
// file is ever published (and only when the owner presses "Publish as the real game").
import { searchPlace } from "./search.js";
import { circlePoints, exactSides } from "./geo.js";
import { autoPair, computePlan, dist, suggestSpots } from "./puzzle/plan.js";
import { buildGame } from "./puzzle/build.js";
import { COLORS, parsePiece, sideLine, SYMBOL_GLYPHS } from "./puzzle/polyomino.js";
import { textFr } from "./puzzle/constraints.js";
import { openPlay } from "./play.js";
import { radiusKey } from "./radius.js";
import { glyph, messageText } from "./puzzle/glyphs.js";

const $ = (id) => document.getElementById(id);
const CODE_HASH = "4e59ff789c115bd7a73d37522600ec9dab39eea6ffddaa70722ad19c4315bf83";
const STORE_KEY = "radar.owner.v1";
const SESSION_KEY = "radar.owner.session";
const PREVIEW_KEY = "radar.preview.game";
const DAY_IDS = ["j6", "j5", "j4", "j3", "j2", "j1"];
const ALL_IDS = [...DAY_IDS, "j0"];
const BOX_IDS = ["A", "B", "C"];
const PIECE_LIB = {
  // shape: X = plain square, ^ o v + * d = square with an icon (never on the square of a coloured side)
  // edges: the coloured sides, as "square + side (n/e/s/w) : colour"
  P1: { label: "L", shape: "^X\nX.\nX.", edges: "B1e:red A2w:blue" },
  P2: { label: "T", shape: "XoX\n.X.", edges: "C1e:red B2s:blue" },
  P3: { label: "S", shape: ".XX\nXv.", edges: "C1n:blue A2s:yellow" },
  P4: { label: "P", shape: "XX\n+X\nX.", edges: "B2e:yellow A1n:red" },
  P5: { label: "J", shape: "X...\nX*XX", edges: "D2e:green A1n:yellow" },
  P6: { label: "U", shape: "X.X\nXXX", edges: "B2s:green C1e:blue" },
  P7: { label: "Y", shape: ".X..\nXXXX", edges: "B1n:red D2s:yellow" },
  P8: { label: "I", shape: "XXX", edges: "A1w:green" },
  P9: { label: "V", shape: "X..\nX..\ndXX", edges: "C3e:blue A1w:green" },
  P10: { label: "Z", shape: "XX.\n.+.\n.XX", edges: "A1w:yellow C3s:red" },
  P11: { label: "O", shape: "XX\n*X", edges: "A1n:green B2e:blue" },
  P12: { label: "W", shape: "X..\nX^.\n.XX", edges: "A1n:red C3e:green" },
};
const SCHEDULE = { j6: 3, j5: 4, j4: 5, j3: 6, j2: 7, j1: 8, j0: 9 };  // one new piece a day
const MAX_BOXES = 3;    // 6 places, at least 2 per box   // pieces P1..Pn each day
const TINTS = ["#d2eaf5", "#ffe29a", "#d3e5c5", "#facecd", "#ebe1f1", "#fbdac0", "#dcf0f1", "#f6e7c3"];

let state, code, mapP, mapC, layerP, layerC, picking = null;

// ---------------------------------------------------------------- helpers

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
}
const enc = new TextEncoder(), dec = new TextDecoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const toB64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const fmtR = (km) => `${radiusKey(km)} km`; // a radius, as precise as the grid shows it
const fmtM = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`);
const has = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon);

function defaults() {
  const lib = Object.keys(PIECE_LIB);
  return {
    v: 1, start_date: "2027-01-07", final_message: "", seed: 2027,
    home: { id: "j0", name: "Maison", lat: null, lon: null, label: "", words: "", match_km: 0.3 },
    boxes: BOX_IDS.map((id) => ({ id, lat: null, lon: null, hint: "" })),
    days: DAY_IDS.map((id, i) => ({ id, name: "", lat: null, lon: null, label: "", words: "", match_km: 1.5, box: BOX_IDS[Math.floor(i / 2)] })),
    pieces: Object.fromEntries(ALL_IDS.map((id) => [id, lib.slice(0, SCHEDULE[id])])),
    home_radius_km: null, rules: {}, rows_cols_only: true, ease: "easy", grid_cols: 6, cell_mm: 16, board: "a5", printed: { pieces: {}, files: {} }, unlock_hour: 12, blocked: {}, level: {}, play_times: {},
    grids: null, github: { repo: guessRepo(), token: "" }, keep_default: false,
  };
}
function guessRepo() {
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  const repo = location.pathname.split("/").filter(Boolean)[0];
  return m && repo ? `${m[1]}/${repo}` : "";
}

// ---------------------------------------------------------------- lock + encrypted storage

async function codeKey(c) {
  const base = await crypto.subtle.importKey("raw", enc.encode(c), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode("radar-owner-store"), iterations: 150000 },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
/** Settings saved before the coloured sides and the A5 board: drop the old puzzles, use the new sizes. */
function noSymbols(s) {
  if (!s.board) { s.board = "a5"; s.grid_cols = 6; s.cell_mm = 16; }   // the grids now sit on an A5 board
  // the dash icon is gone (it looked like the minus sign of the grid)
  for (const id of Object.keys(s.rules || {})) s.rules[id] = s.rules[id].filter((c) => c.symbol !== "dash" && c.symbol2 !== "dash");
  if (s.grids?.days?.some((d) => d.solution.pieces.some((p) => !p.edges))) s.grids = null;
  return s;
}
async function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY));
    if (!raw) return defaults();
    const key = await codeKey(code);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(raw.iv) }, key, fromB64(raw.ct));
    return noSymbols({ ...defaults(), ...JSON.parse(dec.decode(pt)) });
  } catch { return defaults(); }
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  $("saved").textContent = "Saving…";
  saveTimer = setTimeout(async () => {
    try {
      const key = await codeKey(code), iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(state)));
      localStorage.setItem(STORE_KEY, JSON.stringify({ iv: toB64(iv), ct: toB64(new Uint8Array(ct)) }));
      $("saved").textContent = "Saved on this device";
    } catch { $("saved").textContent = "Could not save (private browsing?)"; }
  }, 400);
}
async function unlock(c) {
  const h = hex(await crypto.subtle.digest("SHA-256", enc.encode(`radar-owner|${c.trim().toLowerCase()}`)));
  if (h !== CODE_HASH) return false;
  code = c.trim().toLowerCase();
  try { sessionStorage.setItem(SESSION_KEY, code); } catch { /* ignore */ }
  state = await load();
  $("lock").hidden = true; $("app").hidden = false;
  start();
  return true;
}

// ---------------------------------------------------------------- tabs

function show(tab) {
  for (const b of document.querySelectorAll(".step")) {
    if (b.dataset.tab === tab) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  for (const s of document.querySelectorAll(".tab")) s.hidden = s.id !== `tab-${tab}`;
  scrollTo(0, 0);
  if (tab === "places") setTimeout(() => { mapP.invalidateSize(); drawPlacesMap(true); }, 30);
  if (tab === "circles") setTimeout(() => { mapC.invalidateSize(); renderCircles(); }, 30);
  if (tab === "puzzles") renderPuzzles();
  if (tab === "pieces") renderPieces();
  if (tab === "publish") renderPublish();
}

// ---------------------------------------------------------------- 1. places

/** An editor for one spot: search, "lat, lon" field, pick on map; optional name, words, box. */
function placeEditor(obj, { title, tag, kind }) {
  const box = el("div", { class: "place" });
  const coords = el("span", { class: "place__coords" });
  const showCoords = () => { coords.textContent = has(obj) ? `${obj.lat.toFixed(6)}, ${obj.lon.toFixed(6)}` : "not set"; };
  const setPos = (lat, lon, label) => {
    obj.lat = +(+lat).toFixed(7); obj.lon = +(+lon).toFixed(7);
    if (label != null) obj.label = label;
    if (label && kind === "day" && !obj.name) { obj.name = label.split(",")[0].trim(); nameIn.value = obj.name; }
    ll.value = `${obj.lat}, ${obj.lon}`; ll.removeAttribute("aria-invalid");
    showCoords(); invalidate(); save(); drawPlacesMap(false);
  };
  const uid = `${kind}-${obj.id}`;
  const q = el("input", { id: `${uid}-q`, placeholder: kind === "box" ? "optional: an address near the spot" : "address or place name", autocomplete: "off", value: obj.label || "" });
  const results = el("ul", { class: "results", hidden: true });
  const search = async () => {
    const text = q.value.trim();
    if (text.length < 2) return;
    sbtn.disabled = true; sbtn.textContent = "…";
    try {
      const list = await searchPlace(text);
      results.hidden = false;
      results.replaceChildren(...(list.length ? list.slice(0, 6).map((r) => el("li", {}, el("button", { type: "button",
        onclick: () => { results.hidden = true; q.value = r.name; setPos(r.lat, r.lon, r.name); } }, r.name)))
        : [el("li", {}, el("span", { class: "err" }, " No place found. Try other words, or paste the coordinates below."))]));
    } catch { results.hidden = false; results.replaceChildren(el("li", {}, el("span", { class: "err" }, " Search failed: check the connection."))); }
    finally { sbtn.disabled = false; sbtn.textContent = "Search"; }
  };
  const sbtn = el("button", { class: "btn btn--small", type: "button", onclick: search }, "Search");
  q.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); search(); } });
  const ll = el("input", { id: `${uid}-ll`, inputmode: "decimal", placeholder: "50.4912, 5.5671", autocomplete: "off",
                           value: has(obj) ? `${obj.lat}, ${obj.lon}` : "" });
  ll.addEventListener("change", () => {
    const m = ll.value.match(/(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)/);
    if (!m || Math.abs(+m[1]) > 90 || Math.abs(+m[2]) > 180) { ll.setAttribute("aria-invalid", "true"); return; }
    setPos(m[1], m[2], null);
  });
  const pick = el("button", { class: "btn btn--small btn--ghost", type: "button", onclick: () => {
    if (picking?.box === box) { stopPicking(); return; }
    stopPicking();
    picking = { box, btn: pick, set: (lat, lon) => setPos(lat, lon, null) };
    box.classList.add("is-picking"); pick.textContent = "Tap the map…"; pick.classList.add("is-on");
    $("map-places").scrollIntoView({ block: "center", behavior: "smooth" });
  } }, "Pick on map");
  const nameIn = el("input", { id: `${uid}-name`, value: obj.name || "", autocomplete: "off",
                               oninput: (e) => { obj.name = e.target.value; invalidate(); save(); } });
  box.append(el("div", { class: "place__head" }, el("span", { class: "place__tag" }, tag), el("h3", {}, title), coords));
  box.append(el("label", { class: "lbl", for: `${uid}-q` }, kind === "box" ? "Find on the map" : "Address"), el("div", { class: "field" }, q, sbtn), results);
  box.append(el("label", { class: "lbl", for: `${uid}-ll` }, "Exact spot (latitude, longitude, e.g. copied from Google Maps)"), el("div", { class: "field" }, ll, pick));
  if (kind !== "box") {
    box.append(el("label", { class: "lbl", for: `${uid}-name` }, "Name she sees once found"), nameIn);
    box.append(el("label", { class: "lbl", for: `${uid}-w` }, "Words she may type for this place (separated by commas)"),
      el("textarea", { id: `${uid}-w`, rows: 2, placeholder: "station, gare, Guillemins", oninput: (e) => { obj.words = e.target.value; save(); } }, obj.words || ""));
    const mk = el("input", { id: `${uid}-mk`, type: "number", min: 0.1, max: 20, step: 0.1, value: obj.match_km,
                             oninput: (e) => { obj.match_km = Math.max(0.1, +e.target.value || 1.5); save(); } });
    box.append(el("label", { class: "lbl", for: `${uid}-mk` }, "A map search result counts if it is within (km)"), mk);
  } else {
    box.append(el("label", { class: "lbl", for: `${uid}-h` }, "Hint shown on day 7 (e.g. behind the bench)"),
      el("input", { id: `${uid}-h`, value: obj.hint || "", oninput: (e) => { obj.hint = e.target.value; save(); } }));
  }
  if (kind === "day") {
    const sel = el("div", { class: "boxsel", role: "group", "aria-label": "Box this place points to" });
    const paint = () => sel.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.box === obj.box)));
    for (const b of state.boxes.map((x) => x.id)) sel.append(el("button", { type: "button", "data-box": b, onclick: () => { obj.box = b; paint(); invalidate(); save(); } }, `Box ${b}`));
    paint();
    box._paintBox = paint;
    box.append(el("span", { class: "lbl" }, "Points to"), sel);
  }
  showCoords();
  return box;
}

function stopPicking() {
  if (!picking) return;
  picking.box.classList.remove("is-picking"); picking.btn.textContent = "Pick on map"; picking.btn.classList.remove("is-on");
  picking = null;
}

function dayDate(k) {
  const d = new Date(`${state.start_date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + k);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

function renderPlaces() {
  $("home-ed").replaceChildren(placeEditor(state.home, { title: `Home · ${dayDate(6)}`, tag: "J-0", kind: "home" }));
  $("boxes-ed").replaceChildren(...state.boxes.map((b) => placeEditor(b, { title: `Box ${b.id}`, tag: b.id, kind: "box" })));
  $("home-radius").value = state.home_radius_km ?? "";
  $("box-add").disabled = state.boxes.length >= MAX_BOXES;
  $("box-remove").disabled = state.boxes.length <= 1;
  $("days-ed").replaceChildren(...state.days.map((d, k) => placeEditor(d, { title: `Day ${k + 1} · ${dayDate(k)}`, tag: `J-${6 - k}`, kind: "day" })));
  $("start-date").value = state.start_date;
  $("open-time").value = `${String(state.unlock_hour ?? 12).padStart(2, "0")}:00`;
  $("final-message").value = state.final_message;
}

function homeRadius() {
  if (state.home_radius_km > 0) return state.home_radius_km * 1000;
  const bs = state.boxes.filter(has);
  if (!has(state.home) || !bs.length) return null;
  return bs.reduce((a, b) => a + dist([state.home.lat, state.home.lon], [b.lat, b.lon]), 0) / bs.length;
}

function drawPlacesMap(fit) {
  layerP.clearLayers();
  const pts = [];
  const R = homeRadius();
  if (has(state.home)) {
    pts.push([state.home.lat, state.home.lon]);
    L.circleMarker([state.home.lat, state.home.lon], { radius: 8, color: "#d7263d", fillOpacity: 1 }).bindTooltip("Home", { permanent: true, direction: "top" }).addTo(layerP);
    if (R) L.polyline(circlePoints(state.home.lat, state.home.lon, R, exactSides(R)), { color: "#d7263d", weight: 2, dashArray: "6 6" })
      .bindTooltip(`Home circle ${fmtR(R / 1000)}`).addTo(layerP);
  }
  for (const b of state.boxes.filter(has)) {
    pts.push([b.lat, b.lon]);
    const off = R ? ` · ${fmtM(Math.abs(dist([state.home.lat, state.home.lon], [b.lat, b.lon]) - R))} off the circle` : "";
    L.circleMarker([b.lat, b.lon], { radius: 8, color: "#1f9d55", fillOpacity: 1 }).bindTooltip(`${b.id}${off}`, { permanent: true, direction: "right" }).addTo(layerP);
  }
  if (fit) {
    if (R && has(state.home)) mapP.fitBounds(L.latLngBounds(circlePoints(state.home.lat, state.home.lon, R, 36)).pad(0.15));
    else if (pts.length > 1) mapP.fitBounds(L.latLngBounds(pts).pad(0.3));
    else if (pts.length) mapP.setView(pts[0], 14);
  }
}

function invalidate() {
  // places changed: the circles must be recomputed; puzzles made from old radii are flagged
  state.plan_cache = null;
}

// ---------------------------------------------------------------- 2. circles

function cfgFromState() {
  return {
    home: { id: "j0", name: state.home.name || "Maison", lat: state.home.lat, lon: state.home.lon, match_km: state.home.match_km },
    boxes: state.boxes.map((b) => ({ id: b.id, lat: b.lat, lon: b.lon, hint: b.hint })),
    days: state.days.map((d) => ({ id: d.id, name: d.name || d.label || d.id, lat: d.lat, lon: d.lon, box: d.box, match_km: d.match_km })),
    home_radius_m: state.home_radius_km > 0 ? state.home_radius_km * 1000 : null,
  };
}
function missing() {
  const out = [];
  if (!has(state.home)) out.push("home");
  for (const b of state.boxes) if (!has(b)) out.push(`box ${b.id}`);
  state.days.forEach((d, k) => { if (!has(d)) out.push(`day ${k + 1}`); });
  return out;
}
function getPlan() {
  if (missing().length) return null;
  return computePlan(cfgFromState());
}
/** Radii signature: puzzles must be regenerated when it changes. */
const planKey = (p) => (p ? p.days.map((d) => radiusKey(d.radius_km)).join("|") : "");

// "Find better box spots" (optional): smallest moves along the home circle that keep the fakes well away
let spotsUndo = null, spotsFor = "";
const spotsState = () => JSON.stringify([state.home.lat, state.home.lon, state.home_radius_km, state.boxes, state.days.map((d) => [d.lat, d.lon, d.box])]);
const spotsHint = () => "Optional. Slides the boxes along the home circle, as little as possible. The new spots may be off the paths: check them on the map in step 1.";
function renderSpots(p) {
  const s = p && !p.fatal ? p.settings : null;
  const trouble = s && p.crossings.some((c) => (c.box ? c.angle_deg < s.min_angle_deg : c.home_gap_m < s.decoy_gap_m));
  if (spotsUndo && spotsUndo.after !== spotsState()) spotsUndo = null;   // edited since: undoing would lose that
  $("spots").hidden = !trouble && !spotsUndo;
  $("spots-btn").hidden = !trouble;
  $("spots-undo").hidden = !spotsUndo;
  if (spotsFor !== spotsState()) { $("spots-list").replaceChildren(); if (!spotsUndo) $("spots-msg").textContent = spotsHint(); }
}
async function findSpots() {
  const m = $("spots-msg"), btn = $("spots-btn");
  btn.disabled = true; $("spots-list").replaceChildren(); m.textContent = "Searching…";
  const before = spotsFor = spotsState();
  const onProgress = (x) => { m.textContent = `Searching… ${Math.round(x * 100)} %`; };
  let found = [];
  try { found = await suggestSpots(cfgFromState(), { onProgress }); }
  finally { btn.disabled = false; }
  if (before !== spotsState()) { m.textContent = "The places changed during the search: press the button again."; return; }
  if (!found.length) {
    m.textContent = "Nothing works within 600 m of your spots. Keep them, or try “Best pairing” in step 1.";
    return;
  }
  m.textContent = "Pick one, then check each spot on the map in step 1: it may be off the paths.";
  $("spots-list").replaceChildren(...found.map((o, i) => el("div", { class: "row spots__opt" },
    el("button", { class: "btn btn--small", type: "button", onclick: () => useSpots(o) }, `Use option ${i + 1}`),
    el("span", {}, `${o.boxes.map((b) => (b.move_m ? `box ${b.id} moves ${b.move_m} m ${b.dir}` : `box ${b.id} stays`)).join(", ")}. Nearest fake crossing: ${fmtM(o.gap)}.`))));
}
function applySpots(boxes, assign, radiusKm) {
  for (const b of state.boxes) { const n = boxes.find((x) => x.id === b.id); b.lat = n.lat; b.lon = n.lon; }
  for (const d of state.days) d.box = assign[d.id];
  state.home_radius_km = radiusKm;
  $("home-radius").value = radiusKm ?? "";
  invalidate(); save(); renderPlaces(); drawPlacesMap(true);
}
function useSpots(o) {
  const old = spotsUndo || { boxes: state.boxes.map((b) => ({ id: b.id, lat: b.lat, lon: b.lon })), radius: state.home_radius_km,
    assign: Object.fromEntries(state.days.map((d) => [d.id, d.box])) };
  applySpots(o.boxes, o.assign, state.home_radius_km);
  spotsUndo = { ...old, after: spotsState() };
  $("spots-msg").textContent = "Done: boxes moved and places paired again. Check each spot on the map in step 1.";
  renderCircles();
}
function undoSpots() {
  applySpots(spotsUndo.boxes, spotsUndo.assign, spotsUndo.radius);
  spotsUndo = null;
  renderCircles();
}

function renderCircles() {
  const msg = $("plan-msg");
  layerC.clearLayers();
  $("radii").replaceChildren();
  const miss = missing();
  renderSpots(miss.length ? null : getPlan());
  if (miss.length) {
    msg.replaceChildren(el("div", { class: "msgs msgs--bad" }, el("h3", {}, "Missing spots"), el("p", {}, `Set these in step 1 first: ${miss.join(", ")}.`)));
    return;
  }
  const p = getPlan();
  if (p.fatal) {
    msg.replaceChildren(el("div", { class: "msgs msgs--bad" }, el("h3", {}, "Pairing problem"), el("ul", {}, p.errors.map((e) => el("li", {}, e)))));
    return;
  }
  const decoys = p.crossings.filter((c) => !c.box);
  const nearest = decoys.length ? Math.min(...decoys.map((c) => c.home_gap_m)) : null;
  const box = [];
  if (p.errors.length) box.push(el("div", { class: "msgs msgs--bad" }, el("h3", {}, "To fix"), el("ul", {}, p.errors.map((e) => el("li", {}, e)))));
  if (p.warnings.length) box.push(el("div", { class: "msgs" }, el("h3", {}, "Worth a look"), el("ul", {}, p.warnings.map((e) => el("li", {}, e)))));
  if (!p.errors.length) box.push(el("p", {}, `${p.warnings.length ? "Nothing to fix" : "All good"}. ${decoys.length} fake crossings; the nearest is ${fmtM(nearest)} from the home circle.`));
  msg.replaceChildren(...box);

  const head = el("tr", {}, el("th", {}, "Day"), el("th", {}, "Place"), el("th", {}, "Box"), el("th", {}, "Radius"));
  const rows = p.days.map((d, k) => el("tr", {}, el("td", {}, `J-${6 - k}`, el("br"), el("small", {}, dayDate(k))), el("td", {}, d.name),
    el("td", {}, d.box || "home"), el("td", { class: "num" }, fmtR(d.radius_km))));
  $("radii").replaceChildren(el("thead", {}, head), el("tbody", {}, rows));

  // map: every circle, crossings, boxes
  for (const d of p.days) {
    const home = !d.box;
    L.polyline(circlePoints(d.lat, d.lon, d.radius_m, exactSides(d.radius_m)), { smoothFactor: 0.2, color: home ? "#d7263d" : "#2a55c9", weight: home ? 3 : 1.5 })
      .bindTooltip(`${d.name} · ${fmtR(d.radius_km)}`).addTo(layerC);
    L.circleMarker([d.lat, d.lon], { radius: 4, color: home ? "#d7263d" : "#2a55c9", fillOpacity: 1 }).bindTooltip(d.name).addTo(layerC);
  }
  for (const c of p.crossings) {
    L.circleMarker([c.lat, c.lon], c.box ? { radius: 8, color: "#1f9d55", fillOpacity: 1 } : { radius: 5, color: "#777", fillOpacity: 0 })
      .bindTooltip(c.box ? `Box ${c.box}` : `fake: ${fmtM(c.home_gap_m)} from the home circle`).addTo(layerC);
  }
  mapC.fitBounds(L.latLngBounds(p.boxes.map((b) => [b.lat, b.lon]).concat([[p.home.lat, p.home.lon]])).pad(0.6));
}

// ---------------------------------------------------------------- 3. puzzles

// rules the owner can add for a day (rows and columns first, as on the photo cards)
const RULE_TYPES = { sides_meet: "a coloured side is glued to another", sides_apart: "coloured sides are never glued",
                     side_border: "a coloured side is on the edge of the grid", side_not_border: "no coloured side on the edge of the grid",
                     side_visible: "a coloured side faces a visible square", side_not_visible: "no coloured side faces a visible square",
                     adjacent: "an icon touches another icon", not_adjacent: "an icon never touches another",
                     col_has: "an icon or coloured side in a column", row_has: "an icon or coloured side in a row",
                     col_not: "no such icon or side in a column", row_not: "no such icon or side in a row",
                     cell_is: "an icon or coloured side on a square",
                     row_pieces: "number of pieces in a row", col_pieces: "number of pieces in a column",
                     pieces_touch: "a piece touches another", pieces_apart: "a piece does not touch another" };
const ROWCOL = ["sides_meet", "sides_apart", "side_border", "side_not_border", "side_visible", "side_not_visible", "adjacent", "not_adjacent", "col_has", "row_has", "col_not", "row_not", "row_pieces", "col_pieces"];
// one new piece every day: 3 on the first day, then one more each day
const SCHEDULE_ONE_A_DAY = { j6: 3, j5: 4, j4: 5, j3: 6, j2: 7, j1: 8, j0: 9 };
const libPiece = (n) => parsePiece(n, PIECE_LIB[n].shape, PIECE_LIB[n].label, PIECE_LIB[n].edges);
const symbolsOf = (names) => [...new Set(names.flatMap((n) => libPiece(n).shape.symbols.map((s) => s[2])))];
const labelsMap = () => Object.fromEntries(Object.entries(PIECE_LIB).map(([k, v]) => [k, v.label]));

/** Pieces only ever get added: whatever day k has, every later day has too. */
function setPiece(k, name, on) {
  ALL_IDS.forEach((id, j) => {
    const set = new Set(state.pieces[id]);
    if (on && j >= k) set.add(name);
    if (!on && j <= k) set.delete(name);
    state.pieces[id] = Object.keys(PIECE_LIB).filter((n) => set.has(n));
  });
  save(); renderPuzzles(k);
}

/** How hard the week is: which rules are chosen, and how many more easy rules come with them. */
const EASE = { very: "Easiest: two rules a day, almost all “this icon is in this row or column”", easy: "Easier: mostly icons in rows and columns, sometimes glued sides",
               hard: "Hard: one rule a day, often glued sides" };
function easeFor(k) {
  const lv = state.level[ALL_IDS[k]] || "normal";
  if (state.ease === "hard") return { easy: lv === "easier", extra: 0 };
  const tricky = lv === "harder" || (lv === "normal" && (state.ease === "very" ? k === 3 : k === 3 || k === 5));    // the days with a glued-sides kind of rule
  const extra = state.ease === "very" ? Number(k > 0) : Number(k >= 2 && k % 2 === 0);
  return { easy: !tricky, extra: extra + Number(lv === "easier") };
}

/** Everything the puzzles depend on: when it changes, the puzzles are out of date. */
const configKey = (p) => JSON.stringify(["icons3", state.ease, state.cell_mm, planKey(p), ALL_IDS.map((id) => state.pieces[id]), state.rules, !!state.rows_cols_only, state.grid_cols,
                                          ALL_IDS.map((id) => [state.blocked[id] || 0, state.level[id] || "normal"])]);

function pieceSvg(name) {
  const pc = libPiece(name), S = 12, ns = "http://www.w3.org/2000/svg";
  const h = Math.max(...pc.shape.cells.map((c) => c[0])) + 1, w = Math.max(...pc.shape.cells.map((c) => c[1])) + 1;
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `-1 -1 ${w * S + 2} ${h * S + 2}`);
  svg.setAttribute("width", w * S + 2); svg.setAttribute("height", h * S + 2);
  svg.setAttribute("aria-hidden", "true");
  for (const [r, c] of pc.shape.cells) {
    const q = document.createElementNS(ns, "rect");
    Object.entries({ x: c * S, y: r * S, width: S, height: S, fill: "currentColor", "fill-opacity": 0.25, stroke: "currentColor" }).forEach(([k, v]) => q.setAttribute(k, v));
    svg.append(q);
  }
  for (const [r, c, s] of pc.shape.symbols) if (SYMBOL_GLYPHS[s]) {
    const t = document.createElementNS(ns, "text");
    Object.entries({ x: c * S + S / 2, y: r * S + S * 0.82, "text-anchor": "middle", "font-size": 11, fill: "currentColor" }).forEach(([k, v]) => t.setAttribute(k, v));
    t.textContent = SYMBOL_GLYPHS[s]; svg.append(t);
  }
  for (const [r, c, d, color] of pc.shape.edges) {
    const t = document.createElementNS(ns, "line"), [x1, y1, x2, y2] = sideLine(c * S, r * S, S, d, 1.5);
    Object.entries({ x1, y1, x2, y2, stroke: COLORS[color], "stroke-width": 4 }).forEach(([k, v]) => t.setAttribute(k, v));
    svg.append(t);
  }
  return svg;
}

/** The "Add a rule" form for day k. */
function ruleForm(k, done) {
  const id = ALL_IDS[k], syms = symbolsOf(state.pieces[id]);
  const uid = `rule-${id}`;
  const type = el("select", { id: `${uid}-t` }, Object.entries(RULE_TYPES).map(([t, txt]) => el("option", { value: t }, txt)));
  const sym = el("select", { id: `${uid}-s` }), sym2 = el("select", { id: `${uid}-s2` });
  /** Coloured sides only, icons only, or both, depending on the rule. */
  const marksFor = (t) => {
    const ok = syms.filter((s) => (t.startsWith("side") ? COLORS[s] : /adjacent/.test(t) ? SYMBOL_GLYPHS[s] : true));
    for (const q of [sym, sym2]) { const was = q.value; q.replaceChildren(...ok.map((s) => el("option", { value: s }, SYMBOL_GLYPHS[s] ? `${SYMBOL_GLYPHS[s]} ${s}` : `${s} side`))); if (ok.includes(was)) q.value = was; }
    if (/adjacent/.test(t) && sym.value === sym2.value && ok.length > 1) sym2.selectedIndex = 1;
  };
  const where = el("input", { id: `${uid}-w`, autocomplete: "off", autocapitalize: "characters", placeholder: "B" });
  const count = el("input", { id: `${uid}-n`, inputmode: "numeric", autocomplete: "off", placeholder: "3" });
  const pieceSel = (sfx) => el("select", { id: `${uid}-${sfx}` }, state.pieces[id].map((n) => el("option", { value: n }, `${PIECE_LIB[n].label} (${n})`)));
  const pa = pieceSel("pa"), pb = pieceSel("pb");
  if (pb.options.length > 1) pb.selectedIndex = 1;
  const msg = el("p", { class: "err", role: "status" });
  const fSym = el("div", {}, el("label", { class: "lbl", for: `${uid}-s` }, "Icon or side"), sym);
  const fSym2 = el("div", {}, el("label", { class: "lbl", for: `${uid}-s2` }, "The other one"), sym2);
  const fWhere = el("div", {}, el("label", { class: "lbl", for: `${uid}-w` }, "Column, row or square"), where);
  const fCount = el("div", {}, el("label", { class: "lbl", for: `${uid}-n` }, "How many pieces"), count);
  const fPa = el("div", {}, el("label", { class: "lbl", for: `${uid}-pa` }, "Piece"), pa);
  const fPb = el("div", {}, el("label", { class: "lbl", for: `${uid}-pb` }, "Other piece"), pb);
  const hintFor = () => {
    const t = type.value, pieces = t.startsWith("pieces_"), counts = t.endsWith("_pieces");
    marksFor(t);
    where.placeholder = { col_has: "B", col_not: "B", row_has: "3", row_not: "3", cell_is: "C2", row_pieces: "3", col_pieces: "B" }[t] || "";
    fSym.hidden = pieces || counts; fSym2.hidden = !(t.startsWith("sides_") || /adjacent/.test(t)); fWhere.hidden = pieces || t.startsWith("side") || /adjacent/.test(t); fCount.hidden = !counts; fPa.hidden = fPb.hidden = !pieces;
  };
  type.onchange = hintFor;
  const add = () => {
    const t = type.value, v = where.value.trim().toUpperCase(), n = Number(count.value);
    let rule = null;
    if (t === "row_pieces" || t === "col_pieces") {
      if (!(n >= 1 && n <= 12)) { msg.textContent = "Write how many pieces, 1 to 12."; count.focus(); return; }
      if (t === "col_pieces" && /^[A-I]$/.test(v)) rule = { type: t, col: v, n };
      if (t === "row_pieces" && /^(1[0-2]|[1-9])$/.test(v)) rule = { type: t, row: Number(v), n };
    } else if (t.startsWith("pieces_")) {
      if (pa.value === pb.value) { msg.textContent = "Pick two different pieces."; return; }
      rule = { type: t, piece: pa.value, piece2: pb.value };
    } else if (t.startsWith("sides_") || /adjacent/.test(t)) {
      if (/adjacent/.test(t) && sym.value === sym2.value) { msg.textContent = "Pick two different icons."; return; }
      rule = { type: t, symbol: sym.value, symbol2: sym2.value };
    } else if (t.startsWith("side_")) {
      rule = { type: t, symbol: sym.value };
    } else {
      if (t.startsWith("col") && /^[A-I]$/.test(v)) rule = { type: t, symbol: sym.value, col: v };
      if (t.startsWith("row") && /^(1[0-2]|[1-9])$/.test(v)) rule = { type: t, symbol: sym.value, row: Number(v) };
      if (t === "cell_is" && /^[A-I](1[0-2]|[1-9])$/.test(v)) rule = { type: t, symbol: sym.value, cell: v };
    }
    if (!rule) {
      msg.textContent = t.startsWith("col") ? "Write a column letter, A to I." : t.startsWith("row") ? "Write a row number, 1 to 12." : "Write a square like C2.";
      where.setAttribute("aria-invalid", "true"); where.focus(); return;
    }
    (state.rules[id] ||= []).push(rule);
    save(); done();
  };
  where.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
  hintFor();
  return el("div", { class: "ruleform" },
    el("label", { class: "lbl", for: `${uid}-t` }, "Rule"), type,
    el("div", { class: "two" }, fSym, fSym2, fWhere, fCount, fPa, fPb),
    msg,
    el("div", { class: "row" }, el("button", { class: "btn btn--small", type: "button", onclick: add }, "Add this rule"),
      el("button", { class: "btn btn--small btn--ghost", type: "button", onclick: () => done() }, "Cancel")));
}

/** One day: its pieces, the owner's rules, then the generated puzzle. */
function dayBlock(k, d, stale) {
  const id = ALL_IDS[k], names = state.pieces[id], before = k ? state.pieces[ALL_IDS[k - 1]] : [];
  const chips = Object.keys(PIECE_LIB).map((n) => {
    const on = names.includes(n), locked = before.includes(n);
    return el("label", { class: "pchip", title: locked ? "Already given on an earlier day" : "" },
      el("input", { type: "checkbox", checked: on, disabled: locked, onchange: (e) => setPiece(k, n, e.target.checked) }),
      pieceSvg(n), PIECE_LIB[n].label, on && !locked && k ? el("span", { class: "new" }, "new") : null);
  });
  const rules = (state.rules[id] || []).map((r, i) => el("li", {}, el("span", { class: "stamp stamp--small" }, textFr(r, labelsMap())),
    el("button", { class: "btn btn--small btn--ghost", type: "button", "aria-label": `Remove rule ${textFr(r, labelsMap())}`,
                   onclick: () => { state.rules[id].splice(i, 1); save(); renderPuzzles(k); } }, "Remove")));
  const formSlot = el("div");
  const addRule = el("button", { class: "btn btn--small btn--ghost", type: "button", onclick: () => {
    formSlot.replaceChildren(ruleForm(k, () => renderPuzzles(k)));
    formSlot.querySelector("select").focus();
  } }, "Add a rule");
  const addPiece = el("button", { class: "btn btn--small btn--ghost", type: "button", onclick: () => {
    const next = Object.keys(PIECE_LIB).find((n) => !names.includes(n));
    if (next) setPiece(k, next, true);
  }, disabled: names.length >= Object.keys(PIECE_LIB).length }, "Add a piece");
  return el("section", { class: "dayblock", id: `day-${id}` },
    el("h2", {}, `Day ${k + 1} `, el("small", {}, `J-${6 - k} · ${dayDate(k)}`)),
    el("p", { class: "lbl" }, `Pieces (${names.length})`), el("div", { class: "pchips" }, chips),
    el("p", { class: "lbl" }, "Your rules for this day"),
    rules.length ? el("ul", { class: "myrules" }, rules) : el("p", { class: "hint" }, "None: the generator picks the rule."),
    el("div", { class: "row" }, addPiece, addRule), formSlot,
    el("div", { class: "two" },
      el("div", {}, el("label", { class: "lbl", for: `lvl-${id}` }, "Difficulty"),
        el("select", { id: `lvl-${id}`, onchange: (e) => { state.level[id] = e.target.value; save(); renderPuzzles(k); } },
          [["easier", "Easier"], ["normal", "Normal"], ["harder", "Harder"]].map(([v, t]) => el("option", { value: v, selected: (state.level[id] || "normal") === v }, t)))),
      el("div", {}, el("label", { class: "lbl", for: `blk-${id}` }, "Blocked squares (always visible)"),
        el("select", { id: `blk-${id}`, onchange: (e) => { state.blocked[id] = Number(e.target.value); save(); renderPuzzles(k); } },
          [0, 1, 2, 3, 4].map((n) => el("option", { value: n, selected: (state.blocked[id] || 0) === n }, String(n)))))),
    d ? card(d, k, stale) : null);
}

const A5 = [148, 210], CLIP = 30;                         // the board, and what its metal clip covers at the top (mm)
const maxRows = () => Math.floor((A5[1] - CLIP - 10) / state.cell_mm);
function renderPuzzles(focusK) {
  $("rows-cols").checked = !!state.rows_cols_only;
  $("ease").replaceChildren(...Object.entries(EASE).map(([v, t]) => el("option", { value: v, selected: v === state.ease }, t)));
  $("grid-cols").replaceChildren(...[5, 6, 7, 8].map((n) => el("option", { value: n, selected: n === state.grid_cols }, `${n} squares`)));
  $("cell-mm").replaceChildren(...[14, 15, 16, 17, 18, 20].map((n) => el("option", { value: n, selected: n === state.cell_mm }, `${n} mm`)));
  const left = A5[0] - state.grid_cols * state.cell_mm - 10;    // 5 mm on the right, 5 mm between the rules and the grid
  $("grid-cols-mm").textContent = `Grid ${state.grid_cols * state.cell_mm} mm wide, at most ${maxRows()} rows (${maxRows() * state.cell_mm} mm). ` +
    (left >= 30 ? `Room for the rules on the left of the A5 board: ${left} mm.` : `Only ${Math.max(0, left)} mm left for the rules: choose fewer or smaller squares.`);
  $("grid-cols-mm").classList.toggle("err", left < 30);
  // what the owner needs to design the holder: the fixed width and the tallest grid
  const gd = state.grids?.days || [];
  if (gd.length) {
    const tall = gd.reduce((a, d) => (d.rows > a.rows ? d : a));
    const code = (d) => `J-${d.n ?? 6 - ALL_IDS.indexOf(d.id)}`;
    $("grid-holder").textContent = `Holder: every grid is ${gd[0].cols} squares wide (${gd[0].cols * state.cell_mm} mm). ` +
      `Tallest grid: ${tall.rows} rows (${tall.rows * state.cell_mm} mm), on ${code(tall)}. Rows by day: ${gd.map((d) => `${code(d)} ${d.rows}`).join(", ")}. Squares are ${state.cell_mm} mm.`;
  } else $("grid-holder").textContent = "";
  renderDifficulty();
  const p = getPlan();
  const stale = !!(state.grids && p && !p.fatal && state.grids.key !== configKey(p));
  const byId = Object.fromEntries((state.grids?.days || []).map((d) => [d.id, d]));
  const warn = stale ? el("div", { class: "msgs msgs--bad" }, el("h3", {}, "Out of date"),
    el("p", {}, "A radius, a piece or a rule changed since these puzzles were made. Press “Generate puzzles” again.")) : null;
  const empty = state.grids ? null : el("p", { class: "hint" }, "No puzzles yet: set the pieces and rules you want, then press “Generate puzzles”.");
  $("cards").replaceChildren(...[warn, empty, ...ALL_IDS.map((id, k) => dayBlock(k, byId[id], stale))].filter(Boolean));
  if (focusK != null) document.getElementById(`day-${ALL_IDS[focusK]}`)?.scrollIntoView({ block: "start" });
}

function generate(reroll) {
  const p = getPlan();
  const log = $("gen-log");
  if (!p || p.fatal || p.errors.length) { log.textContent = "Fix the circles first (step 2): every spot set and no problem listed."; return; }
  if (reroll) state.seed = Math.floor(Math.random() * 1e9);
  const days = p.days.map((d, k) => ({ id: d.id, n: 6 - k, radius_km: d.radius_km, pieces: state.pieces[d.id], rules: state.rules[d.id] || [],
                                       blocked: state.blocked[d.id] || 0, level: state.level[d.id] || "normal", ...easeFor(k) }));
  log.textContent = "Generating 7 grids (10 to 60 seconds)…\n";
  $("gen-btn").disabled = $("reroll-btn").disabled = true;
  const w = new Worker(new URL("./puzzle/worker.js", import.meta.url), { type: "module" });
  const key = configKey(p);
  w.onmessage = (e) => {
    if (e.data.log) { log.textContent += e.data.log + "\n"; log.scrollTop = log.scrollHeight; return; }
    w.terminate();
    $("gen-btn").disabled = $("reroll-btn").disabled = false;
    if (e.data.error) { log.textContent += `\nCould not make the puzzles: ${e.data.error}\nRemove or change a rule, or press “Other puzzles”.`; return; }
    state.grids = { seed: state.seed, planKey: planKey(p), key, digits: p.digits, days: e.data.done };
    state.play_times = {};
    save();
    renderPuzzles();
  };
  w.onerror = () => { log.textContent += "\nThe generator crashed. Reload the page and try again."; $("gen-btn").disabled = $("reroll-btn").disabled = false; };
  w.postMessage({ lib: PIECE_LIB, days, digits: p.digits, seed: state.seed, allowed: state.rows_cols_only ? ROWCOL : null, cols: state.grid_cols, rows: maxRows() });
}

const parseName = (n) => [Number(n.slice(1)) - 1, n.charCodeAt(0) - 65];

/** SVG of one grid: what she sees (characters) or the solution (pieces + visible squares). */
function gridSvg(d, solved) {
  const S = 40, rows = d.rows, cols = d.cols, ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `-2 -2 ${cols * S + 4} ${rows * S + 4}`);
  svg.setAttribute("role", "img");
  svg.style.maxWidth = `${cols * 46}px`;
  const add = (tag, a, text) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); if (text != null) e.textContent = text; svg.append(e); return e; };
  const ink = getComputedStyle(document.documentElement).getPropertyValue("--ink").trim();
  const signal = getComputedStyle(document.documentElement).getPropertyValue("--signal").trim();
  const owner = {};
  if (solved) d.solution.pieces.forEach((p, i) => p.cells.forEach((c) => { owner[c] = { i, sym: p.symbols[c] }; }));
  const vis = new Set(d.solution.holes);
  const blockedSet = new Set(d.blocked || []);
  for (const [name, ch] of Object.entries(d.chars)) {
    const [r, c] = parseName(name), x = c * S, y = r * S, o = owner[name];
    if (blockedSet.has(name)) {
      add("rect", { x, y, width: S, height: S, fill: ink });
      add("path", { d: `M${x + 11} ${y + 11}L${x + 29} ${y + 29}M${x + 29} ${y + 11}L${x + 11} ${y + 29}`, stroke: getComputedStyle(document.documentElement).getPropertyValue("--paper").trim(), "stroke-width": 3 });
      continue;
    }
    add("rect", { x, y, width: S, height: S, fill: solved && o ? TINTS[o.i % TINTS.length] : "none", stroke: ink, "stroke-width": 1.5 });
    if (solved && o) {
      if (o.sym) add("text", { x: x + S / 2, y: y + S * 0.7, "text-anchor": "middle", "font-size": 26, fill: ink }, SYMBOL_GLYPHS[o.sym]);
      // the coloured sides are drawn last, over the outlines
    } else {
      const v = solved && vis.has(name);
      svg.append(glyph((tag, a, text) => { const e = document.createElementNS(ns, tag); for (const [k2, v2] of Object.entries(a)) e.setAttribute(k2, v2); if (text != null) e.textContent = text; return e; },
        ch, x, y, S, v ? signal : ink, v ? 32 : 28));
    }
  }
  if (solved) {   // thick outlines around each piece
    const cell = new Set(Object.keys(d.chars).filter((n) => !blockedSet.has(n)));
    for (const name of cell) {
      const [r, c] = parseName(name), me = owner[name]?.i ?? -1;
      const nb = (rr, cc) => { const n = `${String.fromCharCode(65 + cc)}${rr + 1}`; return cell.has(n) ? (owner[n]?.i ?? -1) : -2; };
      const x = c * S, y = r * S, w = { stroke: ink, "stroke-width": 4, "stroke-linecap": "square" };
      if (nb(r - 1, c) !== me) add("line", { x1: x, y1: y, x2: x + S, y2: y, ...w });
      if (nb(r + 1, c) !== me) add("line", { x1: x, y1: y + S, x2: x + S, y2: y + S, ...w });
      if (nb(r, c - 1) !== me) add("line", { x1: x, y1: y, x2: x, y2: y + S, ...w });
      if (nb(r, c + 1) !== me) add("line", { x1: x + S, y1: y, x2: x + S, y2: y + S, ...w });
    }
  }
  if (solved) for (const p of d.solution.pieces) for (const [name, dir, color] of p.edges || []) {
    const [r, c] = parseName(name), [x1, y1, x2, y2] = sideLine(c * S, r * S, S, dir, 5);
    add("line", { x1, y1, x2, y2, stroke: COLORS[color], "stroke-width": 7 });
  }
  svg.setAttribute("aria-label", solved ? `Solution: visible squares read ${messageText(d.message)}` : `Grid of ${rows} rows and ${cols} columns`);
  return svg;
}

function card(d, k, stale) {
  const msg = messageText(d.message);
  const time = state.play_times?.[d.id];
  const solved = el("figure", { hidden: true }, el("figcaption", {}, `Solution: the ${d.message.length} red squares stay visible`), gridSvg(d, true));
  const showBtn = el("button", { class: "btn btn--small btn--ghost", type: "button", "aria-expanded": "false", onclick: () => {
    solved.hidden = !solved.hidden;
    showBtn.textContent = solved.hidden ? "Show solution" : "Hide solution";
    showBtn.setAttribute("aria-expanded", String(!solved.hidden));
  } }, "Show solution");
  const play = el("button", { class: "btn btn--small", type: "button", onclick: () => openPlay(d, k, PIECE_LIB, (secs) => {
    if (!state.play_times[d.id] || secs < state.play_times[d.id]) { state.play_times[d.id] = secs; save(); }
    timeOut.textContent = `Your best time: ${fmtSecs(state.play_times[d.id])}`;
    renderDifficulty();
  }) }, "Play this puzzle");
  const timeOut = el("span", { class: "card__time", role: "status" }, time ? `Your best time: ${fmtSecs(time)}` : "");
  return el("article", { class: `card${stale ? " is-stale" : ""}` },
    el("div", { class: "card__head" }, el("h3", {}, "Puzzle"),
      el("span", { class: "card__meta" }, `${d.rows}×${d.cols}${d.blocked?.length ? ` · ${d.blocked.length} blocked` : ""} · difficulty ${d.difficulty}`)),
    el("div", { class: "card__grids" },
      el("figure", {}, el("figcaption", {}, "What she gets"), gridSvg(d, false)), solved),
    el("div", { class: "row card__actions" }, play, showBtn, timeOut),
    el("div", { class: "card__rule" }, el("span", {}, "Rule for the photo card: "), el("br"), el("span", { class: "stamp" }, d.rule_fr),
      el("details", {}, el("summary", {}, `All rules in force (${d.rules_fr.length})`), el("ul", {}, d.rules_fr.map((r) => el("li", {}, r)))),
      el("details", {}, el("summary", {}, "Answer (the visible squares)"), el("p", { class: "card__msg" }, msg)),
      d.alternatives_fr?.length ? el("details", {}, el("summary", {}, "Other rules that would also work"), el("ul", {}, d.alternatives_fr.slice(0, 6).map((r) => el("li", {}, r)))) : null));
}
/** Difficulty by day: the generator's score and the owner's own times, with every dip flagged. */
function renderDifficulty() {
  const gd = state.grids?.days || [];
  if (!gd.length) { $("difficulty").replaceChildren(); return; }
  const times = state.play_times || {};
  const code = (d) => `J-${d.n ?? 6 - ALL_IDS.indexOf(d.id)}`;
  const dips = [];
  const rows = gd.map((d, k) => {
    const prev = gd[k - 1], t = times[d.id], pt = prev && times[prev.id];
    const scoreDip = prev && d.difficulty <= prev.difficulty;
    const timeDip = prev && t && pt && t < pt;
    const samePieces = prev && (d.pieces?.length ?? 0) <= (prev.pieces?.length ?? 0);
    if (scoreDip) dips.push(`${code(d)} scores easier than ${code(prev)}${samePieces ? ` (it has no new piece: give it one more)` : ""}`);
    if (timeDip) dips.push(`you solved ${code(d)} faster than ${code(prev)}`);
    return el("tr", {},
      el("td", {}, code(d)), el("td", { class: "num" }, String(d.pieces?.length ?? d.solution.pieces.length)),
      el("td", { class: "num" }, String(d.rows)),
      el("td", { class: `num${scoreDip ? " is-dip" : ""}` }, `${d.difficulty}${scoreDip ? " ▼" : ""}`),
      el("td", { class: `num${timeDip ? " is-dip" : ""}` }, t ? `${fmtSecs(t)}${timeDip ? " ▼" : ""}` : "not played"));
  });
  $("difficulty").replaceChildren(
    el("h3", {}, "Difficulty by day"),
    el("table", { class: "radii diff" },
      el("tr", {}, ["Day", "Pieces", "Rows", "Score", "Your time"].map((h) => el("th", {}, h))), rows),
    el("p", { class: dips.length ? "msgs msgs--bad" : "hint", role: "status" }, dips.length
      ? `Not rising everywhere: ${dips.join("; ")}. Give that day one more piece or set its difficulty to “Harder”, or press “Other puzzles”, then play it again. (Each day's rules pile up, and more rules make a grid easier, so a new piece is what keeps it rising.)`
      : "Rising every day. The score counts how much searching a computer needs; your own time with “Play this puzzle” is the real test."));
}

const fmtSecs = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

// ---------------------------------------------------------------- 4. publish

function readyCheck() {
  const p = getPlan();
  if (!p) return [null, `Set every spot in step 1 first (missing: ${missing().join(", ")}).`];
  if (p.fatal || p.errors.length) return [null, "Fix the problems listed in step 2 first."];
  if (!state.grids || state.grids.key !== configKey(p)) return [null, "Generate the puzzles (step 3) again first: the printed grids must match the radii, pieces and rules."];
  return [p, null];
}
const extra = () => ({ words: Object.fromEntries([...state.days, state.home].map((d) => [d.id, d.words])),
                       start_date: state.start_date, unlock_hour: state.unlock_hour ?? 12, final_message: state.final_message || "Bravo !" });

function renderPublish() {
  $("default-check").checked = !!state.keep_default;
  $("gh-repo").value = state.github.repo || "";
  $("gh-token").value = state.github.token || "";
  $("publish-btn").disabled = !state.keep_default;
  $("gh-box").hidden = !state.keep_default;
  if (state.published) $("publish-msg").textContent = `Last published: ${new Date(state.published.at).toLocaleString("en-GB")}.`;
}

async function preview(phone = false) {
  const [p, err] = readyCheck();
  const m = $("preview-msg");
  if (err) { m.textContent = err; return; }
  m.textContent = "Building…";
  const game = await buildGame(p, extra(), { dateLock: false, test: true });
  try {
    localStorage.setItem(PREVIEW_KEY, JSON.stringify(game));
    localStorage.removeItem(phone ? "radar.preview.phone.v1" : "radar.preview.v1");    // start the preview from scratch
  } catch { m.textContent = "Could not store the preview (private browsing?)."; return; }
  m.textContent = "Ready: the game opened in a new tab.";
  window.open(phone ? "./?test=preview&device=phone" : "./?test=preview&device=tablet", "_blank");
}

async function realGame() {
  const [p, err] = readyCheck();
  if (err) throw new Error(err);
  return buildGame(p, extra(), { dateLock: true, test: false });
}

async function publish() {
  const m = $("publish-msg"), btn = $("publish-btn");
  const repo = $("gh-repo").value.trim(), token = $("gh-token").value.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { m.textContent = "Write the repository as owner/name."; return; }
  if (!token) { m.textContent = "Paste your GitHub key first."; return; }
  btn.disabled = true; m.textContent = "Encrypting the game…";
  try {
    const game = await realGame();
    const path = "site/data/game.enc.json";
    const api = `https://api.github.com/repos/${repo}/contents/${path}`;
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" };
    m.textContent = "Sending to GitHub…";
    const cur = await fetch(`${api}?ref=main`, { headers, cache: "no-store" });
    if (cur.status === 401 || cur.status === 403) throw new Error("GitHub refused the key: check it is valid and can write to this repository.");
    const sha = cur.ok ? (await cur.json()).sha : undefined;
    const body = { message: "Update game", branch: "main", content: toB64(enc.encode(JSON.stringify(game, null, 1))), ...(sha ? { sha } : {}) };
    const put = await fetch(api, { method: "PUT", headers, body: JSON.stringify(body) });
    if (!put.ok) throw new Error(`GitHub answered ${put.status}: ${(await put.json().catch(() => ({}))).message || "unknown error"}.`);
    state.published = { at: Date.now(), planKey: state.grids.planKey };
    save();
    m.textContent = "Published. The website shows your game in about 2 minutes (it rebuilds itself).";
  } catch (e) {
    m.textContent = e.message || "Publishing failed.";
  } finally { btn.disabled = !state.keep_default; }
}

function download(name, obj) {
  const a = el("a", { href: URL.createObjectURL(new Blob([JSON.stringify(obj, null, 1)], { type: "application/json" })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function printPack() {
  const [p, err] = readyCheck();
  if (err) { $("backup-msg").textContent = err; return; }
  const used = new Set(state.pieces.j0);
  const pieces = Object.fromEntries(Object.entries(PIECE_LIB).filter(([k]) => used.has(k)).map(([k, v]) => {
    const pc = parsePiece(k, v.shape, v.label, v.edges);
    return [k, { label: v.label, cells: pc.shape.cells, symbols: pc.shape.symbols.filter((x) => SYMBOL_GLYPHS[x[2]]).map(([r, c, s]) => [[r, c], s]), edges: pc.shape.edges.map(([r, c, d, s]) => [[r, c], d, s]) }];
  }));
  const plan = { ...p, days: p.days.map((d, k) => ({ ...d, photo: `photos/${d.id}.jpg` })),
                 settings: { ...p.settings, start_date: state.start_date, final_message: state.final_message } };
  download("radar-print-pack.json", { plan, grids: { seed: state.grids.seed, cell_mm: state.cell_mm, days: state.grids.days, pieces } });
  $("backup-msg").textContent = "Print pack downloaded. Keep it private: it contains the answers.";
}

// ---------------------------------------------------------------- 4. pieces to print
// Always made from the pieces chosen in step 3, so the list follows every change.

let P3 = null, V3 = null, prints = [], shownKey = "";
const DAY_CODE = (id) => `J-${id.slice(1)}`;
/** One piece as the 3D generator wants it. */
function solidPiece(name) {
  const s = libPiece(name).shape;
  return { name, cells: s.cells, icons: s.symbols.filter((x) => SYMBOL_GLYPHS[x[2]]), sides: s.edges };
}
/** The pieces that are new each day: what goes in that day's envelope. */
const newPieces = () => ALL_IDS.map((id, k) => ({ id, names: state.pieces[id].filter((n) => !k || !state.pieces[ALL_IDS[k - 1]].includes(n)) }));

/** Every file to print: {name, what, qty, pieces, sig, tris()}. */
function printFiles() {
  const S = state.cell_mm, used = state.pieces.j0.map(solidPiece), out = [];
  const spare = (list) => [...new Set(list)].sort().flatMap((x) => [...list.filter((y) => y === x), x]);   // plus one spare of each kind
  out.push({ name: "0_fit-test.stl", what: "Print this first: a small test of the slots, with one icon and one side", sig: `fit ${S}`, tris: () => P3.plate(P3.fitTest(S)) });
  for (const { id, names } of newPieces()) if (names.length) {
    out.push({ name: `${DAY_CODE(id)}_envelope.stl`, what: `Envelope ${DAY_CODE(id)}: ${names.map((n) => `${PIECE_LIB[n].label} (${n})`).join(", ")}`, pieces: names,
      sig: JSON.stringify(names.map((n) => P3.signature(solidPiece(n), S))), tris: () => P3.plate(names.map((n) => P3.pieceSolids(solidPiece(n), S).body)) });
  }
  const icons = spare(used.flatMap((p) => p.icons.map((x) => x[2])));
  if (icons.length) out.push({ name: "icons.stl", what: `Icons to glue in: ${icons.map((k) => SYMBOL_GLYPHS[k]).join(" ")} (one spare of each)`, sig: `icons ${icons} ${S}`,
    tris: () => P3.plate(icons.map((k) => P3.iconSolid(k, S)), 90) });
  const colors = spare(used.flatMap((p) => p.sides.map((x) => x[3])));
  for (const c of new Set(colors)) {
    const n = colors.filter((x) => x === c).length;
    out.push({ name: `sides-${c}.stl`, what: `${n} ${c} sides to glue in (one is a spare)`, sig: `sides ${n} ${S}`, tris: () => P3.plate(Array(n).fill(P3.sideSolid(S)), 90) });
  }
  return out;
}

/** What is already downloaded, and what changed since. */
function printState(f) {
  if (state.printed.files[f.name] === f.sig) return ["ok", "Downloaded"];
  if (f.pieces?.every((n) => state.printed.pieces[n] === P3.signature(solidPiece(n), state.cell_mm))) return ["ok", "Same pieces as before: nothing to print again"];
  return ["new", state.printed.files[f.name] ? "Changed: print again" : "To print"];
}
function markPrinted(files) {
  for (const f of files) {
    state.printed.files[f.name] = f.sig;
    for (const n of f.pieces || []) state.printed.pieces[n] = P3.signature(solidPiece(n), state.cell_mm);
  }
  save(); listPrints();
}
function saveBlob(name, blob) {
  const a = el("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function listPrints() {
  prints = printFiles();
  $("print-list").replaceChildren(...prints.map((f) => {
    const [cls, text] = printState(f);
    return el("li", { class: `print print--${cls}` }, el("div", {}, el("b", {}, f.name), el("span", {}, f.what)), el("span", { class: "print__state" }, text),
      el("button", { class: "btn btn--small", type: "button", "aria-label": `Download ${f.name}`,
        onclick: () => { saveBlob(f.name, new Blob([P3.stl(f.tris())], { type: "model/stl" })); markPrinted([f]); } }, "STL"));
  }));
  const gone = Object.keys(state.printed.pieces).filter((n) => !state.pieces.j0.includes(n) && PIECE_LIB[n]);
  $("print-gone").textContent = gone.length ? `Already downloaded but no longer in the game: ${gone.map((n) => `${PIECE_LIB[n].label} (${n})`).join(", ")}.` : "";
}
function drawPieces(keepCamera) {
  const day = $("view-day").value, names = day === "all" ? state.pieces.j0 : newPieces().find((d) => d.id === day).names;
  try {
    V3.showPieces($("view3d"), names.map((n) => P3.pieceSolids(solidPiece(n), state.cell_mm)), { apart: $("view-apart").checked, keepCamera });
  } catch (e) {
    $("view3d").replaceChildren(el("p", { class: "hint" }, "This browser cannot show 3D. The STL files below still work."));
    console.warn(e);
  }
}
async function renderPieces() {
  const msg = $("pieces-msg");
  if (!P3) {
    msg.textContent = "Loading the 3D tools…";
    try { [P3, V3] = await Promise.all([import("./pieces3d.js"), import("./pieces-view.js")]); await P3.load3d(); }
    catch (e) { P3 = null; msg.textContent = "The 3D tools could not load. Check the connection, then open this step again."; console.warn(e); return; }
  }
  msg.textContent = `${state.pieces.j0.length} pieces, squares of ${state.cell_mm} mm. This list follows the pieces chosen in step 3.`;
  const days = newPieces().filter((d) => d.names.length), was = $("view-day").value;
  $("view-day").replaceChildren(el("option", { value: "all" }, "All pieces"), ...days.map((d) => el("option", { value: d.id }, `Envelope ${DAY_CODE(d.id)}`)));
  if (days.some((d) => d.id === was)) $("view-day").value = was;
  listPrints();
  const key = JSON.stringify([state.pieces.j0, state.cell_mm]);
  drawPieces(key === shownKey); shownKey = key;
}
function wirePieces() {
  $("view-day").onchange = () => drawPieces(false);
  $("view-apart").onchange = () => drawPieces(true);
  $("print-all").onclick = () => {
    saveBlob("radar-pieces-stl.zip", P3.zip(prints.map((f) => ({ name: f.name, data: P3.stl(f.tris()) })))); markPrinted(prints);
  };
}

// ---------------------------------------------------------------- start

function start() {
  renderPlaces();
  mapP = L.map("map-places").setView([50.5, 5.6], 9);
  mapC = L.map("map-circles").setView([50.5, 5.6], 7);
  for (const m of [mapP, mapC]) m.attributionControl.setPrefix(false), L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(m);
  layerP = L.layerGroup().addTo(mapP);
  layerC = L.layerGroup().addTo(mapC);
  mapP.on("click", (e) => { if (picking) { const p = picking; stopPicking(); p.set(e.latlng.lat, e.latlng.lng); } });
  drawPlacesMap(true);

  for (const b of document.querySelectorAll(".step")) b.onclick = () => show(b.dataset.tab);
  for (const b of document.querySelectorAll("[data-go]")) b.onclick = () => show(b.dataset.go);
  $("start-date").onchange = (e) => { state.start_date = e.target.value || "2027-01-07"; save(); renderPlaces(); };
  $("open-time").onchange = (e) => { state.unlock_hour = Number(String(e.target.value || "12").slice(0, 2)); save(); };
  $("one-a-day").onclick = () => {
    const lib = Object.keys(PIECE_LIB);
    for (const id of ALL_IDS) state.pieces[id] = lib.slice(0, SCHEDULE_ONE_A_DAY[id]);
    save(); renderPuzzles();
    $("one-a-day-msg").textContent = "Done: 3 pieces on J-6, then one new piece every day (9 on J-0). Press “Generate puzzles”.";
  };
  $("cell-mm").onchange = (e) => { state.cell_mm = Number(e.target.value); save(); renderPuzzles(); };
  wirePieces();
  $("grid-cols").onchange = (e) => { state.grid_cols = Number(e.target.value); save(); renderPuzzles(); };
  $("final-message").oninput = (e) => { state.final_message = e.target.value; save(); };
  $("best-pairing").onclick = () => {
    const pm = $("pairing-msg");
    const miss = missing();
    if (miss.length) { pm.textContent = `Set every spot first (missing: ${miss.join(", ")}).`; return; }
    const best = autoPair(cfgFromState(), 1)[0];
    if (!best) { pm.textContent = "No pairing works with these spots."; return; }
    state.days.forEach((d) => { d.box = best.assign[d.id]; });
    invalidate(); save();
    document.querySelectorAll("#days-ed .place").forEach((x) => x._paintBox?.());
    pm.textContent = `Done: fake crossings stay at least ${fmtM(best.gap)} from the home circle.`;
  };
  $("spots-btn").onclick = findSpots;
  $("spots-undo").onclick = undoSpots;
  $("home-radius").onchange = (e) => {
    const v = parseFloat(String(e.target.value).replace(",", "."));
    state.home_radius_km = v > 0 ? v : null;
    e.target.value = state.home_radius_km ?? "";
    invalidate(); save(); drawPlacesMap(true);
  };
  $("box-add").onclick = () => {
    if (state.boxes.length >= MAX_BOXES) return;
    const id = "ABCDEF"[state.boxes.length];
    state.boxes.push({ id, lat: null, lon: null, hint: "" });
    invalidate(); save(); renderPlaces(); drawPlacesMap(false);
  };
  $("box-remove").onclick = () => {
    if (state.boxes.length <= 1) return;
    const gone = state.boxes.pop().id;
    for (const d of state.days) if (d.box === gone) d.box = state.boxes[0].id;
    invalidate(); save(); renderPlaces(); drawPlacesMap(false);
  };
  $("ease").onchange = (e) => { state.ease = e.target.value; save(); renderPuzzles(); };
  $("rows-cols").onchange = (e) => { state.rows_cols_only = e.target.checked; save(); renderPuzzles(); };
  $("gen-btn").onclick = () => generate(false);
  $("reroll-btn").onclick = () => generate(true);
  $("preview-btn").onclick = () => preview(false);
  $("preview-phone-btn").onclick = () => preview(true);
  $("default-check").onchange = (e) => { state.keep_default = e.target.checked; save(); renderPublish(); };
  $("gh-repo").onchange = (e) => { state.github.repo = e.target.value.trim(); save(); };
  $("gh-token").onchange = (e) => { state.github.token = e.target.value.trim(); save(); };
  $("publish-btn").onclick = publish;
  $("download-game").onclick = async () => {
    try { download("game.enc.json", await realGame()); $("publish-msg").textContent = "Game file downloaded (encrypted, safe to publish)."; }
    catch (e) { $("publish-msg").textContent = e.message; }
  };
  $("export-btn").onclick = async () => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-");
    // When the game is complete, the export also carries the encrypted game file, ready to put online.
    let gameFile = null, why = "";
    try { gameFile = await realGame(); } catch (err) { why = err.message || "the game is not complete"; }
    const { game_file: _old, ...rest } = state;
    download(`radar-game-${stamp}.json`, { ...rest, github: { repo: state.github.repo, token: "" }, game_file: gameFile, exported_at: Date.now() });
    $("io-msg").textContent = gameFile
      ? "Game exported, ready to put online (places, words, pieces, rules, puzzles and the encrypted game). Keep the file private: it contains every answer."
      : `Game exported (places, words, pieces, rules and puzzles), but not ready to put online yet: ${why}`;
  };
  $("import-file").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!data.home || !Array.isArray(data.days)) throw new Error();
      const { game_file: _g, exported_at: _t, ...kept } = data;
      state = noSymbols({ ...defaults(), ...kept, github: { ...state.github, repo: kept.github?.repo || state.github.repo } });
      save(); renderPlaces(); drawPlacesMap(true);
      $("io-msg").textContent = `Game imported${state.grids ? " with its puzzles" : data.grids ? " (its puzzles used the old symbols: generate them again)" : ""}.`;
      show(document.querySelector(".step[aria-current]")?.dataset.tab || "places");
    } catch { $("io-msg").textContent = "This file is not an exported game."; }
    e.target.value = "";
  };
  $("pack-btn").onclick = printPack;
  $("lock-btn").onclick = () => { try { sessionStorage.removeItem(SESSION_KEY); } catch { /* ignore */ } location.reload(); };
  $("saved").textContent = localStorage.getItem(STORE_KEY) ? "Saved on this device" : "";
}

// the helper always asks for the newest files, so an update shows after a reload
if ("serviceWorker" in navigator && !navigator.webdriver && location.protocol === "https:")
  navigator.serviceWorker.register("sw.js").catch(() => { /* works without it */ });

$("lock-form").onsubmit = async (e) => {
  e.preventDefault();
  const ok = await unlock($("lock-code").value);
  if (!ok) { $("lock-msg").textContent = "Wrong code."; $("lock-code").setAttribute("aria-invalid", "true"); $("lock-code").select(); }
};
(async () => {
  let c = null;
  try { c = sessionStorage.getItem(SESSION_KEY); } catch { /* ignore */ }
  if (!c || !(await unlock(c))) $("lock-code").focus();
})();
