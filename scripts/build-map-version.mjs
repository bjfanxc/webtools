/**
 * 地图边界独立版本构建器
 * ------------------------------------------------------------
 * 输入：data-archive/geo-raw/.raw-boundaries.jsonl（高德一次性采集）
 *       public/data/geo/provinces.json（省级合规边界）
 *       public/data/versions/2025/region-records.json（民政部 RegionRecord[]）
 * 输出：public/data/geo/versions/<versionId>/  +  public/data/geo/registry/versions.json
 * 保证：GeoJSON 校验 + SHA-256 双钉住 + 防覆盖 + 失败不注册 + 原子发布 + 问题清单。
 *
 * 用法：node --experimental-strip-types scripts/build-map-version.mjs
 * 环境变量：MAP_VERSION_ID（默认 geo_amap_20251231_v1）、REGION_VERSION_ID（默认 2025）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateGeoJSON, computeBoundaryChecksum, ringArea } from '../src/utils/geojson-validation.ts';
import { buildMapBoundaryRelations } from '../src/utils/map-boundary-relation.ts';
import { validateMapVersionManifest, validateMapVersionRegistry, canOverwriteMapVersion } from '../src/utils/map-version.ts';
import { parseAmapPolyline, parseAmapCenter } from '../src/adapters/geo/boundary.adapter.ts';
import { simplifyGeometry } from './lib/geo-simplify.mjs';
import { sha256Hex } from '../src/services/version-loader.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GEO = path.join(ROOT, 'public', 'data', 'geo');
const VERSION_ID = process.env.MAP_VERSION_ID || 'geo_amap_20251231_v1';
const REGION_VERSION_ID = process.env.REGION_VERSION_ID || '2025';
const SOURCE = '高德开放平台 Web服务 行政区域查询 district';
const SOURCE_URL = 'https://lbs.amap.com/api/webservice/guide/api/district';
const COORDINATE_SYSTEM = 'GCJ-02';
const PRECISION = 4;
const BBOX = { minLng: 70, maxLng: 138, minLat: 3, maxLat: 56 };
// staging 放在 public 之外，避免 dev server 的文件监视器锁定目录导致发布阶段 rename 失败
const STAGING = path.join(ROOT, 'data-archive', `.geo-staging-${VERSION_ID}-${process.pid}-${Date.now()}`);
const FINAL = path.join(GEO, 'versions', VERSION_ID);
const REGISTRY_DIR = path.join(GEO, 'registry');
const REGISTRY_FILE = path.join(REGISTRY_DIR, 'versions.json');

const sha = async (buf) => sha256Hex(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const writeJson = (file, obj) => fs.writeFileSync(file, JSON.stringify(obj), 'utf-8');
const hash64 = (text) => {
  let h = 0xcbf29ce484222325n;
  const mask = (1n << 64n) - 1n;
  for (let i = 0; i < text.length; i++) {
    h ^= BigInt(text.charCodeAt(i));
    h = (h * 0x100000001b3n) & mask;
  }
  return 'bnd_' + h.toString(16).padStart(16, '0');
};

const registry = fs.existsSync(REGISTRY_FILE)
  ? JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf-8'))
  : { schemaVersion: 1, updatedAt: new Date().toISOString(), defaultVersionId: null, versions: [] };
const regErrors = validateMapVersionRegistry(registry);
if (regErrors.length) {
  console.error('✘ 既有地图版本注册表非法：', regErrors);
  process.exit(1);
}
const overwrite = canOverwriteMapVersion(registry, VERSION_ID);
if (!overwrite.allowed) {
  console.error('✘ ' + overwrite.reason);
  process.exit(1);
}

const records = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'public', 'data', 'versions', REGION_VERSION_ID, 'region-records.json'), 'utf-8')
);
const byId = new Map(records.map((r) => [r.id, r]));
const byCode = new Map(records.filter((r) => r.code).map((r) => [`${r.codeStandard}|${r.code}`, r]));
function provinceOf(r) {
  let cur = r;
  for (let i = 0; i < 8 && cur; i++) {
    if (cur.level === 1) return cur.code;
    cur = cur.parentId ? byId.get(cur.parentId) : null;
  }
  return '';
}

const importedAt = new Date().toISOString();
const candidates = [];
const issues = [];
let originalPoints = 0;
let retainedPoints = 0;

function makeFeature(sourceCode, name, fullname, level, provinceCode, geometry, center, extra = {}) {
  const boundaryId = hash64(`${SOURCE}|${VERSION_ID}|${sourceCode}|${level}`);
  const rec = byCode.get(`mca|${extra.regionCode ?? ''}`) ?? null;
  return {
    type: 'Feature',
    properties: {
      boundaryId,
      sourceCode,
      sourceCodeStandard: 'amap_adcode',
      regionCode: rec?.code ?? extra.regionCode ?? '',
      regionId: rec?.id ?? '',
      name,
      fullname,
      level,
      provinceCode,
      coordinateSystem: COORDINATE_SYSTEM,
      precision: PRECISION,
    status: 'active',
    parentCode: extra.parentCode ?? '100000',
    parentId: extra.parentId ?? '',
    center: center ?? null,
    checksum: '', // 后续异步填充
    ...extra,
  },
    geometry,
  };
}

// 1. 省级资产（复用已抽稀 provinces.json，不重采）
const provinceAsset = JSON.parse(fs.readFileSync(path.join(GEO, 'provinces.json'), 'utf-8'));
const provinceFeatures = [];
for (const f of provinceAsset.features) {
  const p = f.properties;
  // 服务商原始边界中的零面积退化环（非真实岛礁）显式剔除并记录 warning，不静默忽略
  let dropped = 0;
  const cleanedCoords = f.geometry.coordinates
    .map((poly) => poly.filter((ring) => {
      if (ringArea(ring) < 1e-14) { dropped++; return false; }
      return true;
    }))
    .filter((poly) => poly.length > 0);
  if (dropped > 0) {
    issues.push({
      severity: 'warning',
      code: 'ZERO_AREA_RING_DROPPED',
      message: `省级 ${p.fullname || p.name}（${p.adcode}）剔除 ${dropped} 个零面积退化环（非真实岛礁，未影响有效疆域）`,
      regionCode: p.mcaCode || '',
    });
  }
  const geometry = { type: f.geometry.type, coordinates: cleanedCoords };
  const checksum = await computeBoundaryChecksum(geometry);
  const mcaCode = p.mcaCode || '';
  const rec = mcaCode ? byCode.get(`mca|${mcaCode}`) ?? null : null;
  const boundaryId = hash64(`${SOURCE}|${VERSION_ID}|${p.adcode}|1`);
  const props = {
    boundaryId,
    sourceCode: p.adcode,
    sourceCodeStandard: 'amap_adcode',
    regionCode: rec?.code ?? '',
    regionId: rec?.id ?? '',
    name: p.fullname || p.name,
    fullname: p.fullname || p.name,
    level: 1,
    provinceCode: rec?.code ?? '',
    coordinateSystem: COORDINATE_SYSTEM,
    precision: PRECISION,
    status: 'active',
    parentCode: '100000',
    parentId: '',
    center: p.center ?? null,
    checksum,
  };
  provinceFeatures.push({ type: 'Feature', properties: props, geometry });
  candidates.push({
    boundaryId,
    sourceCode: p.adcode,
    sourceCodeStandard: 'amap_adcode',
    name: props.fullname,
    level: 1,
    checksum,
  });
}

// 2. 地县级原始采集记录
const RAW_BOUNDARIES = path.join(ROOT, 'data-archive', 'geo-raw', '.raw-boundaries.jsonl');
const rawLines = fs.existsSync(RAW_BOUNDARIES)
  ? fs.readFileSync(RAW_BOUNDARIES, 'utf-8').split('\n').filter((l) => l.trim())
  : [];
const rawByCode = new Map();
for (const line of rawLines) {
  try {
    const o = JSON.parse(line);
    rawByCode.set(o.code, o);
  } catch {
    issues.push({ severity: 'warning', code: 'MALFORMED_RAW_LINE', message: '采集原始文件存在半行，已跳过' });
  }
}

const cityByProvince = new Map();
const countyByProvince = new Map();
for (const r of records) {
  if (r.level !== 2 && r.level !== 3) continue;
  const raw = rawByCode.get(r.code);
  if (!raw) {
    issues.push({
      severity: 'warning',
      code: 'NO_CAPTURE_RECORD',
      message: `民政部记录未被采集覆盖：${r.name}（${r.code}）`,
      regionCode: r.code,
    });
    continue;
  }
  if (raw.status !== 'ok' || !raw.polyline) {
    issues.push({
      severity: 'warning',
      code: 'CAPTURE_FAILED',
      message: `服务商暂无该区划边界，不伪造：${r.name}（${r.code}，${raw.status} ${raw.error ?? ''}）`,
      regionCode: r.code,
    });
    continue;
  }
  const parsed = parseAmapPolyline(raw.polyline, PRECISION);
  if (!parsed) {
    issues.push({
      severity: 'error',
      code: 'POLYLINE_PARSE_FAILED',
      message: `polyline 解析失败：${r.name}（${r.code}）`,
      regionCode: r.code,
    });
    continue;
  }
  for (const poly of parsed.coordinates) for (const ring of poly) originalPoints += ring.length;
  const simplified = simplifyGeometry(parsed, {
    maxTolerance: r.level === 2 ? 0.005 : 0.002,
    minTolerance: 0.0005,
    precision: PRECISION,
  });
  let dropped = 0;
  const coords = (simplified.coordinates ?? [])
    .map((poly) => poly.filter((ring) => {
      if (ringArea(ring) < 1e-14) { dropped++; return false; }
      return true;
    }))
    .filter((poly) => poly.length > 0);
  if (dropped > 0) {
    issues.push({
      severity: 'warning',
      code: 'ZERO_AREA_RING_DROPPED',
      message: `${r.level === 2 ? '地级' : '县级'} ${r.name}（${r.code}）抽稀后剔除 ${dropped} 个零面积退化环`,
      regionCode: r.code,
    });
  }
  const geometry = { type: simplified.type, coordinates: coords };
  for (const poly of geometry.coordinates) for (const ring of poly) retainedPoints += ring.length;
  const checksum = await computeBoundaryChecksum(geometry);
  const provinceCode = provinceOf(r);
  const feature = makeFeature(
    raw.adcode,
    raw.amapName || r.name,
    r.name,
    r.level,
    provinceCode,
    geometry,
    parseAmapCenter(raw.center, PRECISION),
    { regionCode: r.code, regionId: r.id, parentCode: r.parentCode, parentId: r.parentId ?? '', checksum }
  );
  const bucket = r.level === 2 ? cityByProvince : countyByProvince;
  const arr = bucket.get(provinceCode) ?? [];
  arr.push(feature);
  bucket.set(provinceCode, arr);
  candidates.push({
    boundaryId: feature.properties.boundaryId,
    sourceCode: raw.adcode,
    sourceCodeStandard: 'amap_adcode',
    name: feature.properties.name,
    level: r.level,
    checksum,
  });
}

// 3. 组织输出文件
const outFiles = [];
function addGeoFile(relPath, role, features, extraProv = {}) {
  const asset = {
    type: 'FeatureCollection',
    provenance: {
      versionId: VERSION_ID,
      source: SOURCE,
      coordinateSystem: COORDINATE_SYSTEM,
      precisionDigits: PRECISION,
      importedAt,
      ...extraProv,
    },
    features,
  };
  const buf = Buffer.from(JSON.stringify(asset), 'utf-8');
  const file = path.join(STAGING, relPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  const res = validateGeoJSON(asset, { coordinateSystem: COORDINATE_SYSTEM, maxPrecision: PRECISION, bbox: BBOX });
  for (const e of res.errors) issues.push({ severity: 'error', code: e.code, message: `${relPath}: ${e.message}` });
  for (const w of res.warnings) issues.push({ severity: 'warning', code: w.code, message: `${relPath}: ${w.message}` });
  outFiles.push({ file: relPath, role, sha256: '', bytes: buf.length, boundaryCount: features.length });
  return res;
}

// 创建唯一 staging（不删除历史目录；失败保留 staging 供排查，不注册）
fs.mkdirSync(STAGING, { recursive: true });

addGeoFile('provinces.json', 'provinces', provinceFeatures, { level: 1 });
for (const [provinceCode, features] of cityByProvince) {
  addGeoFile(`cities/${provinceCode}.json`, 'cities', features, { level: 2, provinceCode });
}
for (const [provinceCode, features] of countyByProvince) {
  addGeoFile(`counties/${provinceCode}.json`, 'counties', features, { level: 3, provinceCode });
}

// 4. 关联与问题清单（只对省/地/县三级，乡级无可靠公开边界）
const relationResult = buildMapBoundaryRelations(
  records.filter((r) => r.level <= 3),
  candidates
);
const allIssues = [...issues, ...relationResult.issues];
const problemList = [
  ...relationResult.problemList,
  ...issues
    .filter((i) => i.code === 'CAPTURE_FAILED' || i.code === 'NO_CAPTURE_RECORD')
    .map((i) => ({ kind: 'missing_boundary', code: i.regionCode ?? '', name: '', detail: i.message })),
];
const errorCount = allIssues.filter((i) => i.severity === 'error').length;
const warningCount = allIssues.filter((i) => i.severity === 'warning').length;

const report = {
  versionId: VERSION_ID,
  passed: errorCount === 0,
  errorCount,
  warningCount,
  issues: allIssues,
  stats: {
    ...relationResult.stats,
    geoValidation: {
      files: outFiles.length,
      totalPointsBefore: originalPoints,
      totalPointsAfter: retainedPoints,
    },
  },
};
writeJson(path.join(STAGING, 'validation-report.json'), report);
writeJson(path.join(STAGING, 'problem-list.json'), problemList);
writeJson(path.join(STAGING, 'relations.json'), {
  versionId: VERSION_ID,
  regionVersionId: REGION_VERSION_ID,
  relations: relationResult.relations,
});

// 5. 文件 SHA-256 与 manifest
for (const f of outFiles) {
  f.sha256 = await sha(fs.readFileSync(path.join(STAGING, f.file)));
}
const reportBuf = fs.readFileSync(path.join(STAGING, 'validation-report.json'));
outFiles.push({
  file: 'validation-report.json',
  role: 'report',
  sha256: await sha(reportBuf),
  bytes: reportBuf.length,
});
const mainFile = outFiles.find((f) => f.role === 'provinces');
const manifest = {
  schemaVersion: 1,
  versionId: VERSION_ID,
  source: SOURCE,
  sourceUrl: SOURCE_URL,
  importedAt,
  dataAsOf: '', // 地图数据来源无官方“数据截止日期”字段，不默认等于行政区划截止日期
  coordinateSystem: COORDINATE_SYSTEM,
  boundaryCount: candidates.length,
  checksum: mainFile.sha256,
  validationStatus: errorCount > 0 ? 'failed' : warningCount > 0 ? 'warning' : 'passed',
  compatibleRegionVersions: [REGION_VERSION_ID],
  precision: PRECISION,
  status: errorCount > 0 ? 'draft' : 'published',
  description: '高德开放平台一次性采集的省/地/县三级合规边界，经抽稀、GeoJSON 校验与代码关联生成；运行时零 key',
  files: outFiles,
  licenseNote:
    '来源为高德开放平台 Web服务（合规白名单），坐标系 GCJ-02；仅供本平台数据可视化，正式出版需另取自然资源部标准地图并标注审图号。',
  simplification: {
    algorithm: 'Douglas-Peucker',
    maxToleranceDeg: 0.005,
    precisionDigits: PRECISION,
    originalPoints,
    retainedPoints,
  },
  errorCount,
  warningCount,
};
const manifestErrors = validateMapVersionManifest(manifest);
if (manifestErrors.length) {
  console.error('✘ manifest 校验失败：', manifestErrors);
  console.error('  未注册；临时产物保留于 ' + STAGING);
  process.exit(1);
}
writeJson(path.join(STAGING, 'manifest.json'), manifest);

// 6. 导入失败不得注册为正式版本
if (errorCount > 0) {
  console.error(`✘ 校验存在 ${errorCount} 项错误，已拒绝注册：`);
  for (const e of allIssues.filter((i) => i.severity === 'error').slice(0, 15)) {
    console.error('  - ' + e.code + ': ' + e.message);
  }
  console.error('  临时产物保留于 ' + STAGING + '（未写入注册表）');
  process.exit(1);
}

// 7. 逐文件发布到正式目录 + 单文件原子更新注册表（注册表是唯一对外生效开关）
// Windows 下被文件监视器锁定的目录无法整体 rename，故逐文件复制；
// 校验失败的构建不会写注册表，因此不会对外生效，也不会破坏历史版本文件。
fs.mkdirSync(FINAL, { recursive: true });
function copyTree(srcDir, dstDir) {
  for (const name of fs.readdirSync(srcDir)) {
    const src = path.join(srcDir, name);
    const dst = path.join(dstDir, name);
    if (fs.statSync(src).isDirectory()) {
      fs.mkdirSync(dst, { recursive: true });
      copyTree(src, dst);
    } else {
      fs.copyFileSync(src, dst);
    }
  }
}
copyTree(STAGING, FINAL);
const manifestBuf = fs.readFileSync(path.join(FINAL, 'manifest.json'));
const manifestChecksum = await sha(manifestBuf);
const entry = {
  ...manifest,
  manifestPath: `versions/${VERSION_ID}/manifest.json`,
  manifestChecksum,
};
const nextRegistry = {
  schemaVersion: 1,
  updatedAt: importedAt,
  defaultVersionId: registry.defaultVersionId ?? VERSION_ID,
  versions: [...registry.versions.filter((v) => v.versionId !== VERSION_ID), entry],
};
const regCheck = validateMapVersionRegistry(nextRegistry);
if (regCheck.length) {
  console.error('✘ 新注册表非法，已拒绝注册（历史版本未受影响）：', regCheck);
  process.exit(1);
}
fs.mkdirSync(REGISTRY_DIR, { recursive: true });
const tmpReg = path.join(REGISTRY_DIR, '.versions.json.tmp');
fs.writeFileSync(tmpReg, JSON.stringify(nextRegistry), 'utf-8');
fs.renameSync(tmpReg, REGISTRY_FILE);

console.log(`✔ 地图版本 ${VERSION_ID} 已发布`);
console.log(`  边界 ${manifest.boundaryCount} 个，文件 ${outFiles.length} 个，compat=${manifest.compatibleRegionVersions.join(',')}`);
console.log(`  代码关联：exact=${relationResult.stats.matchedByCode}, converted=${relationResult.stats.matchedByConversion}, nameOnly=${relationResult.stats.nameCandidates}, pending=${relationResult.stats.pendingReview}, unmatchedRec=${relationResult.stats.unmatchedRecords}, unmatchedBnd=${relationResult.stats.unmatchedBoundaries}`);
console.log(`  冲突：一对多=${relationResult.stats.conflictOneToMany}, 多对一=${relationResult.stats.conflictManyToOne}`);
console.log(`  校验：error=${errorCount}, warning=${warningCount}；点数 ${originalPoints} → ${retainedPoints}`);
console.log(`  manifest SHA-256: ${manifestChecksum}`);
