/**
 * GeoJSON 边界适配器（高德 Web服务 → MapBoundaryRecord → GeoJSON Feature）
 * ------------------------------------------------------------
 * - 仅转换几何与元信息，不推断行政区划身份，不把服务商 adcode 写作民政部代码；
 * - 高德 polyline 格式：多边形以 '|' 分隔、点以 ';' 分隔、每点为 'lng,lat'；
 *   '|' 内若出现多个闭合环，按外环/内环归入同一 Polygon；
 * - 几何 checksum 由规范化 JSON 的 SHA-256 计算，可追溯。
 */
import type {
  BoundaryGeometry,
  MapBoundaryRecord,
  MapBoundaryStatus,
} from '../../types/map-boundary.ts';
import type { CodeStandard } from '../../types/region-standard.ts';
import type { RegionLevel } from '../../types/region.ts';
import { computeBoundaryChecksum } from '../../utils/geojson-validation.ts';

export interface RawAmapBoundary {
  code: string; // 民政部代码（采集目标）
  name: string; // 民政部名称（采集目标）
  level: RegionLevel;
  status: 'ok' | 'not_found' | 'api_error' | 'failed';
  adcode: string; // 高德 adcode
  amapName: string;
  center: string; // "lng,lat"
  polyline: string;
  fetchedAt: string;
  error?: string;
}

export interface AdaptBoundaryMeta {
  source: string;
  sourceVersion: string;
  coordinateSystem: string;
  precision: number;
  dataAsOf?: string;
  codeStandard: CodeStandard;
  regionId?: string;
  boundaryId: string;
  status?: MapBoundaryStatus;
}

/** 解析高德 polyline → GeoJSON MultiPolygon；无法解析返回 null（不伪造几何） */
export function parseAmapPolyline(polyline: string, precision = 4): BoundaryGeometry | null {
  if (!polyline || typeof polyline !== 'string') return null;
  const round = (n: number) => Math.round(n * 10 ** precision) / 10 ** precision;
  const segments = polyline.split('|').filter((s) => s.trim().length > 0);
  const polygons: number[][][][] = [];
  for (const seg of segments) {
    const pts: number[][] = [];
    for (const token of seg.split(';')) {
      const t = token.trim();
      if (!t) continue;
      const parts = t.split(',');
      if (parts.length < 2) return null;
      const lng = Number(parts[0]);
      const lat = Number(parts[1]);
      if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
        return null;
      }
      pts.push([round(lng), round(lat)]);
    }
    if (pts.length < 4) return null;
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) pts.push([first[0], first[1]]);
    polygons.push([pts]);
  }
  if (polygons.length === 0) return null;
  return { type: 'MultiPolygon', coordinates: polygons };
}

/** 解析高德 center "lng,lat" */
export function parseAmapCenter(center: string, precision = 4): [number, number] | null {
  if (!center) return null;
  const parts = center.split(',').map((x) => Number(x.trim()));
  if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
  const round = (n: number) => Math.round(n * 10 ** precision) / 10 ** precision;
  return [round(parts[0]), round(parts[1])];
}

/** 由原始采集记录构造 MapBoundaryRecord；无合法几何返回 null */
export async function adaptAmapBoundary(
  raw: RawAmapBoundary,
  meta: AdaptBoundaryMeta
): Promise<MapBoundaryRecord | null> {
  if (raw.status !== 'ok' || !raw.adcode) return null;
  const geometry = parseAmapPolyline(raw.polyline, meta.precision);
  if (!geometry) return null;
  const checksum = await computeBoundaryChecksum(geometry);
  return {
    id: meta.boundaryId,
    regionId: meta.regionId ?? '',
    regionCode: '',
    codeStandard: meta.codeStandard,
    sourceCode: raw.adcode,
    sourceCodeStandard: 'amap_adcode',
    level: raw.level,
    name: raw.amapName || raw.name,
    geometryType: geometry.type,
    geometry,
    source: meta.source,
    sourceVersion: meta.sourceVersion,
    dataAsOf: meta.dataAsOf ?? '',
    checksum,
    coordinateSystem: meta.coordinateSystem,
    precision: meta.precision,
    status: meta.status ?? 'active',
    center: parseAmapCenter(raw.center, meta.precision),
  };
}

/** 序列化为 GeoJSON Feature（几何与属性分离，properties 不含 geometry） */
export function boundaryRecordToFeature(
  rec: MapBoundaryRecord
): {
  type: 'Feature';
  properties: Omit<MapBoundaryRecord, 'geometry' | 'geometryType'> & { geometryType: string };
  geometry: BoundaryGeometry;
} {
  const { geometry, geometryType, ...rest } = rec;
  return {
    type: 'Feature',
    properties: { ...rest, geometryType },
    geometry,
  };
}
