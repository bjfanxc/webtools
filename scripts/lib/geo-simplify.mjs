/**
 * 保拓扑 Douglas-Peucker 抽稀（供地图版本构建器复用）
 * 仅简化几何点数，不改变多边形归属与闭合性；小环自适应更细容差避免消失。
 */
export const roundCoord = (n, digits = 4) => Math.round(n * 10 ** digits) / 10 ** digits;

export function simplifyRing(ring, { maxTolerance = 0.01, minTolerance = 0.0005, precision = 4 } = {}) {
  const src = ring.map(([lng, lat]) => [roundCoord(lng, precision), roundCoord(lat, precision)]);
  const closed =
    src.length > 2 &&
    src[0][0] === src[src.length - 1][0] &&
    src[0][1] === src[src.length - 1][1];
  const pts = closed ? src.slice(0, -1) : src;
  if (pts.length <= 4) return src;
  let minLng = 999, maxLng = -999, minLat = 999, maxLat = -999;
  for (const [x, y] of pts) {
    if (x < minLng) minLng = x;
    if (x > maxLng) maxLng = x;
    if (y < minLat) minLat = y;
    if (y > maxLat) maxLat = y;
  }
  const span = Math.min(maxLng - minLng, maxLat - minLat);
  const tol = Math.min(maxTolerance, Math.max(minTolerance, span * 0.01));
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  const tol2 = tol * tol;
  while (stack.length) {
    const [s, e] = stack.pop();
    if (e - s <= 1) continue;
    const [x1, y1] = pts[s];
    const [x2, y2] = pts[e];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const denom = dx * dx + dy * dy;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const [x, y] = pts[i];
      let d2;
      if (denom === 0) {
        d2 = (x - x1) ** 2 + (y - y1) ** 2;
      } else {
        const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / denom));
        const px = x1 + t * dx;
        const py = y1 + t * dy;
        d2 = (x - px) ** 2 + (y - py) ** 2;
      }
      if (d2 > maxD) {
        maxD = d2;
        idx = i;
      }
    }
    if (maxD > tol2 && idx > 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  const out = pts.filter((_, i) => keep[i] === 1);
  if (out.length < 3) return src;
  out.push([out[0][0], out[0][1]]);
  return out;
}

export function simplifyGeometry(geometry, options) {
  if (geometry.type === 'Polygon') {
    return { type: 'Polygon', coordinates: geometry.coordinates.map((ring) => simplifyRing(ring, options)) };
  }
  if (geometry.type === 'MultiPolygon') {
    return {
      type: 'MultiPolygon',
      coordinates: geometry.coordinates.map((poly) => poly.map((ring) => simplifyRing(ring, options))),
    };
  }
  throw new Error(`不支持的几何类型：${geometry.type}`);
}
