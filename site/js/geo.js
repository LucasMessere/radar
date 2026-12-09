// Same geodesic library as the generator (geographiclib), so circles match the plan exactly.
const G = () => window.geodesic.Geodesic.WGS84;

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
