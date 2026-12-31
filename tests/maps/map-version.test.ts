/**
 * 地图版本管理测试（合成夹具均为「非真实数据」）
 * 覆盖：地图版本注册、文件 checksum、历史版本保护、导入失败不注册/回滚、
 * 兼容关系显式声明。
 * 运行：node --experimental-strip-types tests/maps/map-version.test.ts
 */
import {
  validateMapVersionManifest,
  validateMapVersionRegistry,
  canOverwriteMapVersion,
  isMapVersionCompatible,
  findMapVersionEntry,
  isSha256,
} from '../../src/utils/map-version.ts';
import { computeBoundaryChecksum } from '../../src/utils/geojson-validation.ts';
import { createAsyncSuite } from '../versions/_helpers.ts';

const suite = createAsyncSuite('地图版本管理（合成夹具，非真实数据）');
const FAKE_SHA = 'a'.repeat(64);
const FAKE_SHA2 = 'b'.repeat(64);

function manifest(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    versionId: 'geo_fixture_v1',
    source: '合成边界来源（非真实数据）',
    sourceUrl: 'https://example.invalid/fixture',
    importedAt: '2026-12-30T00:00:00.000Z',
    dataAsOf: '',
    coordinateSystem: 'GCJ-02',
    boundaryCount: 2,
    checksum: FAKE_SHA,
    validationStatus: 'passed',
    compatibleRegionVersions: ['2025'],
    precision: 4,
    status: 'published',
    description: '合成版本夹具，非真实数据',
    files: [{ file: 'provinces.json', role: 'provinces', sha256: FAKE_SHA, bytes: 1024, boundaryCount: 2 }],
    licenseNote: '仅测试夹具',
    errorCount: 0,
    warningCount: 0,
    ...overrides,
  };
}
function registry(entries: unknown[] = []) {
  return {
    schemaVersion: 1,
    updatedAt: '2026-12-30T00:00:00.000Z',
    defaultVersionId: entries.length ? 'geo_fixture_v1' : null,
    versions: entries,
  };
}
function entry(overrides: Record<string, unknown> = {}) {
  return {
    ...manifest(),
    manifestPath: 'data/geo/versions/geo_fixture_v1/manifest.json',
    manifestChecksum: FAKE_SHA2,
    ...overrides,
  };
}

// 1. manifest 注册校验
const m = manifest();
await suite.equal('合法 manifest 通过', validateMapVersionManifest(m).length, 0);
await suite.equal('合法 SHA-256 判定', isSha256(FAKE_SHA), true);
await suite.equal('非法 SHA-256 判定', isSha256('not-sha'), false);
await suite.equal('versionId 非法拒绝', validateMapVersionManifest(manifest({ versionId: 'bad/id' })).some((e) => e.includes('versionId')), true);
await suite.equal('checksum 非法拒绝', validateMapVersionManifest(manifest({ checksum: 'x' })).some((e) => e.includes('checksum')), true);
await suite.equal('文件 sha256 非法拒绝', validateMapVersionManifest(manifest({ files: [{ file: 'a.json', role: 'provinces', sha256: 'bad', bytes: 10 }] })).some((e) => e.includes('sha256')), true);
await suite.equal('缺少文件清单拒绝', validateMapVersionManifest(manifest({ files: [] })).some((e) => e.includes('files')), true);
await suite.equal('重复文件条目拒绝', validateMapVersionManifest(manifest({ files: [m.files[0], m.files[0]] })).some((e) => e.includes('重复文件')), true);
await suite.equal('validationStatus 非法拒绝', validateMapVersionManifest(manifest({ validationStatus: 'unknown' })).some((e) => e.includes('validationStatus')), true);

// 2. 注册表校验
await suite.equal('空注册表合法', validateMapVersionRegistry(registry()).length, 0);
await suite.equal('含条目注册表合法', validateMapVersionRegistry(registry([entry()])).length, 0);
await suite.equal('重复版本 id 拒绝', validateMapVersionRegistry(registry([entry(), entry()])).some((e) => e.includes('重复版本')), true);
await suite.equal('默认版本指向不存在拒绝', validateMapVersionRegistry({ ...registry(), defaultVersionId: 'missing' }).some((e) => e.includes('defaultVersionId')), true);
await suite.equal('manifestChecksum 非法拒绝', validateMapVersionRegistry(registry([entry({ manifestChecksum: 'bad' })])).some((e) => e.includes('manifestChecksum')), true);
await suite.equal('按 id 查找条目', findMapVersionEntry(registry([entry()]) as never, 'geo_fixture_v1')?.versionId, 'geo_fixture_v1');

// 3. 历史版本保护
const publishedReg = registry([entry({ status: 'published' })]) as never;
const archivedReg = registry([entry({ status: 'archived' })]) as never;
const draftReg = registry([entry({ status: 'draft' })]) as never;
await suite.equal('已发布版本禁止覆盖', canOverwriteMapVersion(publishedReg, 'geo_fixture_v1').allowed, false);
await suite.equal('已归档版本禁止覆盖', canOverwriteMapVersion(archivedReg, 'geo_fixture_v1').allowed, false);
await suite.equal('草稿版本允许重建', canOverwriteMapVersion(draftReg, 'geo_fixture_v1').allowed, true);
await suite.equal('新版本允许注册', canOverwriteMapVersion(publishedReg, 'geo_fixture_v2').allowed, true);

// 4. 地图与行政区划版本兼容：显式声明，不按发布日期推断
await suite.equal('显式兼容版本通过', isMapVersionCompatible(m as never, '2025'), true);
await suite.equal('未声明版本不兼容', isMapVersionCompatible(m as never, '2024'), false);
await suite.equal('dataAsOf 不推断兼容', isMapVersionCompatible(manifest({ dataAsOf: '2025-12-31', compatibleRegionVersions: [] }) as never, '2025'), false);

// 5. checksum 计算与文件级校验（字节变化必须被检出）
const g = { type: 'Polygon', coordinates: [[[100, 30], [101, 30], [101, 31], [100, 31], [100, 30]]] };
const sha1 = await computeBoundaryChecksum(g);
const sha2 = await computeBoundaryChecksum({ ...g, coordinates: [[[100, 30], [101, 30], [101, 31.0001], [100, 31], [100, 30]]] });
await suite.equal('几何 SHA-256 格式', /^[0-9a-f]{64}$/.test(sha1), true);
await suite.equal('几何变化 → checksum 变化', sha1 !== sha2, true);

// 6. 导入失败不得注册（模拟构建器「先校验，失败即保持注册表不变」）
let committed = registry([entry()]);
const badBuild = manifest({ checksum: 'broken', files: [] });
const badErrors = validateMapVersionManifest(badBuild);
if (badErrors.length) {
  // 不写注册表、不改历史版本
} else {
  committed = { ...committed, versions: [...committed.versions, entry({ versionId: 'geo_fixture_v2' })] } as never;
}
await suite.equal('校验失败时注册表保持原状', committed.versions.length, 1);
await suite.equal('历史版本校验和未变', committed.versions[0].manifestChecksum, FAKE_SHA2);
await suite.equal('历史版本文件清单可读', (committed.versions[0].files ?? []).length, 1);

suite.finish();
