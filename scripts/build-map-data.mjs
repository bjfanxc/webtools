/**
 * 地图边界数据精简构建（离线重导用，非运行时）
 * ------------------------------------------------------------
 * 输入：已规范化的高德行政区域边界 GeoJSON 源目录（provinces.json + cities/ + counties/），
 *       坐标系 GCJ-02；源目录原始归档不随仓库发布，重导时通过命令行参数传入。
 * 输出：public/data/maps/ —— 仅保留 ECharts 地图与统计匹配所需的最小属性：
 *       properties.name（全称，地图区域主键）、regionCode（民政部代码，台湾省缺省不补）、
 *       parentCode（县级所属地级/省级代码，仅市县文件）、cp（行政中心，供标签定位）。
 * 不修改任何几何坐标，不编造缺失代码；边界来源与合规说明写入 meta.json。
 *
 * 用法：node scripts/build-map-data.mjs <已规范化边界源目录>
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.argv[2]) {
  console.error('用法：node scripts/build-map-data.mjs <已规范化边界源目录（含 provinces.json / cities / counties）>');
  process.exit(1);
}
const SRC = path.resolve(process.argv[2]);
const OUT = path.join(ROOT, 'public', 'data', 'maps');

if (!fs.existsSync(path.join(SRC, 'provinces.json'))) {
  console.error(`✘ 源目录缺少 provinces.json：${SRC}`);
  process.exit(1);
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf-8'));

function slimFeature(f, { keepParent = false } = {}) {
  const p = f.properties ?? {};
  const props = {
    name: String(p.fullname || p.name || ''),
    cp: Array.isArray(p.center) && p.center.length === 2 ? p.center : undefined,
  };
  const code = String(p.regionCode ?? '');
  if (code) props.regionCode = code;
  if (keepParent && p.parentCode) props.parentCode = String(p.parentCode);
  if (!props.name) throw new Error(`存在缺少名称的要素：${JSON.stringify(p).slice(0, 120)}`);
  return { type: 'Feature', properties: props, geometry: f.geometry };
}

function writeCollection(file, features) {
  fs.writeFileSync(file, JSON.stringify({ type: 'FeatureCollection', features }), 'utf-8');
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'cities'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'counties'), { recursive: true });

const srcProvinces = readJson(path.join(SRC, 'provinces.json'));
const provinceFeatures = (srcProvinces.features ?? []).map((f) => slimFeature(f));
writeCollection(path.join(OUT, 'provinces.json'), provinceFeatures);

let cityFileCount = 0;
let cityFeatureCount = 0;
for (const name of fs.readdirSync(path.join(SRC, 'cities')).sort()) {
  if (!name.endsWith('.json')) continue;
  const raw = readJson(path.join(SRC, 'cities', name));
  const features = (raw.features ?? []).map((f) => slimFeature(f));
  writeCollection(path.join(OUT, 'cities', name), features);
  cityFileCount++;
  cityFeatureCount += features.length;
}

let countyFileCount = 0;
let countyFeatureCount = 0;
for (const name of fs.readdirSync(path.join(SRC, 'counties')).sort()) {
  if (!name.endsWith('.json')) continue;
  const raw = readJson(path.join(SRC, 'counties', name));
  const features = (raw.features ?? []).map((f) => slimFeature(f, { keepParent: true }));
  writeCollection(path.join(OUT, 'counties', name), features);
  countyFileCount++;
  countyFeatureCount += features.length;
}

let sourceManifest = {};
try {
  sourceManifest = readJson(path.join(SRC, 'manifest.json'));
} catch {
  // 源目录没有 manifest 时仅写已知来源说明
}

const meta = {
  schemaVersion: 1,
  dataAsOf: '2025',
  coordinateSystem: sourceManifest.coordinateSystem || 'GCJ-02',
  provider: '高德开放平台 Web服务 行政区域查询 district',
  sourceUrl: sourceManifest.sourceUrl || 'https://lbs.amap.com/api/webservice/guide/api/district',
  capturedAt: sourceManifest.importedAt || '',
  simplification: sourceManifest.simplification || null,
  licenseNote:
    sourceManifest.licenseNote ||
    '边界来源为高德开放平台 Web服务，坐标系 GCJ-02；仅供本平台数据可视化，正式出版需另取自然资源部标准地图并标注审图号。',
  counts: {
    provinces: provinceFeatures.length,
    cities: cityFeatureCount,
    counties: countyFeatureCount,
  },
  files: {
    provinces: 'provinces.json',
    cities: 'cities/<省级代码>.json',
    counties: 'counties/<省级代码>.json',
  },
  note: 'properties.name 为行政区全称（地图区域主键），regionCode 为民政部代码（台湾省缺省），parentCode 为县级所属上级代码，cp 为行政中心 [lng, lat]。',
};
fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify(meta, null, 2), 'utf-8');

console.log(
  `✔ 已生成 public/data/maps：省级 ${provinceFeatures.length}，地级 ${cityFeatureCount}（${cityFileCount} 省），县级 ${countyFeatureCount}（${countyFileCount} 省）`
);
