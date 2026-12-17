// Radar: the daily flow. Enter the radius -> decrypt the day -> search the place -> circle,
// crossings -> on the last day, route computation and the walk with live GPS.

import { decryptDay, dayPassword, normRadius } from "./crypto.js";
import { createDitherLayer, hexToRgb, SOURCES } from "./dither.js";
import { Radar } from "./radar.js";
import { Store, encodeResume, decodeResume } from "./state.js";
import { searchAll, suggest } from "./search.js";
import { beep, sound, unlockAudio } from "./audio.js";
import { dist, fmtDist } from "./geo.js";
import { matchesWords } from "./words.js";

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
const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

let game, store, map, radar, tiles, detail, names;
let blocks = [];
let gpsWatch = null;
let lastFix = null;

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
  const anyUp = ["boot", "route", "final"].some((s) => !$(s).hidden);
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

function scramble(node, finalText, ms = 700) {
  if (reduced) { node.textContent = finalText; return; }
  const chars = "0123456789-.JX#%";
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

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function fmtDate(iso) {
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

const last = () => game.days.length - 1;

function status(k) {
  if (store.data.found[k]) return "done";
  if (k > 0 && !store.data.found[k - 1]) return "wait";
  if (game.date_lock && todayISO() < game.days[k].date) return "date";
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
  $("sheet-body").replaceChildren(...[body].flat());
  setMin(min);
  // the focused control was just removed: put focus on the panel title, not back at the page top
  if (hadFocus && !$("sheet").contains(document.activeElement) && $("boot").hidden && $("route").hidden && $("final").hidden)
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
  if (store.data.route) {
    const n = game.boxes?.length || 0;
    const done = store.data.boxes.length;
    s.textContent = done >= n ? "Toutes les boîtes trouvées" : `Balade : boîte ${done + 1}/${n}`;
    return;
  }
  const k = game.days.findIndex((_, i) => status(i) !== "done");
  if (k < 0) { s.textContent = "Croisements analysés"; return; }
  const st = status(k);
  s.replaceChildren();
  if (st === "active") s.append(el("span", { class: "dot", "aria-hidden": "true" }), `${code(k)} : transmission reçue`);
  else if (st === "date") s.textContent = `${code(k)} : le ${fmtDate(game.days[k].date)}`;
  else s.textContent = "En écoute";
}

function renderList() {
  hud();
  if (store.data.route) return renderWalk();
  if (game.boxes && store.data.found[last()]) return showAnalysis(false);
  const items = game.days.map((d, k) => {
    const st = status(k);
    const blk = blocks[k];
    const glyph = { done: "■", active: "▶", date: "·", wait: "·" }[st];
    const what = st === "done" ? `${blk?.name ?? "reçue"} · ${store.data.radii[k]} km`
      : st === "active" ? (store.data.radii[k] ? `rayon ${store.data.radii[k]} km : lieu à trouver` : "en attente du rayon")
      : st === "date" ? `s'ouvre le ${fmtDate(d.date)}` : "verrouillée";
    return el("li", { class: st === "active" ? "is-active" : "" },
      el("button", { disabled: st === "date" || st === "wait", onclick: () => (st === "done" ? focusDay(k) : renderDay(k)) },
        el("span", { class: "code" }, code(k)), el("span", { class: "state", "aria-hidden": "true" }, glyph),
        el("span", { class: "what" }, what),
        el("span", { class: "sr-only" }, { done: "terminée", active: "à faire", date: "pas encore ouverte", wait: "verrouillée" }[st])));
  });
  setSheet("Transmissions", el("ul", { class: "tx" }, items));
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
        beep("bad");
        msg.replaceChildren(el("div", { class: "sys sys--bad" }, el("div", { class: "sys__title" }, "SIGNAL BROUILLÉ"),
          el("p", {}, `Le rayon ${r.replace(".", ",")} km ne déchiffre pas ${code(k)}. Vérifie la grille et les règles de toutes les cartes.`)));
        input.setAttribute("aria-invalid", "true");
        input.select();
        return;
      }
      beep("lock");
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
    if (blk.final) setTimeout(() => showAnalysis(true), 1200);
    else setTimeout(renderList, 1200);
  }, 2000);
}

// ---------------------------------------------------------------- final day

/** Day 7, step 1: the home circle is up; check every crossing against it, light up the real
 *  ones on the map, then offer the route computation. Resumes instantly after a reload. */
function showAnalysis(animate) {
  const real = new Set(game.boxes.map((b) => b.crossing));
  const blobs = [...radar.blobs].sort((a, b) => a.id - b.id);
  const lines = [
    { t: `> ${radar.circles.length} cercles, ${blobs.length} croisements` },
    { t: "> superposition du cercle maison" },
    ...blobs.map((b) => real.has(b.id)
      ? { t: `> croisement #${b.id} : sur le cercle maison  CONFIRMÉ`, hot: true, blob: b }
      : { t: `> croisement #${b.id} : leurre`, blob: b }),
    { t: `> ${real.size} points confirmés sur le cercle maison`, hot: true },
  ];
  const log = el("div", { class: "scan", role: "log", "aria-live": "polite" });
  const go = el("button", { class: "btn btn--big", onclick: () => { unlockAudio(); startRoute(); } },
    "Calculer l'itinéraire optimal");
  const end = el("div", { class: "scan-end", hidden: true },
    el("p", {}, `${real.size} croisements tombent exactement sur le cercle maison. Ce ne sont pas des leurres.`), go);
  setSheet("Analyse du signal J-0", [log, end]);
  setMin(false);
  // frame the home circle in the map space the panel leaves free
  requestAnimationFrame(() => map.flyToBounds(circleBounds(blocks[last()]), { ...pad(true), duration: animate && !reduced ? 1 : 0 }));
  const mark = (ln, now) => {
    if (!ln.blob) return;
    if (ln.hot) ln.blob.hot = now; else ln.blob.dim = now;
  };
  const add = (ln) => log.append(el("div", { class: ln.hot ? "hot" : "ok" }, ln.t));
  if (!animate) {
    lines.forEach((ln) => { add(ln); mark(ln, -1e9); });
    end.hidden = false;
    log.scrollTop = log.scrollHeight;
    return;
  }
  const step = Math.min(450, 7000 / lines.length);
  let i = 0;
  const tick = () => {
    if (i >= lines.length) {
      end.hidden = false;
      beep("found");
      say(`${real.size} croisements confirmés. Tu peux calculer l'itinéraire.`);
      go.focus({ preventScroll: true });
      return;
    }
    const ln = lines[i++];
    add(ln); mark(ln, performance.now());
    log.scrollTop = log.scrollHeight;
    beep(ln.hot ? "cross" : "tick");
    setTimeout(tick, ln.hot ? step * 2.5 : step);
  };
  tick();
}

function routeLines() {
  const lines = [`> ${game.boxes.length} points retenus`, "> relevé des sentiers et des chemins",
    "> calcul des distances à pied"];
  const n = game.boxes.length;
  const orders = n <= 1 ? 1 : [...Array(n).keys()].reduce((f, k) => f * (k + 1), 1);
  lines.push(`> ${orders} ordres de passage testés`, "> optimisation de l'ordre de passage");
  const walk = blocks[last()].walk;
  if (walk?.length > 1) {
    let m = 0;
    for (let k = 1; k < walk.length; k++) m += dist(walk[k - 1], walk[k]);
    lines.push(`> distance totale : ${(m / 1000).toFixed(1).replace(".", ",")} km`);
  }
  lines.push("> itinéraire optimal trouvé");
  return lines;
}

function startRoute() {
  const scr = $("route"), log = $("route-log"), bar = $("route-bar"), pct = $("route-pct");
  const lines = routeLines();
  showScreen("route", true);
  log.textContent = "";
  const total = reduced ? 1500 : 5500;
  const t0 = performance.now();
  let shown = 0;
  const tick = (t) => {
    const k = Math.min(1, (t - t0) / total);
    const want = Math.floor(k * lines.length);
    while (shown < want) {
      const line = lines[shown++];
      const last_ = shown === lines.length;
      log.append(el("div", { class: last_ ? "hot" : "ok" }, line));
      beep(last_ ? "cross" : "tick");
    }
    bar.style.width = `${Math.round(k * 100)}%`;
    pct.textContent = `${Math.round(k * 100)} %`;
    if (k < 1) requestAnimationFrame(tick);
    else setTimeout(() => {
      showScreen("route", false);
      store.data.route = true; store.save();
      finishRoute(true);
    }, 900);
  };
  requestAnimationFrame(tick);
}

function finishRoute(animate) {
  const now = performance.now();
  const blk = blocks[last()];
  map.setMaxZoom(18);
  if (!detail) detail = createDitherLayer(tileColors, SOURCES.osm, { minZoom: 15 }).addTo(map);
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
  if (blk.walk?.length) radar.walk = { pts: blk.walk, t0: animate ? now + 3600 : -1e9, dur: 5000 };
  const pts = (blk.walk?.length ? blk.walk : game.boxes.map((b) => [b.lat, b.lon]));
  const fly = () => map.flyToBounds(L.latLngBounds(pts), { ...pad(), duration: animate && !reduced ? 2.5 : 0 });
  // fly again once the walk panel is open, so the route fits the map space left (phones)
  if (animate) { fly(); setTimeout(() => { beep("found"); renderWalk(); fly(); }, 3600); }
  else { renderWalk(); requestAnimationFrame(fly); }
}

function nextBox() {
  return [...game.boxes].sort((a, b) => a.order - b.order).find((b) => !store.data.boxes.includes(b.order));
}

function renderWalk() {
  hud();
  const nb = nextBox();
  if (!nb) return showFinal();
  const dline = el("div", { class: "readout", id: "next-dist" }, lastFix ? fmtDist(dist(lastFix, [nb.lat, nb.lon])) : "—");
  const gpsBtn = el("button", { class: "btn btn--ghost", onclick: toggleGps, "aria-pressed": String(!!gpsWatch) },
    gpsWatch ? "Ne plus me localiser" : "Me localiser");
  const foundBtn = el("button", { class: "btn", onclick: () => {
    store.data.boxes.push(nb.order); store.save();
    const rb = radar.boxes.find((b) => b.order === nb.order); if (rb) rb.done = true;
    beep("found"); say(`Boîte ${nb.order} trouvée.`);
    renderWalk();
  } }, `Boîte n°${nb.order} trouvée ✓`);
  const list = el("ul", { class: "boxes" }, [...game.boxes].sort((a, b) => a.order - b.order).map((b) =>
    el("li", { class: store.data.boxes.includes(b.order) ? "done" : "" }, el("span", { class: "num" }, String(b.order)),
      el("span", { class: "lab" }, store.data.boxes.includes(b.order) ? "trouvée" : b.order === nb.order ? "prochaine" : "à venir"))));
  setSheet("Balade", [
    el("div", { class: "next" }, el("h2", {}, `Boîte n°${nb.order}`), dline),
    nb.hint ? el("p", {}, `Indice : ${nb.hint}`) : null,
    el("div", { class: "row" }, gpsBtn, foundBtn),
    list,
    el("p", { id: "gps-msg", role: "status" }, gpsWatch ? "" : "Active « Me localiser » pour voir la distance."),
  ]);
}

function toggleGps() {
  unlockAudio();
  if (gpsWatch) {
    navigator.geolocation.clearWatch(gpsWatch); gpsWatch = null; radar.me = null; lastFix = null;
    return renderWalk();
  }
  if (!("geolocation" in navigator)) { $("gps-msg").textContent = "Ce téléphone ne donne pas sa position."; return; }
  let first = true;
  gpsWatch = navigator.geolocation.watchPosition((p) => {
    lastFix = [p.coords.latitude, p.coords.longitude];
    radar.me = { lat: lastFix[0], lon: lastFix[1], acc: p.coords.accuracy };
    if (first) { first = false; map.flyTo(lastFix, Math.max(map.getZoom(), 16), { duration: reduced ? 0 : 1 }); }
    const nb = nextBox();
    if (nb && $("next-dist")) $("next-dist").textContent = fmtDist(dist(lastFix, [nb.lat, nb.lon]));
  }, (err) => {
    const m = $("gps-msg");
    if (m) m.textContent = err.code === 1
      ? "Position refusée. Autorise la localisation pour ce site dans les réglages du navigateur."
      : "Position introuvable pour l'instant. Réessaie à découvert.";
    navigator.geolocation.clearWatch(gpsWatch); gpsWatch = null;
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  renderWalk();
}

function showFinal() {
  $("final-msg").textContent = blocks[last()].final_message;
  showScreen("final", true);
  setSheet("Balade", el("p", {}, "Toutes les boîtes sont trouvées."), { min: true });
}

// ---------------------------------------------------------------- menu

function openMenu() {
  $("sound-btn").textContent = sound.on ? "Son : activé" : "Son : coupé";
  $("sound-btn").setAttribute("aria-pressed", String(sound.on));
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
  $("final-map").onclick = () => { showScreen("final", false); setMin(false); $("sheet-handle").focus(); };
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
  showScreen("boot", true); // focus the button now that it is visible
  await new Promise((r) => { $("boot-go").onclick = r; });
  unlockAudio(); beep("ping");
  store.data.booted = true; store.save();
  showScreen("boot", false);
}

async function main() {
  if (OWNER_TOOLS) wireSecret();
  try {
    if (TEST_FILE === "preview") game = JSON.parse(localStorage.getItem(PREVIEW_KEY));
    else game = await (await fetch(DATA_URL, { cache: "no-cache" })).json();
    if (!game?.days) throw new Error("no game");
  } catch {
    $("hud-status").textContent = "Données introuvables";
    return;
  }
  store = new Store(TEST ? `radar.${TEST_FILE}.v1` : "radar.v1", game.days.length);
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

  // restore progress: decrypt every day already unlocked
  for (let k = 0; k < game.days.length; k++) {
    if (!store.data.radii[k]) break;
    const blk = await decryptDay(game.days[k], dayPassword(k, store.data.radii, game.days.length), game.kdf);
    if (!blk) { store.data.radii[k] = null; store.data.found[k] = false; break; }
    blocks[k] = blk;
    if (store.data.found[k]) addDayToRadar(k, false);
  }
  const fin = blocks[last()];
  if (fin && store.data.found[last()]) {
    game.boxes = fin.boxes;
    if (store.data.route) finishRoute(false);
  }
  renderList();
  const doneK = store.data.found.lastIndexOf(true);
  if (!store.data.route && doneK >= 0) focusDay(doneK);
}

main();
