/**
 * 差异空间聚合纯函数测试（第五阶段 · 地图可视化）
 * 运行：node --experimental-strip-types tests/diff/diff-spatial.test.ts
 * 多省夹具为合成数据（明确标注，非真实行政区划）；真实数据仅做 2025 自比对（空分布）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildSpatialDiff, buildProvinceRefLookup } from '../../src/utils/diff-spatial.ts';
import { diffRegionVersions } from '../../src/utils/region-diff.ts';
import { CodeStandard } from '../../src/types/region-standard.ts';
import { NATIONAL_ROOT_CODE, type RegionRecord } from '../../src/types/region-record.ts';
import type { RegionLevel } from '../../src/types/region.ts';
import type { RegionChange, ChangeType, VerificationStatus } from '../../src/types/region-change.ts';
import type { RegionDiffReport } from '../../src/types/region-diff.ts';
import { createAsyncSuite, ROOT } from '../versions/_helpers.ts';
import { createDiffFixture } from './_fixtures.ts';

const suite = createAsyncSuite('差异空间聚合（diff-spatial）');

// ---- 多省合成夹具（非真实数据）----
function rec(
  id: string,
  code: string,
  name: string,
  level: RegionLevel,
  parentId: string | null,
  parentCode: string
): RegionRecord {
  return {
    id,
    code,
    name,
    level,
    parentId,
    parentCode,
    source: '测试夹具（合成数据，非真实行政区划）',
    sourceVersion: 'Xzqh-FIXTURE',
    codeStandard: CodeStandard.MCA,
    effectiveDate: '2024-12-31',
    status: 'active',
    completeness: 'complete',
    type: level === 1 ? '省' : level === 2 ? '地级市' : '县',
  };
}

const records: RegionRecord[] = [
  rec('p1', '110000', '夹具省A', 1, null, NATIONAL_ROOT_CODE),
  rec('p1city', '110100', '夹具市A1', 2, 'p1', '110000'),
  rec('p1c1', '110101', '夹具县A1a', 3, 'p1city', '110100'),
  rec('p1c2', '110102', '夹具县A1b', 3, 'p1city', '110100'),
  rec('p1c3', '110103', '夹具县A1c', 3, 'p1city', '110100'),
  rec('p2', '120000', '夹具省B', 1, null, NATIONAL_ROOT_CODE),
  rec('p2city', '120100', '夹具市B1', 2, 'p2', '120000'),
  rec('p2c1', '120101', '夹具县B1a', 3, 'p2city', '120100'),
  rec('p2c2', '120102', '夹具县B1b', 3, 'p2city', '120100'),
  rec('p3', '130000', '夹具省C', 1, null, NATIONAL_ROOT_CODE),
  rec('p3city', '130100', '夹具市C1', 2, 'p3', '130000'),
  rec('p3c1', '130101', '夹具县C1a', 3, 'p3city', '130100'),
];

function change(
  id: string,
  changeType: ChangeType,
  oldRecordId: string | null,
  newRecordId: string | null,
  verificationStatus: VerificationStatus = 'verified'
): RegionChange {
  return {
    id,
    oldRecordId,
    newRecordId,
    oldCode: null,
    newCode: null,
    oldName: null,
    newName: null,
    changeType,
    relationConfidence: changeType === 'uncertain' ? 'uncertain' : 'confirmed',
    verificationStatus,
    evidence: [],
    oldVersion: 'Xzqh20231231-FIXTURE',
    newVersion: 'Xzqh20241231-FIXTURE',
  };
}

const report: RegionDiffReport = {
  oldVersion: 'Xzqh20231231-FIXTURE',
  newVersion: 'Xzqh20241231-FIXTURE',
  changes: [
    change('c1', 'created', null, 'p1c1'),
    change('c2', 'created', null, 'p1c2'),
    change('c3', 'renamed', 'p1c3', 'p1c3'),
    change('c4', 'revoked', 'p2c1', null),
    change('c5', 'uncertain', 'p2c2', 'p2c2', 'pending'),
    change('c6', 'code_changed', 'p3c1', 'p3c1', 'pending'),
    change('c7', 'created', null, 'ghost'), // 代表记录不在 lookup → 未归属
  ],
  stats: {} as RegionDiffReport['stats'],
  warnings: [],
};

const spatial = buildSpatialDiff({ report, oldRecords: records, newRecords: records });
const byCode = (code: string) => spatial.provinces.find((p) => p.provinceCode === code);

suite.section('省份归属索引');
{
  const lookup = buildProvinceRefLookup(records);
  await suite.deepEqual('县上溯到省（代码+全称）', lookup.get('p1c1'), { code: '110000', name: '夹具省A' });
  await suite.deepEqual('跨省正确', lookup.get('p3c1'), { code: '130000', name: '夹具省C' });
  await suite.deepEqual('省级自身', lookup.get('p2'), { code: '120000', name: '夹具省B' });
}

suite.section('多省聚合计数');
{
  await suite.equal('变更总数', spatial.totalChanges, 7);
  await suite.equal('已归属', spatial.mappedChanges, 6);
  await suite.equal('未归属', spatial.unmappedChanges, 1);
  await suite.equal('受影响省份数', spatial.affectedProvinces, 3);
  await suite.equal('单省最大值', spatial.maxProvinceTotal, 3);
  await suite.equal('省A 总数', byCode('110000')?.total, 3);
  await suite.equal('省A 新增', byCode('110000')?.byType.created, 2);
  await suite.equal('省A 更名', byCode('110000')?.byType.renamed, 1);
  await suite.equal('省B 总数', byCode('120000')?.total, 2);
  await suite.equal('省B 撤销', byCode('120000')?.byType.revoked, 1);
  await suite.equal('省B uncertain', byCode('120000')?.uncertain, 1);
  await suite.equal('省B 待核验', byCode('120000')?.pendingReview, 1);
  await suite.equal('省C 总数', byCode('130000')?.total, 1);
  await suite.equal('省C 代码变更', byCode('130000')?.byType.code_changed, 1);
  await suite.equal('省C 待核验', byCode('130000')?.pendingReview, 1);
  await suite.equal('全局新增（含未归属）', spatial.byType.created, 3);
}

suite.section('确定性与守恒');
{
  const again = buildSpatialDiff({ report, oldRecords: records, newRecords: records });
  await suite.deepEqual('同输入同输出（deepEqual）', again, spatial);
  const sum = spatial.provinces.reduce((s, p) => s + p.total, 0);
  await suite.equal('Σ省份 total == 变更总数（不重复计数）', sum, spatial.totalChanges);
  await suite.equal('排序按代码升序', spatial.provinces.map((p) => p.provinceCode).join(','), '110000,120000,130000,');
  const last = spatial.provinces[spatial.provinces.length - 1];
  await suite.equal('未知归属排最后', last.provinceCode, '');
  await suite.equal('未知归属计数', last.total, 1);
}

suite.section('单省夹具（差异引擎联动）');
{
  const fx = createDiffFixture();
  const fxReport = diffRegionVersions({
    oldVersion: fx.oldVersion,
    newVersion: fx.newVersion,
    oldRecords: fx.oldRecords,
    newRecords: fx.newRecords,
    identity: fx.identity,
    declaredChanges: fx.declared,
  });
  const sp = buildSpatialDiff({ report: fxReport, oldRecords: fx.oldRecords, newRecords: fx.newRecords });
  await suite.equal('夹具变更全部归属省A', sp.provinces.filter((p) => p.provinceCode !== '').length, 1);
  await suite.equal('省A 总数 == 变更总数', byCodeOf(sp, '110000'), fxReport.changes.length);
  await suite.equal('夹具未归属为 0', sp.unmappedChanges, 0);
}
function byCodeOf(sp: ReturnType<typeof buildSpatialDiff>, code: string): number {
  return sp.provinces.find((p) => p.provinceCode === code)?.total ?? 0;
}

suite.section('真实 2025 自比对（空分布）');
{
  const recPath = path.join(ROOT, 'public', 'data', 'versions', '2025', 'region-records.json');
  const real = JSON.parse(fs.readFileSync(recPath, 'utf-8')) as RegionRecord[];
  const selfReport = diffRegionVersions({
    oldVersion: 'Xzqh20251231',
    newVersion: 'Xzqh20251231',
    oldRecords: real,
    newRecords: real,
  });
  const sp = buildSpatialDiff({ report: selfReport, oldRecords: real, newRecords: real });
  await suite.equal('自比对变更数 0', sp.totalChanges, 0);
  await suite.equal('自比对省份分布为空', sp.provinces.length, 0);
  await suite.equal('自比对受影响省份 0', sp.affectedProvinces, 0);
  await suite.equal('色阶上限至少 1', sp.maxProvinceTotal, 1);
}

suite.finish();