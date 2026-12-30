// Radar: the daily flow. Enter the radius -> decrypt the day -> search the place -> circle,
// crossings -> on the last day, the tablet finds the 3 real signals and gives a key;
// the phone takes the key and points an arrow at the box she picks (GPS + compass).

import { decryptDay, dayPassword, normRadius } from "./crypto.js";
import { radiusText } from "./radius.js";
import { createDitherLayer, hexToRgb, SOURCES } from "./dither.js";
import { Radar } from "./radar.js";
import { Store, encodeResume, decodeResume } from "./state.js";
import { searchAll, suggest } from "./search.js";
import { beep, sound, unlockAudio } from "./audio.js";
import { dist } from "./geo.js";
import { matchesWords } from "./words.js";
import { encodeTrace, decodeTrace } from "./trace.js";
import { openLink, send, receive } from "./link.js";
import { showGate } from "./gate.js";

const $ = (id) => document.getElementById(id);
// OWNER_TOOLS: test modes (?test=...) and the hidden door to the settings page.
// tools/make_netlify.py sets it to false in the copy made for her own website.
const OWNER_TOOLS = true;
const TEST_NAME = OWNER_TOOLS ? new URLSearchParams(location.search).get("test") : null;
const TEST = TEST_NAME !== null;
// ?test=rehearsal loads the private test game (built with --rehearsal, never published);
// ?test=preview loads the game the owner just built on the settings page (kept on his device only)
const TEST_FILE = ["rehearsal", "preview"].includes(TEST_NAME) ? TEST_NAME : "test";
const PREVIEW_KEY = "radar.preview.game";
const DATA_URL = TEST ? `data/game.${TEST_FILE}.enc.json` : "data/game.enc.json";
// Until then the site only shows a countdown, whether the game is online yet or not (local time).
// A game that is online brings its own opening time, which should be the same.
const START = "2027-01-07T10:43";
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const WIDE = matchMedia("(min-width: 768px)"); // PC / iPad: side panel instead of bottom sheet
// Phone or tablet. The phone never solves anything: it shows the countdown to the last piece,
// then walks with the key made on the tablet. Decided by screen size (an iPad says it is a Mac);
// ?device=phone or ?device=tablet forces it (owner tests only).
const DEVICE = OWNER_TOOLS ? new URLSearchParams(location.search).get("device") : null;
const PHONE = DEVICE ? DEVICE === "phone" : Math.min(screen.width, screen.height) < 700;

// live link tablet -> phone: only on her own website (the test site has no server); ?link=1 for the owner's checks
const LINK = OWNER_TOOLS ? new URLSearchParams(location.search).has("link") : true;

let game, store, map, radar, tiles, detail, names;
let blocks = [];
let gpsWatch = null;
let lastFix = null;
let lastAcc = null;
let heading = null;   // where the phone points (degrees from north), when it has a compass
let wakeLock = null;
let follow = true;    // the map follows her on the way, until she moves it herself

// ---------------------------------------------------------------- helpers

/** French spacing: a number stays with its unit, and : ; ! ? « » stay with their word at a line end. */
const fr = (s) => String(s).replace(/ ([:;!?»])/g, "\u00a0$1").replace(/« /g, "«\u00a0")
  .replace(/(\d) (km|m|h|min|s|%)(?![\p{L}\d])/gu, "$1\u00a0$2").replace(/" ([NSEO])(?![\p{L}])/gu, "\"\u00a0$1");

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(fr(k)));
  return e;
}

/** Capitals and a dash every 4 characters while she types a key or a code. */
function groupBy4(input) {
  input.addEventListener("input", () => {
    if (input.selectionStart !== input.value.length) return; // correcting in the middle: leave it alone
    input.value = (input.value.toUpperCase().replace(/[^0-9A-Z]/g, "").match(/.{1,4}/g) || []).join("-");
  });
}

function say(msg) { $("live").textContent = msg; }

/** Show or hide a full-screen layer (boot, route, final). While one is up, everything behind it
 *  is inert (no keyboard or screen reader access) and focus moves into it. */
function showScreen(id, on) {
  $(id).hidden = !on;
  const anyUp = ["boot", "route", "final", "key"].some((s) => !$(s).hidden);
  for (const s of ["#map", ".hud", "#sheet"]) document.querySelector(s).inert = anyUp;
  if (on) {
    // focus the layer itself (no ring on the button on phones); Tab then reaches its button
    $(id).tabIndex = -1;
    $(id).focus({ preventScroll: true });
  }
}

function code(k) { return `J-${game.days[k].n}`; }

function cssColors() {
  const s = getComputedStyle(document.documentElement);
  return { ink: s.getPropertyValue("--ink").trim(), paper: s.getPropertyValue("--paper").trim(),
           signal: s.getPropertyValue("--signal").trim() };
}

function scramble(node, finalText, ms = 700, chars = "0123456789-.JX#%") {
  if (reduced) { node.textContent = finalText; return; }
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms);
    const fixed = Math.floor(finalText.length * k);
    node.textContent = finalText.slice(0, fixed) +
      [...finalText.slice(fixed)].map((c) => (c === " " ? " " : chars[(Math.random() * chars.length) | 0])).join("");
    if (k < 1) { if (Math.random() < 0.3) beep("tick"); requestAnimationFrame(step); }
  };
  requestAnimationFrame(step);
}

/** When day `iso` opens: that date at the daily opening time (midnight unless the game says otherwise).
 *  A rehearsal build gives a full local time instead ("2026-12-18T20:20"), so the week runs in an evening. */
function openTime(iso) {
  if (iso.includes("T")) {
    const [y, m, d, h, mi] = iso.split(/[-T:]/).map(Number);
    return new Date(y, m - 1, d, h, mi || 0).getTime();
  }
  const [y, m, d] = iso.split("-").map(Number);
  const [h, mi] = (game.unlock_time || "0:0").split(":").map(Number);
  return new Date(y, m - 1, d, h, mi).getTime();
}
const pad2 = (v) => String(v).padStart(2, "0");


const last = () => game.days.length - 1;

function status(k) {
  if (store.data.found[k]) return "done";
  if (k > 0 && !store.data.found[k - 1]) return "wait";
  if (game.date_lock && Date.now() < openTime(game.days[k].date)) return "date";
  return "active";
}

function tileColors() {
  const c = cssColors();
  return { fg: hexToRgb(c.ink), bg: hexToRgb(c.paper), key: c.ink + c.paper };
}

function setPalette(p) {
  document.documentElement.dataset.palette = p;
  const c = cssColors();
  document.querySelector('meta[name="theme-color"]').content = c.paper;
  radar?.setColors(c);
  tiles?.redraw();
  detail?.redraw();
  names?.redraw();
}

// ---------------------------------------------------------------- sheet

function setSheet(title, body, { min = false, cls = "" } = {}) {
  const hadFocus = $("sheet").contains(document.activeElement) || document.activeElement === document.body;
  $("sheet-title").textContent = title;
  $("sheet").className = `sheet ${cls}`;
  $("sheet-body").replaceChildren(...[body].flat().filter((x) => x != null));
  setMin(min);
  // the focused control was just removed: put focus on the panel title, not back at the page top
  if (hadFocus && !$("sheet").contains(document.activeElement) && $("boot").hidden && $("route").hidden && $("final").hidden && $("key").hidden)
    $("sheet-handle").focus({ preventScroll: true });
}

function setMin(min) {
  if (WIDE.matches) min = false;
  $("sheet").classList.toggle("is-min", min);
  // on big screens the panel never folds, so the title is not announced as an expandable button
  if (WIDE.matches) $("sheet-handle").removeAttribute("aria-expanded");
  else $("sheet-handle").setAttribute("aria-expanded", String(!min));
  requestAnimationFrame(() => {
    document.documentElement.style.setProperty("--sheet-h", `${$("sheet").offsetHeight}px`);
    document.documentElement.style.setProperty("--hud-h", `${document.querySelector(".hud").offsetHeight}px`);
  });
}

function hud() {
  const s = $("hud-status");
  if (PHONE && !store.data.route) { s.textContent = "Liaison mobile"; return; }
  if (store.data.route) {
    const n = game.boxes?.length || 0;
    const done = store.data.boxes.length;
    s.textContent = store.data.atHome ? "Mission terminée" : done >= n ? "Dernier signal" : `Signaux ${done}/${n}`;
    return;
  }
  const k = game.days.findIndex((_, i) => status(i) !== "done");
  if (k < 0) { s.textContent = ["Cercle J-0 reçu", "Signaux confirmés", "Signaux confirmés", "Clé générée"][store.data.d7 || 0]; return; }
  const st = status(k);
  s.replaceChildren();
  if (st === "active") s.append(el("span", { class: "dot", "aria-hidden": "true" }), `${code(k)} reçue`);
  else if (st === "date") s.textContent = `${code(k)} scellée`;
  else s.textContent = "En écoute";
}

function renderList() {
  hud();
  if (store.data.route) return renderGuide();
  if (PHONE) return renderPhone();
  if (game.boxes && store.data.found[last()]) return renderD7();
  const items = game.days.map((d, k) => {
    const st = status(k);
    const blk = blocks[k];
    const what = st === "done" ? blk?.name ?? "reçue"
      : st === "active" ? (store.data.radii[k] ? "lieu à trouver" : "en attente du rayon")
      : st === "date" || (game.date_lock && Date.now() < openTime(d.date)) ? "enveloppe scellée" : `après ${code(k - 1)}`;
    return el("li", { class: st === "active" ? "is-active" : "" },
      el("button", { disabled: st === "date" || st === "wait", onclick: () => (st === "done" ? focusDay(k) : renderDay(k)) },
        el("span", { class: "code" }, code(k)), el("span", { class: `state state--${st}`, "aria-hidden": "true" }),
        el("span", { class: "what" }, what),
        store.data.radii[k] ? el("span", { class: "km" }, `${store.data.radii[k].replace(".", ",")} km`) : null,
        el("span", { class: "sr-only" }, { done: "terminée", active: "à faire", date: "pas encore ouverte", wait: "verrouillée" }[st])));
  });
  // same clock as the phone: the next sealed envelope, never its date or contents
  const next = game.date_lock ? game.days.findIndex((d) => Date.now() < openTime(d.date)) : -1;
  const cd = next >= 0
    ? el("div", { class: "countdown" },
        el("p", {}, "Prochaine enveloppe scellée dans :"),
        el("div", { class: "countdown__clock", id: "countdown", "aria-hidden": "true" }, fmtHours(game.days[next].date)))
    : null;
  setSheet("Transmissions", [cd, el("ul", { class: "tx" }, items)]);
  watchClock(next >= 0 ? game.days[next].date : null, undefined, fmtHours);
}

/** Time left until day `iso` opens, in hours: "143 h 12 min 05 s". */
function fmtHours(iso) {
  const s = Math.max(0, Math.floor((openTime(iso) - Date.now()) / 1000));
  return `${Math.floor(s / 3600)} h ${pad2(Math.floor((s % 3600) / 60))} min ${pad2(s % 60)} s`;
}

let clock = null;
/** Ticks the countdown every second; when the moment comes, `onOpen` runs (by default the day opens). */
function watchClock(iso, onOpen = () => { if (!store.data.route && !$("sheet-body").querySelector("form")) renderList(); else hud(); },
                    fmt = fmtHours) {
  clearInterval(clock); clock = null;
  if (!iso) return;
  clock = setInterval(() => {
    if (Date.now() >= openTime(iso)) {
      clearInterval(clock); clock = null;
      beep("ping"); vibrate([60, 60, 60]);
      say("Nouvelle transmission reçue.");
      onOpen();
      return;
    }
    const c = $("countdown");
    if (c) c.textContent = fmt(iso);
  }, 1000);
}

/** Short buzz on phones that can (Android); silently nothing elsewhere. Follows the sound switch. */
function vibrate(pattern) {
  if (sound.on && navigator.vibrate) try { navigator.vibrate(pattern); } catch { /* not allowed yet */ }
}

function renderDay(k) {
  hud();
  const back = el("button", { class: "btn btn--ghost btn--small", onclick: renderList }, "‹ Transmissions");
  const msg = el("div", { role: "status", id: "radius-msg" });

  if (!store.data.radii[k]) {
    const input = el("input", { id: "radius", inputmode: "decimal", autocomplete: "off", placeholder: "12,34",
                                enterkeyhint: "go", "aria-describedby": "radius-help radius-msg" });
    const go = el("button", { class: "btn", type: "submit" }, "Déchiffrer");
    const form = el("form", { onsubmit: async (e) => {
      e.preventDefault();
      unlockAudio();
      const r = normRadius(input.value);
      input.removeAttribute("aria-invalid");
      if (!r) { input.setAttribute("aria-invalid", "true"); msg.replaceChildren(el("p", {}, "Écris le nombre lu dans la grille, par exemple 12,34.")); input.focus(); return; }
      go.disabled = true; go.textContent = "Déchiffrage…";
      const radii = store.data.radii.slice(); radii[k] = r;
      const blk = await decryptDay(game.days[k], dayPassword(k, radii, game.days.length), game.kdf);
      go.disabled = false; go.textContent = "Déchiffrer";
      if (!blk) {
        beep("bad"); vibrate([30, 40, 30]);
        msg.replaceChildren(el("div", { class: "sys sys--bad" }, el("div", { class: "sys__title" }, "SIGNAL BROUILLÉ"),
          el("p", {}, `Le rayon ${r.replace(".", ",")} km ne déchiffre pas ${code(k)}. Vérifie la grille et les règles de toutes les cartes.`)));
        input.setAttribute("aria-invalid", "true");
        input.select();
        return;
      }
      beep("lock"); vibrate(40);
      store.data.radii[k] = r; blocks[k] = blk; store.save();
      say(`Signal déchiffré. Rayon ${r} kilomètres.`);
      renderDay(k);
    } }, el("label", { class: "lbl", for: "radius" }, "Rayon lu dans la grille (km)"),
      el("div", { class: "field" }, input, go),
      el("p", { id: "radius-help" }, "Les 10 cases visibles donnent le jour, puis le rayon en km."));
    setSheet(`Transmission ${code(k)}`, [back, form, msg]);
    setTimeout(() => input.focus(), 50);
    return;
  }

  // radius decoded: find the place
  const readout = el("div", { class: "readout" });
  scramble(readout, `${store.data.radii[k].replace(".", ",")} km`);
  const sugg = el("ul", { class: "sugg", id: "sugg", "aria-label": "Suggestions" });
  const input = el("input", { id: "place", autocomplete: "off", placeholder: "lieu ou adresse…",
                              enterkeyhint: "search", "aria-describedby": "place-msg" });
  const go = el("button", { class: "btn", type: "submit" }, "Chercher");
  const blk = blocks[k];

  /** A result matches if it is close enough to the exact spot, or if it is a place (park,
   *  building, square...) whose outline contains the spot and is not much bigger than allowed. */
  const matches = (r) => {
    if (dist([r.lat, r.lon], [blk.lat, blk.lon]) <= blk.match_km * 1000) return true;
    const b = r.bbox; // [south, north, west, east]
    if (!b) return false;
    const inside = blk.lat >= b[0] && blk.lat <= b[1] && blk.lon >= b[2] && blk.lon <= b[3];
    return inside && dist([b[0], b[2]], [b[1], b[3]]) <= blk.match_km * 2000 + 500;
  };
  const check = async (results, typed = "") => {
    const hit = results.find(matches) || (typed && await matchesWords(typed, blk.words_salt, blk.words));
    if (hit) {
      store.data.found[k] = true; store.save();
      shareProgress();
      say(`Lieu confirmé : ${blk.name}.`);
      reveal(k, true);
      return;
    }
    beep("bad");
    sugg.replaceChildren();
    msg.replaceChildren(el("div", { class: "sys sys--bad" }, el("div", { class: "sys__title" }, "NO MATCH FOUND"),
      results.length
        ? [el("p", {}, "Le signal ne vient d'aucun de ces lieux. Essaie un nom plus précis (le monument, la rue, le parc…) :"),
           el("ul", { class: "results" }, results.slice(0, 8).map((r) => el("li", {}, r.name)))]
        : el("p", {}, "Aucun lieu trouvé avec ces mots. Essaie un autre nom ou ajoute la ville.")));
    input.setAttribute("aria-invalid", "true");
  };

  // suggestions while typing
  let timer = null, ctrl = null;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 3) { sugg.replaceChildren(); return; }
    timer = setTimeout(async () => {
      ctrl?.abort();
      ctrl = new AbortController();
      try {
        const list = await suggest(q, ctrl.signal);
        if (list.length) say(`${Math.min(list.length, 6)} suggestion${list.length > 1 ? "s" : ""} sous le champ.`);
        sugg.replaceChildren(...list.slice(0, 6).map((r) => el("li", {},
          el("button", { type: "button", class: "sugg__item", onclick: () => { unlockAudio(); input.value = r.name; check([r]); } }, r.name))));
      } catch { /* typing faster than the network: ignore */ }
    }, 350);
  });

  const form = el("form", { onsubmit: async (e) => {
    e.preventDefault();
    unlockAudio();
    const q = input.value.trim();
    if (q.length < 2) { input.focus(); return; }
    clearTimeout(timer); ctrl?.abort();
    go.disabled = true; go.textContent = "Recherche…";
    // one of the owner's accepted words for this place: no need to ask the map
    if (await matchesWords(q, blk.words_salt, blk.words)) { check([], q); return; }
    let results;
    try { results = await searchAll(q); }
    catch {
      msg.replaceChildren(el("p", {}, "Recherche impossible pour l'instant : vérifie la connexion, puis réessaie."));
      return;
    } finally { go.disabled = false; go.textContent = "Chercher"; }
    check(results, q);
  } }, el("label", { class: "lbl", for: "place" }, "Où a été prise la photo ?"), el("div", { class: "field" }, input, go), sugg,
     el("p", { class: "hint" }, "Choisis une suggestion ou appuie sur Chercher."));
  msg.id = "place-msg";
  setSheet(`Transmission ${code(k)}`, [back, el("p", {}, "Signal déchiffré. Rayon :"), readout, form, msg]);
}

// ---------------------------------------------------------------- map reveal

/** Zoom padding that keeps things clear of the top bar and the bottom sheet. */
/** Map padding for the panel. full: assume the phone panel will grow to its maximum height. */
function pad(full = false) {
  const top = document.querySelector(".hud").offsetHeight + 20;
  if (WIDE.matches) {
    return { paddingTopLeft: [$("sheet").offsetWidth + 30, top], paddingBottomRight: [30, 30] };
  }
  const bottom = Math.max($("sheet").offsetHeight, full ? innerHeight * 0.56 : 0) + 20;
  return { paddingTopLeft: [24, top], paddingBottomRight: [24, bottom] };
}

/** Centre the map on a point, in the space the top bar and the panel leave free. */
function centerOn(ll, zoom = map.getZoom(), fly = false) {
  const { paddingTopLeft: [l, t], paddingBottomRight: [r, b] } = pad();
  const c = map.unproject(map.project(ll, zoom).add([(r - l) / 2, (b - t) / 2]), zoom);
  if (fly) map.flyTo(c, zoom, { duration: reduced ? 0 : 1 });
  else map.setView(c, zoom, { animate: !reduced });
}

function setFollow(on) {
  follow = on;
  $("recenter").hidden = on || !gpsWatch;
}

function circleBounds(blk) {
  const d = blk.radius_m / 111320;
  const k = Math.cos((blk.lat * Math.PI) / 180);
  return L.latLngBounds([blk.lat - d, blk.lon - d / k], [blk.lat + d, blk.lon + d / k]);
}

function addDayToRadar(k, animate) {
  const blk = blocks[k];
  const born = animate ? performance.now() : -1e9;
  radar.addCircle({ id: k, lat: blk.lat, lon: blk.lon, r: blk.radius_m, home: !!blk.final, label: code(k), born });
  for (const x of blk.crossings || []) {
    if (radar.blobs.some((b) => b.id === x.id)) continue;
    radar.blobs.push({ id: x.id, lat: x.blob.lat, lon: x.blob.lon, r: x.blob.r_m,
                       born: animate ? performance.now() + 2000 : -1e9, fade: 1 });
  }
}

function focusDay(k) {
  const blk = blocks[k];
  if (blk) map.flyToBounds(circleBounds(blk), { ...pad(), duration: reduced ? 0 : 1.2 });
}

function reveal(k, animate) {
  addDayToRadar(k, animate);
  const blk = blocks[k];
  if (blk.final) game.boxes = blk.boxes;
  setSheet("Transmissions", el("p", {}, `${code(k)} : ${blk.name}`), { min: true });
  hud();
  requestAnimationFrame(() => map.flyToBounds(circleBounds(blk), { ...pad(), duration: reduced ? 0 : 1.6 }));
  beep("ping");
  const n = (blk.crossings || []).length;
  setTimeout(() => {
    if (n) { beep("cross"); say(`${n} nouveau${n > 1 ? "x" : ""} croisement${n > 1 ? "s" : ""} détecté${n > 1 ? "s" : ""}.`); }
    if (blk.final) setTimeout(renderD7, 1200);
    else setTimeout(renderList, 1200);
  }, 2000);
}

// ---------------------------------------------------------------- final day, tablet
// store.data.d7: 0 = home circle up, 1 = intersections computed (the 3 red signals),
// 3 = key given. Every stage comes back instantly after a reload.

const sortedBoxes = () => [...game.boxes].sort((a, b) => a.order - b.order);
let hits = []; // invisible map buttons over the red signals

function renderD7() {
  hud();
  if ((store.data.d7 || 0) >= 1) return renderSignals();
  setSheet("Signal J-0", [
    el("p", {}, `Cercle J-0 verrouillé. ${radar.blobs.length} intersections en attente d'analyse.`),
    el("button", { class: "btn btn--big", onclick: () => { unlockAudio(); computeIntersections(); } }, "Calculer les intersections")]);
  requestAnimationFrame(() => map.flyToBounds(circleBounds(blocks[last()]), { ...pad(true), duration: reduced ? 0 : 0.8 }));
}

/** Full-screen "computing" layer: lines come with the progress bar, then it closes. */
function runLog(title, lines, ms) {
  return new Promise((done) => {
    const log = $("route-log"), bar = $("route-bar"), pct = $("route-pct");
    $("route-h").textContent = title;
    log.textContent = ""; bar.style.width = "0%"; pct.textContent = "0 %";
    showScreen("route", true);
    const total = reduced ? 1200 : ms;
    const t0 = performance.now();
    let shown = 0;
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / total);
      while (shown < Math.ceil(k * lines.length)) {
        const ln = lines[shown++];
        log.append(el("div", { class: ln.hot ? "hot" : "ok" }, ln.t));
        beep(ln.hot ? "cross" : "tick");
      }
      bar.style.width = `${Math.round(k * 100)}%`;
      pct.textContent = `${Math.round(k * 100)} %`;
      if (k < 1) requestAnimationFrame(tick);
      else setTimeout(() => { showScreen("route", false); done(); }, 900);
    };
    requestAnimationFrame(tick);
  });
}

async function computeIntersections() {
  const real = new Set(game.boxes.map((b) => b.crossing));
  const blobs = [...radar.blobs].sort((a, b) => a.id - b.id);
  const lines = [
    { t: `> ${radar.circles.length} cercles chargés, ${blobs.length} intersections` },
    { t: "> superposition du cercle J-0" },
    ...blobs.map((b, i) => real.has(b.id)
      ? { t: `> intersection ${i + 1} : alignée sur J-0  CONFIRMÉE`, hot: true }
      : { t: `> intersection ${i + 1} : fausse piste` }),
    { t: `> ${real.size} signaux confirmés`, hot: true },
  ];
  await runLog("Calcul des intersections…", lines, Math.max(5000, lines.length * 420));
  store.data.d7 = 1; store.save();
  replay(true);
}

function enableDetail() {
  map.setMaxZoom(18);
  if (!detail) detail = createDitherLayer(tileColors, SOURCES.osm, { minZoom: 15 }).addTo(map);
}

/** The 3 signals and the home, framed in the map space the panel leaves free. */
function overview(animate = true) {
  const h = blocks[last()];
  const b = L.latLngBounds([[h.lat, h.lon], ...game.boxes.map((x) => [x.lat, x.lon])]);
  radar.dots.forEach((d) => { d.sel = false; });
  map.flyToBounds(b, { ...pad(), maxZoom: 16, duration: animate && !reduced ? 1.2 : 0 });
}

/** Scenes of the replay: the widest circles first, then one dive after another down to the home circle.
 *  Circles of about the same size share a scene, so a small one is never drawn on a map made for a huge one. */
function scenes() {
  const days = blocks.slice(0, last()).map((b, id) => ({ id, r: b.radius_m, box: circleBounds(b) })).sort((a, b) => b.r - a.r);
  const out = [];
  for (const c of days) {
    const sc = out.at(-1);
    if (sc && sc.small / c.r < 4) { sc.ids.push(c.id); sc.small = c.r; sc.box.extend(c.box); }
    else out.push({ ids: [c.id], small: c.r, box: c.box });
  }
  for (const sc of out) sc.ids.sort((a, b) => a - b);     // inside a scene: in the order of the days
  return [...out, { ids: [last()], box: circleBounds(blocks[last()]), home: true }];
}

/** The circles come back scene by scene, the widest first, home last; the real box spots light up as pulsing red
 *  signals with the home circle; then everything fades so only the signals and the home stand out. */
function replay(animate) {
  enableDetail();
  const now = performance.now();
  const step = reduced ? 300 : 900, look = reduced ? 700 : 1500;
  const film = scenes(), at = {};
  let t = 0;
  for (const sc of film) {
    sc.t = t;                                             // the map starts moving
    sc.fly = reduced ? 0 : t ? 2200 : 1200;
    t += sc.home ? sc.fly * 0.7 : sc.fly + 100;           // the home circle starts just before the map stops
    for (const id of sc.ids) { at[id] = t; t += step; }
    t += look - step;                                     // time to look before the next dive
  }
  for (const c of radar.circles) c.born = animate ? now + at[c.id] : -1e9;
  const homeAt = animate ? now + at[last()] : -1e9;
  for (const b of radar.blobs) b.fade = 0;
  radar.dots = sortedBoxes().map((b, i) => ({ lat: b.lat, lon: b.lon, born: homeAt + 1500 + i * 400, sel: false }));
  radar.dim = homeAt + 3400;
  hits.forEach((h) => h.remove());
  hits = sortedBoxes().map((b, i) => L.marker([b.lat, b.lon], {
    icon: L.divIcon({ className: "sig-hit", iconSize: [48, 48] }), title: `Signal ${i + 1}`, alt: `Signal ${i + 1}`, keyboard: true,
  }).on("click", () => showSignal(i)).addTo(map));
  if (!animate) return;
  setSheet("Signal J-0", el("p", {}, "Relecture des transmissions…"), { min: true });
  for (const sc of film) {
    setTimeout(() => map.flyToBounds(sc.box, { ...pad(!!sc.home), duration: sc.fly / 1000 }), sc.t);
    for (const id of sc.ids) setTimeout(() => beep(sc.home ? "cross" : "ping"), at[id]);
  }
  setTimeout(() => beep("found"), homeAt - now + 1500);
  setTimeout(() => {
    say(`${game.boxes.length} signaux confirmés sur le cercle J-0. Sélectionne un signal pour l'analyser.`);
    renderSignals();
    overview();
  }, homeAt - now + 4600);
}

/** "50°31'12,3" N" */
function dms(v, pos, neg) {
  const a = Math.abs(v), d = Math.floor(a), mf = (a - d) * 60, m = Math.floor(mf);
  const s = Math.min(59.9, (mf - m) * 60).toFixed(1).replace(".", ",");
  return `${d}°${pad2(m)}'${s.padStart(4, "0")}" ${v >= 0 ? pos : neg}`;
}

function renderSignals() {
  hud();
  const st = store.data.d7;
  radar.dots.forEach((d) => { d.sel = false; });
  const n = game.boxes.length;
  const list = el("ul", { class: "signals" }, sortedBoxes().map((b, i) =>
    el("li", {}, el("button", { onclick: () => showSignal(i) },
      el("span", { class: "sig-n", "aria-hidden": "true" }, String(i + 1)),
      el("span", {}, el("span", { class: "sr-only" }, `Signal ${i + 1} : `), `${dms(b.lat, "N", "S")}  ${dms(b.lon, "E", "O")}`)))));
  const action = st === 3
    ? el("button", { class: "btn btn--big btn--ghost", onclick: () => showKey(false) }, "Revoir la clé")
    : el("button", { class: "btn btn--big", onclick: () => { unlockAudio(); showKey(true); } }, "Générer la clé");
  setSheet("Signal J-0", [
    el("p", {}, `${n} signaux confirmés sur le cercle J-0. Sélectionne un signal pour l'analyser.`),
    list,
    el("div", { class: "row" }, el("button", { class: "btn btn--ghost btn--small", onclick: () => overview() }, "Vue d'ensemble")),
    el("div", { class: "d7-action" }, action),
    st === 3 ? el("p", { class: "hint" }, "Clé à saisir sur le terminal mobile : « Entrer la clé ».") : null,
  ]);
}

function showSignal(i) {
  const bs = sortedBoxes(), b = bs[i];
  radar.dots.forEach((d, j) => { d.sel = j === i; });
  map.flyToBounds(L.latLngBounds([b.lat, b.lon], [b.lat, b.lon]), { ...pad(), maxZoom: 17, duration: reduced ? 0 : 1.2 });
  beep("found");
  const title = el("h2", { class: "found-h" }, "SIGNAL CONFIRMÉ");
  const back = () => { renderSignals(); overview(); };
  setSheet(`Signal ${i + 1}`, [
    el("button", { class: "btn btn--ghost btn--small", onclick: back }, "‹ Signaux"),
    title,
    el("div", { class: "coords" }, el("div", {}, dms(b.lat, "N", "S")), el("div", {}, dms(b.lon, "E", "O"))),
    el("p", { class: "clue" }, "Indice verrouillé : il se déchiffre sur place."),
    el("div", { class: "row" },
      el("button", { class: "btn btn--ghost btn--small", onclick: back }, "Vue d'ensemble"),
      bs.length > 1 ? el("button", { class: "btn btn--small", onclick: () => showSignal((i + 1) % bs.length) }, "Signal suivant") : null),
  ]);
  scramble(title, "SIGNAL CONFIRMÉ", 600);
  say(`Signal ${i + 1} confirmé.`);
}

/** The key for the phone, spelled out group by group like the radar decoding a signal. */
async function showKey(animate) {
  const key = encodeTrace(store.data.radii);
  const out = $("key-out"), log = $("key-log");
  out.dataset.key = key;
  out.setAttribute("aria-label", `Clé : ${key.split("").join(" ")}`);
  log.textContent = ""; out.replaceChildren();
  $("key-help").hidden = true; $("key-actions").hidden = true; $("key-msg").textContent = "";
  showScreen("key", true);
  const groups = key.split("-");
  if (animate && !reduced) {
    for (const l of ["compression des signaux", "chiffrement des coordonnées", "génération de la clé de liaison"]) {
      log.append(el("div", {}, `> ${l}`)); beep("tick");
      await wait(550);
    }
    for (const g of groups) {
      const c = el("span", {}, "");
      out.append(c);
      scramble(c, g, 420, "0123456789ABCDEFGHJKMNPQRSTVWXYZ#%");
      await wait(330);
    }
    await wait(500);
    beep("found");
  } else {
    log.append(el("div", {}, "> clé de liaison générée"));
    out.append(...groups.map((g) => el("span", {}, g)));
  }
  store.data.d7 = 3; store.save();
  hud();
  $("key-help").hidden = false; $("key-actions").hidden = false;
}

// ---------------------------------------------------------------- phone
// Every day is solved on the tablet. The phone shows the countdown to the next sealed envelope;
// once the last one is open, it takes the key from the tablet and guides her to the boxes.

function renderPhone() {
  hud();
  // the next sealed envelope still to open; once the last one is open, only the button stays
  const k = game.date_lock ? game.days.findIndex((d) => Date.now() < openTime(d.date)) : -1;
  const d = game.days[k];
  const solved = store.data.found.filter(Boolean).length;
  setSheet("Liaison mobile", [
    solved ? el("ul", { class: "tx" }, game.days.map((_, i) => i).filter((i) => store.data.found[i] && blocks[i]).map((i) =>
      el("li", {}, el("button", { onclick: () => focusDay(i) }, el("span", { class: "code" }, code(i)),
        el("span", { class: "state state--done", "aria-hidden": "true" }), el("span", { class: "what" }, blocks[i].name),
        el("span", { class: "km" }, `${store.data.radii[i].replace(".", ",")} km`))))) : null,
    k < 0 ? null : el("div", { class: "countdown" },
      el("p", {}, "Prochaine enveloppe scellée dans :"),
      el("div", { class: "countdown__clock", id: "countdown", "aria-hidden": "true" }, fmtHours(d.date))),
    el("button", { class: "btn btn--big", disabled: k >= 0, onclick: renderKeyForm }, "Entrer la clé"),
  ]);
  setMin(false);
  watchClock(k < 0 ? null : d.date, renderPhone, fmtHours);
}

function renderKeyForm() {
  hud();
  unlockAudio();
  const input = el("input", { id: "trace-in", autocomplete: "off", autocapitalize: "characters", spellcheck: "false",
                              placeholder: "XXXX-XXXX-…", enterkeyhint: "go", "aria-describedby": "trace-msg" });
  groupBy4(input);
  const msg = el("div", { role: "status", id: "trace-msg" });
  const bad = () => {
    msg.replaceChildren(el("div", { class: "sys sys--bad" }, el("div", { class: "sys__title" }, "CLÉ INVALIDE")));
    beep("bad"); vibrate([30, 40, 30]);
  };
  const form = el("form", { onsubmit: async (e) => {
    e.preventDefault();
    const radii = decodeTrace(input.value, game.days.length);
    if (!radii) return bad();
    const blk = await decryptDay(game.days[last()], dayPassword(last(), radii, game.days.length), game.kdf);
    if (!blk) return bad();
    loadTrace(radii);
  } },
    el("label", { class: "lbl", for: "trace-in" }, "Clé de liaison"),
    el("div", { class: "field field--key" }, input, el("button", { class: "btn" }, "Charger")),
    msg);
  setSheet("Entrer la clé", [
    el("button", { class: "btn btn--ghost btn--small", type: "button", onclick: renderPhone }, "‹ Retour"),
    form,
  ]);
  input.focus();
}

// ---------------------------------------------------------------- live link
// The tablet shares the days she has solved, never the last one: day 7 still needs the key.

let shared = "", sharing = false;
async function shareProgress() {
  if (!LINK || PHONE || sharing) return;
  const now = encodeTrace(store.data.radii.map((r, k) => (k < last() && store.data.found[k] ? r : null)));
  if (now === shared || !store.data.found[0]) return;
  sharing = true;
  if (await send(now)) shared = now;
  sharing = false;
}

let listening = false;
async function hearProgress() {
  if (!LINK || !PHONE || listening || store.data.route || document.hidden) return;
  listening = true;
  try {
    const got = await receive();
    const radii = got && decodeTrace(got, game.days.length, true);
    if (!radii) return;
    let fresh = -1;
    for (let k = 0; k < last() && radii[k]; k++) {
      if (store.data.found[k]) continue;
      const known = radii.slice(0, k + 1);
      const blk = await decryptDay(game.days[k], dayPassword(k, known, game.days.length), game.kdf);
      if (!blk || store.data.route) break;    // not this game, or she has just typed the key
      store.data.radii[k] = radii[k]; store.data.found[k] = true; blocks[k] = blk; store.save();
      addDayToRadar(k, true);
      fresh = k;
    }
    if (fresh < 0 || store.data.route) return;
    beep("ping"); vibrate(60);
    say(`${code(fresh)} reçue de la tablette : ${blocks[fresh].name}.`);
    if (!$("trace-in")) renderPhone();        // never wipe a key she is typing
    requestAnimationFrame(() => focusDay(fresh));
  } finally { listening = false; }
}

function startLink() {
  if (!LINK) return;
  const run = PHONE ? hearProgress : shareProgress;
  openLink(game).then(() => {
    run();
    setInterval(run, PHONE ? 15000 : 30000);  // the tablet only sends again when something is new or failed
    addEventListener("online", run);
    document.addEventListener("visibilitychange", run);
  });
}

async function loadTrace(radii) {
  const run = runLog("Réception des signaux…", [
    { t: "> clé acceptée" }, { t: `> déchiffrement des ${game.days.length} transmissions` },
    { t: `> ${game.boxes?.length || 3} signaux localisés` }, { t: "> guidage prêt", hot: true },
  ], 3500);
  Object.assign(store.data, { radii, found: radii.map(() => true), route: true, boxes: [],
    target: null, arrived: [], opened: [], homeSeen: false, atHome: false, finalSeen: false });
  store.save();
  await restore();
  await run;
  finishRoute(true);
}

// ---------------------------------------------------------------- final day, phone
// The key opens the home circle with the 3 boxes. She picks one, in any order: an arrow points at it (compass) with the
// distance in a straight line. At the box the distance becomes a button; the button gives the hint. After the last box
// the circle closes in on the house, the last destination, where the mission ends.
// store.data: target (box number, or null), arrived [numbers], opened [numbers], boxes [found], homeSeen, atHome

const NEAR = 50;            // metres: the signal starts to blip
const HOME = 0;             // target number of the house
let compassOff = false;     // the phone refused its compass, or needs a tap to give it
let gpsProblem = "";        // why there is no position (shown until it is solved)
let nearSince = 0;          // when she came close: without a precise position, a manual arrival is offered after a while
let blipTimer = null;
let simulate = false;       // owner tests: tap the map to move
let arrowTurn = 0;          // the arrow's angle, never jumping from 359 to 0

const allFound = () => game.boxes.every((b) => store.data.boxes.includes(b.order));
/** Where she is going now: {order, lat, lon, hint}, or null while she has to choose. */
function target() {
  if (allFound()) { const h = blocks[last()]; return { order: HOME, lat: h.lat, lon: h.lon }; }
  return game.boxes.find((b) => b.order === store.data.target) || null;
}
const has = (list, order) => (store.data[list] || []).includes(order);
function mark(list, order) { if (!has(list, order)) (store.data[list] ||= []).push(order); store.save(); }

function finishRoute(animate) {
  const now = performance.now();
  enableDetail();
  radar.sweep = false;
  // only the house circle and the boxes: the other days have done their work
  radar.circles = radar.circles.filter((c) => c.home);
  for (const c of radar.circles) { c.label = ""; c.born = animate ? now + 300 : -1e9; }
  for (const b of radar.blobs) b.fade = 0;
  radar.boxes = game.boxes.map((b, i) => ({ ...b, done: store.data.boxes.includes(b.order), born: animate ? now + 2000 + i * 350 : -1e9 }));
  hits.forEach((h) => h.remove());
  hits = sortedBoxes().map((b) => L.marker([b.lat, b.lon], {
    icon: L.divIcon({ className: "sig-hit", iconSize: [48, 48] }), title: `Signal ${b.order}`, alt: `Signal ${b.order}`, keyboard: true,
  }).on("click", () => { if (!allFound()) selectBox(b.order); }).addTo(map));
  if (allFound() && store.data.homeSeen) closeCircle();
  if (animate) setTimeout(() => beep("found"), 2000);
  renderGuide();
  requestAnimationFrame(() => frame(animate));
}

/** Everything she needs, in the part of the map left free: her, her target; else the whole circle. */
function frame(animate = true) {
  const t = target(), opt = { ...pad(), maxZoom: 18, duration: animate && !reduced ? 1.2 : 0 };
  if (t && lastFix) return map.flyToBounds(L.latLngBounds([lastFix, [t.lat, t.lon]]).pad(0.12), opt);
  if (t && t.order === HOME) return centerOn([t.lat, t.lon], 16, animate);
  map.flyToBounds(circleBounds(blocks[last()]).pad(0.06), opt);
}

/** While she moves: keep her and the target in view, closer and closer, without redrawing at every step. */
let followLater = null;
function followMe() {
  const t = target();
  clearTimeout(followLater);
  if (!follow || !lastFix || !t) return;
  if (radar.moving()) { followLater = setTimeout(followMe, 1500); return; }   // the map is flying: look again after
  const { paddingTopLeft: [l, tp], paddingBottomRight: [r, b] } = pad(), size = map.getSize();
  const out = [lastFix, [t.lat, t.lon]].some((q) => { const p = map.latLngToContainerPoint(q);
    return p.x < l - 12 || p.y < tp - 12 || p.x > size.x - r + 12 || p.y > size.y - b + 12; });
  const ideal = Math.min(18, map.getBoundsZoom(L.latLngBounds([lastFix, [t.lat, t.lon]]).pad(0.12), false, L.point(l + r, tp + b)));
  if (out || ideal > map.getZoom()) frame();
}

function selectBox(order) {
  unlockAudio(); beep("ping"); vibrate(40);
  if (store.data.target !== order) nearSince = 0;
  store.data.target = order; store.save();
  // her tap is what allows the iPhone's compass question
  if (!gpsWatch && !simulate) { startCompass(); startGps(); }
  else if (heading == null && !simulate) startCompass();
  setFollow(true);
  renderGuide();
  frame();
}

function chips() {
  if (allFound()) return null;
  return el("ul", { class: "chips" }, sortedBoxes().map((b) => {
    const done = has("boxes", b.order), sel = store.data.target === b.order;
    return el("li", {}, el("button", { class: done ? "done" : "", "aria-pressed": String(sel), onclick: () => selectBox(b.order),
      "aria-label": `Signal ${b.order}${done ? ", trouvé" : ""}` }, el("span", { class: "num" }, String(b.order)), done ? "trouvé" : "signal"));
  }));
}

function renderGuide() {
  hud();
  if (store.data.atHome) return showFinal();
  if (allFound() && !store.data.homeSeen) return playHome();
  const t = target();
  radar.boxes.forEach((b) => { b.sel = !!t && b.order === t.order; b.done = has("boxes", b.order); });
  radar.line = null;
  if (!t) {
    stopBlip();
    const left = game.boxes.length - store.data.boxes.length;
    return setSheet("Guidage", [
      el("h2", {}, "Choisis un signal"),
      el("p", {}, left === game.boxes.length ? "L'ordre est libre." : `${left} signa${left > 1 ? "ux restants" : "l restant"}.`),
      chips()], { cls: "sheet--guide" });
  }
  if (t.order !== HOME && (has("opened", t.order) || has("boxes", t.order))) return renderHint(t);
  const here = has("arrived", t.order);
  const dial = el("div", { class: `compass__dial${here ? " is-here" : ""}`, id: "compass", "aria-hidden": "true" },
    el("span", { class: "compass__n", id: "compass-n" }, "N"),
    el("img", { class: "compass__arrow", id: "compass-arrow", src: ARROW_SVG, alt: "" }));
  setSheet(t.order === HOME ? "Dernier signal" : `Signal ${t.order}`, [
    el("div", { class: "guide" }, dial, el("div", { class: "guide__info" },
      here ? el("button", { class: "btn btn--big", id: "arrived", onclick: () => openSignal(t) }, "Arrivée à destination")
        : el("div", { class: "readout", id: "next-dist" }, "…"),
      el("p", { id: "guide-text" }))),
    el("div", { id: "gps-help", role: "status" }),
    chips()], { cls: "sheet--guide" });
  updateGuide();
}

/** She pressed "Arrivée à destination": the hint for a box, the end for the house. */
function openSignal(t) {
  unlockAudio(); stopBlip();
  if (t.order === HOME) { store.data.atHome = true; store.save(); return showFinal(); }
  mark("opened", t.order);
  beep("lock"); vibrate([60, 40, 60]);
  renderGuide();
  const h = $("hint-text"); if (h) scramble(h, h.textContent, 700, "ABCDEFGHJKMNPQRSTVWXYZ#%");
}

function renderHint(t) {
  stopBlip();
  const found = has("boxes", t.order);
  setSheet(`Signal ${t.order}`, [
    el("h2", { class: "found-h" }, "INDICE"),
    el("p", { class: "clue", id: "hint-text" }, t.hint || "Fouille les environs."),
    found ? null : el("button", { class: "btn btn--big", id: "found", onclick: () => {
      mark("boxes", t.order);
      store.data.target = null; store.save();
      beep("found"); vibrate([80, 60, 160]); say(`Signal ${t.order} trouvé.`);
      renderGuide();
      if (!allFound()) frame();
    } }, "Boîte trouvée"),
    chips()], { cls: "sheet--guide sheet--hint" });
}

/** The last box is found: the circle closes in on the house, which starts to blip. */
async function playHome() {
  stopBlip();
  radar.boxes.forEach((b) => { b.done = true; b.sel = false; });
  radar.line = null;
  setSheet("Guidage", [el("h2", {}, "Signaux réunis"), el("p", {}, "Convergence du cercle…")], { cls: "sheet--guide" });
  const wasSlow = radar.slow; radar.slow = false;
  map.flyToBounds(circleBounds(blocks[last()]).pad(0.06), { ...pad(), duration: reduced ? 0 : 1.2 });
  await wait(reduced ? 200 : 1700);
  const ms = reduced ? 1 : 3200;
  for (const c of radar.circles) c.shrink = { t0: performance.now(), dur: ms };
  if (!reduced) for (let i = 0; i < 8; i++) { beep("tick"); await wait(ms / 8); }
  store.data.homeSeen = true; store.save();
  closeCircle();
  beep("found"); vibrate([100, 80, 100, 80, 300]);
  say("Le cercle s'est refermé : dernier signal.");
  await wait(reduced ? 0 : 1400);
  radar.slow = wasSlow;
  nearSince = 0; setFollow(true);
  renderGuide();
  frame();
}

function closeCircle() {
  const h = blocks[last()];
  radar.circles = [];
  radar.dots = [{ lat: h.lat, lon: h.lon, born: performance.now(), sel: true }];
}

// arrow pointing up, in the signal red (an SVG data image; rotated by the compass)
const ARROW_SVG = "data:image/svg+xml," + encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'>" +
  "<polygon fill='#d7263d' points='10,0 18,10 12.5,10 12.5,20 7.5,20 7.5,10 2,10'/></svg>");

const DIRS = ["le nord", "le nord-est", "l'est", "le sud-est", "le sud", "le sud-ouest", "l'ouest", "le nord-ouest"];

function bearing(a, b) {
  const r = Math.PI / 180, [la1, lo1, la2, lo2] = [a[0] * r, a[1] * r, b[0] * r, b[1] * r];
  const y = Math.sin(lo2 - lo1) * Math.cos(la2);
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(lo2 - lo1);
  return (Math.atan2(y, x) / r + 360) % 360;
}

/** "857 m", to the metre: she watches it go down. */
const fmtLeft = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2).replace(".", ",")} km`);

/** Distance in a straight line, arrow, blip when close, arrival. Runs at every new position and every turn of the phone. */
function updateGuide() {
  const t = target();
  if (!t || !$("compass")) return stopBlip();
  help(t);
  if (!lastFix) {
    if ($("next-dist")) $("next-dist").textContent = "…";
    $("guide-text").textContent = gpsProblem || !(gpsWatch || simulate) ? "Position inconnue." : "Recherche de la position…";
    $("compass").classList.add("is-lost");
    return;
  }
  $("compass").classList.remove("is-lost");
  const d = dist(lastFix, [t.lat, t.lon]), b = bearing(lastFix, [t.lat, t.lon]);
  radar.line = [lastFix, [t.lat, t.lon]];
  // no phone position is exact to the metre: "arrived" is as close as this one can tell
  const reach = t.order === HOME ? Math.max(20, Math.min(35, lastAcc || 0)) : Math.max(10, Math.min(20, lastAcc || 0));
  const here = has("arrived", t.order);
  if (!here && d <= reach) {
    mark("arrived", t.order);
    beep("found"); vibrate([100, 60, 100, 60, 250]); say("Arrivée à destination.");
    return renderGuide();
  }
  if (here && d > 100) { // a position jump, or she left: back to the arrow
    store.data.arrived = store.data.arrived.filter((x) => x !== t.order); store.save();
    return renderGuide();
  }
  if ($("next-dist")) $("next-dist").textContent = fmtLeft(d);
  // with a compass the arrow points for real; without, the dial is a map with north at the top
  const want = heading == null ? b : b - heading;
  arrowTurn += ((want - arrowTurn) % 360 + 540) % 360 - 180;
  $("compass-arrow").style.transform = `rotate(${arrowTurn}deg)`;
  $("compass-n").style.transform = `rotate(${heading == null ? 0 : -heading}deg)`;
  const acc = lastAcc > 15 ? ` Précision ± ${Math.round(lastAcc)} m.` : "";
  $("guide-text").textContent = fr(here ? "Signal à portée." : d <= NEAR ? `Signal tout proche.${acc}`
    : `Vers ${DIRS[Math.round(b / 45) % 8]}${heading == null ? " (nord en haut)" : ""}, en ligne droite.${acc}`);
  if (d <= NEAR && !here) { nearSince ||= Date.now(); startBlip(d); } else stopBlip();
}

/** The nearer, the faster: a beep, a buzz and a pulse of the dial. */
let blipGap = 1500;
function startBlip(d) {
  blipGap = 350 + 1250 * Math.max(0, Math.min(1, (d - 10) / (NEAR - 10)));
  const b = radar.boxes.find((x) => x.sel); if (b) b.near = true;
  if (blipTimer) return;
  const go = () => {
    beep("blip"); vibrate(25);
    const c = $("compass");
    if (c) { c.classList.remove("blip"); void c.offsetWidth; c.classList.add("blip"); }
    blipTimer = setTimeout(go, blipGap);
  };
  go();
}
function stopBlip() {
  clearTimeout(blipTimer); blipTimer = null;
  radar.boxes.forEach((b) => { b.near = false; });
}

/** Below the arrow, only when something is wrong: no position, or one too vague to "arrive". */
function help(t) {
  const box = $("gps-help");
  if (!box || has("arrived", t.order)) return;
  const off = !gpsWatch && !simulate;
  const stuck = gpsProblem || off || (lastFix && nearSince && Date.now() - nearSince > 45000);
  const turnOn = compassOff && !off && !simulate;
  const state = `${gpsProblem}|${off}|${!!stuck}|${turnOn}`;
  if (box.dataset.state === state) return;
  box.dataset.state = state;
  box.replaceChildren(...[
    gpsProblem ? el("p", {}, gpsProblem) : null,
    off ? el("button", { class: "btn btn--small", onclick: () => { unlockAudio(); startCompass(); startGps(); } }, "Activer le GPS") : null,
    turnOn ? el("button", { class: "btn btn--small", id: "compass-on", onclick: startCompass }, "Activer la boussole") : null,
    stuck ? manualArrival(t) : null].filter(Boolean));
}

/** The way out if the GPS fails (two taps, so that it is never pressed by accident). */
function manualArrival(t) {
  let armed = false;
  const b = el("button", { class: "btn btn--ghost btn--small", id: "manual", onclick: () => {
    if (!armed) { armed = true; b.textContent = "Confirmer l'arrivée"; setTimeout(() => { armed = false; b.textContent = "Arrivée manuelle"; }, 6000); return; }
    mark("arrived", t.order);
    openSignal(t);
  } }, "Arrivée manuelle");
  return b;
}

function onOrientation(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === "number") h = e.webkitCompassHeading;          // iPhone
  else if (e.absolute && typeof e.alpha === "number") h = (360 - e.alpha) % 360;        // Android
  if (h == null) return;
  const first = heading == null;
  heading = (h + (screen.orientation?.angle || 0)) % 360;
  // compasses send up to 60 values a second: 10 are enough for the eye and for the battery
  if (!first && performance.now() - turnedAt < 100) return;
  turnedAt = performance.now();
  updateGuide();
}
let turnedAt = 0;

async function startCompass() {
  stopCompass();
  try {
    const D = window.DeviceOrientationEvent;
    if (D && typeof D.requestPermission === "function" && (await D.requestPermission()) !== "granted") { compassOff = true; return updateGuide(); }
  } catch { compassOff = true; return updateGuide(); }   // asked without a tap (after a reload): the button below the arrow asks again
  compassOff = false;
  addEventListener("deviceorientationabsolute", onOrientation);
  addEventListener("deviceorientation", onOrientation);
}

function stopCompass() {
  removeEventListener("deviceorientationabsolute", onOrientation);
  removeEventListener("deviceorientation", onOrientation);
  heading = null;
}

/** Keep the screen on while she walks with the GPS on. */
async function keepAwake(on) {
  try {
    if (on && !wakeLock && "wakeLock" in navigator && document.visibilityState === "visible") {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { wakeLock = null; }
}
document.addEventListener("visibilitychange", () => { if (gpsWatch && document.visibilityState === "visible") keepAwake(true); });

function stopGps() {
  if (gpsWatch) navigator.geolocation.clearWatch(gpsWatch);
  gpsWatch = null; radar.me = null; radar.line = null; lastFix = null; radar.slow = false; stopBlip();
  store.data.gps = false; store.save();
  setFollow(true);
  stopCompass(); keepAwake(false);
}

/** A new position, from the GPS (or from a tap on the map in the owner's test). */
let firstFix = true;
function onFix({ latitude, longitude, accuracy }) {
  lastFix = [latitude, longitude]; lastAcc = accuracy; gpsProblem = "";
  radar.me = { lat: latitude, lon: longitude, acc: accuracy };
  updateGuide();
  if (!target()) return;
  if (firstFix) { firstFix = false; frame(); } else followMe();
}

function startGps() {
  if (gpsWatch) return;
  if (!("geolocation" in navigator)) { gpsProblem = "Ce téléphone ne donne pas sa position."; return updateGuide(); }
  gpsProblem = ""; firstFix = true;
  keepAwake(true);
  store.data.gps = true; store.save(); // the page may be reloaded on the way: the GPS then comes back by itself
  radar.slow = true;                   // saves battery
  setFollow(true);
  gpsWatch = navigator.geolocation.watchPosition((p) => onFix(p.coords), (err) => {
    // a weak signal under the trees is temporary: keep listening; only a refusal stops it
    if (err.code !== 1) gpsProblem = "Position introuvable pour l'instant : la recherche continue (mieux à découvert).";
    else { stopGps(); gpsProblem = "Position refusée. Autorise la localisation pour ce site dans les réglages du navigateur."; }
    updateGuide();
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
}

// The final heart, built like her paper puzzle: 6 polyomino pieces on a 7 x 6 grid.
// Each letter is one piece; the last one (F, the tip) is the red one.
const HEART = [
  ".AA.BB.",
  "AACCCBB",
  "ADDCEEB",
  ".DDDEE.",
  "..FFF..",
  "...F...",
];
const HEART_ORDER = ["A", "B", "C", "D", "E", "F"];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The end: a short mission log, the heart assembling piece by piece, then the owner's message.
 *  The full show plays once; afterwards (reload, "Revoir") everything is shown at once. */
let finalPlaying = false;
async function showFinal() {
  if (gpsWatch) stopGps(); // the walk is over
  if (finalPlaying) return; // already playing (the walk panel and a reload can both ask for it)
  setSheet("Guidage", el("p", {}, "Tous les signaux sont réunis."), { min: true });
  const log = $("final-log"), heart = $("final-heart"), msg = $("final-msg"), h = $("final-h"), btn = $("final-map");
  const lines = [`> ${game.days.length} transmissions déchiffrées`,
    `> ${game.boxes.length} signaux sur ${game.boxes.length} retrouvés`, "> dernier signal atteint", "> fin de mission"];
  const text = blocks[last()].final_message || "";
  // a paper gap only where two different pieces meet, so each piece reads as one solid shape
  const at = (r, c) => HEART[r]?.[c] ?? ".";
  const edges = (r, c, p) => [[-1, 0, "0 2px"], [1, 0, "0 -2px"], [0, -1, "2px 0"], [0, 1, "-2px 0"]]
    .filter(([dr, dc]) => at(r + dr, c + dc) !== p).map(([, , o]) => `inset ${o} 0 0 var(--paper)`).join(",") || "none";
  heart.replaceChildren(...HEART.flatMap((row, r) => [...row].map((p, c) => p === "." ? null
    : el("i", { class: `p${p}${p === "F" ? " hot" : ""}`, style: `grid-area:${r + 1}/${c + 1};box-shadow:${edges(r, c, p)}` }))).filter(Boolean));
  const pieces = (p) => heart.querySelectorAll(`.p${p}`);
  const full = !store.data.finalSeen && !reduced;
  log.replaceChildren(); msg.textContent = "";
  // hidden but keeping their space, so nothing jumps while the end plays
  h.style.visibility = btn.style.visibility = full ? "hidden" : "";
  btn.hidden = false; heart.classList.remove("beat");
  showScreen("final", true);
  if (!full) {
    log.append(...lines.map((l) => el("div", {}, l)));
    heart.querySelectorAll("i").forEach((i) => i.classList.add("in"));
    heart.classList.add("beat");
    msg.textContent = text;
    return;
  }
  finalPlaying = true;
  for (const l of lines) { log.append(el("div", {}, l)); beep("tick"); await wait(520); }
  await wait(300);
  for (const p of HEART_ORDER) {
    pieces(p).forEach((i) => i.classList.add("in"));
    await wait(520);
    beep(p === "F" ? "found" : "lock");
    if (p === "F") vibrate([60, 80, 60, 80, 240]);
    await wait(p === "F" ? 500 : 220);
  }
  heart.classList.add("beat");
  h.style.visibility = ""; say("Transmission terminée.");
  await wait(700);
  for (let i = 1; i <= text.length; i++) {
    msg.textContent = text.slice(0, i);
    if (text[i - 1] !== " " && i % 2) beep("tick");
    await wait(/[.,!?\n]/.test(text[i - 1]) ? 260 : 45);
  }
  store.data.finalSeen = true; store.save();
  await wait(500);
  btn.hidden = false; btn.style.visibility = "";
  finalPlaying = false;
}

// ---------------------------------------------------------------- menu

const STANDALONE = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let installEvt = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; });

function setupInstall() {
  if (STANDALONE) { $("install-sec").hidden = true; return; }
  $("install-sec").hidden = false;
  $("install-btn").hidden = !installEvt;
  $("install-how").textContent = installEvt ? ""
    : IOS && PHONE ? "Dans Safari : bouton Partager (carré avec une flèche), puis « Sur l'écran d'accueil ». Fais-le avant d'entrer ta clé : l'app installée ne voit pas ce qui a été fait dans Safari."
    : IOS ? "Dans Safari : bouton Partager (carré avec une flèche), puis « Sur l'écran d'accueil ». L'app installée ne reprend pas ta progression : recopie d'abord ton code de reprise ci-dessous, puis colle-le dans l'app."
    : "Dans le menu du navigateur (⋮) : « Ajouter à l'écran d'accueil » ou « Installer l'application ».";
}

/** Countdown page: she needs her iPad from the first day on, with the site on its home screen. */
function setupGate(first) {
  const day = new Date(first).toLocaleDateString("fr-BE", { day: "numeric", month: "long" }).replace(" ", "\u00a0");
  $("gate-need").textContent = STANDALONE && !PHONE ? `Décodeur installé. À partir du ${day}, garde cet iPad à portée de main.`
    : `À partir du ${day}, il te faudra ton iPad. Installe-y le décodeur.`;
  $("gate-install").hidden = STANDALONE;
  $("how-ios").hidden = !IOS; $("how-other").hidden = IOS;
  $("gate-install").onclick = async () => {
    if (!installEvt) { $("how").showModal(); return; }
    const evt = installEvt; installEvt = null;          // Android: the phone's own question, once
    evt.prompt();
  };
}

function openMenu() {
  setupInstall();
  $("sound-btn").textContent = sound.on ? "Son : activé" : "Son : coupé";
  $("sound-btn").setAttribute("aria-pressed", String(sound.on));
  $("resume-sec").hidden = PHONE; // the phone moves on with the trace key only
  $("resume-out").textContent = encodeResume(store.data);
  $("resume-msg").textContent = "";
  $("menu").showModal();
}

/** Hidden door to the owner's settings page: press and hold the "Décodeur" title for 3 seconds. */
function wireSecret() {
  let timer = null;
  const stop = () => clearTimeout(timer);
  for (const t of document.querySelectorAll(".hud__name, .gate__name")) {
    t.addEventListener("pointerdown", () => { stop(); timer = setTimeout(() => { location.href = "settings.html"; }, 3000); });
    for (const ev of ["pointerup", "pointerleave", "pointercancel"]) t.addEventListener(ev, stop);
    t.addEventListener("contextmenu", (e) => e.preventDefault());
  }
}

function wireMenu() {
  $("menu-btn").onclick = openMenu;
  $("install-btn").onclick = async () => {
    if (!installEvt) return;
    installEvt.prompt();
    await installEvt.userChoice.catch(() => null);
    installEvt = null; setupInstall();
  };
  $("sound-btn").onclick = () => {
    sound.on = !sound.on; store.data.sound = sound.on; store.save();
    $("sound-btn").textContent = sound.on ? "Son : activé" : "Son : coupé";
    $("sound-btn").setAttribute("aria-pressed", String(sound.on));
    if (sound.on) beep("ping");
  };
  $("resume-copy").onclick = async () => {
    try { await navigator.clipboard.writeText($("resume-out").textContent); $("resume-msg").textContent = "Code copié."; }
    catch { $("resume-msg").textContent = "Copie impossible : recopie le code à la main."; }
  };
  groupBy4($("resume-in"));
  $("resume-go").onclick = () => {
    const d = decodeResume($("resume-in").value, game.days.length);
    if (!d) { $("resume-msg").textContent = "Code invalide : vérifie chaque caractère."; return; }
    Object.assign(store.data, d, { booted: true }); store.save();
    location.reload();
  };
  if (TEST) {
    $("test-tools").hidden = false;
    $("palettes").append(...["ink", "phosphor", "mac"].map((p) =>
      el("button", { class: "btn btn--small btn--ghost", onclick: () => { store.data.palette = p; store.save(); setPalette(p); } }, p)));
    $("answers").append(el("p", {}, "Réponses de test :"), el("ul", {}, (game.test_answers || []).map((a, i) =>
      el("li", {}, `${code(i)} : ${radiusText(Number(a.radius))} km · ${a.place}`))));
    $("sim-btn").hidden = !PHONE;
    $("sim-btn").onclick = () => {
      simulate = !simulate;
      $("sim-btn").textContent = simulate ? "Position simulée : touche la carte" : "Simuler ma position";
      if (gpsWatch) stopGps();
      if (simulate && blocks[last()]) { heading = null; onFix({ latitude: blocks[last()].lat, longitude: blocks[last()].lon, accuracy: 5 }); }
      $("menu").close();
      if (store.data.route) { renderGuide(); frame(); }
    };
    $("reset-btn").onclick = () => { store.reset(); location.reload(); };
  }
  $("sheet-handle").onclick = () => setMin(!$("sheet").classList.contains("is-min"));
  $("key-copy").onclick = async () => {
    try { await navigator.clipboard.writeText($("key-out").dataset.key); $("key-msg").textContent = "Clé copiée."; }
    catch { $("key-msg").textContent = "Copie impossible : recopie la clé à la main."; }
  };
  $("key-close").onclick = () => { showScreen("key", false); renderSignals(); };
  $("final-map").onclick = () => {
    showScreen("final", false);
    setSheet("Guidage", [el("p", {}, "Tous les signaux sont réunis."),
      el("button", { class: "btn btn--ghost", onclick: showFinal }, "Revoir le message")]);
    $("sheet-handle").focus();
  };
}

// ---------------------------------------------------------------- start

async function boot() {
  if (store.data.booted || reduced) return;
  const scr = $("boot"), log = $("boot-log");
  showScreen("boot", true);
  const lines = ["DÉCODEUR 1.0", "initialisation du récepteur…", "calibrage des antennes… ok",
                 "7 transmissions annoncées", "écoute des fréquences…"];
  for (const l of lines) {
    log.append(el("div", {}, `> ${l}`));
    await new Promise((r) => setTimeout(r, 380));
  }
  $("boot-go").hidden = false;
  $("boot-code").hidden = PHONE;
  showScreen("boot", true); // focus the button now that it is visible
  const withCode = await new Promise((r) => { $("boot-go").onclick = () => r(false); $("boot-code").onclick = () => r(true); });
  unlockAudio(); beep("ping");
  store.data.booted = true; store.save();
  showScreen("boot", false);
  if (withCode) { openMenu(); $("resume-in").focus(); }
}

async function main() {
  // the panel title takes the focus by script: its frame is only drawn for keyboard users
  addEventListener("keydown", (e) => { if (e.key === "Tab") document.documentElement.classList.add("kbd"); });
  addEventListener("pointerdown", () => document.documentElement.classList.remove("kbd"));
  if (OWNER_TOOLS) wireSecret();
  // offline helper (not during automated tests, where it would hide the mocked network)
  if ("serviceWorker" in navigator && !navigator.webdriver && location.protocol === "https:")
    navigator.serviceWorker.register("sw.js").catch(() => { /* plays fine without it */ });
  try {
    if (TEST_FILE === "preview") game = JSON.parse(localStorage.getItem(PREVIEW_KEY));
    else game = await (await fetch(DATA_URL, { cache: "no-cache" })).json();
    if (!game?.days) throw new Error("no game");
  } catch { game = null; }
  // too early: only the countdown. At the hour, the page reloads itself and so gets the newest site and game
  const first = !game ? (TEST ? 0 : openTime(START)) : game.date_lock ? openTime(game.days[0].date) : 0;
  if (Date.now() < first) { setupGate(first); showGate(first, { colors: cssColors(), reduced, onOpen: () => location.reload() }); return; }
  if (!game) {
    $("hud-status").textContent = "Liaison perdue";
    setSheet("Liaison perdue", [el("p", {}, "Le décodeur n'a pas reçu ses données. Vérifie la connexion, puis réessaie."),
      el("button", { class: "btn btn--big", onclick: () => location.reload() }, "Réessayer")]);
    return;
  }
  // a forced phone view keeps its own progress, so the owner can test both sides in one browser
  // a rehearsal build keeps its own progress, so nothing carries over into the real game on the same device
  store = new Store(TEST ? `radar.${TEST_FILE}${DEVICE === "phone" ? ".phone" : ""}.v1` : game.rehearsal ? "radar.rehearsal.v1" : "radar.v1",
    game.days.length);
  sound.on = store.data.sound !== false;
  if (TEST) $("hud-test").hidden = false;
  if (store.data.palette) setPalette(store.data.palette);

  map = L.map("map", { zoomControl: true, minZoom: 5, maxZoom: game.zoom_cap, zoomSnap: 1, worldCopyJump: false,
                       attributionControl: true }).setView([50.3, 5.4], 7);
  map.zoomControl.setPosition("topright");
  map.attributionControl.setPrefix(false);
  $("recenter").onclick = () => { setFollow(true); frame(); };
  map.on("dragstart", () => { if (gpsWatch) setFollow(false); });
  map.on("click", (e) => { if (simulate) onFix({ latitude: e.latlng.lat, longitude: e.latlng.lng, accuracy: 5 }); });
  tiles = createDitherLayer(tileColors).addTo(map);
  names = createDitherLayer(tileColors, SOURCES.labels, { maxZoom: 14, zIndex: 5 }).addTo(map);
  if (TEST) {
    window.__map = map;
    window.__detail = () => { detail ||= createDitherLayer(tileColors, SOURCES.osm, { minZoom: 15 }).addTo(map); };
  }
  radar = new Radar(map, $("radar"));
  if (TEST) { window.__radar = radar; window.__game = () => game; }
  WIDE.addEventListener("change", () => setMin(false));
  radar.setColors(cssColors());
  radar.start();
  wireMenu();

  await boot();

  await restore();
  if (game.boxes && store.data.found[last()]) {
    if (store.data.route) finishRoute(false);
    else if (!PHONE && store.data.d7 >= 1) replay(false);
  }
  if (!store.data.route) renderList();
  if (store.data.route && store.data.gps && !store.data.atHome) { // reloaded on the way
    startGps();
    startCompass();
    // an iPhone only gives its compass after a tap: the first one, anywhere, asks again
    addEventListener("click", () => { if (gpsWatch && heading == null) startCompass(); }, { once: true });
  }
  startLink();
  if (store.data.route) return;
  const doneK = store.data.found.lastIndexOf(true);
  if (store.data.d7 >= 1) requestAnimationFrame(() => overview(false));
  else if (doneK >= 0) focusDay(doneK);
}

/** Decrypt every day already unlocked and put its circle back on the map. */
async function restore() {
  for (let k = 0; k < game.days.length; k++) {
    if (!store.data.radii[k]) break;
    const blk = await decryptDay(game.days[k], dayPassword(k, store.data.radii, game.days.length), game.kdf);
    if (!blk) { store.data.radii[k] = null; store.data.found[k] = false; break; }
    blocks[k] = blk;
    if (store.data.found[k]) addDayToRadar(k, false);
  }
  const fin = blocks[last()];
  if (fin && store.data.found[last()]) game.boxes = fin.boxes;
}

main();
