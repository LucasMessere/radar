// Map tiles turned into 2-colour ordered dithering (Bayer 8x8), at half resolution so the dots
// are chunky. Each tile is processed once (Leaflet keeps it; we also cache by URL).

const BAYER8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
].map((v) => (v + 0.5) / 64);

export function hexToRgb(hex) {
  const h = hex.trim().replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const cache = new Map();

/** Tile sources. tone(l, r, g, b) = ink density 0..1 from the tile's grey level l (and colour). */
export const SOURCES = {
  // Esri World Light Gray Base: no place names between zoom 9 and 15 (zoom is capped before
  // day 7). Land (grey 239) = paper; roads and rivers (white) = ink lines; woods = sparse dots.
  gray: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    maxNativeZoom: 16,
    attribution: 'Esri, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    tone(l) {
      if (l > 243) return Math.min(1, (l - 243) / 8);
      const t = (238 - l) / 28;
      return t <= 0 ? 0 : t >= 0.5 ? 0.5 : t;
    },
  },
  // OpenStreetMap standard: every street and footpath. Only for the day 7 walk (zoom 15+),
  // when nothing on the map is secret any more.
  osm: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    maxNativeZoom: 19,
    attribution: "", // already credited by the base map, which is always under this layer
    // Uses colour too: in OSM's style, roads are white/yellow/orange, woods green, water blue.
    tone(l, r, g, b) {
      if (l < 140) return 1;                          // text, road edges, footpaths -> solid ink
      if (l > 249) return 0.75;                       // small white roads -> dark grey
      if (r > 200 && b < r - 40 && b < g - 30) return 0.75; // yellow/orange main roads -> dark grey
      if (b > r + 15) return 0.12;                    // water -> light dots
      if (g > r + 10 && g > b) return 0.04;           // woods, parks, fields -> faint dots
      if (l > 215) return 0.03;                       // housing areas, farmland -> almost paper
      return 0.15;                                    // buildings -> light dots
    },
  },
  // Esri place names (towns, villages, rivers) on a transparent layer, drawn as crisp ink
  // letters with a paper halo so they stay readable over the dither.
  labels: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
    maxNativeZoom: 16,
    attribution: "",
    labels: true,
  },
};

/** Labels: dark letters -> ink, light halo -> paper, everything else transparent. */
export function labelsInto(ctx, img, w, h, fg, bg) {
  ctx.drawImage(img, 0, 0, w, h);
  const id = ctx.getImageData(0, 0, w, h);
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (a > 90 && l < 150) { d[i] = fg[0]; d[i + 1] = fg[1]; d[i + 2] = fg[2]; d[i + 3] = 255; }
    else if (a > 60) { d[i] = bg[0]; d[i + 1] = bg[1]; d[i + 2] = bg[2]; d[i + 3] = 255; }
    else d[i + 3] = 0;
  }
  ctx.putImageData(id, 0, 0);
}

export function ditherInto(ctx, img, w, h, fg, bg, tone) {
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(img, 0, 0, w, h);
  const id = ctx.getImageData(0, 0, w, h);
  const d = id.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const on = tone(l, d[i], d[i + 1], d[i + 2]) > BAYER8[(y & 7) * 8 + (x & 7)];
      const c = on ? fg : bg;
      d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
    }
  }
  ctx.putImageData(id, 0, 0);
}

export function createDitherLayer(getColors, src = SOURCES.gray, opts = {}) {
  const Layer = L.GridLayer.extend({
    createTile(coords, done) {
      const canvas = document.createElement("canvas");
      const R = 256; // full resolution: 1 dither dot = 1 screen point
      canvas.width = canvas.height = R;
      const url = src.url.replace("{z}", coords.z).replace("{x}", coords.x).replace("{y}", coords.y);
      const { fg, bg, key } = getColors();
      const ck = `${key}|${R}|${url}`;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (cache.has(ck)) {
        ctx.putImageData(cache.get(ck), 0, 0);
        setTimeout(() => done(null, canvas), 0);
        return canvas;
      }
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          if (src.labels) labelsInto(ctx, img, R, R, fg, bg);
          else ditherInto(ctx, img, R, R, fg, bg, src.tone);
          if (cache.size > 400) cache.delete(cache.keys().next().value);
          cache.set(ck, ctx.getImageData(0, 0, R, R));
        } catch {
          // CORS refused: show the plain tile, greyed (fallback)
          ctx.drawImage(img, 0, 0, R, R);
          canvas.classList.add("tile-fallback");
        }
        done(null, canvas);
      };
      img.onerror = () => done(new Error("tile"), canvas);
      img.src = url;
      return canvas;
    },
  });
  return new Layer({
    tileSize: 256, maxZoom: 19, maxNativeZoom: src.maxNativeZoom, updateWhenIdle: true, keepBuffer: 2,
    attribution: src.attribution, ...opts,
  });
}
