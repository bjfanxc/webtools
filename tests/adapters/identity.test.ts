/**
 * 稳定身份机制单元测试
 * - FNV-1a 64 位与确定性 ID
 * - 重复导入稳定、同一注册表幂等
 * - 空代码节点确定性 ID、不与代码键冲突
 * - 代码变更不因同名自动沿用旧身份；显式映射才沿用
 * - 待核验映射标记 needsReview；适配器写入告警与 metadata
 * - 注册表快照序列化/恢复
 * - 代码标准隔离
 */
import { CodeStandard } from '../../src/types/region-standard.ts';
import {
  RegionIdentityRegistry,
  deterministicRecordId,
  fnv1a64,
  identityKeyFor,
} from '../../src/adapters/region/identity.ts';
import type {
  IdentityResolutionInput,
  IdentityRegistrySnapshot,
} from '../../src/adapters/region/index.ts';
import { adaptRawToRecords } from '../../src/adapters/region/region-record.adapter.ts';
import type { NormalizedRawNode } from '../../src/adapters/region/types.ts';
import { runAdapterPipeline } from '../../scripts/lib/region-data-adapter.ts';
import { createSuite } from './_harness.ts';

const suite = createSuite('稳定身份机制测试');
const std = CodeStandard.MCA;

function makeInput(overrides: Partial<IdentityResolutionInput> = {}): IdentityResolutionInput {
  return {
    code: '110108',
    name: '海淀区',
    level: 3,
    parentCode: '110000',
    codeStandard: std,
    siblingIndex: 0,
    version: 'Xzqh20251231',
    ...overrides,
  };
}

// ============================================================
suite.section('1. FNV-1a 64 位与确定性 ID');
suite.equal('fnv1a64("hello") 已知向量', fnv1a64('hello'), 'a430d84680aabd0b');
suite.equal('fnv1a64("") 等于偏移基准', fnv1a64(''), 'cbf29ce484222325');
suite.equal('fnv1a64 对中文确定性', fnv1a64('海淀区'), fnv1a64('海淀区'));
suite.check('fnv1a64 输出 16 位小写 hex', /^[0-9a-f]{16}$/.test(fnv1a64('mca:L3:code:110108')));
const id1 = deterministicRecordId('mca:L3:code:110108');
suite.check('id 前缀 rgn_ + 16 hex', /^rgn_[0-9a-f]{16}$/.test(id1));
suite.equal('id 不等于行政区划代码', id1 === '110108', false);
suite.equal('同一身份键 ID 确定性一致', deterministicRecordId('mca:L3:code:110108'), id1);

suite.section('2. 身份键规则');
suite.equal(
  '非空代码键：标准:L级别:code:代码',
  identityKeyFor({ code: '110108', name: '海淀区', level: 3, parentCode: '110000', codeStandard: std, siblingIndex: 0 }),
  'mca:L3:code:110108'
);
suite.equal(
  '空代码键含父代码、名称与序号',
  identityKeyFor({ code: '', name: '台湾省', level: 1, parentCode: '100000', codeStandard: std, siblingIndex: 33 }),
  'mca:L1:missing-code:100000:台湾省#33'
);
suite.check(
  '空代码同名不同序号 → 不同身份键',
  identityKeyFor({ code: '', name: '台湾省', level: 1, parentCode: '100000', codeStandard: std, siblingIndex: 33 }) !==
    identityKeyFor({ code: '', name: '台湾省', level: 1, parentCode: '100000', codeStandard: std, siblingIndex: 34 })
);

suite.section('3. 首次导入与重复导入');
{
  const reg = new RegionIdentityRegistry(std);
  const r1 = reg.resolve(makeInput());
  suite.equal('首次解析策略 = code-hash', r1.strategy, 'code-hash');
  suite.equal('首次解析 created = true', r1.created, true);
  suite.check('id ≠ code', r1.id !== '110108');

  const r2 = new RegionIdentityRegistry(std).resolve(makeInput());
  suite.equal('新注册表重复导入 → ID 完全一致', r2.id, r1.id);
  suite.equal('新注册表重复导入策略 = code-hash', r2.strategy, 'code-hash');

  const r3 = reg.resolve(makeInput());
  suite.equal('同一注册表再次解析 → ID 一致', r3.id, r1.id);
  suite.equal('同一注册表再次解析策略 = existing-binding', r3.strategy, 'existing-binding');
  suite.equal('同一注册表再次解析 created = false', r3.created, false);
  suite.equal('绑定数不重复增长 = 1', reg.bindingCount, 1);
}

suite.section('4. 空代码节点身份稳定且不冲突');
{
  const a = new RegionIdentityRegistry(std);
  const taiwan = makeInput({ code: '', name: '台湾省', level: 1, parentCode: '100000', siblingIndex: 33 });
  const r1 = a.resolve(taiwan);
  suite.equal('空代码解析策略 = missing-code-hash', r1.strategy, 'missing-code-hash');
  const r2 = new RegionIdentityRegistry(std).resolve(taiwan);
  suite.equal('空代码重复导入 ID 一致', r1.id, r2.id);

  const r3 = a.resolve({ ...taiwan, siblingIndex: 34 });
  suite.check('两个空代码节点 ID 不同', r1.id !== r3.id);
  suite.equal('两个空代码节点均保留为独立绑定', a.bindingCount, 2);

  const fresh = new RegionIdentityRegistry(std).resolve(
    makeInput({ code: '', name: '某暂缺地区', level: 1, parentCode: '100000', siblingIndex: 0 })
  );
  suite.check('空代码节点 ID 也不等于空字符串', fresh.id !== '');
}

suite.section('5. 代码变更边界：不因同名自动沿用旧身份');
{
  const reg = new RegionIdentityRegistry(std);
  const oldR = reg.resolve(makeInput({ code: '110108', name: '海淀区', version: 'Xzqh20251231' }));
  const newR = reg.resolve(
    makeInput({ code: '110199', name: '海淀区', version: 'Xzqh20261231' })
  );
  suite.check('新代码（即使同名）生成新 ID，不自动沿用', newR.id !== oldR.id);
  suite.equal('新代码解析策略 = code-hash', newR.strategy, 'code-hash');
  suite.equal('新代码创建新绑定', newR.created, true);
  suite.equal('两个代码形成两个绑定', reg.bindingCount, 2);
}

suite.section('6. 显式身份映射（已核验）沿用旧 ID');
{
  const reg = new RegionIdentityRegistry(std);
  const oldR = reg.resolve(makeInput({ code: '110108', version: 'Xzqh20251231' }));
  const mapping = reg.registerIdentityMapping({
    fromCode: '110108',
    toCode: '110199',
    effectiveVersion: 'Xzqh20261231',
    reason: '民政部关于海淀区行政区划代码调整的公告',
    relationConfidence: 'confirmed',
    verificationStatus: 'verified',
    officialEvidence: '民函〔2026〕测试号',
  });
  suite.equal('映射复用旧记录 id', mapping.id, oldR.id);
  suite.equal('映射记录旧/新代码', `${mapping.oldCode}→${mapping.newCode}`, '110108→110199');
  suite.equal('映射计数 = 1', reg.mappingCount, 1);

  const newR = reg.resolve(makeInput({ code: '110199', name: '海淀区', version: 'Xzqh20261231' }));
  suite.equal('新代码解析沿用旧 ID', newR.id, oldR.id);
  suite.equal('解析策略 = explicit-mapping', newR.strategy, 'explicit-mapping');
  suite.equal('created = false（未新建身份）', newR.created, false);
  suite.equal('已核验映射 needsReview = false', newR.needsReview, false);
  suite.equal('绑定总数仍为 1', reg.bindingCount, 1);
  const binding = reg.getBinding(oldR.id)!;
  suite.check('绑定 keys 同时记录旧键与新键', binding.keys.includes('mca:L3:code:110108') && binding.keys.includes('mca:L3:code:110199'));
  suite.equal('绑定当前代码更新为新代码', binding.code, '110199');
  suite.equal('firstSeenVersion 保留首次版本', binding.firstSeenVersion, 'Xzqh20251231');
  suite.equal('lastSeenVersion 更新为最新版本', binding.lastSeenVersion, 'Xzqh20261231');

  const again = reg.resolve(makeInput({ code: '110199', name: '海淀区', version: 'Xzqh20261231' }));
  suite.equal('映射解析可重复且 ID 不变', again.id, oldR.id);
  suite.equal('重复解析不增加绑定', reg.bindingCount, 1);

  const oldAgain = reg.resolve(makeInput({ code: '110108', version: 'Xzqh20251231' }));
  suite.equal('旧代码在旧版本中仍解析到同一 ID', oldAgain.id, oldR.id);
}

suite.section('7. 未核验映射（pending）标记待人工核验');
{
  const reg = new RegionIdentityRegistry(std);
  const oldR = reg.resolve(makeInput({ code: '110108', version: 'Xzqh20251231' }));
  const mapping = reg.registerIdentityMapping({
    fromCode: '110108',
    toCode: '110199',
    effectiveVersion: 'Xzqh20261231',
    reason: '规则推断：名称相同，待人工核验',
  });
  suite.equal('未指定时默认 verificationStatus = pending', mapping.verificationStatus, 'pending');
  suite.equal('未指定时默认 relationConfidence = probable', mapping.relationConfidence, 'probable');
  const newR = reg.resolve(makeInput({ code: '110199', name: '海淀区', version: 'Xzqh20261231' }));
  suite.equal('pending 映射仍可解析（暂沿用旧 ID）', newR.id, oldR.id);
  suite.equal('pending 映射 needsReview = true', newR.needsReview, true);
}

suite.section('8. 注册表快照序列化 / 恢复');
{
  const reg = new RegionIdentityRegistry(std);
  const oldR = reg.resolve(makeInput({ code: '110108', version: 'Xzqh20251231' }));
  reg.registerIdentityMapping({
    fromCode: '110108',
    toCode: '110199',
    effectiveVersion: 'Xzqh20261231',
    reason: '测试映射',
    relationConfidence: 'confirmed',
    verificationStatus: 'verified',
  });
  // 在解析新代码之前快照：恢复后应仍能通过映射解析
  const snapshot = reg.toSnapshot();
  const json: IdentityRegistrySnapshot = JSON.parse(JSON.stringify(snapshot));
  const restored = RegionIdentityRegistry.fromSnapshot(json);
  suite.equal('恢复后绑定数一致', restored.bindingCount, 1);
  suite.equal('恢复后映射数一致', restored.mappingCount, 1);
  const newR = restored.resolve(makeInput({ code: '110199', version: 'Xzqh20261231' }));
  suite.equal('快照恢复后显式映射仍沿用旧 ID', newR.id, oldR.id);
  suite.equal('快照恢复后策略 = explicit-mapping', newR.strategy, 'explicit-mapping');
  suite.equal('快照恢复后旧代码仍解析到同一 ID', restored.resolve(makeInput({ code: '110108', version: 'Xzqh20251231' })).id, oldR.id);
}

suite.section('9. 注册表校验与边界错误');
{
  const reg = new RegionIdentityRegistry(std);
  reg.resolve(makeInput({ code: '110108' }));
  suite.throws(
    '未知旧代码登记映射 → 抛错',
    () => reg.registerIdentityMapping({ fromCode: '999999', toCode: '999998', effectiveVersion: 'Xzqh20261231', reason: 'x' }),
    /未找到旧代码/
  );
  suite.throws(
    '新旧代码相同 → 抛错',
    () => reg.registerIdentityMapping({ fromCode: '110108', toCode: '110108', effectiveVersion: 'Xzqh20261231', reason: 'x' }),
    /不得相同/
  );
  suite.throws(
    '未提供依据 → 抛错',
    () => reg.registerIdentityMapping({ fromCode: '110108', toCode: '110199', effectiveVersion: 'Xzqh20261231', reason: '   ' }),
    /reason/
  );
  suite.throws(
    'uncertain 且 verified → 抛错',
    () => reg.registerIdentityMapping({
      fromCode: '110108', toCode: '110199', effectiveVersion: 'Xzqh20261231', reason: 'x',
      relationConfidence: 'uncertain', verificationStatus: 'verified',
    }),
    /uncertain/
  );

  // 新代码已被其他记录占用时拒绝覆盖
  reg.resolve(makeInput({ code: '110102', name: '西城区' }));
  suite.throws(
    '新代码已绑定其他记录 → 拒绝覆盖',
    () => reg.registerIdentityMapping({ fromCode: '110108', toCode: '110102', effectiveVersion: 'Xzqh20261231', reason: 'x' }),
    /已绑定到其他记录/
  );

  // 同一代码存在于不同级别时，不指定 fromLevel 应报歧义；指定后可登记
  reg.resolve(makeInput({ code: '110108', name: '同名不同级', level: 4 }));
  suite.throws(
    '旧代码匹配多条且未指定 fromLevel → 抛错',
    () => reg.registerIdentityMapping({ fromCode: '110108', toCode: '110198', effectiveVersion: 'Xzqh20261231', reason: 'x' }),
    /多条记录/
  );
  const m = reg.registerIdentityMapping({
    fromCode: '110108', fromLevel: 3, toCode: '110198', toLevel: 3,
    effectiveVersion: 'Xzqh20261231', reason: 'x',
  });
  suite.equal('指定 fromLevel 后可登记映射', m.newLevel, 3);
}

suite.section('10. 代码标准隔离');
{
  const reg = new RegionIdentityRegistry(std);
  suite.throws(
    'MCA 注册表解析 NBS 输入 → 抛错',
    () => reg.resolve(makeInput({ code: '110108000000', codeStandard: CodeStandard.NBS })),
    /代码标准不一致/
  );
  suite.throws(
    '非法代码标准构造注册表 → 抛错',
    () => new RegionIdentityRegistry('iso' as any),
    /未知代码标准/
  );
}

suite.section('11. 真实 2025 官方数据：41911 条记录身份稳定唯一');
{
  const pipeline = runAdapterPipeline();
  const records = pipeline.recordResult.records;
  suite.equal('记录数 = 41911', records.length, 41911);
  suite.equal('注册表绑定数 = 41911', pipeline.recordResult.registry.bindingCount, 41911);
  const ids = new Set(records.map((r) => r.id));
  suite.equal('全部 id 唯一（无哈希碰撞）', ids.size, 41911);
  suite.check('所有记录 id 均不等于 code（非空代码）', records.every((r) => r.code === '' || r.id !== r.code));
  suite.check('所有记录 id 均以 rgn_ 开头', records.every((r) => r.id.startsWith('rgn_')));
  const taiwan = records.find((r) => r.name === '台湾省')!;
  suite.equal('台湾省（空代码）获得确定性 id', /^rgn_[0-9a-f]{16}$/.test(taiwan.id), true);
  suite.equal('台湾省 id 不等于空字符串', taiwan.id !== '', true);

  const second = runAdapterPipeline();
  const ids2 = new Map(second.recordResult.records.map((r) => [r.id, r.code]));
  let mismatch = 0;
  for (const r of records) {
    if (ids2.get(r.id) !== r.code) mismatch++;
  }
  suite.equal('重复全量转换：41911 个 ID 全部一致', mismatch, 0);
}

suite.section('12. 适配器集成：pending 映射产生告警与 metadata');
{
  // 使用真实官方"北京市/西城区"样本构造最小规范化树（仅替换一个代码验证映射生效）
  const ward: NormalizedRawNode = {
    code: '110102', rawCode: '110102', name: '西城区', level: 3, parentCode: '110000',
    type: '市辖区', status: 'active', children: [], origin: 'official-tree',
    metadata: { rawCode: '110102', rawLevel: 3, rawType: '市辖区', origin: 'official-tree', codePadded: false },
  };
  const reg = new RegionIdentityRegistry(std);
  // 旧版本导入 110102
  const oldResult = adaptRawToRecords([ward], {
    source: '中华人民共和国民政部 · 国家地名信息库', sourceVersion: 'Xzqh20251231',
    effectiveDate: '2025-12-31', registry: reg,
  });
  const oldId = oldResult.records[0].id;
  reg.registerIdentityMapping({
    fromCode: '110102', toCode: '110198', effectiveVersion: 'Xzqh20261231',
    reason: '待核验的代码调整线索',
  });
  const movedWard: NormalizedRawNode = { ...ward, code: '110198', rawCode: '110198', metadata: { ...ward.metadata, rawCode: '110198' } };
  const newResult = adaptRawToRecords([movedWard], {
    source: '中华人民共和国民政部 · 国家地名信息库', sourceVersion: 'Xzqh20261231',
    effectiveDate: '2026-12-31', registry: reg,
  });
  const rec = newResult.records[0];
  suite.equal('新版本记录沿用旧 ID', rec.id, oldId);
  suite.equal('适配器汇总 explicitMappingResolved = 1', newResult.summary.explicitMappingResolved, 1);
  suite.equal('适配器汇总 pendingVerification = 1', newResult.summary.pendingVerification, 1);
  suite.equal('产生 IDENTITY_MAPPING_PENDING_REVIEW 警告', newResult.issues.filter((i) => i.code === 'IDENTITY_MAPPING_PENDING_REVIEW').length, 1);
  suite.equal('警告级别为 warning', newResult.issues.find((i) => i.code === 'IDENTITY_MAPPING_PENDING_REVIEW')!.severity, 'warning');
  const idMeta = rec.metadata?.identityMapping as any;
  suite.equal('metadata.identityMapping.verificationStatus = pending', idMeta?.verificationStatus, 'pending');
  suite.equal('metadata.identityMapping.fromCode = 110102', idMeta?.fromCode, '110102');
  suite.equal('metadata 保留原始代码 110198', (rec.metadata as any)?.rawCode, '110198');
}

suite.finish();
