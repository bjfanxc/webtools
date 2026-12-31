/**
 * 边界数据规范化（第五阶段 · 地图可视化）
 * ------------------------------------------------------------
 * 把采集原始结果（scripts/fetch-boundaries.html 经腾讯代理采集的
 * data-archive/geo-raw/.capture.json，或 scripts/fetch-boundaries-key.mjs
 * 经个人 key 采集的 .capture-key.json）规范化为静态数据资产：
 *   public/data/geo/provinces.json  —— GeoJSON FeatureCollection（GCJ-02）
 *                                      + provenance 外国成员（来源溯源）
 * 校验：adcode 6 位、MultiPolygon、坐标落在含南海诸岛的中国疆域范围；按 adcode 排序。
 * 轻量：原始高精度边界做保拓扑 Douglas-Peucker 抽稀 + 4 位小数（约 11m），
 *       微小岛礁环自适应更细容差，避免 SVG 渲染 80 万点；不改变边界归属。
 * 报告：已采集省份 / 相对民政部 34 省的缺失项。运行时只读该资产，零 key。
 *
 * 用法：node scripts/process-geo.mjs [raw文件路径]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GEO_DIR = path.join(ROOT, 'public', 'data', 'geo');
const RAW_DIR = path.join(ROOT, 'data-archive', 'geo-raw');
const rawPath = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(RAW_DIR, '.capture.json');
const OUT = path.join(GEO_DIR, 'provinces.json');

// 中国疆域大致范围（GCJ-02 与 WGS84 在此尺度差异可忽略，仅作合法性哨兵）
// 下限含南海诸岛（海南省管辖至曾母暗沙约 3.9°N），不得为压缩地图而裁掉
const BBOX = { minLng: 70, maxLng: 138, minLat: 3, maxLat: 56 };
const PRECISION = 4; // 0.0001° ≈ 11m，省级 SVG 视图下远小于 1 像素
const MAX_TOL = 0.02; // 约 2km，1000px 省级视图下约 0.3px
const round = (n) => Math.round(n * 10 ** PRECISION) / 10 ** PRECISION;

/** 保拓扑 Douglas-Peucker（闭合环先去闭合末点，抽稀后再闭合） */
function simplifyRing(ring) {
  const src = ring.map(([lng, lat]) => [round(lng), round(lat)]);
  const closed = src.length > 2 && src[0][0] === src[src.length - 1][0] && src[0][1] === src[src.length - 1][1];
  const pts = closed ? src.slice(0, -1) : src;
  let minLng = 999, maxLng = -999, minLat = 999, maxLat = -999;
  for (const [x, y] of pts) {
    if (x < minLng) minLng = x;
    if (x > maxLng) maxLng = x;
    if (y < minLat) minLat = y;
    if (y > maxLat) maxLat = y;
  }
  // 小岛礁用更细容差，避免消失
  const span = Math.min(maxLng - minLng, maxLat - minLat);
  const tol = Math.min(MAX_TOL, Math.max(0.001, span * 0.01));
  if (pts.length <= 4) return src;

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
    const len2 = dx * dx + dy * dy;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const [x, y] = pts[i];
      let d2;
      if (len2 === 0) {
        d2 = (x - x1) ** 2 + (y - y1) ** 2;
      } else {
        const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len2));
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

const raw = JSON.parse(fs.readFileSync(rawPath, 'utf-8'));
const geojson = raw.geojson ?? raw;
const provenance = raw.provenance ?? {};
if (!geojson || !Array.isArray(geojson.features)) {
  console.error('✘ 原始数据缺少 geojson.features');
  process.exit(1);
}

const errors = [];
const features = [];
let originalPoints = 0;
let retainedPoints = 0;
for (const f of geojson.features) {
  const p = f.properties || {};
  if (!/^\d{6}$/.test(String(p.adcode))) errors.push(`adcode 非法：${p.adcode}`);
  if (!f.geometry || f.geometry.type !== 'MultiPolygon') {
    errors.push(`${p.adcode} geometry 非 MultiPolygon`);
    continue;
  }
  let pts = 0;
  for (const poly of f.geometry.coordinates) {
    for (const ring of poly) {
      for (const [lng, lat] of ring) {
        pts++;
        originalPoints++;
        if (lng < BBOX.minLng || lng > BBOX.maxLng || lat < BBOX.minLat || lat > BBOX.maxLat) {
          errors.push(`${p.adcode} 坐标越界 [${lng},${lat}]`);
        }
      }
    }
  }
  if (pts < 4) errors.push(`${p.adcode} 边界点过少（${pts}）`);
  const coordinates = f.geometry.coordinates
    .map((poly) => poly.map((ring) => simplifyRing(ring)))
    .filter((poly) => poly.length > 0);
  for (const poly of coordinates) for (const ring of poly) retainedPoints += ring.length;
  features.push({
    type: 'Feature',
    properties: {
      adcode: String(p.adcode),
      // 民政部省级代码（可能为空，如台湾省）；与服务商 adcode 严格分离，不得混用
      mcaCode: typeof p.mcaCode === 'string' ? p.mcaCode : '',
      name: p.name ?? '',
      fullname: p.fullname ?? p.name ?? '',
      center: Array.isArray(p.center) ? p.center.map(round) : null,
    },
    geometry: { type: 'MultiPolygon', coordinates },
  });
}

features.sort((a, b) => (a.properties.adcode < b.properties.adcode ? -1 : a.properties.adcode > b.properties.adcode ? 1 : 0));

// 对照民政部 34 省：非空代码按 mcaCode 匹配；民政部无代码省份（台湾省）按名称匹配，不自造代码
const regionData = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'region-data.json'), 'utf-8'));
const mcaProvinces = regionData.provinces.map((p) => ({ code: p.code, name: p.name }));
const haveCodes = new Set(features.map((f) => f.properties.mcaCode).filter(Boolean));
const haveNames = new Set(features.map((f) => f.properties.name));
const missing = mcaProvinces.filter((p) => (p.code ? !haveCodes.has(p.code) : !haveNames.has(p.name)));

const out = {
  type: 'FeatureCollection',
  provenance: {
    ...provenance,
    normalizedAt: new Date().toISOString(),
    provinceCount: features.length,
    expectedProvinceCount: mcaProvinces.length,
    missingProvinces: missing.map((p) => `${p.code} ${p.name}`),
    complete: missing.length === 0,
    simplification: {
      algorithm: 'Douglas-Peucker',
      maxToleranceDeg: MAX_TOL,
      precisionDigits: PRECISION,
      originalPoints,
      retainedPoints,
    },
  },
  features,
};

if (errors.length) {
  console.error('✘ 校验失败：');
  for (const e of errors.slice(0, 20)) console.error('  - ' + e);
  process.exit(1);
}

fs.mkdirSync(GEO_DIR, { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out), 'utf-8');
const bytes = fs.statSync(OUT).size;
console.log(`✔ 已写入 ${path.relative(ROOT, OUT)}（${(bytes / 1024).toFixed(1)} KB）`);
console.log(`  省份 ${features.length}/${mcaProvinces.length}，complete=${missing.length === 0}`);
console.log(`  点数 ${originalPoints} → ${retainedPoints}（${((1 - retainedPoints / originalPoints) * 100).toFixed(1)}% 压缩）`);
if (missing.length) console.log('  缺失：' + missing.map((p) => p.name).join('、'));
console.log('  来源：' + (provenance.provider ?? '?') + ' / ' + (provenance.coordinateSystem ?? '?'));
