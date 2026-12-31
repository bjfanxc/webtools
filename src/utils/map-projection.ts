/**
 * 地图投影与路径生成公共工具（省级 / 市级 / 县级 SVG 地图共用）
 * ------------------------------------------------------------
 * - 全国视图：GCJ-02 → 1000×736 viewBox 的等距圆柱投影（中纬 cos 修正），
 *   与历史版本地图的视觉布局保持一致；
 * - 下钻视图：按当前要素集合的包围盒自适应拟合（保留内边距与宽高比）；
 * - 南海诸岛插图：把海南（含南海诸岛）要素拟合进右下角插图框（合规展示）；
 * - 色阶：顺序色阶线性插值，供 choropleth 填色与图例共用。
 *
 * 纯函数、零依赖，可在 Node 中直接测试。
 */

export type Projector = (lng: number, lat: number) => [number, number];

/** 全国视图 viewBox 尺寸与投影常量 */
export const VB_W = 1000;
export const VB_H = 736;
export const CENTER_LNG = 104.5;
export const CENTER_LAT = 36;
export const LAT_SPAN = 38;
/** 中纬（35°N）经度方向 cos 修正 */
export const KX = Math.cos((35 * Math.PI) / 180);
export const SCALE = VB_H / LAT_SPAN;

export interface LatLngBounds {
  minLng: number;
  maxLng: number;
  minLat: number;
  maxLat: number;
}

export interface GeometryLike {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: number[][][] | number[][][][];
}

/** 南海诸岛插图框（viewBox 坐标） */
export const INSET = { x: 878, y: 596, w: 112, h: 128 } as const;

export function projectNational(lng: number, lat: number): [number, number] {
  const x = (lng - CENTER_LNG) * KX * SCALE + VB_W / 2;
  const y = (CENTER_LAT - lat) * SCALE + VB_H / 2;
  return [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
}

/** 统一把 Polygon / MultiPolygon 规整为多边形数组（每个多边形 = 环数组） */
export function polygonsOf(geometry: {
  type: string;
  coordinates: unknown;
}): number[][][][] {
  if (geometry.type === 'Polygon') {
    return [geometry.coordinates as number[][][]];
  }
  return geometry.coordinates as number[][][][];
}

/** 递归收集坐标包围盒；无有效坐标返回 null */
export function collectBounds(coords: unknown): LatLngBounds | null {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  const visit = (c: unknown): void => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === 'number' && typeof c[1] === 'number') {
      const lng = c[0];
      const lat = c[1];
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      return;
    }
    for (const child of c) visit(child);
  };
  visit(coords);
  if (!Number.isFinite(minLng) || !Number.isFinite(minLat)) return null;
  return { minLng, maxLng, minLat, maxLat };
}

/**
 * 按包围盒自适应投影：aspect 比在经纬度上应用中纬 cos 修正，保留内边距，居中放置。
 */
export function createFittedProjector(
  bounds: LatLngBounds,
  options: { padding?: number; width?: number; height?: number } = {}
): Projector {
  const width = options.width ?? VB_W;
  const height = options.height ?? VB_H;
  const pad = options.padding ?? 46;
  const spanLng = Math.max(0.01, bounds.maxLng - bounds.minLng) * KX;
  const spanLat = Math.max(0.01, bounds.maxLat - bounds.minLat);
  const s = Math.min((width - pad * 2) / spanLng, (height - pad * 2) / spanLat);
  const ox = (width - spanLng * s) / 2;
  const oy = (height - spanLat * s) / 2;
  return (lng, lat) => [
    Math.round((ox + (lng - bounds.minLng) * KX * s) * 100) / 100,
    Math.round((oy + (bounds.maxLat - lat) * s) * 100) / 100,
  ];
}

/** 要素几何 → SVG path d（各环闭合，evenodd 填充可用） */
export function buildFeaturePath(
  geometry: { type: string; coordinates: unknown },
  proj: Projector
): string {
  const parts: string[] = [];
  for (const poly of polygonsOf(geometry)) {
    for (const ring of poly) {
      if (ring.length < 3) continue;
      const pts = ring.map(([lng, lat]) => proj(lng, lat));
      parts.push('M' + pts.map((p) => `${p[0]},${p[1]}`).join('L') + 'Z');
    }
  }
  return parts.join('');
}

/**
 * 南海诸岛插图 path：把要素（通常为海南省，含南海诸岛）全部多边形拟合进插图框。
 * 插图使用独立线性投影（不做 cos 修正），保证南海范围在窄框内完整可见。
 */
export function buildInsetPath(
  geometry: { type: string; coordinates: unknown } | null | undefined,
  rect: { x: number; y: number; w: number; h: number } = INSET
): string {
  if (!geometry) return '';
  const bounds = collectBounds(geometry.coordinates);
  if (!bounds) return '';
  const spanLng = bounds.maxLng - bounds.minLng || 1;
  const spanLat = bounds.maxLat - bounds.minLat || 1;
  const s = Math.min((rect.w - 12) / spanLng, (rect.h - 24) / spanLat);
  const ox = rect.x + (rect.w - spanLng * s) / 2;
  const oy = rect.y + 16 + (rect.h - 24 - spanLat * s) / 2;
  const parts: string[] = [];
  for (const poly of polygonsOf(geometry)) {
    for (const ring of poly) {
      if (ring.length < 3) continue;
      const pts = ring.map(([lng, lat]) => [
        Math.round((ox + (lng - bounds.minLng) * s) * 100) / 100,
        Math.round((oy + (bounds.maxLat - lat) * s) * 100) / 100,
      ]);
      parts.push('M' + pts.map((p) => `${p[0]},${p[1]}`).join('L') + 'Z');
    }
  }
  return parts.join('');
}

/** 顺序色阶线性插值：t ∈ [0, 1] */
export function lerpColor(lo: readonly number[], hi: readonly number[], t: number): string {
  const c = lo.map((v, i) => Math.round(v + (hi[i] - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
