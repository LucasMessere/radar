// Radar: the daily flow. Enter the radius -> decrypt the day -> search the place -> circle,
// crossings -> on the last day, the tablet finds the signals and the trace and gives a key;
// the phone takes the key and guides the walk with live GPS.

import { decryptDay, dayPassword, normRadius } from "./crypto.js";
import { createDitherLayer, hexToRgb, SOURCES } from "./dither.js";
import { Radar } from "./radar.js";
import { Store, encodeResume, decodeResume } from "./state.js";
import { searchAll, suggest } from "./search.js";
import { beep, sound, unlockAudio } from "./audio.js";
import { dist, fmtDist } from "./geo.js";
import { matchesWords } from "./words.js";
import { encodeTrace, decodeTrace } from "./trace.js";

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
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const WIDE = matchMedia("(min-width: 768px)"); // PC / iPad: side panel instead of bottom sheet
// Phone or tablet. The phone never solves anything: it shows the countdown to the last piece,
// then walks with the key made on the tablet. Decided by screen size (an iPad says it is a Mac);
// ?device=phone or ?device=tablet forces it (owner tests only).
const DEVICE = OWNER_TOOLS ? new URLSearchParams(location.search).get("device") : null;
const PHONE = DEVICE ? DEVICE === "phone" : Math.min(screen.width, screen.height) < 700;
const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

let game, store, map, radar, tiles, detail, names;
let blocks = [];
let gpsWatch = null;
let lastFix = null;
let lastAcc = null;
let heading = null;   // where the phone points (degrees from north), when it has a compass
let wakeLock = null;
const nearAlerted = new Set();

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

/** When day `iso` opens: that date at the daily opening hour (midnight unless the game says otherwise). */
function openTime(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d, game.unlock_hour || 0).getTime();
}
const hourText = () => (game.unlock_hour ? `à ${game.unlock_hour} h` : "à minuit");
const pad2 = (v) => String(v).padStart(2, "0");

function fmtDate(iso) {
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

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

function setSheet(title, body, { min = false } = {}) {
  const hadFocus = $("sheet").contains(document.activeElement) || document.activeElement === document.body;
  $("sheet-title").textContent = title;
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
    s.textContent = store.data.home === false ? "Balade : départ de la maison"
      : done >= n ? "Toutes les boîtes trouvées" : `Balade : boîte ${done + 1}/${n}`;
    return;
  }
  const k = game.days.findIndex((_, i) => status(i) !== "done");
  if (k < 0) { s.textContent = ["Cercle maison reçu", "Signaux confirmés", "Tracé trouvé", "Clé de liaison prête"][store.data.d7 || 0]; return; }
  const st = status(k);
  s.replaceChildren();
  if (st === "active") s.append(el("span", { class: "dot", "aria-hidden": "true" }), `${code(k)} reçue`);
  else if (st === "date") s.textContent = `${code(k)} le ${fmtDate(game.days[k].date)}`;
  else s.textContent = "En écoute";
}

function renderList() {
  hud();
  if (store.data.route) return renderWalk();
  if (PHONE) return renderPhone();
  if (game.boxes && store.data.found[last()]) return renderD7();
  const items = game.days.map((d, k) => {
    const st = status(k);
    const blk = blocks[k];
    const glyph = { done: "■", active: "▶", date: "·", wait: "·" }[st];
    const what = st === "done" ? `${blk?.name ?? "reçue"} · ${store.data.radii[k]} km`
      : st === "active" ? (store.data.radii[k] ? `rayon ${store.data.radii[k]} km : lieu à trouver` : "en attente du rayon")
      : st === "date" ? `s'ouvre le ${fmtDate(d.date)}`
      : game.date_lock && Date.now() < openTime(d.date) ? `le ${fmtDate(d.date)}` : `après ${code(k - 1)}`;
    return el("li", { class: st === "active" ? "is-active" : "" },
      el("button", { disabled: st === "date" || st === "wait", onclick: () => (st === "done" ? focusDay(k) : renderDay(k)) },
        el("span", { class: "code" }, code(k)), el("span", { class: "state", "aria-hidden": "true" }, glyph),
        el("span", { class: "what" }, what),
        el("span", { class: "sr-only" }, { done: "terminée", active: "à faire", date: "pas encore ouverte", wait: "verrouillée" }[st])));
  });
  const next = game.days.findIndex((_, i) => status(i) === "date");
  const firstOpen = game.days.findIndex((_, i) => status(i) !== "done");
  const cd = next >= 0 && next === firstOpen
    ? el("div", { class: "countdown" },
        el("p", {}, `Prochaine transmission : ${code(next)}, le ${fmtDate(game.days[next].date)} ${hourText()}`),
        el("div", { class: "countdown__clock", id: "countdown", "aria-hidden": "true" }, fmtCountdown(game.days[next].date)))
    : null;
  setSheet("Transmissions", [cd, el("ul", { class: "tx" }, items)]);
  watchClock(next >= 0 && next === firstOpen ? game.days[next].date : null);
}

/** Time left until day `iso` opens, as "12 j 05:12:33" or "05:12:33". */
function fmtCountdown(iso) {
  let s = Math.max(0, Math.floor((openTime(iso) - Date.now()) / 1000));
  const days = Math.floor(s / 86400); s %= 86400;
  const hms = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map(pad2).join(":");
  return days ? `${days} j ${hms}` : hms;
}

/** Same, in hours only (the phone): "143 h 12 min 05 s". */
function fmtHours(iso) {
  const s = Math.max(0, Math.floor((openTime(iso) - Date.now()) / 1000));
  return `${Math.floor(s / 3600)} h ${pad2(Math.floor((s % 3600) / 60))} min ${pad2(s % 60)} s`;
}

let clock = null;
/** Ticks the countdown every second; when the moment comes, `onOpen` runs (by default the day opens). */
function watchClock(iso, onOpen = () => { if (!store.data.route && !$("sheet-body").querySelector("form")) renderList(); else hud(); },
                    fmt = fmtCountdown) {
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
  const head = el("h2", {}, `Transmission ${code(k)}`);
  const msg = el("div", { role: "status", id: "radius-msg" });

  if (!store.data.radii[k]) {
    const input = el("input", { id: "radius", inputmode: "decimal", autocomplete: "off", placeholder: "12,4",
                                enterkeyhint: "go", "aria-describedby": "radius-help radius-msg" });
    const go = el("button", { class: "btn", type: "submit" }, "Déchiffrer");
    const form = el("form", { onsubmit: async (e) => {
      e.preventDefault();
      unlockAudio();
      const r = normRadius(input.value);
      input.removeAttribute("aria-invalid");
      if (!r) { input.setAttribute("aria-invalid", "true"); msg.replaceChildren(el("p", {}, "Écris le nombre lu dans la grille, par exemple 12,4.")); input.focus(); return; }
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
      el("p", { id: "radius-help" }, "Les 7 cases visibles donnent le jour puis le rayon."));
    setSheet(`Transmission ${code(k)}`, [back, head, form, msg]);
    setTimeout(() => input.focus(), 50);
    return;
  }

  // radius decoded: find the place
  const readout = el("div", { class: "readout" });
  scramble(readout, `${store.data.radii[k].replace(".", ",")} km`);
  const sugg = el("ul", { class: "sugg", id: "sugg", "aria-label": "Suggestions" });
  const input = el("input", { id: "place", autocomplete: "off", placeholder: "nom du lieu, adresse, ville…",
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
  setSheet(`Transmission ${code(k)}`, [back, head, el("p", {}, "Signal déchiffré. Rayon :"), readout, form, msg]);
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
// 2 = trace drawn, 3 = key given. Every stage comes back instantly after a reload.

const sortedBoxes = () => [...game.boxes].sort((a, b) => a.order - b.order);
let hits = []; // invisible map buttons over the red signals

function renderD7() {
  hud();
  if ((store.data.d7 || 0) >= 1) return renderSignals();
  setSheet("Signal J-0", [
    el("p", {}, `Le cercle maison est en place. ${radar.blobs.length} croisements à vérifier.`),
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
    { t: "> superposition du cercle maison" },
    ...blobs.map((b, i) => real.has(b.id)
      ? { t: `> intersection ${i + 1} : sur le cercle maison  CONFIRMÉE`, hot: true }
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
  if (radar.walk) b.extend(L.latLngBounds(radar.walk.pts));
  radar.dots.forEach((d) => { d.sel = false; });
  map.flyToBounds(b, { ...pad(), maxZoom: 16, duration: animate && !reduced ? 1.2 : 0 });
}

/** The circles come back one by one, J-6 to J-0; the real box spots light up as pulsing red
 *  signals with the home circle; then everything fades so only the signals and the home stand out. */
function replay(animate) {
  enableDetail();
  const now = performance.now();
  const step = reduced ? 300 : 900;
  const circles = [...radar.circles].sort((a, b) => a.id - b.id);
  circles.forEach((c, i) => { c.born = animate ? now + 800 + i * step : -1e9; });
  const homeAt = animate ? now + 800 + (circles.length - 1) * step : -1e9;
  for (const b of radar.blobs) b.fade = 0;
  radar.dots = sortedBoxes().map((b, i) => ({ lat: b.lat, lon: b.lon, born: homeAt + 1500 + i * 400, sel: false }));
  radar.dim = homeAt + 3400;
  hits.forEach((h) => h.remove());
  hits = sortedBoxes().map((b, i) => L.marker([b.lat, b.lon], {
    icon: L.divIcon({ className: "sig-hit", iconSize: [48, 48] }), title: `Signal ${i + 1}`, alt: `Signal ${i + 1}`, keyboard: true,
  }).on("click", () => showSignal(i)).addTo(map));
  if (!animate) return;
  setSheet("Signal J-0", el("p", {}, "Relecture des transmissions…"), { min: true });
  const all = blocks.reduce((bb, blk) => bb.extend(circleBounds(blk)), circleBounds(blocks[0]));
  map.flyToBounds(all, { ...pad(), duration: reduced ? 0 : 1.2 });
  circles.forEach((c, i) => setTimeout(() => beep(c.home ? "cross" : "ping"), 800 + i * step));
  setTimeout(() => map.flyToBounds(circleBounds(blocks[last()]), { ...pad(true), duration: reduced ? 0 : 1.2 }), 800 + (circles.length - 1) * step);
  setTimeout(() => beep("found"), homeAt - now + 1500);
  setTimeout(() => {
    say(`${game.boxes.length} signaux confirmés sur le cercle maison. Touche un point rouge pour l'analyser.`);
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
  const action = st === 1
    ? el("button", { class: "btn btn--big", onclick: () => { unlockAudio(); findTrace(); } }, "Relier les signaux")
    : st === 2
      ? el("button", { class: "btn btn--big", onclick: () => { unlockAudio(); showKey(true); } }, "Suivre la trace")
      : el("button", { class: "btn btn--big btn--ghost", onclick: () => showKey(false) }, "Revoir la clé");
  setSheet("Signal J-0", [
    el("p", {}, st === 1 ? `${n} signaux confirmés sur le cercle maison. Touche un point rouge pour l'analyser.`
      : `Tracé trouvé : ${traceKm()} km, de la maison à la maison, par les ${n} signaux.`),
    list,
    el("div", { class: "row" }, el("button", { class: "btn btn--ghost btn--small", onclick: () => overview() }, "Vue d'ensemble")),
    el("div", { class: "d7-action" }, action),
    st === 3 ? el("p", { class: "hint" }, "Sur ton téléphone : ouvre le radar, touche « Utiliser une trace » et entre la clé.") : null,
  ]);
}

function showSignal(i) {
  const bs = sortedBoxes(), b = bs[i];
  radar.dots.forEach((d, j) => { d.sel = j === i; });
  map.flyToBounds(L.latLngBounds([b.lat, b.lon], [b.lat, b.lon]), { ...pad(), maxZoom: 17, duration: reduced ? 0 : 1.2 });
  beep("found");
  const title = el("h2", { class: "found-h" }, "INDICE TROUVÉ");
  const back = () => { renderSignals(); overview(); };
  setSheet(`Signal ${i + 1}`, [
    el("button", { class: "btn btn--ghost btn--small", onclick: back }, "‹ Signaux"),
    title,
    el("div", { class: "coords" }, el("div", {}, dms(b.lat, "N", "S")), el("div", {}, dms(b.lon, "E", "O"))),
    b.hint ? el("p", { class: "clue" }, b.hint) : el("p", { class: "hint" }, "Pas d'indice pour ce signal."),
    el("div", { class: "row" },
      el("button", { class: "btn btn--ghost btn--small", onclick: back }, "Vue d'ensemble"),
      bs.length > 1 ? el("button", { class: "btn btn--small", onclick: () => showSignal((i + 1) % bs.length) }, "Signal suivant") : null),
  ]);
  scramble(title, "INDICE TROUVÉ", 600);
  say(`Indice trouvé, signal ${i + 1}.`);
}

/** The walk: the one drawn by the owner if there is one, else straight lines home -> boxes -> home.
 *  It always starts and ends at the home. */
function tracePts() {
  const blk = blocks[last()];
  const home = [blk.lat, blk.lon];
  if (!(blk.walk?.length > 1)) return [home, ...sortedBoxes().map((b) => [b.lat, b.lon]), home];
  const w = [...blk.walk];
  if (dist(w[0], home) > 150) w.unshift(home);
  if (dist(w[w.length - 1], home) > 150) w.push(home);
  return w;
}

function traceKm() {
  const p = tracePts();
  let m = 0;
  for (let k = 1; k < p.length; k++) m += dist(p[k - 1], p[k]);
  return (m / 1000).toFixed(1).replace(".", ",");
}

async function findTrace() {
  const n = game.boxes.length;
  const orders = [...Array(n).keys()].reduce((f, k) => f * (k + 1), 1);
  await runLog("Recherche du tracé…", [
    { t: `> ${n} signaux + point de départ` }, { t: "> relevé des sentiers et des chemins" },
    { t: "> calcul des distances à pied" }, { t: `> ${orders} ordres de passage testés` },
    { t: "> optimisation du parcours" }, { t: `> longueur : ${traceKm()} km` }, { t: "> tracé trouvé", hot: true },
  ], 5500);
  store.data.d7 = 2; store.save();
  drawTrace(true);
  renderSignals();
}

function drawTrace(animate) {
  const pts = tracePts();
  radar.walk = { pts, t0: animate ? performance.now() + 300 : -1e9, dur: 5000 };
  if (animate) {
    map.flyToBounds(L.latLngBounds(pts), { ...pad(), maxZoom: 16, duration: reduced ? 0 : 1.5 });
    setTimeout(() => beep("found"), 5300);
  }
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
    for (const l of ["compression de la trace", "chiffrement des signaux", "génération de la clé de liaison"]) {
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
// once the last one is open, it takes the key from the tablet and guides the walk.

function renderPhone() {
  hud();
  // the next sealed envelope still to open; once the last one is open, only the button stays
  const k = game.date_lock ? game.days.findIndex((d) => Date.now() < openTime(d.date)) : -1;
  const d = game.days[k];
  setSheet("Liaison mobile", [
    k < 0 ? null : el("div", { class: "countdown" },
      el("p", {}, `Prochain pli scellé : ${code(k)}, le ${fmtDate(d.date)} ${hourText()}`),
      el("div", { class: "countdown__clock", id: "countdown", "aria-hidden": "true" }, fmtHours(d.date)),
      el("p", { class: "hint" }, "Contenu : une grille codée, le cliché d'un lieu, peut-être une nouvelle consigne.")),
    el("button", { class: "btn btn--big", disabled: k >= 0, onclick: renderKeyForm }, "Utiliser une trace"),
  ]);
  setMin(false);
  watchClock(k < 0 ? null : d.date, renderPhone, fmtHours);
}

function renderKeyForm() {
  hud();
  unlockAudio();
  const input = el("input", { id: "trace-in", autocomplete: "off", autocapitalize: "characters", spellcheck: "false",
                              placeholder: "XXXX-XXXX-…", enterkeyhint: "go", "aria-describedby": "trace-msg trace-help" });
  const msg = el("div", { role: "status", id: "trace-msg" });
  const bad = (title, text) => {
    msg.replaceChildren(el("div", { class: "sys sys--bad" }, el("div", { class: "sys__title" }, title), el("p", {}, text)));
    beep("bad"); vibrate([30, 40, 30]);
  };
  const form = el("form", { onsubmit: async (e) => {
    e.preventDefault();
    const radii = decodeTrace(input.value, game.days.length);
    if (!radii) return bad("CLÉ INVALIDE", "Vérifie chaque caractère.");
    const blk = await decryptDay(game.days[last()], dayPassword(last(), radii, game.days.length), game.kdf);
    if (!blk) return bad("CLÉ REFUSÉE", "Cette trace ne correspond à aucun signal.");
    loadTrace(radii);
  } },
    el("label", { class: "lbl", for: "trace-in" }, "Clé de liaison"),
    el("div", { class: "field field--key" }, input, el("button", { class: "btn" }, "Charger")),
    msg);
  setSheet("Utiliser une trace", [
    el("button", { class: "btn btn--ghost btn--small", type: "button", onclick: renderPhone }, "‹ Retour"),
    form,
    el("p", { class: "hint", id: "trace-help" }, "Puissance de calcul insuffisante sur cet appareil : munissez-vous d'une tablette."),
  ]);
  input.focus();
}

async function loadTrace(radii) {
  const run = runLog("Réception de la trace…", [
    { t: "> clé acceptée" }, { t: `> déchiffrement des ${game.days.length} transmissions` },
    { t: "> réception de la trace" }, { t: "> guidage GPS prêt", hot: true },
  ], 3500);
  Object.assign(store.data, { radii, found: radii.map(() => true), route: true, home: false, boxes: [] });
  store.save();
  await restore();
  await run;
  finishRoute(true);
}

function finishRoute(animate) {
  const now = performance.now();
  const blk = blocks[last()];
  enableDetail();
  radar.sweep = false;
  const real = new Map(game.boxes.map((b) => [b.crossing, b]));
  for (const b of radar.blobs) {
    const box = real.get(b.id);
    if (box) b.to = { lat: box.lat, lon: box.lon, t0: animate ? now + 1200 : -1e9 };
    else if (animate) {
      const t1 = now + 300;
      const fade = () => { b.fade = Math.max(0, 1 - (performance.now() - t1) / 1500); if (b.fade > 0) requestAnimationFrame(fade); };
      requestAnimationFrame(fade);
    } else b.fade = 0;
  }
  radar.boxes = game.boxes.map((b) => ({ ...b, done: store.data.boxes.includes(b.order), born: animate ? now + 3400 : -1e9 }));
  const pts = tracePts();
  radar.walk = { pts, t0: animate ? now + 3600 : -1e9, dur: 5000 };
  const fly = () => map.flyToBounds(L.latLngBounds(pts), { ...pad(), duration: animate && !reduced ? 2.5 : 0 });
  // fly again once the walk panel is open, so the route fits the map space left (phones)
  if (animate) { fly(); setTimeout(() => { beep("found"); renderWalk(); fly(); }, 3600); }
  else { renderWalk(); requestAnimationFrame(fly); }
}

function nextBox() {
  // a walk opened with the key starts at the home
  if (store.data.home === false) { const h = blocks[last()]; return { home: true, order: 0, lat: h.lat, lon: h.lon }; }
  return [...game.boxes].sort((a, b) => a.order - b.order).find((b) => !store.data.boxes.includes(b.order));
}

function renderWalk() {
  hud();
  const nb = nextBox();
  if (!nb) return showFinal();
  const dline = el("div", { class: "readout", id: "next-dist" }, lastFix ? fmtDist(dist(lastFix, [nb.lat, nb.lon])) : "—");
  const compass = el("div", { class: "compass", id: "compass", hidden: !lastFix },
    el("div", { class: "compass__dial", "aria-hidden": "true" },
      el("span", { class: "compass__n", id: "compass-n" }, "N"),
      el("img", { class: "compass__arrow", id: "compass-arrow", src: ARROW_SVG, alt: "" })),
    el("p", { id: "compass-text" }));
  const gpsBtn = el("button", { class: "btn btn--ghost", onclick: toggleGps, "aria-pressed": String(!!gpsWatch) },
    gpsWatch ? "Ne plus me localiser" : "Me localiser");
  const foundBtn = nb.home ? el("button", { class: "btn", onclick: arriveHome }, "Je suis à la maison ✓")
    : el("button", { class: "btn", onclick: () => {
    store.data.boxes.push(nb.order); store.save();
    const rb = radar.boxes.find((b) => b.order === nb.order); if (rb) rb.done = true;
    beep("found"); vibrate([80, 60, 160]); say(`Boîte ${nb.order} trouvée.`);
    renderWalk();
  } }, `Boîte n°${nb.order} trouvée ✓`);
  const list = el("ul", { class: "boxes" }, [...game.boxes].sort((a, b) => a.order - b.order).map((b) =>
    el("li", { class: store.data.boxes.includes(b.order) ? "done" : "" }, el("span", { class: "num" }, String(b.order)),
      el("span", { class: "lab" }, store.data.boxes.includes(b.order) ? "trouvée" : b.order === nb.order ? "prochaine" : "à venir"))));
  setSheet("Balade", [
    el("div", { class: "next" }, el("h2", {}, nb.home ? "Départ : la maison" : `Boîte n°${nb.order}`), dline),
    compass,
    nb.home ? el("p", {}, "La trace part de la maison : rejoins-la pour commencer.")
      : nb.hint ? el("p", {}, `Indice : ${nb.hint}`) : null,
    el("div", { class: "row" }, gpsBtn, foundBtn),
    list,
    el("p", { id: "gps-msg", role: "status" }, gpsWatch ? "" : "Active « Me localiser » pour voir la distance et la direction."),
  ]);
  updateGuide();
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

/** Distance, direction arrow and "you are close" alert for the next box. */
function updateGuide() {
  const nb = nextBox();
  if (!nb || !lastFix) return;
  const d = dist(lastFix, [nb.lat, nb.lon]);
  const b = bearing(lastFix, [nb.lat, nb.lon]);
  if (nb.home && d < 40) return arriveHome();
  if ($("next-dist")) $("next-dist").textContent = fmtDist(d);
  const box = $("compass");
  if (!box) return;
  box.hidden = false;
  // with a compass the arrow points for real; without, the dial is a map with north at the top
  const rot = heading == null ? b : b - heading;
  $("compass-arrow").style.transform = `rotate(${rot}deg)`;
  $("compass-n").style.transform = `rotate(${heading == null ? 0 : -heading}deg)`;
  const acc = lastAcc ? ` (précision ± ${Math.round(lastAcc)} m)` : "";
  $("compass-text").textContent = d < 25
    ? `Tu es tout près : cherche autour de toi${acc}.`
    : `Vers ${DIRS[Math.round(b / 45) % 8]}${heading == null ? ", nord en haut" : ""}${acc}.`;
  if (d < 25 && !nearAlerted.has(nb.order)) {
    nearAlerted.add(nb.order);
    beep("cross"); vibrate([100, 60, 100, 60, 200]);
    say(`Tu es à moins de 25 mètres de la boîte ${nb.order}.`);
  }
}

function arriveHome() {
  store.data.home = true; store.save();
  beep("found"); vibrate([80, 60, 160]);
  say("Départ validé. Cap sur la boîte 1.");
  renderWalk();
}

function onOrientation(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === "number") h = e.webkitCompassHeading;          // iPhone
  else if (e.absolute && typeof e.alpha === "number") h = (360 - e.alpha) % 360;        // Android
  if (h == null) return;
  heading = (h + (screen.orientation?.angle || 0)) % 360;
  updateGuide();
}

async function startCompass() {
  try {
    const D = window.DeviceOrientationEvent;
    if (D && typeof D.requestPermission === "function" && (await D.requestPermission()) !== "granted") return;
  } catch { return; }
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

function toggleGps() {
  unlockAudio();
  if (gpsWatch) {
    navigator.geolocation.clearWatch(gpsWatch); gpsWatch = null; radar.me = null; lastFix = null;
    stopCompass(); keepAwake(false);
    return renderWalk();
  }
  startCompass(); // asks the iPhone for the compass now, while the tap still counts as her choice
  keepAwake(true);
  if (!("geolocation" in navigator)) { $("gps-msg").textContent = "Ce téléphone ne donne pas sa position."; return; }
  let first = true;
  gpsWatch = navigator.geolocation.watchPosition((p) => {
    lastFix = [p.coords.latitude, p.coords.longitude];
    lastAcc = p.coords.accuracy;
    radar.me = { lat: lastFix[0], lon: lastFix[1], acc: p.coords.accuracy };
    if ($("gps-msg")?.textContent.startsWith("Position introuvable")) $("gps-msg").textContent = "";
    if (first) { first = false; map.flyTo(lastFix, Math.max(map.getZoom(), 16), { duration: reduced ? 0 : 1 }); }
    updateGuide();
  }, (err) => {
    const m = $("gps-msg");
    if (m) m.textContent = err.code === 1
      ? "Position refusée. Autorise la localisation pour ce site dans les réglages du navigateur."
      : "Position introuvable pour l'instant : le radar continue de chercher (mieux à découvert).";
    // a weak signal under the trees is temporary: keep listening; only a refusal stops it
    if (err.code !== 1) return;
    navigator.geolocation.clearWatch(gpsWatch); gpsWatch = null;
    stopCompass(); keepAwake(false);
    renderWalk();
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  renderWalk();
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

function walkKm() {
  const w = blocks[last()]?.walk;
  if (!w || w.length < 2) return null;
  let m = 0;
  for (let k = 1; k < w.length; k++) m += dist(w[k - 1], w[k]);
  return (m / 1000).toFixed(1).replace(".", ",");
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The end: a short mission log, the heart assembling piece by piece, then the owner's message.
 *  The full show plays once; afterwards (reload, "Revoir") everything is shown at once. */
let finalPlaying = false;
async function showFinal() {
  if (finalPlaying) return; // already playing (the walk panel and a reload can both ask for it)
  setSheet("Balade", el("p", {}, "Toutes les boîtes sont trouvées."), { min: true });
  const log = $("final-log"), heart = $("final-heart"), msg = $("final-msg"), h = $("final-h"), btn = $("final-map");
  const km = walkKm();
  const lines = [`> ${game.days.length} transmissions déchiffrées`,
    `> ${game.boxes.length} boîtes sur ${game.boxes.length} récupérées`,
    km ? `> balade : ${km} km` : null, "> fin de mission"].filter(Boolean);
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

function openMenu() {
  setupInstall();
  $("sound-btn").textContent = sound.on ? "Son : activé" : "Son : coupé";
  $("sound-btn").setAttribute("aria-pressed", String(sound.on));
  $("resume-sec").hidden = PHONE; // the phone moves on with the trace key only
  $("resume-out").textContent = encodeResume(store.data);
  $("resume-msg").textContent = "";
  $("menu").showModal();
}

/** Hidden door to the owner's settings page: press and hold the "Radar" title for 3 seconds. */
function wireSecret() {
  const t = document.querySelector(".hud__name");
  let timer = null;
  const stop = () => clearTimeout(timer);
  t.addEventListener("pointerdown", () => { stop(); timer = setTimeout(() => { location.href = "settings.html"; }, 3000); });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) t.addEventListener(ev, stop);
  t.addEventListener("contextmenu", (e) => e.preventDefault());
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
      el("li", {}, `${code(i)} : ${a.radius} km · ${a.place}`))));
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
    setSheet("Balade", [el("p", {}, "Toutes les boîtes sont trouvées."),
      el("button", { class: "btn btn--ghost", onclick: showFinal }, "Revoir le message")]);
    $("sheet-handle").focus();
  };
}

// ---------------------------------------------------------------- start

async function boot() {
  if (store.data.booted || reduced) return;
  const scr = $("boot"), log = $("boot-log");
  showScreen("boot", true);
  const lines = ["RADAR 1.0", "initialisation du récepteur…", "calibrage des antennes… ok",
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
  if (OWNER_TOOLS) wireSecret();
  // offline helper (not during automated tests, where it would hide the mocked network)
  if ("serviceWorker" in navigator && !navigator.webdriver && location.protocol === "https:")
    navigator.serviceWorker.register("sw.js").catch(() => { /* plays fine without it */ });
  try {
    if (TEST_FILE === "preview") game = JSON.parse(localStorage.getItem(PREVIEW_KEY));
    else game = await (await fetch(DATA_URL, { cache: "no-cache" })).json();
    if (!game?.days) throw new Error("no game");
  } catch {
    $("hud-status").textContent = "Données introuvables";
    return;
  }
  // a forced phone view keeps its own progress, so the owner can test both sides in one browser
  store = new Store(TEST ? `radar.${TEST_FILE}${DEVICE === "phone" ? ".phone" : ""}.v1` : "radar.v1", game.days.length);
  sound.on = store.data.sound !== false;
  if (TEST) $("hud-test").hidden = false;
  if (store.data.palette) setPalette(store.data.palette);

  map = L.map("map", { zoomControl: true, minZoom: 5, maxZoom: game.zoom_cap, zoomSnap: 1, worldCopyJump: false,
                       attributionControl: true }).setView([50.3, 5.4], 7);
  map.zoomControl.setPosition("topright");
  tiles = createDitherLayer(tileColors).addTo(map);
  names = createDitherLayer(tileColors, SOURCES.labels, { maxZoom: 14, zIndex: 5 }).addTo(map);
  if (TEST) {
    window.__map = map;
    window.__detail = () => { detail ||= createDitherLayer(tileColors, SOURCES.osm, { minZoom: 15 }).addTo(map); };
  }
  radar = new Radar(map, $("radar"));
  WIDE.addEventListener("change", () => setMin(false));
  radar.setColors(cssColors());
  radar.start();
  wireMenu();

  await boot();

  await restore();
  if (game.boxes && store.data.found[last()]) {
    if (store.data.route) finishRoute(false);
    else if (!PHONE && store.data.d7 >= 1) { replay(false); if (store.data.d7 >= 2) drawTrace(false); }
  }
  renderList();
  if (store.data.route || PHONE) return;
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
