/**
 * GeoJSON 边界校验器（纯函数，零第三方 GIS 依赖）
 * ------------------------------------------------------------
 * 覆盖任务书第 5 节的格式、几何类型、坐标数值与顺序、环闭合、空几何、
 * 重复边界、坐标系与精度完整性；关联与同版本冲突由 map-boundary-relation.ts 负责。
 * 所有不合格项明确记录为 error / warning，绝不静默忽略或自动修复几何。
 */
import type { MapValidationIssue } from '../types/map-boundary.ts';
import { sha256Hex } from '../services/version-loader.ts';

export interface GeoJSONValidationOptions {
  /** 要求的坐标系（如 GCJ-02）；未提供则检查 provenance 是否声明 */
  coordinateSystem?: string;
  /** 允许的最大坐标小数位数 */
  maxPrecision?: number;
  /** 疆域合法性哨兵（含南海诸岛时 minLat 应低至 3） */
  bbox?: { minLng: number; maxLng: number; minLat: number; maxLat: number };
  /** 期望要素数量（如 34 / 333 / 2845），不符记 warning */
  expectedFeatureCount?: number;
  /** 当前版本 id（写入问题条目） */
  versionId?: string;
}

export interface GeoJSONValidationResult {
  valid: boolean;
  errors: MapValidationIssue[];
  warnings: MapValidationIssue[];
  stats: {
    featureCount: number;
    polygonCount: number;
    multiPolygonCount: number;
    emptyGeometries: number;
    duplicateBoundaries: number;
    totalPoints: number;
    maxObservedPrecision: number;
  };
  /** feature 索引 → 规范化几何指纹，供重复检测与 checksum 使用 */
  geometryKeys: string[];
}

type Ring = number[][];
type Polygon = Ring[];

function issue(
  severity: 'error' | 'warning',
  code: string,
  message: string,
  index?: number,
  regionCode?: string
): MapValidationIssue {
  return { severity, code, message: index === undefined ? message : `feature[${index}] ${message}`, regionCode };
}

function decimalPlaces(n: number): number {
  const s = String(n);
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

/** 规范化几何为确定性字符串（供 SHA-256 与重复检测） */
export function canonicalGeometry(geometry: { type: string; coordinates: unknown }): string {
  return JSON.stringify({ type: geometry.type, coordinates: geometry.coordinates });
}

/** 计算边界几何的 SHA-256（64 位十六进制小写） */
export async function computeBoundaryChecksum(geometry: { type: string; coordinates: unknown }): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalGeometry(geometry));
  return sha256Hex(bytes.buffer as ArrayBuffer);
}

export function ringArea(ring: Ring): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return Math.abs(sum) / 2;
}

/**
 * 校验 GeoJSON FeatureCollection。
 * 注意：不修改输入，不自动闭合环、不自动补坐标系或代码。
 */
export function validateGeoJSON(input: unknown, options: GeoJSONValidationOptions = {}): GeoJSONValidationResult {
  const errors: MapValidationIssue[] = [];
  const warnings: MapValidationIssue[] = [];
  const stats = {
    featureCount: 0,
    polygonCount: 0,
    multiPolygonCount: 0,
    emptyGeometries: 0,
    duplicateBoundaries: 0,
    totalPoints: 0,
    maxObservedPrecision: 0,
  };
  const geometryKeys: string[] = [];

  // 1. 顶层格式与坐标系/精度元信息
  if (!input || typeof input !== 'object') {
    errors.push(issue('error', 'INVALID_GEOJSON', '输入不是 GeoJSON 对象'));
    return { valid: false, errors, warnings, stats, geometryKeys };
  }
  const fc = input as Record<string, unknown>;
  if (fc.type !== 'FeatureCollection') {
    errors.push(issue('error', 'INVALID_TYPE', `顶层 type 必须为 FeatureCollection，实测 ${String(fc.type)}`));
  }
  if (!Array.isArray(fc.features)) {
    errors.push(issue('error', 'INVALID_FEATURES', '缺少 features 数组'));
    return { valid: false, errors, warnings, stats, geometryKeys };
  }
  const prov = (fc.provenance ?? {}) as Record<string, unknown>;
  // 坐标系与精度必须由数据自身声明；options 仅表达要求，不能替数据补齐
  const declaredCs = typeof prov.coordinateSystem === 'string' ? prov.coordinateSystem : '';
  if (!declaredCs) {
    errors.push(issue('error', 'MISSING_COORDINATE_SYSTEM', '缺少坐标系声明（coordinateSystem）'));
  } else if (options.coordinateSystem && declaredCs !== options.coordinateSystem) {
    errors.push(issue('error', 'COORDINATE_SYSTEM_MISMATCH', `声明坐标系 ${declaredCs} ≠ 要求 ${options.coordinateSystem}`));
  }
  const declaredPrecision = prov.precisionDigits ?? prov.precision;
  const precision = declaredPrecision;
  if (precision === undefined || typeof precision !== 'number' || !Number.isInteger(precision) || precision < 0) {
    errors.push(issue('error', 'MISSING_PRECISION', '缺少合法的坐标精度信息（precisionDigits）'));
  }
  if (options.expectedFeatureCount !== undefined && fc.features.length !== options.expectedFeatureCount) {
    warnings.push(
      issue('warning', 'FEATURE_COUNT_MISMATCH', `要素数 ${fc.features.length} ≠ 期望 ${options.expectedFeatureCount}`)
    );
  }

  const seenKeys = new Map<string, number>();
  const bbox = options.bbox;

  for (let i = 0; i < fc.features.length; i++) {
    const raw = fc.features[i];
    const props = (raw && typeof raw === 'object' && (raw as Record<string, unknown>).properties) || {};
    const p = props as Record<string, unknown>;
    const code = typeof p.sourceCode === 'string' ? p.sourceCode : typeof p.adcode === 'string' ? p.adcode : undefined;

    if (!raw || typeof raw !== 'object' || (raw as Record<string, unknown>).type !== 'Feature') {
      errors.push(issue('error', 'INVALID_FEATURE', '元素不是 Feature', i, code));
      geometryKeys.push('');
      continue;
    }
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      errors.push(issue('error', 'INVALID_PROPERTIES', 'properties 必须为对象', i, code));
    }
    if (!code || String(code).length < 6) {
      errors.push(issue('error', 'MISSING_SOURCE_CODE', `缺少合法的服务商边界代码：${String(code)}`, i, code));
    }

    const geom = (raw as Record<string, unknown>).geometry as Record<string, unknown> | null | undefined;
    if (!geom || typeof geom !== 'object') {
      errors.push(issue('error', 'MISSING_GEOMETRY', '缺少 geometry', i, code));
      stats.emptyGeometries++;
      geometryKeys.push('');
      continue;
    }

    // 2. Polygon / MultiPolygon 类型合法
    let polygons: Polygon[] = [];
    if (geom.type === 'Polygon') {
      stats.polygonCount++;
      if (!Array.isArray(geom.coordinates)) {
        errors.push(issue('error', 'INVALID_COORDINATES', 'Polygon.coordinates 必须为数组', i, code));
        geometryKeys.push('');
        continue;
      }
      polygons = [geom.coordinates as unknown as Polygon];
    } else if (geom.type === 'MultiPolygon') {
      stats.multiPolygonCount++;
      if (!Array.isArray(geom.coordinates)) {
        errors.push(issue('error', 'INVALID_COORDINATES', 'MultiPolygon.coordinates 必须为数组', i, code));
        geometryKeys.push('');
        continue;
      }
      polygons = geom.coordinates as unknown as Polygon[];
    } else {
      errors.push(issue('error', 'UNSUPPORTED_GEOMETRY', `不支持的几何类型 ${String(geom.type)}`, i, code));
      geometryKeys.push('');
      continue;
    }

    // 6. 空几何检测
    if (polygons.length === 0 || polygons.every((poly) => !Array.isArray(poly) || poly.length === 0)) {
      errors.push(issue('error', 'EMPTY_GEOMETRY', '几何为空（无多边形）', i, code));
      stats.emptyGeometries++;
      geometryKeys.push('');
      continue;
    }

    let featurePoints = 0;
    let featureError = false;
    for (let pi = 0; pi < polygons.length; pi++) {
      const poly = polygons[pi];
      if (!Array.isArray(poly) || poly.length === 0) {
        errors.push(issue('error', 'EMPTY_POLYGON', `polygon[${pi}] 为空`, i, code));
        featureError = true;
        continue;
      }
      for (let ri = 0; ri < poly.length; ri++) {
        const ring = poly[ri];
        if (!Array.isArray(ring) || ring.length < 4) {
          errors.push(issue('error', 'RING_TOO_SHORT', `polygon[${pi}].ring[${ri}] 点数不足 4`, i, code));
          featureError = true;
          continue;
        }
        // 3/4. 坐标值有效 + 经纬度顺序
        let validRing = true;
        for (let ci = 0; ci < ring.length; ci++) {
          const pt = ring[ci];
          if (!Array.isArray(pt) || pt.length < 2 || typeof pt[0] !== 'number' || typeof pt[1] !== 'number') {
            errors.push(issue('error', 'INVALID_COORDINATE', `polygon[${pi}].ring[${ri}][${ci}] 不是 [lng,lat]`, i, code));
            validRing = false;
            break;
          }
          const [lng, lat] = pt;
          if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
            errors.push(issue('error', 'NON_FINITE_COORDINATE', `坐标含 NaN/Infinity`, i, code));
            validRing = false;
            break;
          }
          if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
            errors.push(issue('error', 'COORDINATE_ORDER_OR_RANGE', `坐标越界或经纬度颠倒 [${lng},${lat}]`, i, code));
            validRing = false;
            break;
          }
          if (bbox && (lng < bbox.minLng || lng > bbox.maxLng || lat < bbox.minLat || lat > bbox.maxLat)) {
            errors.push(issue('error', 'OUT_OF_BBOX', `坐标不在指定疆域范围 [${lng},${lat}]`, i, code));
            validRing = false;
            break;
          }
          const dec = Math.max(decimalPlaces(lng), decimalPlaces(lat));
          if (dec > stats.maxObservedPrecision) stats.maxObservedPrecision = dec;
          if (typeof precision === 'number' && dec > precision) {
            warnings.push(issue('warning', 'PRECISION_EXCEEDED', `坐标精度 ${dec} 位 > 声明 ${precision} 位`, i, code));
          }
          featurePoints++;
        }
        if (!validRing) {
          featureError = true;
          continue;
        }
        // 5. 几何结构闭合（首尾完全相同，不自动闭合）
        const first = ring[0];
        const last = ring[ring.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) {
          errors.push(issue('error', 'RING_NOT_CLOSED', `polygon[${pi}].ring[${ri}] 首尾未闭合`, i, code));
          featureError = true;
        }
        // 零面积环为 error；极小岛礁环（<1e-10 deg² ≈ 1 m²）保留几何但记 warning，不静默裁掉
        const area = ringArea(ring as Ring);
        if (area < 1e-14) {
          errors.push(issue('error', 'DEGENERATE_RING', `polygon[${pi}].ring[${ri}] 面积为零`, i, code));
          featureError = true;
        } else if (area < 1e-10) {
          warnings.push(issue('warning', 'TINY_ISLAND_RING', `polygon[${pi}].ring[${ri}] 极小岛礁环（面积 ${area.toExponential(2)} deg²），已保留`, i, code));
        }
      }
    }
    stats.totalPoints += featurePoints;

    // 7. 重复边界检测（以规范化几何为指纹）
    const key = canonicalGeometry(geom as { type: string; coordinates: unknown });
    geometryKeys.push(key);
    if (seenKeys.has(key)) {
      stats.duplicateBoundaries++;
      errors.push(
        issue('error', 'DUPLICATE_BOUNDARY', `与 feature[${seenKeys.get(key)}] 几何完全重复（代码 ${code}）`, i, code)
      );
    } else {
      seenKeys.set(key, i);
    }
    if (featureError) {
      // 错误已逐条记录，仍计入 featureCount
    }
  }

  stats.featureCount = fc.features.length;
  const valid = errors.length === 0;
  return { valid, errors, warnings, stats, geometryKeys };
}
