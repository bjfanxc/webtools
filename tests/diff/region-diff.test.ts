/**
 * 差异引擎纯函数测试（第四阶段）
 * 运行：node --experimental-strip-types tests/diff/region-diff.test.ts
 * 夹具为合成数据（见 _fixtures.ts 标注）；真实数据仅做 2025 自比对（零差异）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { diffRegionVersions, buildProvinceLookup } from '../../src/utils/region-diff.ts';
import { validateRegionChange } from '../../src/utils/model-validation.ts';
import { validateSnapshotRecords } from '../../src/utils/snapshot-validation.ts';
import type { RegionChange } from '../../src/types/region-change.ts';
import type { RegionRecord } from '../../src/types/region-record.ts';
import { createAsyncSuite, ROOT } from '../versions/_helpers.ts';
import { createDiffFixture, EXPECTED } from './_fixtures.ts';

const suite = createAsyncSuite('差异引擎（region-diff）');
const fx = createDiffFixture();

const byOldId = (changes: RegionChange[], id: string): RegionChange[] =>
  changes.filter((c) => c.oldRecordId === id || (Array.isArray(c.oldRecordId) && c.oldRecordId.includes(id)));
const byNewId = (changes: RegionChange[], id: string): RegionChange[] =>
  changes.filter((c) => c.newRecordId === id || (Array.isArray(c.newRecordId) && c.newRecordId.includes(id)));

const report = diffRegionVersions({
  oldVersion: fx.oldVersion,
  newVersion: fx.newVersion,
  oldRecords: fx.oldRecords,
  newRecords: fx.newRecords,
  identity: fx.identity,
  declaredChanges: fx.declared,
});

suite.section('夹具合法性');
{
  const ov = validateSnapshotRecords(fx.oldRecords);
  const nv = validateSnapshotRecords(fx.newRecords);
  await suite.check('旧版本夹具通过记录集合校验', ov.validation.valid, ov.validation.errors);
  await suite.check('新版本夹具通过记录集合校验', nv.validation.valid, nv.validation.errors);
  await suite.equal('旧版本记录数', fx.oldRecords.length, EXPECTED.oldTotal);
  await suite.equal('新版本记录数', fx.newRecords.length, EXPECTED.newTotal);
}

suite.section('自比对（同版本零差异）');
{
  const self = diffRegionVersions({
    oldVersion: fx.oldVersion,
    newVersion: fx.oldVersion,
    oldRecords: fx.oldRecords,
    newRecords: fx.oldRecords,
    identity: fx.identity,
  });
  await suite.equal('自比对变更数', self.changes.length, 0);
  await suite.equal('自比对 matched', self.stats.matched, EXPECTED.oldTotal);
  await suite.equal('自比对 unchanged', self.stats.unchanged, EXPECTED.oldTotal);
  await suite.equal('自比对警告数', self.warnings.length, 0);
}

suite.section('全量差异统计');
{
  await suite.equal('变更总数', report.changes.length, EXPECTED.totalChanges);
  await suite.deepEqual('byType', report.stats.byType, { ...EXPECTED.byType });
  await suite.deepEqual('byLevel', report.stats.byLevel, { ...EXPECTED.byLevel });
  await suite.equal('matched', report.stats.matched, EXPECTED.matched);
  await suite.equal('unchanged', report.stats.unchanged, EXPECTED.unchanged);
  await suite.equal('changedEntities', report.stats.changedEntities, EXPECTED.changedEntities);
  await suite.equal('cascadedParentCode', report.stats.cascadedParentCode, EXPECTED.cascadedParentCode);
  await suite.equal('pendingReview', report.stats.pendingReview, EXPECTED.pendingReview);
  await suite.equal('uncertain', report.stats.uncertain, EXPECTED.uncertain);
  await suite.equal('uncertainConfidence', report.stats.uncertainConfidence, EXPECTED.uncertainConfidence);
  await suite.equal('declaredApplied', report.stats.declaredApplied, EXPECTED.declaredApplied);
  await suite.equal('declaredRejected', report.stats.declaredRejected, EXPECTED.declaredRejected);
  await suite.equal('警告数（4 拒绝 + 1 歧义）', report.warnings.length, 5);
  const invalid = report.changes.filter((c) => !validateRegionChange(c).valid);
  await suite.equal('全部变更通过 validateRegionChange', invalid.length, 0);
  const ids = new Set(report.changes.map((c) => c.id));
  await suite.equal('变更 id 无重复', ids.size, report.changes.length);
}

suite.section('逐场景判定');
{
  const verified = byOldId(report.changes, fx.ids.cCodeVerified);
  await suite.equal('verified 代码变更条数', verified.length, 1);
  await suite.equal('verified 类型', verified[0]?.changeType, 'code_changed');
  await suite.equal('verified 旧代码', verified[0]?.oldCode, '110102');
  await suite.equal('verified 新代码', verified[0]?.newCode, '110105');
  await suite.equal('verified 置信度继承映射', verified[0]?.relationConfidence, 'confirmed');
  await suite.equal('verified 审核状态继承映射', verified[0]?.verificationStatus, 'verified');
  await suite.check(
    'verified 依据含官方文号',
    verified[0]?.evidence.some((e) => e.kind === 'official_announcement' && (e.note ?? '').includes('民函〔2024〕1号')),
    verified[0]?.evidence
  );

  const pending = byOldId(report.changes, fx.ids.cCodePending);
  await suite.equal('pending 映射代码变更条数', pending.length, 1);
  await suite.equal('pending 置信度', pending[0]?.relationConfidence, 'probable');
  await suite.equal('pending 保持 pending（不自动升级）', pending[0]?.verificationStatus, 'pending');

  const renamed = byOldId(report.changes, fx.ids.cRenamed);
  await suite.equal('更名条数', renamed.length, 1);
  await suite.equal('更名类型', renamed[0]?.changeType, 'renamed');
  await suite.equal('更名旧名', renamed[0]?.oldName, '夹具县C旧名');
  await suite.equal('更名新名', renamed[0]?.newName, '夹具县C新名');
  await suite.equal('更名关联置信度（同稳定 id）', renamed[0]?.relationConfidence, 'confirmed');
  await suite.equal('更名审核状态（自动一律 pending）', renamed[0]?.verificationStatus, 'pending');

  const parent = byOldId(report.changes, fx.ids.cParent);
  await suite.equal('隶属调整条数', parent.length, 1);
  await suite.equal('隶属类型', parent[0]?.changeType, 'parent_changed');
  await suite.equal('隶属代码不变', parent[0]?.oldCode === parent[0]?.newCode, true);

  const level = byOldId(report.changes, fx.ids.cLevel);
  await suite.equal('升级县变更条数（代码+级别+隶属三维度）', level.length, 3);
  await suite.deepEqual(
    '升级县变更类型集合',
    level.map((c) => c.changeType).sort(),
    ['code_changed', 'level_changed', 'parent_changed']
  );
  await suite.equal('升级县三条变更共享旧记录 id', new Set(level.map((c) => c.oldRecordId)).size, 1);

  const cascade = byOldId(report.changes, fx.ids.cCascadeChild);
  await suite.equal('级联县不产生任何变更', cascade.length, 0);

  const candidate = byOldId(report.changes, fx.ids.cCandidateOld);
  await suite.equal('同名候选条数', candidate.length, 1);
  await suite.equal('候选类型为 uncertain（不自动认定代码变更）', candidate[0]?.changeType, 'uncertain');
  await suite.equal('候选置信度 uncertain', candidate[0]?.relationConfidence, 'uncertain');
  await suite.equal('候选审核 pending', candidate[0]?.verificationStatus, 'pending');
  await suite.equal('候选新代码', candidate[0]?.newCode, '110109');

  await suite.equal('歧义重名旧侧撤销数', byOldId(report.changes, fx.ids.dupOld1).length + byOldId(report.changes, fx.ids.dupOld2).length, 2);
  await suite.equal('歧义重名新侧新增数', byNewId(report.changes, fx.newIds.dupNew).length, 1);
  await suite.check('歧义候选警告', report.warnings.some((w) => w.includes('歧义')), report.warnings);

  await suite.equal('同名不同父 → 旧侧撤销', byOldId(report.changes, fx.ids.cMoveOut)[0]?.changeType, 'revoked');
  await suite.equal('同名不同父 → 新侧新增', byNewId(report.changes, fx.newIds.cMoveIn)[0]?.changeType, 'created');

  const merged = report.changes.find((c) => c.changeType === 'merged');
  await suite.check('合并声明存在', !!merged);
  await suite.equal('合并旧侧基数 2', Array.isArray(merged?.oldRecordId) && merged.oldRecordId.length === 2, true);
  await suite.equal('合并新侧基数 1', typeof merged?.newRecordId === 'string', true);
  await suite.equal('合并默认 pending', merged?.verificationStatus, 'pending');
  await suite.equal('合并参与记录不重复计入撤销', byOldId(report.changes, fx.ids.mergeOld1).length, 1);
  await suite.equal('合并参与记录不重复计入新增', byNewId(report.changes, fx.newIds.mergeNew).length, 1);

  const split = report.changes.find((c) => c.changeType === 'split');
  await suite.check('拆分声明存在', !!split);
  await suite.equal('拆分旧侧基数 1', typeof split?.oldRecordId === 'string', true);
  await suite.equal('拆分新侧基数 2', Array.isArray(split?.newRecordId) && split.newRecordId.length === 2, true);

  const created = byNewId(report.changes, fx.newIds.cityH);
  await suite.equal('新设市为 created', created[0]?.changeType, 'created');
  await suite.equal('created 旧侧为 null', created[0]?.oldRecordId, null);
  const revoked = byOldId(report.changes, fx.ids.cRevoked);
  await suite.equal('撤销县为 revoked', revoked[0]?.changeType, 'revoked');
  await suite.equal('revoked 新侧为 null', revoked[0]?.newRecordId, null);
  await suite.equal('集合差异置信度 probable', revoked[0]?.relationConfidence, 'probable');

  await suite.check('缺代码拒绝警告', report.warnings.some((w) => w.includes('999999')), report.warnings);
  await suite.check('缺依据拒绝警告', report.warnings.some((w) => w.includes('缺少变更依据')), report.warnings);
  await suite.check('基数不符拒绝警告', report.warnings.some((w) => w.includes('基数不符')), report.warnings);
  await suite.check('声明冲突拒绝警告', report.warnings.some((w) => w.includes('冲突')), report.warnings);
}

suite.section('确定性与输入顺序无关');
{
  const again = diffRegionVersions({
    oldVersion: fx.oldVersion,
    newVersion: fx.newVersion,
    oldRecords: fx.oldRecords,
    newRecords: fx.newRecords,
    identity: fx.identity,
    declaredChanges: fx.declared,
  });
  await suite.deepEqual('重复运行逐字节一致', again, report);
  const reversedInput = diffRegionVersions({
    oldVersion: fx.oldVersion,
    newVersion: fx.newVersion,
    oldRecords: [...fx.oldRecords].reverse(),
    newRecords: [...fx.newRecords].reverse(),
    identity: fx.identity,
    declaredChanges: fx.declared,
  });
  await suite.deepEqual('输入顺序反转结果一致', reversedInput, report);
  const sortedTypes = report.changes.map((c) => c.changeType);
  const order = ['created', 'revoked', 'renamed', 'code_changed', 'parent_changed', 'level_changed', 'merged', 'split', 'uncertain'];
  const ranks = sortedTypes.map((t) => order.indexOf(t));
  await suite.check('变更按类型序确定性排序', ranks.every((r, i) => i === 0 || r >= ranks[i - 1]), ranks);
}

suite.section('缺身份映射依据的降级（绝不静默）');
{
  const noIdentity = diffRegionVersions({
    oldVersion: fx.oldVersion,
    newVersion: fx.newVersion,
    oldRecords: fx.oldRecords,
    newRecords: fx.newRecords,
    identity: null,
    declaredChanges: fx.declared,
  });
  const codeChanges = noIdentity.changes.filter((c) => c.changeType === 'code_changed');
  await suite.equal('代码变更仍识别（4 条）', codeChanges.length, 4);
  await suite.equal('全部降为 uncertain 置信度', codeChanges.every((c) => c.relationConfidence === 'uncertain'), true);
  await suite.equal('全部 pending', codeChanges.every((c) => c.verificationStatus === 'pending'), true);
  await suite.equal('缺映射警告 4 条', noIdentity.warnings.filter((w) => w.includes('未找到显式身份映射')).length, 4);
}

suite.section('方向性（新旧互换）');
{
  const reverse = diffRegionVersions({
    oldVersion: fx.newVersion,
    newVersion: fx.oldVersion,
    oldRecords: fx.newRecords,
    newRecords: fx.oldRecords,
    identity: fx.identity,
  });
  await suite.equal('反向 created', reverse.stats.byType.created, 7);
  await suite.equal('反向 revoked', reverse.stats.byType.revoked, 6);
  await suite.equal('反向 renamed 仍 1', reverse.stats.byType.renamed, 1);
  await suite.equal('反向候选仍 uncertain', reverse.stats.byType.uncertain, 1);
  await suite.check('反向代码变更缺正向映射依据 → uncertain', reverse.stats.uncertainConfidence >= 5, reverse.stats.uncertainConfidence);
}

suite.section('输入防御');
{
  const dup = { ...fx.oldRecords[0] };
  await suite.rejects('重复 id 抛错', async () => {
    diffRegionVersions({
      oldVersion: fx.oldVersion,
      newVersion: fx.newVersion,
      oldRecords: [...fx.oldRecords, dup],
      newRecords: fx.newRecords,
    });
  }, /重复记录 id/);
  await suite.rejects('空版本号抛错', async () => {
    diffRegionVersions({ oldVersion: '', newVersion: fx.newVersion, oldRecords: [], newRecords: [] });
  }, /非空字符串/);
}

suite.section('真实数据：2025 自比对零差异');
{
  const t0 = Date.now();
  const records = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'public', 'data', 'versions', '2025', 'region-records.json'), 'utf-8')
  ) as RegionRecord[];
  const self = diffRegionVersions({
    oldVersion: 'Xzqh20251231',
    newVersion: 'Xzqh20251231',
    oldRecords: records,
    newRecords: records,
  });
  await suite.equal('真实记录数', records.length, 41911);
  await suite.equal('真实自比对变更数', self.changes.length, 0);
  await suite.equal('真实自比对 matched', self.stats.matched, 41911);
  await suite.equal('真实自比对 unchanged', self.stats.unchanged, 41911);
  console.log(`  （真实数据自比对耗时 ${Date.now() - t0} ms）`);

  const lookup = buildProvinceLookup(records);
  const dongcheng = records.find((r) => r.code === '110101');
  await suite.check('真实数据省份归属：110101 → 北京市', !!dongcheng && lookup.get(dongcheng.id) === '北京市', dongcheng && lookup.get(dongcheng.id));
}

suite.section('省份归属辅助');
{
  const lookup = buildProvinceLookup([...fx.oldRecords, ...fx.newRecords]);
  await suite.equal('乡级归属上溯', lookup.get(fx.ids.townC), '夹具省A');
  await suite.equal('空代码记录归属', lookup.get(fx.ids.cMissing), '夹具省A');
  const orphan: RegionRecord = {
    ...fx.oldRecords[0],
    id: 'rgn_orphan_test',
    code: '',
    name: '孤儿县',
    level: 3,
    parentCode: '',
    parentId: null,
    completeness: 'missing',
  };
  await suite.equal('父级暂缺显式标注', buildProvinceLookup([orphan]).get(orphan.id), '（父级暂缺）');
}

suite.finish();