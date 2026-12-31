/**
 * 地图投影公共工具测试
 * 运行：node --experimental-strip-types tests/maps/map-projection.test.ts
 */
import { createAsyncSuite } from '../versions/_helpers.ts';
import {
  VB_W,
  VB_H,
  CENTER_LNG,
  CENTER_LAT,
  KX,
  SCALE,
  INSET,
  projectNational,
  polygonsOf,
  collectBounds,
  createFittedProjector,
  buildFeaturePath,
  buildInsetPath,
  lerpColor,
} from '../../src/utils/map-projection.ts';

const suite = createAsyncSuite('地图投影公共工具');

suite.section('全国投影');
const center = projectNational(CENTER_LNG, CENTER_LAT);
await suite.equal('中心经度投影到画布水平中心', center[0], VB_W / 2);
await suite.equal('中心纬度投影到画布垂直中心', center[1], VB_H / 2);
const east = projectNational(CENTER_LNG + 1, CENTER_LAT);
await suite.check('向东 x 增大', east[0] > center[0], `${east[0]} > ${center[0]}`);
await suite.equal('经度步长 = KX * SCALE', Math.round((east[0] - center[0]) * 100) / 100, Math.round(KX * SCALE * 100) / 100);
const north = projectNational(CENTER_LNG, CENTER_LAT + 1);
await suite.check('向北 y 减小', north[1] < center[1], `${north[1]} < ${center[1]}`);

suite.section('几何规整与包围盒');
const poly = { type: 'Polygon' as const, coordinates: [[[100, 30], [110, 30], [110, 40], [100, 40], [100, 30]]] };
const multi = {
  type: 'MultiPolygon' as const,
  coordinates: [
    [[[100, 30], [101, 30], [101, 31], [100, 30]]],
    [[[110, 40], [112, 40], [112, 42], [110, 40]]],
  ],
};
await suite.equal('Polygon 规整为 1 个多边形', polygonsOf(poly).length, 1);
await suite.equal('MultiPolygon 规整为 2 个多边形', polygonsOf(multi).length, 2);
await suite.deepEqual('收集 Polygon 包围盒', collectBounds(poly.coordinates), { minLng: 100, maxLng: 110, minLat: 30, maxLat: 40 });
await suite.deepEqual('收集 MultiPolygon 包围盒', collectBounds(multi.coordinates), { minLng: 100, maxLng: 112, minLat: 30, maxLat: 42 });
await suite.equal('空坐标返回 null', collectBounds([]), null);
await suite.equal('非数值坐标返回 null', collectBounds([['a', 'b']]), null);

suite.section('自适应下钻投影');
const bounds = { minLng: 100, maxLng: 110, minLat: 30, maxLat: 40 };
const fitted = createFittedProjector(bounds, { padding: 46 });
const corners: Array<[number, number]> = [
  fitted(bounds.minLng, bounds.minLat),
  fitted(bounds.maxLng, bounds.minLat),
  fitted(bounds.minLng, bounds.maxLat),
  fitted(bounds.maxLng, bounds.maxLat),
];
await suite.check(
  '拟合后所有角点落在画布内并保留内边距',
  corners.every(([x, y]) => x >= 46 - 0.01 && x <= VB_W - 46 + 0.01 && y >= 46 - 0.01 && y <= VB_H - 46 + 0.01),
  JSON.stringify(corners)
);
await suite.check(
  '拟合结果水平/垂直居中',
  Math.abs(corners[0][0] + corners[1][0] - VB_W) < 0.05 && Math.abs(corners[2][1] + corners[0][1] - VB_H) < 0.05,
  JSON.stringify(corners)
);
const degenerate = createFittedProjector({ minLng: 100, maxLng: 100, minLat: 30, maxLat: 30 });
await suite.check(
  '零跨度包围盒不产生 NaN',
  Number.isFinite(degenerate(100, 30)[0]) && Number.isFinite(degenerate(100, 30)[1])
);

suite.section('SVG 路径生成');
const d = buildFeaturePath(poly, projectNational);
await suite.check('path 以 M 开头且闭合于 Z', d.startsWith('M') && d.endsWith('Z'), d);
await suite.equal('单环仅一个 M 命令', (d.match(/M/g) ?? []).length, 1);
await suite.equal('MultiPolygon 生成两条闭合环路径', (buildFeaturePath(multi, projectNational).match(/Z/g) ?? []).length, 2);
await suite.equal('少于 3 点的环被忽略', buildFeaturePath({ type: 'Polygon', coordinates: [[[100, 30], [101, 31]]] }, projectNational), '');
await suite.equal('空几何返回空串', buildFeaturePath({ type: 'Polygon', coordinates: [] }, projectNational), '');

const inset = buildInsetPath(multi, INSET);
await suite.check('插图 path 非空且闭合', inset.length > 0 && inset.endsWith('Z'));
const nums = (inset.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
const xs = nums.filter((_, i) => i % 2 === 0);
const ys = nums.filter((_, i) => i % 2 === 1);
await suite.check(
  '插图所有点位于插图框内',
  xs.every((x) => x >= INSET.x && x <= INSET.x + INSET.w) && ys.every((y) => y >= INSET.y && y <= INSET.y + INSET.h),
  `x:[${Math.min(...xs)},${Math.max(...xs)}] y:[${Math.min(...ys)},${Math.max(...ys)}]`
);
await suite.equal('null 几何插图返回空串', buildInsetPath(null), '');
await suite.equal('undefined 几何插图返回空串', buildInsetPath(undefined), '');

suite.section('顺序色阶');
const lo = [239, 246, 255];
const hi = [37, 99, 235];
await suite.equal('t=0 取低值色', lerpColor(lo, hi, 0), 'rgb(239,246,255)');
await suite.equal('t=1 取高值色', lerpColor(lo, hi, 1), 'rgb(37,99,235)');
await suite.equal('t=0.5 线性中点', lerpColor(lo, hi, 0.5), `rgb(${Math.round((239 + 37) / 2)},${Math.round((246 + 99) / 2)},${Math.round((255 + 235) / 2)})`);

suite.finish();
