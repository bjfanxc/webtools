/**
 * 地图边界版本加载服务测试（真实已发布资产 + 篡改沙箱）
 * 运行：node --experimental-strip-types tests/maps/map-boundary-loader.test.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  clearMapBoundaryCache,
  loadMapVersionRegistry,
  loadMapManifest,
  loadBoundaryFile,
  loadMapRelations,
  loadDefaultMapManifest,
  loadMapProblemList,
  loadMapValidationReport,
  loadLegacyProvinceAsset,
} from '../../src/services/map-boundary-loader.ts';
import { VersionLoadError } from '../../src/services/version-loader.ts';
import { createAsyncSuite, createDiskClient, flipByte, ROOT } from '../versions/_helpers.ts';

const suite = createAsyncSuite('地图边界版本加载（SHA-256 / 缓存 / 篡改拒绝）');
const PUBLIC = path.join(ROOT, 'public');
const BASE = 'http://localhost/';

clearMapBoundaryCache();
const client = createDiskClient(PUBLIC);
const registry = await loadMapVersionRegistry(client, BASE);
await suite.equal('注册表可加载', registry.schemaVersion, 1);
await suite.equal('存在默认地图版本', typeof registry.defaultVersionId, 'string');

const entry = registry.versions.find((v) => v.versionId === registry.defaultVersionId)!;
const manifest = await loadMapManifest(entry, client, BASE);
await suite.equal('manifest 与注册表一致', manifest.versionId, entry.versionId);
await suite.equal('manifest 含文件清单', manifest.files.length > 0, true);
await suite.equal('兼容关系显式声明', manifest.compatibleRegionVersions.length > 0, true);

const provinces = await loadBoundaryFile(manifest, 'provinces', undefined, client, BASE);
await suite.equal('省级资产 34 省', provinces.features.length, 34);
const citiesFile = manifest.files.find((f) => f.role === 'cities')!;
const cityProv = citiesFile.file.match(/\/(\d{6})\.json$/)?.[1] ?? '';
const cities = await loadBoundaryFile(manifest, 'cities', cityProv, client, BASE);
await suite.equal('地级分省资产可加载', cities.features.length > 0, true);
const countiesFile = manifest.files.find((f) => f.role === 'counties')!;
const countyProv = countiesFile.file.match(/\/(\d{6})\.json$/)?.[1] ?? '';
const counties = await loadBoundaryFile(manifest, 'counties', countyProv, client, BASE);
await suite.equal('县级分省资产可加载', counties.features.length > 0, true);

// 缓存命中：不产生新请求
const before = client.calls.length;
await loadBoundaryFile(manifest, 'provinces', undefined, client, BASE);
await loadMapManifest(entry, client, BASE);
await suite.equal('缓存命中零请求', client.calls.length === before, true);

// 篡改拒绝
clearMapBoundaryCache();
const badClient = createDiskClient(PUBLIC, {
  tamper: new Map([
    ['provinces.json', flipByte],
    ['manifest.json', flipByte],
  ]),
});
let manifestErr: unknown;
try {
  await loadMapManifest(entry, badClient, BASE);
} catch (e) {
  manifestErr = e;
}
await suite.equal('manifest 篡改拒绝', manifestErr instanceof VersionLoadError && manifestErr.code === 'MANIFEST_CHECKSUM_MISMATCH', true);

clearMapBoundaryCache();
const badGeo = createDiskClient(PUBLIC, { tamper: new Map([[`versions/${manifest.versionId}/provinces.json`, flipByte]]) });
let geoErr: unknown;
try {
  await loadBoundaryFile(manifest, 'provinces', undefined, badGeo, BASE);
} catch (e) {
  geoErr = e;
}
await suite.equal('省级边界 SHA-256 篡改拒绝', geoErr instanceof VersionLoadError && geoErr.code === 'FILE_CHECKSUM_MISMATCH', true);

// 关联清单可读
const rels = await loadMapRelations(manifest, client, BASE);
await suite.equal('关联清单可读', Array.isArray(rels) && rels.length > 0, true);
await suite.equal('关联含可追溯证据', rels.some((r) => r.evidence.length > 0), true);

suite.section('默认版本 / 问题清单 / 校验报告 / 旧静态资产兜底');
clearMapBoundaryCache();
const aux = createDiskClient(PUBLIC);
const defaultManifest = await loadDefaultMapManifest(aux, BASE);
await suite.equal('默认 manifest 为注册表默认版本', defaultManifest.versionId, registry.defaultVersionId);
const problems = await loadMapProblemList(defaultManifest, aux, BASE);
await suite.equal('问题清单为数组', Array.isArray(problems), true);
await suite.check(
  '问题清单含待核验或边界缺口条目',
  problems.some((p) => p.kind === 'pending' || p.kind === 'missing_boundary'),
  JSON.stringify(problems.map((p) => p.kind))
);
const report = await loadMapValidationReport(defaultManifest, aux, BASE);
await suite.equal('校验报告版本与 manifest 一致', report.versionId, defaultManifest.versionId);
await suite.check('校验报告含 issues 数组', Array.isArray(report.issues), true);

const callsBefore = aux.calls.length;
await loadDefaultMapManifest(aux, BASE);
await loadMapProblemList(defaultManifest, aux, BASE);
await loadMapValidationReport(defaultManifest, aux, BASE);
await suite.equal('新增接口二次读取全部命中缓存', aux.calls.length, callsBefore);

const legacy = await loadLegacyProvinceAsset(aux, BASE);
await suite.equal('旧静态省级资产 34 省', legacy.features.length, 34);
const first = legacy.features[0];
await suite.equal('旧资产规范化为 Feature', first.type, 'Feature');
await suite.equal('旧资产 boundaryId ← adcode', first.properties.sourceCode, first.properties.boundaryId);
await suite.equal('旧资产代码标准显式标注', first.properties.sourceCodeStandard, 'amap_adcode');
await suite.equal('旧资产坐标系显式标注', first.properties.coordinateSystem, 'GCJ-02');
await suite.check('旧资产 regionCode 来自 mcaCode（不混用）', typeof first.properties.regionCode === 'string');

// 缺失文件时不缓存失败结果（后续可重试）
clearMapBoundaryCache();
let problemErr: unknown;
try {
  await loadMapProblemList(defaultManifest, createDiskClient(PUBLIC, { block: new Set(['problem-list.json']) }), BASE);
} catch (e) {
  problemErr = e;
}
await suite.check(
  '问题清单缺失抛 VersionLoadError',
  problemErr instanceof VersionLoadError,
  String(problemErr)
);
await suite.check(
  '失败结果不缓存（恢复正常后仍可读取）',
  (await loadMapProblemList(defaultManifest, createDiskClient(PUBLIC), BASE)).length === problems.length
);

suite.finish();
