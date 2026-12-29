/**
 * RawDataAdapter 单元测试
 * - 真实 2025 官方数据（全量 41,911 节点）转换正确性
 * - 特殊结构（直辖市、省直辖县级、不设区地级市、资料暂缺、无乡级县级单位）
 * - 异常输入不静默丢弃（显式 error / warning）
 */
import { adaptRawData, normalizeOfficialCode } from '../../src/adapters/region/raw-data.adapter.ts';
import { loadOfficialRawFiles } from '../../scripts/lib/region-data-adapter.ts';
import { createSuite, walkTree } from './_harness.ts';

const suite = createSuite('RawDataAdapter 测试');
const files = loadOfficialRawFiles();
const result = adaptRawData(files.rawTree, {
  townships: files.townshipCache,
  source: files.meta,
});

const allNodes: any[] = [];
walkTree(result.provinces as any[], (node) => allNodes.push(node));
const findNode = (code: string): any => allNodes.find((n) => n.code === code);
const issuesByCode = (code: string) => result.issues.filter((i) => i.code === code);

// ============================================================
suite.section('1. 真实 2025 官方数据全量转换');
suite.equal('总节点数 = 41911', result.summary.totalNodes, 41911);
suite.deepEqual('四级统计与声明一致', result.summary.stats, files.existingDataset.stats);
suite.equal('省级 34', result.summary.stats.province, 34);
suite.equal('地级 333', result.summary.stats.city, 333);
suite.equal('县级 2845', result.summary.stats.county, 2845);
suite.equal('乡级 38699', result.summary.stats.town, 38699);
suite.equal('错误级问题 = 0', result.issues.filter((i) => i.severity === 'error').length, 0);
suite.equal('警告级问题 = 0', result.issues.filter((i) => i.severity === 'warning').length, 0);
suite.equal('仅 1 条 info（台湾省资料暂缺）', result.issues.length, 1);
suite.equal('info 问题为 RAW_CODE_MISSING', result.issues[0]?.code, 'RAW_CODE_MISSING');
suite.equal('source 原样保留来源', result.source.source, files.meta.source);
suite.equal('source 原样保留版本', result.source.version, files.meta.version);

suite.section('2. 代码补零与层级识别');
const bj = result.provinces[0] as any;
suite.equal('北京市代码 11 → 110000', bj.code, '110000');
suite.equal('北京市 rawCode 保留 "11"', bj.rawCode, '11');
suite.equal('北京市 codePadded = true', bj.metadata.codePadded, true);
suite.equal('北京市 parentCode = 100000', bj.parentCode, '100000');
suite.equal('北京市 level = 1 / type = 直辖市', `${bj.level}/${bj.type}`, '1/直辖市');
const hebei = result.provinces.find((p) => p.name === '河北省') as any;
suite.equal('石家庄市 rawCode 1301 → 130100', hebei.children[0].code, '130100');
suite.equal('石家庄市 rawCode 保留 "1301"', hebei.children[0].rawCode, '1301');
suite.equal('石家庄市 type 保留 地级市', hebei.children[0].type, '地级市');
suite.equal('石家庄市长安区 6 位代码保留', hebei.children[0].children[0].code, '130102');
suite.equal('长安区 rawCode 130102', hebei.children[0].children[0].rawCode, '130102');

suite.section('3. 特殊行政区划结构');
const taiwan = result.provinces.find((p) => p.name === '台湾省') as any;
suite.equal('台湾省 code = ""', taiwan.code, '');
suite.equal('台湾省 rawCode = 资料暂缺', taiwan.rawCode, '资料暂缺');
suite.equal('台湾省 status = missing', taiwan.status, 'missing');
suite.equal('台湾省 level = 1 / type = 省', `${taiwan.level}/${taiwan.type}`, '1/省');
suite.equal('台湾省 metadata.missingCode = true', taiwan.metadata.missingCode, true);
suite.equal('台湾省 children = []', taiwan.children.length, 0);

const hk = result.provinces.find((p) => p.name === '香港特别行政区') as any;
const mo = result.provinces.find((p) => p.name === '澳门特别行政区') as any;
suite.equal('香港 code 81 → 810000 / active', `${hk.code}/${hk.status}`, '810000/active');
suite.equal('澳门 code 82 → 820000 / active', `${mo.code}/${mo.status}`, '820000/active');

const bjDongcheng = bj.children[0];
suite.equal('直辖市区县直挂省级（北京→东城区 L3）', `${bjDongcheng.code}/L${bjDongcheng.level}`, '110101/L3');
suite.equal('东城区 parentCode = 110000', bjDongcheng.parentCode, '110000');
suite.equal('东城区下挂乡级街道 L4', `${bjDongcheng.children[0].code}/L${bjDongcheng.children[0].level}`, '110101001/L4');
suite.equal('乡级 parentCode = 110101', bjDongcheng.children[0].parentCode, '110101');
suite.equal('乡级 type 空 / metadata.typeMissing = true', `${bjDongcheng.children[0].type}/${bjDongcheng.children[0].metadata.typeMissing}`, '/true');
suite.equal('乡级 origin = township-cache', bjDongcheng.children[0].origin, 'township-cache');

const gd = result.provinces.find((p) => p.name === '广东省') as any;
const dongguan = gd.children.find((c: any) => c.name === '东莞市') as any;
suite.equal('东莞市 level = 2', dongguan.level, 2);
suite.equal('东莞市乡级直挂地级（32 个）', dongguan.children.length, 32);
suite.equal('东莞市首条乡级 441900003 L4', `${dongguan.children[0].code}/L${dongguan.children[0].level}`, '441900003/L4');
suite.check('东莞市下级全部为 L4', dongguan.children.every((c: any) => c.level === 4 && c.parentCode === '441900'));

const hn = result.provinces.find((p) => p.name === '河南省') as any;
const jiyuan = hn.children.find((c: any) => c.code === '419001') as any;
suite.equal('河南济源市为省直辖县级（L3 直挂省级）', `${jiyuan.name}/L${jiyuan.level}/parent=${jiyuan.parentCode}`, '济源市/L3/parent=410000');
suite.check('济源市挂有乡级', jiyuan.children.length > 0 && jiyuan.children.every((c: any) => c.level === 4));

suite.section('4. 乡级缓存挂接统计');
suite.equal('乡级目标父级 = 2849（2845 县 + 4 不设区市）', result.summary.townshipTargets, 2849);
suite.equal('命中缓存键 = 2849', result.summary.townshipMatchedKeys, 2849);
suite.equal('挂接乡级节点 = 38699', result.summary.townshipAttached, 38699);
suite.equal('缺失缓存键 = 0', result.summary.townshipMissingKeys.length, 0);
suite.equal('孤立缓存键 = 0', result.summary.townshipOrphanKeys.length, 0);
suite.deepEqual('官方返回空的 8 个县级代码', result.summary.townshipEmptyKeys, [
  '330383', '350527', '460202', '460203', '460204', '460205', '460302', '460303',
]);
suite.equal('无乡级县级单位 = 8', result.summary.noTownshipCounties.length, 8);
suite.deepEqual(
  '无乡级县级代码集合一致',
  [...result.summary.noTownshipCounties.map((n) => n.code)].sort(),
  ['330383', '350527', '460202', '460203', '460204', '460205', '460302', '460303']
);
const longgang = findNode('330383');
suite.equal('龙港市 noTownshipData = true / cacheStatus = empty', `${longgang.metadata.noTownshipData}/${longgang.metadata.townshipCacheStatus}`, 'true/empty');
suite.equal('龙港市 children = []', longgang.children.length, 0);

suite.section('5. 全量父子关系与字段一致性');
let parentMismatch = 0;
let badLevelChild = 0;
let badCodeLen = 0;
let missingTypeOnL4 = 0;
let duplicatedNonEmptyCode = 0;
const seenCodes = new Set<string>();
for (const n of allNodes) {
  if (n.code) {
    if (seenCodes.has(n.code)) duplicatedNonEmptyCode++;
    seenCodes.add(n.code);
    const expectedLen = n.level === 4 ? 9 : 6;
    if (n.code.length !== expectedLen) badCodeLen++;
  }
}
walkTree(result.provinces as any[], (node: any, parent: any) => {
  const expectedParentCode = parent ? parent.code : '100000';
  if (node.parentCode !== expectedParentCode) parentMismatch++;
  if (parent && node.code && parent.code) {
    // 合法层级：相邻层级，或直辖市/省直辖县级(L1→L3)，或不设区地级市(L2→L4)
    const ok = node.level === parent.level + 1 ||
      (parent.level === 1 && node.level === 3) ||
      (parent.level === 2 && node.level === 4);
    if (!ok) badLevelChild++;
  }
  if (node.level === 4 && node.type === '' && node.metadata.typeMissing !== true) missingTypeOnL4++;
});
suite.equal('父子 parentCode 全部一致', parentMismatch, 0);
suite.equal('层级关系全部合法（含特殊结构）', badLevelChild, 0);
suite.equal('代码长度全部合法（6/9 位，空代码除外）', badCodeLen, 0);
suite.equal('非空代码无重复', duplicatedNonEmptyCode, 0);
suite.equal('全部乡级均标记 typeMissing', missingTypeOnL4, 0);
suite.equal('解析出的节点数 = 41911', allNodes.length, 41911);

// ============================================================
suite.section('6. 代码补零函数单元测试');
suite.deepEqual('省 11 → 110000', normalizeOfficialCode('11', 1), { code: '110000', padded: true });
suite.deepEqual('地 1301 → 130100', normalizeOfficialCode('1301', 2), { code: '130100', padded: true });
suite.deepEqual('县 110101 保持', normalizeOfficialCode('110101', 3), { code: '110101', padded: false });
suite.deepEqual('乡 110101001 保持', normalizeOfficialCode('110101001', 4), { code: '110101001', padded: false });
suite.check('县不足 6 位报错（不臆测补位）', 'error' in normalizeOfficialCode('11010', 3));
suite.check('乡不足 9 位报错（不伪造代码）', 'error' in normalizeOfficialCode('11010101', 4));
suite.check('非数字代码报错', 'error' in normalizeOfficialCode('11A', 1));

// ============================================================
suite.section('7. 异常输入不静默丢弃（基于真实样本变异）');
const testSource = {
  source: '测试来源',
  sourceUrl: 'https://example.invalid/test',
  version: 'TEST',
  dataAsOf: '2025-12-31',
  publishedAt: '2026-01',
};
const rawBeijing = (files.rawTree.data as any).children.find((p: any) => p.name === '北京市');
const cloneProvince = (mutate: (p: any) => void) => {
  // 从官方原始树（而非已挂乡级的规范化树）克隆，保持下级为空，便于测试乡级挂接分支
  const p = JSON.parse(JSON.stringify(rawBeijing));
  p.children = p.children.slice(0, 2);
  mutate(p);
  return [p];
};

// 7.1 非法 level
{
  const nodes = cloneProvince((p) => { p.children[0].level = 9; });
  const r = adaptRawData({ data: { children: nodes } }, { source: testSource, townships: {} });
  suite.equal('非法 level → RAW_LEVEL_INVALID error', r.issues.filter((i) => i.code === 'RAW_LEVEL_INVALID').length, 1);
  suite.equal('非法 level 节点被跳过但兄弟保留', r.provinces[0].children.length, 1);
  suite.equal('合法兄弟仍保留', r.provinces[0].children[0].code, '110102');
}

// 7.2 非法代码
{
  const nodes = cloneProvince((p) => { p.children[0].code = '11X101'; });
  const r = adaptRawData({ data: { children: nodes } }, { source: testSource, townships: {} });
  suite.equal('非数字代码 → RAW_CODE_INVALID error', r.issues.filter((i) => i.code === 'RAW_CODE_INVALID').length, 1);
  suite.equal('非法代码节点被跳过', r.provinces[0].children.length, 1);
}

// 7.3 重复代码
{
  const nodes = cloneProvince((p) => { p.children[1].code = p.children[0].code; p.children[1].name = '重复区'; });
  const r = adaptRawData({ data: { children: nodes } }, { source: testSource, townships: {} });
  suite.equal('重复代码 → RAW_DUPLICATE_CODE error', r.issues.filter((i) => i.code === 'RAW_DUPLICATE_CODE').length, 1);
  suite.equal('重复节点被跳过，只保留首次出现', r.provinces[0].children.length, 1);
  suite.equal('保留的是首次出现节点', r.provinces[0].children[0].name, '东城区');
}

// 7.4 缺少乡级缓存键 / 缓存值非法 / 孤立键
{
  const nodes = cloneProvince((p) => { p.children = [p.children[0]]; }); // 东城区 110101
  const rMissing = adaptRawData({ data: { children: nodes } }, { source: testSource, townships: {} });
  suite.equal('缺失缓存键 → TOWNSHIP_CACHE_MISSING warning', rMissing.issues.filter((i) => i.code === 'TOWNSHIP_CACHE_MISSING').length, 1);
  suite.deepEqual('缺失缓存键记入 summary', rMissing.summary.townshipMissingKeys, ['110101']);
  suite.equal('缺失缓存键 metadata 标记', rMissing.provinces[0].children[0].metadata.townshipCacheStatus, 'missing');

  const rInvalid = adaptRawData({ data: { children: nodes } }, { source: testSource, townships: { '110101': 'oops' } });
  suite.equal('缓存值非数组 → TOWNSHIP_CACHE_VALUE_INVALID error', rInvalid.issues.filter((i) => i.code === 'TOWNSHIP_CACHE_VALUE_INVALID').length, 1);
  suite.equal('非法缓存值 metadata=invalid', rInvalid.provinces[0].children[0].metadata.townshipCacheStatus, 'invalid');

  const rOrphan = adaptRawData(
    { data: { children: cloneProvince(() => {}) } },
    { source: testSource, townships: { '110101': files.townshipCache['110101'], '999999': [] } }
  );
  suite.equal('孤立缓存键 → TOWNSHIP_CACHE_ORPHAN_KEY warning', rOrphan.issues.filter((i) => i.code === 'TOWNSHIP_CACHE_ORPHAN_KEY').length, 1);
  suite.deepEqual('孤立缓存键记入 summary', rOrphan.summary.townshipOrphanKeys, ['999999']);
}

// 7.5 乡级名称缺失 / 代码非法 / 前缀不匹配 / 条目非对象
{
  const nodes = cloneProvince((p) => { p.children = [p.children[0]]; });
  const cache = {
    '110101': [
      { code: '110101001', name: '东华门街道' },
      { code: '110101002', name: '' },
      { code: '11010101', name: '短代码街道' },
      { code: '110102001', name: '错挂街道' },
      'not-an-object',
    ],
  };
  const r = adaptRawData({ data: { children: nodes } }, { source: testSource, townships: cache });
  suite.equal('名称缺失 → TOWNSHIP_NAME_MISSING error', r.issues.filter((i) => i.code === 'TOWNSHIP_NAME_MISSING').length, 1);
  suite.equal('乡级代码长度非法 → TOWNSHIP_CODE_INVALID error', r.issues.filter((i) => i.code === 'TOWNSHIP_CODE_INVALID').length, 1);
  suite.equal('代码前缀不匹配 → TOWNSHIP_PARENT_MISMATCH error', r.issues.filter((i) => i.code === 'TOWNSHIP_PARENT_MISMATCH').length, 1);
  suite.equal('条目非对象 → TOWNSHIP_ENTRY_INVALID error', r.issues.filter((i) => i.code === 'TOWNSHIP_ENTRY_INVALID').length, 1);
  suite.equal('仅保留合法乡级条目（2 条）', r.provinces[0].children[0].children.length, 2);
}

// 7.6 原始树结构非法 / 节点非对象 / 类型缺失
{
  const rBadRoot = adaptRawData({ status: 200, data: null } as any, { source: testSource, townships: {} });
  suite.equal('非法根结构 → RAW_TREE_INVALID error', rBadRoot.issues.filter((i) => i.code === 'RAW_TREE_INVALID').length, 1);
  suite.equal('非法根结构不抛异常，返回空树', rBadRoot.provinces.length, 0);

  const nodes = cloneProvince((p) => {
    p.type = '';
    p.children = [p.children[0], null];
  });
  const rBadNode = adaptRawData({ data: { children: nodes } }, { source: testSource, townships: {} });
  suite.equal('child 为 null → RAW_NODE_INVALID error', rBadNode.issues.filter((i) => i.code === 'RAW_NODE_INVALID').length, 1);
  suite.equal('省级 type 缺失 → RAW_TYPE_MISSING warning', rBadNode.issues.filter((i) => i.code === 'RAW_TYPE_MISSING').length, 1);
}

// 7.7 空代码节点（除台湾省外）也不产生代码重复错误
{
  const nodes = cloneProvince((p) => { p.code = ''; p.children = []; });
  const nodes2 = cloneProvince((p) => { p.code = '资料暂缺'; p.name = '另一个暂缺省'; p.children = []; });
  const r = adaptRawData({ data: { children: [...nodes, ...nodes2] } }, { source: testSource, townships: {} });
  suite.equal('两个空代码节点均可保留，不报重复代码', r.issues.filter((i) => i.code === 'RAW_DUPLICATE_CODE').length, 0);
  suite.equal('两个空代码节点都映射为 code=""', r.provinces.filter((p: any) => p.code === '').length, 2);
  suite.check('两个空代码节点均标记 missing', r.provinces.every((p: any) => p.status === 'missing'));
}

suite.finish();
