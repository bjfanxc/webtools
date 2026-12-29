/**
 * 统一数据模型单元测试（第二阶段 · 任务 1）
 * 运行：node --experimental-strip-types scripts/test-models.ts
 *
 * 覆盖：
 *  1. RegionRecord 类型校验（含 id 身份规则、父级规则、状态枚举）
 *  2. 三种代码标准校验（MCA / NBS / 城乡分类，严格区分）
 *  3. 空代码特殊节点校验（官方资料暂缺）
 *  4. RegionVersion / RegionVersionData 校验
 *  5. RegionChange 多对一 / 一对多关系校验
 *  6. RegionAudit 与现有 audit-data.mjs 产物结构兼容性校验
 *
 * 说明：Record 样例取自真实数据（海淀区/台湾省）；RegionChange 样例为
 * 合成测试夹具（测试甲县等），仅用于验证类型规则，不代表真实历史变更。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CodeStandard,
  isValidCode,
  expectedCodeLength,
  isKnownUrbanRuralCode,
} from '../src/types/region-standard.ts';
import type { RegionRecord } from '../src/types/region-record.ts';
import type { RegionVersion, RegionVersionData } from '../src/types/region-version.ts';
import type { RegionChange } from '../src/types/region-change.ts';
import type { RegionAudit } from '../src/types/region-audit.ts';
import {
  validateRegionRecord,
  validateRegionVersion,
  validateRegionVersionData,
  validateRegionChange,
  validateRegionAudit,
  overallAuditSeverity,
  flattenAuditItems,
} from '../src/utils/model-validation.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let pass = 0;
let fail = 0;
const failures: string[] = [];

function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    failures.push(label + (detail ? ` (${detail})` : ''));
    console.log(`  ✗ ${label} ${detail}`);
  }
}

const valid = (r: { valid: boolean }) => r.valid;
const invalid = (r: { valid: boolean }) => !r.valid;

const SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const SOURCE = '中华人民共和国民政部 · 国家地名信息库';

/** 真实数据样例：北京市海淀区（MCA 6 位县级） */
const haidian: RegionRecord = {
  id: 'rgn_000001',
  code: '110108',
  name: '海淀区',
  level: 3,
  parentCode: '110000',
  parentId: 'rgn_000002',
  source: SOURCE,
  sourceVersion: 'Xzqh20251231',
  codeStandard: CodeStandard.MCA,
  effectiveDate: '2025-12-31',
  status: 'active',
  completeness: 'complete',
  type: '市辖区',
  metadata: {},
};

/** 真实数据样例：台湾省（官方资料暂缺，空代码特殊节点） */
const taiwan: RegionRecord = {
  id: 'rgn_000034',
  code: '',
  name: '台湾省',
  level: 1,
  parentCode: '100000',
  parentId: null,
  source: SOURCE,
  sourceVersion: 'Xzqh20251231',
  codeStandard: CodeStandard.MCA,
  effectiveDate: '2025-12-31',
  status: 'active',
  completeness: 'missing',
  type: '省',
  metadata: { notes: ['官方标注资料暂缺'] },
};

// ============ 1. RegionRecord 类型校验 ============
console.log('\n[1] RegionRecord 类型校验');
check('合法记录（海淀区）通过', valid(validateRegionRecord(haidian)));
check('合法省级记录（parentCode=100000, parentId=null）通过', valid(validateRegionRecord(taiwan)));
check('缺少 id 拒绝', invalid(validateRegionRecord({ ...haidian, id: '' })));
check('id 直接等于 code 拒绝', invalid(validateRegionRecord({ ...haidian, id: '110108' })));
check('空名称拒绝', invalid(validateRegionRecord({ ...haidian, name: '  ' })));
check('非法 level 拒绝', invalid(validateRegionRecord({ ...haidian, level: 5 })));
check('非法 status 拒绝（missing 不是记录状态）', invalid(validateRegionRecord({ ...haidian, status: 'missing' })));
check('非法 status 拒绝（renamed 不是记录状态）', invalid(validateRegionRecord({ ...haidian, status: 'renamed' })));
check('合法历史状态 revoked 通过', valid(validateRegionRecord({ ...haidian, status: 'revoked' })));
check('非法 completeness 拒绝', invalid(validateRegionRecord({ ...haidian, completeness: 'ok' })));
check('非法 effectiveDate 拒绝', invalid(validateRegionRecord({ ...haidian, effectiveDate: '2025/12/31' })));
check('缺少 sourceVersion 拒绝', invalid(validateRegionRecord({ ...haidian, sourceVersion: '' })));
check('省级 parentCode 非 100000 拒绝', invalid(validateRegionRecord({ ...haidian, level: 1, parentCode: '999999', parentId: null })));
check('省级 parentId 非 null 拒绝', invalid(validateRegionRecord({ ...taiwan, parentId: 'rgn_x' })));
check('非省级 parentId=null 且父级正常时拒绝', invalid(validateRegionRecord({ ...haidian, parentId: null })));
check('metadata 非对象拒绝', invalid(validateRegionRecord({ ...haidian, metadata: 'x' })));
check('非对象输入拒绝', invalid(validateRegionRecord(null)));

// ============ 2. 代码标准校验 ============
console.log('\n[2] 三种代码标准校验');
check('MCA 省级 6 位通过', isValidCode('110000', CodeStandard.MCA, 1));
check('MCA 县级 6 位通过', isValidCode('110108', CodeStandard.MCA, 3));
check('MCA 乡级 9 位通过', isValidCode('110108001', CodeStandard.MCA, 4));
check('MCA 乡级用 6 位拒绝', !isValidCode('110108', CodeStandard.MCA, 4));
check('MCA 拒绝 12 位统计局代码', !isValidCode('110108001000', CodeStandard.MCA, 3));
check('MCA 拒绝 3 位城乡分类代码', !isValidCode('111', CodeStandard.MCA, 3));
check('NBS 12 位通过', isValidCode('110108001000', CodeStandard.NBS, 3));
check('NBS 拒绝 6 位民政部代码', !isValidCode('110108', CodeStandard.NBS, 3));
check('城乡分类 3 位通过', isValidCode('111', CodeStandard.URBAN_RURAL));
check('城乡分类拒绝 6 位', !isValidCode('110108', CodeStandard.URBAN_RURAL));
check('城乡分类已知取值 111/220', isKnownUrbanRuralCode('111') && isKnownUrbanRuralCode('220'));
check('城乡分类未知取值 999 不在官方集合', !isKnownUrbanRuralCode('999'));
check('非数字代码拒绝', !isValidCode('11010a', CodeStandard.MCA, 3));
check('MCA 期望长度：L3=6 / L4=9', expectedCodeLength(CodeStandard.MCA, 3) === 6 && expectedCodeLength(CodeStandard.MCA, 4) === 9);
check('NBS 期望长度恒 12', expectedCodeLength(CodeStandard.NBS, 1) === 12 && expectedCodeLength(CodeStandard.NBS, 4) === 12);
check('记录级混用拒绝：NBS 标准配 6 位代码', invalid(validateRegionRecord({ ...haidian, codeStandard: CodeStandard.NBS })));
check('记录级混用拒绝：MCA 标准配 12 位代码', invalid(validateRegionRecord({ ...haidian, codeStandard: CodeStandard.MCA, code: '110108001000' })));
check('非法 codeStandard 拒绝', invalid(validateRegionRecord({ ...haidian, codeStandard: 'gb2260' })));

// ============ 3. 空代码特殊节点 ============
console.log('\n[3] 空代码特殊节点校验');
check('空代码 + completeness=missing 通过（台湾省）', valid(validateRegionRecord(taiwan)));
check('空代码 + completeness=complete 拒绝', invalid(validateRegionRecord({ ...taiwan, completeness: 'complete' })));
check('空代码 + completeness=partial 拒绝', invalid(validateRegionRecord({ ...taiwan, completeness: 'partial' })));
check('空代码不得按一般代码长度规则误判', valid(validateRegionRecord({ ...haidian, code: '', completeness: 'missing', level: 3, parentCode: '110000' })));

// ============ 4. RegionVersion / RegionVersionData ============
console.log('\n[4] RegionVersion / RegionVersionData 校验');
const version: RegionVersion = {
  id: 'ver_xzqh20251231',
  version: 'Xzqh20251231',
  source: SOURCE,
  sourceUrl: 'https://dmfw.mca.gov.cn/XzqhVersionPublish.html',
  publishedAt: '2026-01',
  dataAsOf: '2025-12-31',
  importedAt: '2026-12-29T05:25:03.238Z',
  checksum: SHA,
  totalNodes: 41911,
  status: 'published',
  description: '截至 2025 年末全国省地县乡四级行政区划建制代码',
};
check('合法版本通过', valid(validateRegionVersion(version)));
check('publishedAt 精确到日也通过', valid(validateRegionVersion({ ...version, publishedAt: '2026-01-15' })));
check('非法 checksum 拒绝', invalid(validateRegionVersion({ ...version, checksum: 'abc123' })));
check('负 totalNodes 拒绝', invalid(validateRegionVersion({ ...version, totalNodes: -1 })));
check('非法 status 拒绝', invalid(validateRegionVersion({ ...version, status: 'latest' })));
check('缺少 version 拒绝', invalid(validateRegionVersion({ ...version, version: '' })));
check('非法 dataAsOf 拒绝', invalid(validateRegionVersion({ ...version, dataAsOf: '2025-12' })));

const snapshot: RegionVersionData = {
  versionId: version.id,
  dataFile: 'data/versions/Xzqh20251231/region-data.json',
  rawDataFile: ['raw/xzqh_level3_raw.json', 'raw/townships-cache.json'],
  checksum: SHA,
  recordCount: 41911,
  createdAt: '2026-12-29T05:25:03.238Z',
};
check('合法快照元数据通过（多原始文件）', valid(validateRegionVersionData(snapshot)));
check('rawDataFile 单字符串通过', valid(validateRegionVersionData({ ...snapshot, rawDataFile: 'raw/tree.json' })));
check('rawDataFile=null 通过（尚未归档）', valid(validateRegionVersionData({ ...snapshot, rawDataFile: null })));
check('rawDataFile 数字拒绝', invalid(validateRegionVersionData({ ...snapshot, rawDataFile: 123 })));
check('负 recordCount 拒绝', invalid(validateRegionVersionData({ ...snapshot, recordCount: -5 })));

// ============ 5. RegionChange 多对一 / 一对多 ============
console.log('\n[5] RegionChange 关系校验（合成夹具，非真实变更）');
const changeBase = {
  id: 'chg_test_001',
  oldVersion: 'Xzqh20241231',
  newVersion: 'Xzqh20251231',
  relationConfidence: 'confirmed',
  verificationStatus: 'verified',
  evidence: [{ kind: 'official_announcement', title: '测试公告', documentNumber: '民函〔2025〕1号' }],
} as const;

const merged: RegionChange = {
  ...changeBase,
  changeType: 'merged',
  oldRecordId: ['rgn_a', 'rgn_b'],
  newRecordId: 'rgn_c',
  oldCode: ['130101', '130102'],
  newCode: '130105',
  oldName: ['测试甲区', '测试乙区'],
  newName: '测试丙区',
};
check('merged 多对一（2->1）通过', valid(validateRegionChange(merged)));
check('merged 3->1 通过', valid(validateRegionChange({ ...merged, oldRecordId: ['rgn_a', 'rgn_b', 'rgn_d'], oldCode: ['1', '2', '3'], oldName: ['a', 'b', 'd'] })));
check('merged 1->1 拒绝（合并须多对一）', invalid(validateRegionChange({ ...merged, oldRecordId: 'rgn_a' })));

const split: RegionChange = {
  ...changeBase,
  changeType: 'split',
  oldRecordId: 'rgn_a',
  newRecordId: ['rgn_b', 'rgn_c'],
  oldCode: '130101',
  newCode: ['130105', '130106'],
  oldName: '测试甲县',
  newName: ['测试乙区', '测试丙区'],
};
check('split 一对多（1->2）通过', valid(validateRegionChange(split)));
check('split 1->1 拒绝', invalid(validateRegionChange({ ...split, newRecordId: 'rgn_b' })));

const created: RegionChange = {
  ...changeBase,
  changeType: 'created',
  oldRecordId: null,
  newRecordId: 'rgn_new',
  oldCode: null,
  newCode: '469029',
  oldName: null,
  newName: '测试新市',
};
check('created 0->1 通过', valid(validateRegionChange(created)));
check('created 带 oldRecordId 拒绝', invalid(validateRegionChange({ ...created, oldRecordId: 'rgn_x' })));

const revoked: RegionChange = {
  ...changeBase,
  changeType: 'revoked',
  oldRecordId: 'rgn_old',
  newRecordId: null,
  oldCode: '130101',
  newCode: null,
  oldName: '测试旧区',
  newName: null,
};
check('revoked 1->0 通过', valid(validateRegionChange(revoked)));
check('revoked 带 newRecordId 拒绝', invalid(validateRegionChange({ ...revoked, newRecordId: 'rgn_x' })));

const renamed: RegionChange = {
  ...changeBase,
  changeType: 'renamed',
  oldRecordId: 'rgn_a',
  newRecordId: 'rgn_a',
  oldCode: '130101',
  newCode: '130101',
  oldName: '测试甲县',
  newName: '测试甲区',
};
check('renamed 一对一通过（id 不变）', valid(validateRegionChange(renamed)));
check('renamed 新旧名相同拒绝', invalid(validateRegionChange({ ...renamed, newName: '测试甲县' })));

const codeChanged: RegionChange = {
  ...changeBase,
  changeType: 'code_changed',
  oldRecordId: 'rgn_a',
  newRecordId: 'rgn_a',
  oldCode: '130101',
  newCode: '130105',
  oldName: '测试甲区',
  newName: '测试甲区',
};
check('code_changed 一对一通过（id 不变，代码变）', valid(validateRegionChange(codeChanged)));
check('code_changed 新旧码相同拒绝', invalid(validateRegionChange({ ...codeChanged, newCode: '130101' })));

const uncertain: RegionChange = {
  ...changeBase,
  changeType: 'uncertain',
  relationConfidence: 'uncertain',
  verificationStatus: 'pending',
  evidence: [{ kind: 'rule_inference', note: '名称相似，待人工核验' }],
  oldRecordId: 'rgn_a',
  newRecordId: ['rgn_b', 'rgn_c'],
  oldCode: '130101',
  newCode: ['130105', '130106'],
  oldName: '测试甲县',
  newName: ['测试乙区', '测试丙区'],
};
check('uncertain + pending 通过（任意基数）', valid(validateRegionChange(uncertain)));
check('uncertain 关联直接 verified 拒绝', invalid(validateRegionChange({ ...uncertain, verificationStatus: 'verified' })));
check('非法 changeType 拒绝', invalid(validateRegionChange({ ...renamed, changeType: 'moved' })));
check('非法 evidence.kind 拒绝', invalid(validateRegionChange({ ...renamed, evidence: [{ kind: 'blog' }] })));
check('缺少 oldVersion 拒绝', invalid(validateRegionChange({ ...renamed, oldVersion: '' })));

// ============ 6. RegionAudit 结构兼容性 ============
console.log('\n[6] RegionAudit 与现有审计产物兼容性');
const auditFile = path.join(ROOT, 'reports', 'data-audit.json');
const legacyAudit = JSON.parse(fs.readFileSync(auditFile, 'utf8'));
const legacyResult = validateRegionAudit(legacyAudit);
check('现有 data-audit.json 直接通过 RegionAudit 校验', legacyResult.valid, legacyResult.errors.join('; '));
check('现有报告 checks 数量 = 10', Array.isArray(legacyAudit.checks) && legacyAudit.checks.length === 10);
check('总体严重度派生 = warn（检查2空代码警告）', overallAuditSeverity(legacyAudit.checks) === 'warn');
const flatItems = flattenAuditItems(legacyAudit.checks);
check('扁平化条目数 = 各检查 count 之和', flatItems.length === legacyAudit.checks.reduce((s: number, c: { count: number }) => s + c.count, 0));

const extended: RegionAudit = {
  ...legacyAudit,
  auditId: 'audit_20261229_001',
  versionId: 'ver_xzqh20251231',
  severity: overallAuditSeverity(legacyAudit.checks),
  items: flatItems,
};
check('增强报告（auditId/versionId/severity/items）通过', valid(validateRegionAudit(extended)));
check('非法 severity 拒绝', invalid(validateRegionAudit({ ...extended, severity: 'fatal' })));
check('checks[].count 与 items 不一致拒绝', invalid(validateRegionAudit({
  ...legacyAudit,
  checks: legacyAudit.checks.map((c: { count: number }, i: number) => (i === 0 ? { ...c, count: c.count + 1 } : c)),
})));
check('非法检查 severity 拒绝', invalid(validateRegionAudit({
  ...legacyAudit,
  checks: legacyAudit.checks.map((c: object, i: number) => (i === 0 ? { ...c, severity: 'fatal' } : c)),
})));
check('缺少 summary 拒绝', invalid(validateRegionAudit({ ...legacyAudit, summary: undefined })));
check('statsMatch 非布尔拒绝', invalid(validateRegionAudit({ ...legacyAudit, statsMatch: 'yes' })));

// ============ 汇总 ============
console.log('\n========================================');
console.log(`模型测试: ${pass} 通过 / ${fail} 失败`);
if (failures.length) {
  console.log('失败项:');
  failures.forEach((f) => console.log('  - ' + f));
  process.exit(1);
} else {
  console.log('全部通过 ✔');
}