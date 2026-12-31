/**
 * 快照纯校验模块测试（第三阶段 · 任务 1）
 * 正例使用真实 2025 官方数据管线产物；负例为真实数据的受控变异。
 */
import { createSuite } from '../adapters/_harness.ts';
import { runAdapterPipeline } from '../../scripts/lib/region-data-adapter.ts';
import {
  computeLevelStats,
  validateSnapshotManifest,
  validateSnapshotRecords,
  validateSnapshotTree,
  validateVersionRegistry,
} from '../../src/utils/snapshot-validation.ts';
import type { SnapshotManifest, VersionRegistry } from '../../src/types/region-snapshot.ts';
import type { RegionRecord } from '../../src/types/region-record.ts';
import type { RegionNode } from '../../src/types/region.ts';

const suite = createSuite('快照纯校验测试');
const pipeline = runAdapterPipeline();
const records = pipeline.recordResult.records;
const provinces = pipeline.tree.provinces;

const HEX64 = 'a'.repeat(64);

function baseManifest(): SnapshotManifest {
  return {
    id: 'ver_xzqh20251231',
    versionId: '2025',
    version: 'Xzqh20251231',
    source: '中华人民共和国民政部 · 国家地名信息库',
    sourceUrl: 'https://dmfw.mca.gov.cn/XzqhVersionPublish.html',
    publishedAt: '2026-01',
    dataAsOf: '2025-12-31',
    importedAt: '2026-12-29T08:00:00.000Z',
    checksum: HEX64,
    recordCount: 41911,
    totalNodes: 41911,
    levelStats: { province: 34, city: 333, county: 2845, town: 38699 },
    adapterVersion: '2.0.0',
    schemaVersion: 1,
    validationStatus: 'passed',
    files: [
      { file: 'region-records.json', role: 'records', sha256: HEX64, bytes: 100 },
      { file: 'region-tree.json', role: 'tree', sha256: HEX64, bytes: 100 },
    ],
    archiveFiles: [],
    status: 'published',
    description: '测试夹具',
  };
}

function baseRegistry(): VersionRegistry {
  return {
    schemaVersion: 1,
    updatedAt: '2026-12-29T08:00:00.000Z',
    defaultVersionId: '2025',
    versions: [
      {
        id: 'ver_xzqh20251231',
        version: 'Xzqh20251231',
        source: '民政部',
        sourceUrl: 'https://dmfw.mca.gov.cn/',
        publishedAt: '2026-01',
        dataAsOf: '2025-12-31',
        importedAt: '2026-12-29T08:00:00.000Z',
        checksum: HEX64,
        totalNodes: 41911,
        status: 'published',
        description: '测试夹具',
        versionId: '2025',
        manifestPath: 'data/versions/2025/manifest.json',
        manifestChecksum: HEX64,
      },
    ],
  };
}

// ── 记录集合（真实数据） ──
suite.section('记录集合校验（真实 2025 数据）');
{
  const r = validateSnapshotRecords(records);
  suite.check('41911 条真实记录全部通过', r.validation.valid, r.validation.errors.slice(0, 3));
  suite.equal('记录总数', r.total, 41911);
  suite.deepEqual('levelStats 重算', r.levelStats, { province: 34, city: 333, county: 2845, town: 38699 });
  suite.deepEqual('computeLevelStats 一致', computeLevelStats(records), r.levelStats);
}
{
  const dup = [...records, { ...records[0] }];
  const r = validateSnapshotRecords(dup);
  suite.check('重复 id / 重复代码被拒绝', !r.validation.valid && r.validation.errors.some((e) => e.includes('重复')));
}
{
  const orphan = records.map((x) =>
    x.code === '110108' ? { ...x, parentCode: '999999' } : x
  );
  const r = validateSnapshotRecords(orphan);
  suite.check('孤立父代码被拒绝', !r.validation.valid && r.validation.errors.some((e) => e.includes('孤立节点')));
}
{
  const bad = records.map((x) => (x.code === '110108' ? { ...x, parentId: 'rgn_ffffffffffffffff' } : x));
  const r = validateSnapshotRecords(bad);
  suite.check('parentId 与父代码不一致被拒绝', !r.validation.valid && r.validation.errors.some((e) => e.includes('parentId')));
}
{
  const r = validateSnapshotRecords({ not: 'an array' });
  suite.check('非数组输入被拒绝', !r.validation.valid);
}

// ── 投影树（真实数据） ──
suite.section('投影树校验（真实 2025 数据）');
{
  const r = validateSnapshotTree(provinces, records);
  suite.check('真实投影树逐节点比对通过', r.valid, r.errors.slice(0, 3));
}
{
  const cloned = JSON.parse(JSON.stringify(provinces)) as RegionNode[];
  cloned[0].children[0].name = '篡改名称';
  const r = validateSnapshotTree(cloned, records);
  suite.check('名称篡改被发现', !r.valid && r.errors.some((e) => e.includes('名称不一致')));
}
{
  const cloned = JSON.parse(JSON.stringify(provinces)) as RegionNode[];
  cloned[0].children.pop();
  const r = validateSnapshotTree(cloned, records);
  suite.check('节点缺失导致数量不一致', !r.valid && r.errors.some((e) => e.includes('不一致')));
}
{
  const cloned = JSON.parse(JSON.stringify(provinces)) as RegionNode[];
  const node = cloned[0].children[0];
  node.children.push(node); // 人为制造环
  const r = validateSnapshotTree(cloned, records);
  suite.check('循环父子关系被发现并截断', !r.valid && r.errors.some((e) => e.includes('重复节点')));
}

// ── Manifest 结构 ──
suite.section('Manifest 结构校验');
suite.check('合法 manifest 通过', validateSnapshotManifest(baseManifest()).valid);
{
  const m = baseManifest();
  m.files = [];
  suite.check('缺 files 被拒绝', !validateSnapshotManifest(m).valid);
}
{
  const m = baseManifest();
  m.files = [{ file: 'region-records.json', role: 'records', sha256: 'xyz', bytes: 1 }];
  const r = validateSnapshotManifest(m);
  suite.check('非法 sha256 / 缺 tree 文件被拒绝', !r.valid && r.errors.some((e) => e.includes('sha256')) && r.errors.some((e) => e.includes('role=tree')));
}
{
  const m = baseManifest();
  (m.levelStats as unknown as Record<string, unknown>).county = -1;
  suite.check('负数 levelStats 被拒绝', !validateSnapshotManifest(m).valid);
}
{
  const m = baseManifest();
  (m as unknown as Record<string, unknown>).schemaVersion = 2;
  suite.check('错误 schemaVersion 被拒绝', !validateSnapshotManifest(m).valid);
}
{
  const m = baseManifest();
  (m as unknown as Record<string, unknown>).validationStatus = 'unknown';
  suite.check('非法 validationStatus 被拒绝', !validateSnapshotManifest(m).valid);
}
{
  const m = baseManifest();
  m.totalNodes = 41912;
  suite.check('totalNodes ≠ recordCount 被拒绝', !validateSnapshotManifest(m).valid);
}
{
  const m = baseManifest();
  m.versionId = '20X5';
  suite.check('非 4 位年度 versionId 被拒绝', !validateSnapshotManifest(m).valid);
}
{
  const m = baseManifest();
  m.publishedAt = '2026/01';
  suite.check('非法 publishedAt 被拒绝（复用 RegionVersion 校验）', !validateSnapshotManifest(m).valid);
}
{
  const m = baseManifest();
  m.archiveFiles = [{ path: 'data-archive/2025/x.json', originalPath: 'scripts/x.json', sha256: 'bad', bytes: -1 }];
  suite.check('非法归档条目被拒绝', !validateSnapshotManifest(m).valid);
}

// ── 注册表 ──
suite.section('版本注册表校验');
suite.check('合法注册表通过', validateVersionRegistry(baseRegistry()).valid);
{
  const reg = baseRegistry();
  reg.versions[0].status = 'draft';
  const r = validateVersionRegistry(reg);
  suite.check('默认版本指向 draft 被拒绝', !r.valid && r.errors.some((e) => e.includes('只能指向 published')));
}
{
  const reg = baseRegistry();
  reg.defaultVersionId = '1999';
  suite.check('默认版本不存在被拒绝', !validateVersionRegistry(reg).valid);
}
{
  const reg = baseRegistry();
  reg.defaultVersionId = null;
  suite.check('有 published 但默认为 null 被拒绝', !validateVersionRegistry(reg).valid);
}
{
  const reg = baseRegistry();
  reg.versions.push({ ...reg.versions[0] });
  const r = validateVersionRegistry(reg);
  suite.check('重复 versionId / id / 官方版本被拒绝', !r.valid && r.errors.some((e) => e.includes('重复')));
}
{
  const reg = baseRegistry();
  reg.versions[0].status = 'archived';
  reg.defaultVersionId = null;
  suite.check('全部 archived 时默认可为 null', validateVersionRegistry(reg).valid);
}
{
  const reg = baseRegistry();
  (reg.versions[0] as unknown as Record<string, unknown>).manifestChecksum = 'short';
  suite.check('非法 manifestChecksum 被拒绝', !validateVersionRegistry(reg).valid);
}

suite.finish();