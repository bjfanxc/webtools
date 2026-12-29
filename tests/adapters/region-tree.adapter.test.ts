/**
 * RegionTreeAdapter 单元测试
 * - 真实 2025 官方数据（41911 记录）投影为 RegionNode 树
 * - 特殊结构（直辖市/省直辖县级/不设区地级市/资料暂缺/无乡级县级）保持一致
 * - 空代码节点按 id 建索引，不产生 Map 键冲突
 * - 重复 id、重复代码、孤立节点、非省级根、父子成环、parentCode 不一致均显式报错且不输出非法节点
 */
import { adaptRecordsToTree } from '../../src/adapters/region/region-tree.adapter.ts';
import { loadOfficialRawFiles, runAdapterPipeline } from '../../scripts/lib/region-data-adapter.ts';
import { createSuite, walkTree } from './_harness.ts';

const suite = createSuite('RegionTreeAdapter 测试');
const loaded = loadOfficialRawFiles();
const pipeline = runAdapterPipeline();
const { records } = pipeline.recordResult;
const tree = pipeline.tree;
const taiwanRec = records.find((r) => r.level === 1 && r.code === '')!;

const byCode = new Map<string, any>();
for (const r of records) if (r.code) byCode.set(r.code, r);
const pick = (code: string): any => {
  const r = byCode.get(code);
  if (!r) throw new Error(`测试样本缺少代码 ${code}`);
  return r;
};
const cloneRec = (rec: any, overrides: any = {}): any => ({
  ...rec,
  ...overrides,
  metadata: rec.metadata ? { ...rec.metadata } : undefined,
});
const codes = (issues: any[], code: string) => issues.filter((i) => i.code === code);
const treeOf = (recs: any[]) => adaptRecordsToTree(recs);

// ============================================================
suite.section('1. 真实 2025 官方数据全量投影');
suite.equal('输入记录 41911', tree.summary.inputRecords, 41911);
suite.equal('输出节点 41911', tree.summary.outputNodes, 41911);
suite.equal('跳过节点 0', tree.summary.skipped, 0);
suite.equal('问题条目 0（无损投影）', tree.issues.length, 0);
suite.equal('省级根 34', tree.summary.provinces, 34);
suite.equal('地级 333 / 县级 2845 / 乡级 38699', `${tree.summary.city}/${tree.summary.county}/${tree.summary.town}`, '333/2845/38699');
suite.deepEqual(
  '统计与现有声明一致',
  { province: tree.summary.provinces, city: tree.summary.city, county: tree.summary.county, town: tree.summary.town },
  loaded.existingDataset.stats
);

const bj = tree.provinces.find((p) => p.code === '110000')!;
suite.check('省级节点字段严格为 RegionNode 七字段', JSON.stringify(Object.keys(bj).sort()) === JSON.stringify(['children', 'code', 'level', 'name', 'parentCode', 'status', 'type']));
suite.equal('北京为 L1 直辖市', `${bj.level}/${bj.type}/${bj.parentCode}`, '1/直辖市/100000');
suite.equal('北京下辖区县 L3 直挂（16 个）', bj.children.length, 16);
suite.equal('北京首个子节点为东城区 L3', `${bj.children[0].code}/L${bj.children[0].level}`, '110101/L3');
suite.equal('东城区下挂 L4 街道', bj.children[0].children[0].level, 4);
suite.equal('东城区首条街道代码 110101001', bj.children[0].children[0].code, '110101001');
suite.equal('现有全部展示节点的 keys 一致', (() => {
  let ok = true;
  const expected = 'children,code,level,name,parentCode,status,type';
  walkTree(tree.provinces as any[], (n: any) => {
    if (Object.keys(n).sort().join(',') !== expected) ok = false;
  });
  return ok;
})(), true);

const gd = tree.provinces.find((p) => p.code === '440000')!;
const dongguan = gd.children.find((c) => c.name === '东莞市')!;
suite.equal('东莞市 L2，下级直接为 L4（32 个）', `L${dongguan.level}/${dongguan.children.length}/${dongguan.children[0].level}`, 'L2/32/4');
const hn = tree.provinces.find((p) => p.name === '河南省')!;
const jiyuan = hn.children.find((c) => c.code === '419001')!;
suite.equal('济源市 L3 直挂省级', `L${jiyuan.level}/parent=${jiyuan.parentCode}`, 'L3/parent=410000');
const taiwan = tree.provinces.find((p) => p.name === '台湾省')!;
suite.equal('台湾省保留末尾位置、空代码、missing 状态', `${tree.provinces[tree.provinces.length - 1].name}/${taiwan.code}/${taiwan.status}`, '台湾省//missing');
const hk = tree.provinces.find((p) => p.code === '810000')!;
suite.equal('香港特别行政区 active 且无下级（合法）', `${hk.status}/${hk.children.length}`, 'active/0');
const longgang = (() => {
  let found: any = null;
  walkTree(tree.provinces as any[], (n: any) => { if (n.code === '330383') found = n; });
  return found;
})();
suite.equal('龙港市（无乡级部分完整）投影 status = active', `${longgang.status}/${longgang.children.length}`, 'active/0');

suite.section('2. 空代码节点不产生 Map 键冲突');
{
  const cloneA = cloneRec(taiwanRec, { id: 'rgn_test_empty_a', name: '空代码测试甲' });
  const cloneB = cloneRec(taiwanRec, { id: 'rgn_test_empty_b', name: '空代码测试乙' });
  const r = treeOf([pick('110000'), taiwanRec, cloneA, cloneB]);
  suite.equal('含 4 个根（1 正常省 + 3 个空代码节点）', r.provinces.length, 4);
  suite.equal('空代码节点全部保留', r.provinces.filter((p) => p.code === '').length, 3);
  suite.equal('无重复代码/重复 ID 错误', r.issues.length, 0);
  suite.deepEqual('输出顺序保持输入顺序', r.provinces.map((p) => p.name), ['北京市', '台湾省', '空代码测试甲', '空代码测试乙']);
  suite.equal('两个克隆节点互相独立', r.provinces[2] !== r.provinces[3], true);
}

suite.section('3. 顺序保持');
{
  const r = treeOf([taiwanRec, pick('110000')]);
  suite.deepEqual('根顺序跟随输入记录顺序', r.provinces.map((p) => p.name), ['台湾省', '北京市']);
  const dong = pick('110101');
  const xicheng = pick('110102');
  const r2 = treeOf([pick('110000'), dong, xicheng]);
  suite.deepEqual('children 顺序跟随输入记录顺序', r2.provinces[0].children.map((c) => c.name), ['东城区', '西城区']);
}

suite.section('4. 重复 ID / 重复代码防护');
{
  const bjRec = pick('110000');
  const dongRec = pick('110101');
  // 重复 id
  const dupId = cloneRec(bjRec, { code: '110001', name: '重复ID省' });
  const r1 = treeOf([bjRec, dongRec, dupId]);
  suite.equal('重复 id → TREE_DUPLICATE_ID error', codes(r1.issues, 'TREE_DUPLICATE_ID').length, 1);
  suite.equal('重复 id 记录被跳过（只输出 2 节点）', r1.summary.outputNodes, 2);
  suite.equal('skipped = 1', r1.summary.skipped, 1);
  suite.check('重复 id 未进入输出', !JSON.stringify(r1.provinces).includes('重复ID省'));

  // 重复非空 code（id 不同）
  const dupCode = cloneRec(dongRec, { id: 'rgn_test_dup_code', name: '重复代码区' });
  const r2 = treeOf([bjRec, dongRec, dupCode]);
  suite.equal('重复代码 → TREE_DUPLICATE_CODE error', codes(r2.issues, 'TREE_DUPLICATE_CODE').length, 1);
  suite.equal('重复代码记录被跳过', r2.summary.outputNodes, 2);
  suite.check('保留首次出现节点（东城区）', r2.provinces[0].children[0].name === '东城区');
}

suite.section('5. 孤立节点 / 非省级根防护');
{
  const bjRec = pick('110000');
  const orphan = cloneRec(pick('110101'), {
    id: 'rgn_test_orphan',
    code: '110199',
    name: '孤儿测试区',
    parentId: 'rgn_does_not_exist',
  });
  const r1 = treeOf([bjRec, orphan]);
  suite.equal('parentId 不存在 → TREE_ORPHAN_NODE error', codes(r1.issues, 'TREE_ORPHAN_NODE').length, 1);
  suite.equal('孤立节点不输出', r1.summary.outputNodes, 1);
  suite.equal('skipped = 1', r1.summary.skipped, 1);

  const badRoot = cloneRec(pick('110101'), {
    id: 'rgn_test_bad_root',
    code: '119900',
    name: '非省级根测试',
    parentId: null,
    parentCode: '100000',
  });
  const r2 = treeOf([bjRec, badRoot]);
  suite.equal('非省级节点 parentId=null → TREE_NON_PROVINCE_ROOT error', codes(r2.issues, 'TREE_NON_PROVINCE_ROOT').length, 1);
  suite.equal('非省级根不输出', r2.summary.outputNodes, 1);
  suite.equal('仅北京市为根', r2.provinces.length, 1);
}

suite.section('6. 循环父子关系防护');
{
  const bjRec = pick('110000');
  const base = pick('110101');
  // A ↔ B 成环；C 挂在 A 下（环子树）
  const recA = cloneRec(base, { id: 'rgn_cycle_a', code: '110191', name: '循环A', parentId: 'rgn_cycle_b', parentCode: '110192' });
  const recB = cloneRec(base, { id: 'rgn_cycle_b', code: '110192', name: '循环B', parentId: 'rgn_cycle_a', parentCode: '110191' });
  const recC = cloneRec(base, { id: 'rgn_cycle_c', code: '110191001', name: '环子树C', level: 4, parentId: 'rgn_cycle_a', parentCode: '110191' });
  const r = treeOf([bjRec, recA, recB, recC]);
  suite.equal('环上两个节点分别报 TREE_CYCLE_DETECTED', codes(r.issues, 'TREE_CYCLE_DETECTED').length, 2);
  suite.equal('环子树节点报 TREE_UNREACHABLE_NODE', codes(r.issues, 'TREE_UNREACHABLE_NODE').length, 1);
  suite.equal('只输出合法根及其子树（1 节点）', r.summary.outputNodes, 1);
  suite.equal('skipped = 3', r.summary.skipped, 3);
  suite.check('输出中无任何循环节点', !JSON.stringify(r.provinces).includes('循环'));
}

suite.section('7. parentCode 与父记录不一致时显式报错');
{
  const bjRec = pick('110000');
  const mismatch = cloneRec(pick('110101'), {
    id: 'rgn_test_mismatch',
    code: '110198',
    name: '父码不一致区',
    parentCode: '119999',
    parentId: bjRec.id,
  });
  const r = treeOf([bjRec, mismatch]);
  suite.equal('产生 TREE_PARENT_CODE_MISMATCH error', codes(r.issues, 'TREE_PARENT_CODE_MISMATCH').length, 1);
  suite.equal('仍按 parentId 挂接输出（不以错误字段静默丢弃）', r.provinces[0].children.length, 1);
  suite.equal('保留原始 parentCode 字段', r.provinces[0].children[0].parentCode, '119999');
}

suite.section('8. 状态投影规则');
{
  const base = pick('110101'); // parentId 北京，complete
  const mk = (id: string, code: string, completeness: string) =>
    cloneRec(base, { id, code, name: `状态-${completeness}`, completeness });
  const r = treeOf([
    pick('110000'),
    mk('rgn_s1', '110181', 'complete'),
    mk('rgn_s2', '110182', 'partial'),
    mk('rgn_s3', '110183', 'missing'),
  ]);
  suite.deepEqual('complete/partial → active，missing → missing', r.provinces[0].children.map((c) => c.status), ['active', 'active', 'missing']);
}

suite.finish();
