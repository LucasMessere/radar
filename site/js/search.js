// Place search. Two free OpenStreetMap services, combined for better hit rates:
// - Photon (komoot): fast, made for suggestions while typing;
// - Nominatim: on submit (max 1 request per second, as its rules ask).
// Limited to Belgium, France, the Netherlands, Germany and Luxembourg.

const COUNTRIES = "be,fr,nl,de,lu";
const PHOTON_BBOX = "-5.2,42.3,15.1,55.1"; // covers the 5 countries
const PHOTON_OK = new Set(["BE", "FR", "NL", "DE", "LU"]);
let lastNominatim = 0;

function photonName(p) {
  const parts = [p.name, p.street && p.housenumber ? `${p.street} ${p.housenumber}` : p.street,
                 p.city || p.town || p.village || p.county, p.country];
  return [...new Set(parts.filter(Boolean))].join(", ");
}

/** Suggestions while typing (Photon). Returns [{name, lat, lon, bbox}] */
export async function suggest(q, signal) {
  const url = "https://photon.komoot.io/api/?" + new URLSearchParams({ q, limit: "8", lang: "fr", bbox: PHOTON_BBOX });
  // never wait more than 4 s: suggestions are a bonus, the search button still works without them
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  signal?.addEventListener("abort", () => ctrl.abort());
  let res;
  try { res = await fetch(url, { signal: ctrl.signal }); } finally { clearTimeout(timer); }
  if (!res.ok) throw new Error(`suggest failed (${res.status})`);
  const data = await res.json();
  return data.features
    .filter((f) => !f.properties.countrycode || PHOTON_OK.has(f.properties.countrycode))
    .map((f) => ({
      name: photonName(f.properties),
      lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0],
      // Photon extent: [minLon, maxLat, maxLon, minLat]
      bbox: f.properties.extent ? [f.properties.extent[3], f.properties.extent[1], f.properties.extent[0], f.properties.extent[2]] : null,
    }));
}

/** Full search on submit (Nominatim). Returns [{name, lat, lon, bbox:[s,n,w,e]}] */
export async function searchPlace(q) {
  const wait = lastNominatim + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatim = Date.now();
  const url = "https://nominatim.openstreetmap.org/search?" + new URLSearchParams({
    q, format: "jsonv2", limit: "10", countrycodes: COUNTRIES, "accept-language": "fr",
  });
  const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`search failed (${res.status})`);
  const data = await res.json();
  return data.map((d) => ({ name: d.display_name, lat: Number(d.lat), lon: Number(d.lon),
                            bbox: d.boundingbox ? d.boundingbox.map(Number) : null }));
}

/** Both services together, duplicates removed. */
export async function searchAll(q) {
  const [a, b] = await Promise.allSettled([searchPlace(q), suggest(q)]);
  if (a.status === "rejected" && b.status === "rejected") throw a.reason;
  const out = [...(a.value || []), ...(b.value || [])];
  const seen = new Set();
  return out.filter((r) => {
    const k = `${r.lat.toFixed(3)},${r.lon.toFixed(3)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
