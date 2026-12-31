// The grid's special squares. In the grid data a pin is stored as "@" and the unit square as "k";
// on screen and on paper they are drawn as a map pin and "km".
export const PIN = "@", KM = "k";

// map pin in a 1 x 1 square: drop shape with a round hole (even-odd fill)
export const PIN_PATH = "M.5 .87L.29 .52A.235 .235 0 1 1 .71 .52Z M.415 .395a.085 .085 0 1 0 .17 0a.085 .085 0 1 0 -.17 0Z";

/** "J624.65" (or the older "J-6@24.65k") -> "J-6 📍 24.65 km" (text for the owner's screens). */
export const messageText = (m) => (/^J\d.{5}$/.test(m) ? `J-${m[1]} 📍 ${m.slice(2)} km` : m.replace(PIN, " 📍 ").replace(new RegExp(`${KM}$`), " km"));

/** SVG elements for one square's character. make(tag, attrs, text) builds an SVG element. */
export function glyph(make, ch, x, y, S, fill, size = 28) {
  if (ch === PIN) return make("path", { d: PIN_PATH, fill, "fill-rule": "evenodd",
    transform: `translate(${x + S * 0.14} ${y + S * 0.1}) scale(${S * 0.72})` });
  const km = ch === KM;
  return make("text", { x: x + S / 2, y: y + S * (km ? 0.66 : 0.72), "text-anchor": "middle", "font-size": km ? size * 0.62 : size,
                        "font-family": "VT323, monospace", fill }, km ? "km" : ch);
}
