// Same geodesic library as the generator (geographiclib), so circles match the plan exactly.
const G = () => window.geodesic.Geodesic.WGS84;

/** The exact point of a circle in direction `az` (degrees from north). */
export function circlePoint(lat, lon, r, az) {
  const d = G().Direct(lat, lon, az, r);
  return [d.lat2, d.lon2];
}

/** How many straight sides a circle needs so that its line stays within 10 cm of the true circle:
 *  with too few, two big circles that meet at a box look like they cross beside it. */
export const exactSides = (r) => Math.max(180, Math.ceil(Math.PI * Math.sqrt(r / 0.2)));

export function circlePoints(lat, lon, r, n = 256) {
  const g = G(), pts = [];
  for (let k = 0; k <= n; k++) {
    const d = g.Direct(lat, lon, (360 * k) / n, r);
    pts.push([d.lat2, d.lon2]);
  }
  return pts;
}

export function dist(a, b) {
  return G().Inverse(a[0], a[1], b[0], b[1]).s12;
}

export function fmtDist(m) {
  if (m < 1000) return `${Math.round(m / 5) * 5} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace(".", ",")} km`;
}
