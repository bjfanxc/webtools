/**
 * 适配器往返一致性测试（真实 2025 官方数据，全量 41,911 节点）
 * 官方原始树 + 乡级缓存
 *   → RawDataAdapter → NormalizedRawNode[]
 *   → RegionRecordAdapter → RegionRecord[]
 *   → RegionTreeAdapter → RegionNode[]
 * 并与现有 public/data/region-data.json 逐节点字段、逐父子关系比对。
 */
import { validateRegionRecord } from '../../src/utils/model-validation.ts';
import { CodeStandard } from '../../src/types/region-standard.ts';
import { loadOfficialRawFiles, runAdapterPipeline } from '../../scripts/lib/region-data-adapter.ts';
import { walkTree, createSuite } from './_harness.ts';

const suite = createSuite('适配器往返一致性测试');
const files = loadOfficialRawFiles();
const started = Date.now();
const pipeline = runAdapterPipeline();
const elapsed = Date.now() - started;
const { raw, recordResult, tree } = pipeline;
const records = recordResult.records;
const existing = files.existingDataset;

const FIELDS = ['code', 'name', 'level', 'parentCode', 'type', 'status'] as const;

function compareNodeLists(
  expected: any[],
  actual: any[],
  path: string,
  diffs: string[]
): void {
  if (expected.length !== actual.length) {
    diffs.push(`${path}: 子节点数量不一致（期望 ${expected.length}，实际 ${actual.length}）`);
  }
  const len = Math.min(expected.length, actual.length);
  for (let i = 0; i < len; i++) {
    compareNode(expected[i], actual[i], `${path}/${expected[i]?.name ?? i}`, diffs);
  }
}

function compareNode(expected: any, actual: any, path: string, diffs: string[]): void {
  if (!expected || !actual) {
    diffs.push(`${path}: 节点缺失`);
    return;
  }
  for (const f of FIELDS) {
    if (expected[f] !== actual[f]) {
      diffs.push(`${path}.${f}: 期望 ${JSON.stringify(expected[f])}，实际 ${JSON.stringify(actual[f])}`);
    }
  }
  const expKeys = Object.keys(expected).sort().join(',');
  const actKeys = Object.keys(actual).sort().join(',');
  if (expKeys !== actKeys) diffs.push(`${path}: 字段集合不一致（期望 ${expKeys}，实际 ${actKeys}）`);
  compareNodeLists(expected.children ?? [], actual.children ?? [], path, diffs);
}

// ============================================================
suite.section('1. 原始数据 → RegionRecord[]');
suite.equal('RegionRecord 总数 = 41911', records.length, 41911);
suite.deepEqual('记录四级统计与声明一致', {
  province: recordResult.summary.byLevel.province,
  city: recordResult.summary.byLevel.city,
  county: recordResult.summary.byLevel.county,
  town: recordResult.summary.byLevel.town,
}, existing.stats);
suite.equal('单条记录校验失败数 = 0', recordResult.summary.validationFailures, 0);
suite.equal('适配阶段问题数 = 0（无告警无错误；info 为台湾省资料暂缺）', pipeline.issues.filter((i) => i.severity !== 'info').length, 0);

let invalidCount = 0;
let sourceMismatch = 0;
let standardMismatch = 0;
let versionMismatch = 0;
let dateMismatch = 0;
for (const r of records) {
  if (!validateRegionRecord(r).valid) invalidCount++;
  if (r.source !== existing.meta.source) sourceMismatch++;
  if (r.codeStandard !== CodeStandard.MCA) standardMismatch++;
  if (r.sourceVersion !== existing.meta.version) versionMismatch++;
  if (r.effectiveDate !== existing.meta.dataAsOf) dateMismatch++;
}
suite.equal('逐条 validateRegionRecord 全部通过', invalidCount, 0);
suite.equal('source 全部保留官方来源', sourceMismatch, 0);
suite.equal('codeStandard 全部为 mca（未混用统计局/城乡分类）', standardMismatch, 0);
suite.equal('sourceVersion 全部为 Xzqh20251231', versionMismatch, 0);
suite.equal('effectiveDate 全部为 2025-12-31', dateMismatch, 0);

const byId = new Map(records.map((r) => [r.id, r]));
suite.equal('记录 id 唯一数 = 41911', byId.size, 41911);
let parentIdMissing = 0;
let rootCount = 0;
let provinceParentNotNull = 0;
let nonProvinceParentNull = 0;
for (const r of records) {
  if (r.parentId === null) {
    rootCount++;
    if (r.level !== 1) nonProvinceParentNull++;
  } else {
    if (!byId.has(r.parentId)) parentIdMissing++;
    if (r.level === 1) provinceParentNotNull++;
  }
}
suite.equal('parentId 全部可解析到已有记录', parentIdMissing, 0);
suite.equal('根节点数 = 34（均为省级）', rootCount, 34);
suite.equal('省级 parentId 均为 null', provinceParentNotNull, 0);
suite.equal('非省级 parentId 均不为 null', nonProvinceParentNull, 0);

suite.equal('completeness=missing 仅 1 条（台湾省）', recordResult.summary.missingCompleteness, 1);
suite.equal('completeness=partial 共 8 条（无乡级县级单位）', recordResult.summary.partialCompleteness, 8);
const taiwanRec = records.find((r) => r.name === '台湾省')!;
suite.equal('台湾省 status=active / completeness=missing / code=""', `${taiwanRec.status}/${taiwanRec.completeness}/${taiwanRec.code}`, 'active/missing/');
suite.equal('台湾省 metadata.rawCode 保留「资料暂缺」', (taiwanRec.metadata as any)?.rawCode, '资料暂缺');
suite.equal('台湾省 metadata.missingCode = true', (taiwanRec.metadata as any)?.missingCode, true);

const bjRecord = records.find((r) => r.code === '110000')!;
suite.equal('北京市 metadata 保留原始代码 "11" / rawLevel 1 / rawType 直辖市', `${(bjRecord.metadata as any)?.rawCode}/${(bjRecord.metadata as any)?.rawLevel}/${(bjRecord.metadata as any)?.rawType}`, '11/1/直辖市');
suite.equal('北京市 metadata.codePadded = true', (bjRecord.metadata as any)?.codePadded, true);
const dongRecord = records.find((r) => r.code === '441900')!;
suite.equal('东莞市 metadata 保留原始代码 "4419"', (dongRecord.metadata as any)?.rawCode, '4419');
const townRecord = records.find((r) => r.code === '110101001')!;
suite.equal('乡级 metadata.typeMissing = true / origin = township-cache', `${(townRecord.metadata as any)?.typeMissing}/${(townRecord.metadata as any)?.origin}`, 'true/township-cache');
const longgangRec = records.find((r) => r.code === '330383')!;
suite.equal('龙港市 completeness=partial / metadata.noTownshipData=true', `${longgangRec.completeness}/${(longgangRec.metadata as any)?.noTownshipData}`, 'partial/true');

// ============================================================
suite.section('2. RegionRecord[] → RegionNode[] 与现有 region-data.json 逐节点比对');
const diffs: string[] = [];
compareNodeLists(existing.provinces, tree.provinces, '全国', diffs);
suite.equal('逐节点字段/父子关系差异数 = 0', diffs.length, 0);
if (diffs.length) console.log(diffs.slice(0, 15).join('\n'));

let existingCount = 0;
let projectedCount = 0;
walkTree(existing.provinces as any[], () => { existingCount++; });
walkTree(tree.provinces as any[], () => { projectedCount++; });
suite.equal('现有数据集节点数 = 41911', existingCount, 41911);
suite.equal('投影结果节点数 = 41911', projectedCount, 41911);
suite.equal('投影输出省份数 = 34', tree.provinces.length, 34);
suite.equal('投影树无任何问题（重复/孤立/环/不一致 = 0）', tree.issues.length, 0);
suite.equal('投影 summary.skipped = 0', tree.summary.skipped, 0);
suite.deepEqual('投影统计与现有声明一致', {
  province: tree.summary.provinces,
  city: tree.summary.city,
  county: tree.summary.county,
  town: tree.summary.town,
}, existing.stats);

// 全量逐字段直接深比较（应与逐节点比对互证）
suite.deepEqual('投影结果与现有 provinces 深度相等（严格）', tree.provinces, existing.provinces);

suite.equal('根顺序与名称完全一致', tree.provinces.map((p) => p.name).join('|'), existing.provinces.map((p) => p.name).join('|'));

suite.section('3. 特殊行政区划结构逐项核对');
const projectedBj = tree.provinces.find((p) => p.name === '北京市')!;
suite.equal('北京：L1 下 16 个 L3 区县', projectedBj.children.length, 16);
suite.equal('北京东城区：L3 下 17 个 L4 街道', `${projectedBj.children[0].name}/${projectedBj.children[0].children.length}`, '东城区/17');
const projectedGd = tree.provinces.find((p) => p.name === '广东省')!;
const projectedDg = projectedGd.children.find((c) => c.name === '东莞市')!;
suite.equal('东莞：L2 下 32 个 L4 乡级（无 L3 虚级）', `${projectedDg.children.length}/L${projectedDg.children[0].level}`, '32/L4');
const projectedHn = tree.provinces.find((p) => p.name === '河南省')!;
const projectedJy = projectedHn.children.find((c) => c.name === '济源市')!;
suite.equal('济源：L3 省直辖县级，parentCode=410000', `${projectedJy.level}/${projectedJy.parentCode}`, '3/410000');
const projectedTw = tree.provinces.find((p) => p.name === '台湾省')!;
suite.equal('台湾省：空代码 / missing / 无下级 / 位于末尾', `${projectedTw.code}/${projectedTw.status}/${projectedTw.children.length}/${tree.provinces[tree.provinces.length - 1].name}`, '/missing/0/台湾省');
let emptyCodeRoots = 0;
for (const p of tree.provinces) if (p.code === '') emptyCodeRoots++;
suite.equal('空代码根节点仅 1 个（无 Map 键冲突、无丢失）', emptyCodeRoots, 1);
let projectedNoTownship = 0;
walkTree(tree.provinces as any[], (n: any) => {
  if (n.level === 3 && n.children.length === 0) projectedNoTownship++;
});
suite.equal('无乡级县级单位 = 8（与现有数据一致）', projectedNoTownship, 8);
const projectedLonggang = (() => {
  let found: any = null;
  walkTree(tree.provinces as any[], (n: any) => { if (n.code === '330383') found = n; });
  return found;
})();
suite.equal('龙港市投影结果与现有数据一致（active，无乡级）', `${projectedLonggang.status}/${projectedLonggang.children.length}`, 'active/0');

suite.section('4. 已知投影损失（明确记录，不静默）');
// RegionNode 仅 7 字段，源记录的稳定身份与来源字段不进入展示投影（属设计预期）
const nodeKeys = Object.keys(projectedBj).sort().join(',');
suite.equal('RegionNode 不包含 id/source/version 等源记录字段', nodeKeys.includes('id') || nodeKeys.includes('source') || nodeKeys.includes('completeness'), false);
// completeness 二值投影：partial 与 complete 都投影为 active
suite.equal('投影损失①：龙港市源记录 completeness=partial 投影为 active', `${longgangRec.completeness}→${projectedLonggang.status}`, 'partial→active');
suite.equal('投影损失②：台湾省源记录 status=active + completeness=missing 投影为 missing', `${taiwanRec.status}+${taiwanRec.completeness}→${projectedTw.status}`, 'active+missing→missing');
// 原始码/补零标记等只保存在源记录 metadata，展示树不保留
suite.equal('投影损失③：原始代码/补零标记仅存于 RegionRecord.metadata', 'rawCode' in projectedBj || 'codePadded' in projectedBj, false);
suite.equal('但所需往返字段（code/name/level/parentCode/type/status/children）零损失', diffs.length, 0);

suite.section('5. 重复转换稳定性（新注册表 / 复用注册表 / 快照确定性）');
{
  const second = runAdapterPipeline();
  let idMismatch = 0;
  for (let i = 0; i < records.length; i++) {
    if (second.recordResult.records[i]?.id !== records[i].id) idMismatch++;
  }
  suite.equal('全新注册表重新转换：41911 个 id 逐一一致', idMismatch, 0);
  suite.equal('全新注册表重新转换：投影树深度相等', (() => {
    try {
      return JSON.stringify(second.tree.provinces) === JSON.stringify(tree.provinces);
    } catch {
      return false;
    }
  })(), true);
  suite.equal('全新注册表重新转换：快照绑定数一致', second.recordResult.registry.bindingCount, 41911);

  const snap1 = JSON.stringify(pipeline.recordResult.registry.toSnapshot());
  const snap2 = JSON.stringify(second.recordResult.registry.toSnapshot());
  suite.equal('两次全新转换的身份注册表快照完全一致（确定性）', snap1 === snap2, true);

  const reused = runAdapterPipeline({ registry: pipeline.recordResult.registry });
  let reusedMismatch = 0;
  for (let i = 0; i < records.length; i++) {
    if (reused.recordResult.records[i]?.id !== records[i].id) reusedMismatch++;
  }
  suite.equal('复用同一注册表再次转换：41911 个 id 一致', reusedMismatch, 0);
  suite.equal('复用注册表不新增绑定（仍为 41911）', reused.recordResult.registry.bindingCount, 41911);
  suite.equal('复用注册表再次转换无错误/警告', reused.issues.filter((i) => i.severity !== 'info').length, 0);
  suite.equal('复用注册表再次转换记录内容完全一致', JSON.stringify(reused.recordResult.records) === JSON.stringify(records), true);
}

suite.section('6. 与现有数据源隔离检查（测试只读，不替换生产数据）');
suite.equal('现有 region-data.json 节点仍为 41911', existingCount, 41911);
suite.equal('现有 meta.version = Xzqh20251231', existing.meta.version, 'Xzqh20251231');
suite.equal('现有 meta 未包含 adapter 字段（未改动原文件）', Object.keys(existing.meta).sort().join(','), 'codeRule,dataAsOf,fetchedAt,notes,publishedAt,source,sourceUrl,standard,version');
suite.equal('现有 province 字段结构未被改写（逐节点比对 0 差异）', diffs.length, 0);

console.log(`\n[耗时] 全管线（原始→记录→树）${elapsed} ms；原始 info 问题 ${raw.issues.length} 条`);
suite.finish();
