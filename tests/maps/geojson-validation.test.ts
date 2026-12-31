/**
 * GeoJSON 校验器测试（合成夹具均为「非真实数据」，仅验证校验规则）
 * 覆盖：文件解析、Polygon/MultiPolygon、坐标数值与顺序、环闭合、空几何、
 * 重复边界、坐标系与精度完整性、SHA-256 checksum。
 * 运行：node --experimental-strip-types tests/maps/geojson-validation.test.ts
 */
import { validateGeoJSON, computeBoundaryChecksum } from '../../src/utils/geojson-validation.ts';
import { parseAmapPolyline, parseAmapCenter } from '../../src/adapters/geo/boundary.adapter.ts';
import { createAsyncSuite } from '../versions/_helpers.ts';

const suite = createAsyncSuite('GeoJSON 校验与适配器（合成夹具，非真实数据）');
const OPTS = {
  coordinateSystem: 'GCJ-02',
  maxPrecision: 4,
  bbox: { minLng: 70, maxLng: 138, minLat: 3, maxLat: 56 },
};

/** 合成矩形 Feature（非真实数据） */
function rectFeature(code: string, x0 = 100, y0 = 30, w = 1, h = 1) {
  const ring = [
    [x0, y0],
    [x0 + w, y0],
    [x0 + w, y0 + h],
    [x0, y0 + h],
    [x0, y0],
  ];
  return {
    type: 'Feature',
    properties: { sourceCode: code, name: `合成区${code}` },
    geometry: { type: 'Polygon' as const, coordinates: [ring] },
  };
}
function fc(features: unknown[], extra: Record<string, unknown> = {}) {
  return {
    type: 'FeatureCollection',
    provenance: { coordinateSystem: 'GCJ-02', precisionDigits: 4, ...extra },
    features,
  };
}
function codes(res: { errors: Array<{ code: string }>; warnings: Array<{ code: string }> }) {
  return [...res.errors.map((e) => e.code), ...res.warnings.map((w) => w.code)];
}

// 1. GeoJSON 文件解析 & 合法正例
const ok = validateGeoJSON(fc([rectFeature('110101'), rectFeature('110102', 102, 30)]), OPTS);
await suite.equal('合法 Polygon 正例通过', ok.valid, true);
await suite.equal('Polygon 统计正确', ok.stats.polygonCount, 2);
await suite.equal('非对象输入拒绝', validateGeoJSON('not-json').valid, false);
await suite.equal('顶层类型错误拒绝', codes(validateGeoJSON({ ...fc([]), type: 'Point' }, OPTS)).includes('INVALID_TYPE'), true);
await suite.equal('features 缺失拒绝', codes(validateGeoJSON({ type: 'FeatureCollection' }, OPTS)).includes('INVALID_FEATURES'), true);
await suite.equal('Feature 结构非法拒绝', codes(validateGeoJSON(fc([{ type: 'Point' }]), OPTS)).includes('INVALID_FEATURE'), true);
await suite.equal('缺少 sourceCode 拒绝', codes(validateGeoJSON(fc([{ ...rectFeature('110101'), properties: {} }]), OPTS)).includes('MISSING_SOURCE_CODE'), true);

// 2. Polygon / MultiPolygon
const multi = fc([
  {
    type: 'Feature',
    properties: { sourceCode: '110103' },
    geometry: { type: 'MultiPolygon', coordinates: [[rectFeature('x').geometry.coordinates[0]]] },
  },
]);
const multiRes = validateGeoJSON(multi, OPTS);
await suite.equal('MultiPolygon 正例通过', multiRes.valid, true);
await suite.equal('MultiPolygon 统计正确', multiRes.stats.multiPolygonCount, 1);
await suite.equal(
  'Point 几何拒绝',
  codes(validateGeoJSON(fc([{ ...rectFeature('110101'), geometry: { type: 'Point', coordinates: [100, 30] } }]), OPTS)).includes('UNSUPPORTED_GEOMETRY'),
  true
);
await suite.equal(
  'MultiPolygon coordinates 非数组拒绝',
  codes(validateGeoJSON(fc([{ ...rectFeature('110101'), geometry: { type: 'MultiPolygon', coordinates: 'bad' } }]), OPTS)).includes('INVALID_COORDINATES'),
  true
);

// 3. 坐标值有效、坐标顺序正确
const badNaN = rectFeature('110101');
badNaN.geometry.coordinates[0][1][0] = Number.NaN;
await suite.equal('NaN 坐标拒绝', codes(validateGeoJSON(fc([badNaN]), OPTS)).includes('NON_FINITE_COORDINATE'), true);
const swapped = rectFeature('110101');
swapped.geometry.coordinates[0][0] = [30, 100];
await suite.equal('经纬度颠倒/越界拒绝', codes(validateGeoJSON(fc([swapped]), OPTS)).includes('COORDINATE_ORDER_OR_RANGE'), true);
const outBbox = rectFeature('110101', 150, 30);
await suite.equal('疆域哨兵越界拒绝', codes(validateGeoJSON(fc([outBbox]), OPTS)).includes('OUT_OF_BBOX'), true);
const highPrecision = rectFeature('110101', 100.123456, 30);
await suite.equal('超精度告警', codes(validateGeoJSON(fc([highPrecision]), OPTS)).includes('PRECISION_EXCEEDED'), true);

// 4. 环闭合 & 空几何 & 退化
const unclosed = rectFeature('110101');
unclosed.geometry.coordinates[0].pop();
await suite.equal('未闭合环拒绝', codes(validateGeoJSON(fc([unclosed]), OPTS)).includes('RING_NOT_CLOSED'), true);
const degenerate = rectFeature('110101', 100, 30, 0, 0);
await suite.equal('退化环拒绝', codes(validateGeoJSON(fc([degenerate]), OPTS)).includes('DEGENERATE_RING'), true);
const empty = { ...rectFeature('110101'), geometry: { type: 'MultiPolygon' as const, coordinates: [] } };
await suite.equal('空几何拒绝', codes(validateGeoJSON(fc([empty]), OPTS)).includes('EMPTY_GEOMETRY'), true);
const shortRing = { ...rectFeature('110101'), geometry: { type: 'Polygon' as const, coordinates: [[[100, 30], [101, 30], [100, 30]]] } };
await suite.equal('过短环拒绝', codes(validateGeoJSON(fc([shortRing]), OPTS)).includes('RING_TOO_SHORT'), true);

// 5. 重复边界检测
const dup = validateGeoJSON(fc([rectFeature('110101'), rectFeature('110101')]), OPTS);
await suite.equal('几何完全重复拒绝', dup.valid, false);
await suite.equal('重复边界错误码', codes(dup).includes('DUPLICATE_BOUNDARY'), true);
await suite.equal('重复边界计数', dup.stats.duplicateBoundaries, 1);

// 6. 坐标系与精度信息完整性
const { coordinateSystem: _cs, ...noCsOpts } = OPTS;
await suite.equal('缺少坐标系拒绝', codes(validateGeoJSON({ ...fc([rectFeature('110101')]), provenance: { precisionDigits: 4 } }, noCsOpts)).includes('MISSING_COORDINATE_SYSTEM'), true);
await suite.equal('缺少精度拒绝', codes(validateGeoJSON({ ...fc([rectFeature('110101')]), provenance: { coordinateSystem: 'GCJ-02' } }, noCsOpts)).includes('MISSING_PRECISION'), true);
await suite.equal('坐标系不符拒绝', codes(validateGeoJSON(fc([rectFeature('110101')], { coordinateSystem: 'WGS84' }), OPTS)).includes('COORDINATE_SYSTEM_MISMATCH'), true);
await suite.equal('期望要素数不符告警', codes(validateGeoJSON(fc([rectFeature('110101')]), { ...OPTS, expectedFeatureCount: 2 })).includes('FEATURE_COUNT_MISMATCH'), true);

// 7. 适配器：高德 polyline 与 checksum
const pl = '100,30;101,30;101,31;100,31;100,30';
const parsed = parseAmapPolyline(pl);
await suite.equal('polyline 解析为 MultiPolygon', parsed?.type, 'MultiPolygon');
await suite.equal('解析后环闭合', parsed && 'coordinates' in parsed && (parsed.coordinates as number[][][][])[0][0].length, 5);
await suite.equal('非法 polyline 返回 null', parseAmapPolyline('abc'), null);
await suite.equal('空 polyline 返回 null', parseAmapPolyline(''), null);
await suite.equal('center 解析', JSON.stringify(parseAmapCenter('116.4074123,39.9042123')), '[116.4074,39.9042]');
const c1 = await computeBoundaryChecksum(parsed!);
const c2 = await computeBoundaryChecksum(parsed!);
await suite.equal('checksum 为 64 位 SHA-256', /^[0-9a-f]{64}$/.test(c1), true);
await suite.equal('checksum 确定性', c1 === c2, true);

suite.finish();
