/**
 * 统一数据模型基础校验（第二阶段 · 任务 1）
 * ------------------------------------------------------------
 * 纯函数运行时校验，与 Vue 完全解耦，可在 Node 中直接测试：
 *   node --experimental-strip-types scripts/test-models.ts
 *
 * 校验对象：RegionRecord / RegionVersion / RegionVersionData /
 *           RegionChange / RegionAudit（兼容现有 audit-data.mjs 产物）
 * 设计：输入 unknown，输出 { valid, errors[] }，便于测试非法输入。
 * 本次只做基础校验，不做跨记录引用解析（属后续适配器/引擎职责）。
 */
import {
  CodeStandard,
  CODE_STANDARDS,
  isValidCode,
} from '../types/region-standard.ts';
import {
  NATIONAL_ROOT_CODE,
  RECORD_STATUSES,
  DATA_COMPLETENESS,
} from '../types/region-record.ts';
import { VERSION_STATUSES } from '../types/region-version.ts';
import {
  CHANGE_TYPES,
  RELATION_CONFIDENCES,
  VERIFICATION_STATUSES,
  EVIDENCE_KINDS,
} from '../types/region-change.ts';
import { AUDIT_SEVERITIES } from '../types/region-audit.ts';
import type { AuditCheck, AuditItem, AuditSeverity } from '../types/region-audit.ts';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

const ok = (): ValidationResult => ({ valid: true, errors: [] });
const result = (errors: string[]): ValidationResult =>
  errors.length ? { valid: false, errors } : ok();

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}
function isIsoDate(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
}
function isIsoDatetime(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && !Number.isNaN(Date.parse(v));
}
function isSha256(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
}
function isNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}
function inEnum<T extends string>(v: unknown, values: readonly T[]): v is T {
  return typeof v === 'string' && (values as readonly string[]).includes(v);
}

// ============ RegionRecord ============

export function validateRegionRecord(input: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(input)) return { valid: false, errors: ['记录必须是对象'] };
  const r = input;

  // id：内部稳定身份，非空且不等于 code
  if (!isNonEmptyString(r.id)) errors.push('id 必须为非空字符串');
  else if (r.id === r.code) errors.push('id 不能直接使用 code 充当（id 是跨版本稳定身份）');

  if (!isNonEmptyString(r.name)) errors.push('name 必须为非空字符串');
  if (![1, 2, 3, 4].includes(r.level as number)) errors.push('level 必须为 1/2/3/4');
  if (!inEnum(r.codeStandard, CODE_STANDARDS)) errors.push('codeStandard 非法（须为 mca/nbs/urban_rural）');
  if (!inEnum(r.status, RECORD_STATUSES)) errors.push('status 非法（须为 active/revoked/merged/historical）');
  if (!inEnum(r.completeness, DATA_COMPLETENESS)) errors.push('completeness 非法（须为 complete/partial/missing）');
  if (!isIsoDate(r.effectiveDate)) errors.push('effectiveDate 必须为 YYYY-MM-DD');
  if (!isNonEmptyString(r.source)) errors.push('source 必须为非空字符串');
  if (!isNonEmptyString(r.sourceVersion)) errors.push('sourceVersion 必须为非空字符串');
  if (typeof r.type !== 'string') errors.push('type 必须为字符串（可为空串）');
  if (r.metadata !== undefined && !isObj(r.metadata)) errors.push('metadata 必须为对象');

  // code 与代码标准一致性；空代码特殊节点规则
  const code = r.code;
  if (typeof code !== 'string') {
    errors.push('code 必须为字符串（资料暂缺时为空串）');
  } else if (code === '') {
    if (r.completeness !== 'missing') {
      errors.push('空代码节点 completeness 必须为 missing（官方资料暂缺），不得混同于一般缺失');
    }
  } else if (inEnum(r.codeStandard, CODE_STANDARDS) && [1, 2, 3, 4].includes(r.level as number)) {
    if (!isValidCode(code, r.codeStandard as CodeStandard, r.level as number)) {
      errors.push(`code "${code}" 不符合 ${r.codeStandard} 标准 L${r.level} 的长度/格式规则`);
    }
  }

  // 父级规则
  if (typeof r.parentCode !== 'string') errors.push('parentCode 必须为字符串');
  else if (r.level === 1 && r.parentCode !== NATIONAL_ROOT_CODE) {
    errors.push(`省级 parentCode 必须为全国根 ${NATIONAL_ROOT_CODE}`);
  } else if ((r.level as number) > 1 && r.parentCode === '' && r.completeness !== 'missing') {
    errors.push('非省级 parentCode 不得为空（父级资料暂缺的特殊情况除外）');
  }
  if (r.parentId !== null && !isNonEmptyString(r.parentId)) {
    errors.push('parentId 必须为非空字符串或 null');
  }
  if (r.level === 1 && r.parentId !== null) errors.push('省级 parentId 必须为 null');
  if ((r.level as number) > 1 && r.parentId === null && r.parentCode !== '') {
    errors.push('非省级 parentId 不得为 null（父级代码为空/资料暂缺无法关联时除外）');
  }

  return result(errors);
}

// ============ RegionVersion / RegionVersionData ============

export function validateRegionVersion(input: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(input)) return { valid: false, errors: ['版本必须是对象'] };
  const v = input;
  if (!isNonEmptyString(v.id)) errors.push('id 必须为非空字符串');
  if (!isNonEmptyString(v.version)) errors.push('version 必须为非空字符串');
  if (!isNonEmptyString(v.source)) errors.push('source 必须为非空字符串');
  if (!isNonEmptyString(v.sourceUrl)) errors.push('sourceUrl 必须为非空字符串');
  if (typeof v.publishedAt !== 'string' || !/^\d{4}-\d{2}(-\d{2})?$/.test(v.publishedAt)) {
    errors.push('publishedAt 必须为 YYYY-MM 或 YYYY-MM-DD');
  }
  if (!isIsoDate(v.dataAsOf)) errors.push('dataAsOf 必须为 YYYY-MM-DD');
  if (!isIsoDatetime(v.importedAt)) errors.push('importedAt 必须为可解析的 ISO 时间');
  if (!isSha256(v.checksum)) errors.push('checksum 必须为 sha256（64 位十六进制小写）');
  if (!isNonNegInt(v.totalNodes)) errors.push('totalNodes 必须为非负整数');
  if (!inEnum(v.status, VERSION_STATUSES)) errors.push('status 非法（须为 draft/published/archived）');
  if (typeof v.description !== 'string') errors.push('description 必须为字符串');
  return result(errors);
}

export function validateRegionVersionData(input: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(input)) return { valid: false, errors: ['快照元数据必须是对象'] };
  const d = input;
  if (!isNonEmptyString(d.versionId)) errors.push('versionId 必须为非空字符串');
  if (!isNonEmptyString(d.dataFile)) errors.push('dataFile 必须为非空字符串');
  if (d.rawDataFile !== null) {
    if (typeof d.rawDataFile === 'string') {
      if (!d.rawDataFile.trim()) errors.push('rawDataFile 字符串不得为空');
    } else if (Array.isArray(d.rawDataFile)) {
      if (!d.rawDataFile.every((x) => isNonEmptyString(x))) errors.push('rawDataFile 数组元素必须为非空字符串');
    } else {
      errors.push('rawDataFile 必须为 string / string[] / null');
    }
  }
  if (!isSha256(d.checksum)) errors.push('checksum 必须为 sha256（64 位十六进制小写）');
  if (!isNonNegInt(d.recordCount)) errors.push('recordCount 必须为非负整数');
  if (!isIsoDatetime(d.createdAt)) errors.push('createdAt 必须为可解析的 ISO 时间');
  return result(errors);
}

// ============ RegionChange ============

/** 引用基数：null→0，string→1，array→length，非法→-1 */
function refCount(ref: unknown): number {
  if (ref === null) return 0;
  if (typeof ref === 'string') return ref.trim() ? 1 : -1;
  if (Array.isArray(ref)) {
    return ref.every((x) => isNonEmptyString(x)) ? ref.length : -1;
  }
  return -1;
}

export function validateRegionChange(input: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(input)) return { valid: false, errors: ['变更记录必须是对象'] };
  const c = input;

  if (!isNonEmptyString(c.id)) errors.push('id 必须为非空字符串');
  if (!inEnum(c.changeType, CHANGE_TYPES)) errors.push('changeType 非法');
  if (!inEnum(c.relationConfidence, RELATION_CONFIDENCES)) errors.push('relationConfidence 非法');
  if (!inEnum(c.verificationStatus, VERIFICATION_STATUSES)) errors.push('verificationStatus 非法');
  if (!isNonEmptyString(c.oldVersion)) errors.push('oldVersion 必须为非空字符串');
  if (!isNonEmptyString(c.newVersion)) errors.push('newVersion 必须为非空字符串');

  if (!Array.isArray(c.evidence)) errors.push('evidence 必须为数组');
  else {
    c.evidence.forEach((e, i) => {
      if (!isObj(e)) errors.push(`evidence[${i}] 必须为对象`);
      else if (!inEnum(e.kind, EVIDENCE_KINDS)) errors.push(`evidence[${i}].kind 非法`);
    });
  }

  const oldN = refCount(c.oldRecordId);
  const newN = refCount(c.newRecordId);
  if (oldN === -1) errors.push('oldRecordId 必须为 string / string[] / null');
  if (newN === -1) errors.push('newRecordId 必须为 string / string[] / null');

  // 各类型基数约束（允许多对一 / 一对多，不假设一对一）
  if (inEnum(c.changeType, CHANGE_TYPES) && oldN >= 0 && newN >= 0) {
    const t = c.changeType;
    if (t === 'created' && !(oldN === 0 && newN >= 1)) errors.push('created 应为 0->1（oldRecordId=null）');
    if (t === 'revoked' && !(oldN >= 1 && newN === 0)) errors.push('revoked 应为 1->0（newRecordId=null）');
    if (t === 'merged' && !(oldN >= 2 && newN === 1)) errors.push('merged 应为多对一（old>=2, new=1）');
    if (t === 'split' && !(oldN === 1 && newN >= 2)) errors.push('split 应为一对多（old=1, new>=2）');
    if (['renamed', 'code_changed', 'parent_changed', 'level_changed'].includes(t) && !(oldN === 1 && newN === 1)) {
      errors.push(`${t} 应为一对一（old=1, new=1）`);
    }
    if (t === 'uncertain' && oldN + newN === 0) errors.push('uncertain 至少一侧应有记录引用');
  }

  // 字段与变更类型语义一致
  if (c.changeType === 'code_changed' && typeof c.oldCode === 'string' && typeof c.newCode === 'string' && c.oldCode === c.newCode) {
    errors.push('code_changed 的 oldCode 与 newCode 不得相同');
  }
  if (c.changeType === 'renamed' && typeof c.oldName === 'string' && typeof c.newName === 'string' && c.oldName === c.newName) {
    errors.push('renamed 的 oldName 与 newName 不得相同');
  }

  // 不确定关联必须待人工核验，不得直接标记已核验
  if (c.relationConfidence === 'uncertain' && c.verificationStatus === 'verified') {
    errors.push('relationConfidence=uncertain 时 verificationStatus 不得为 verified（须人工核验）');
  }

  return result(errors);
}

// ============ RegionAudit（兼容现有 audit-data.mjs 产物） ============

const SEVERITY_RANK: Record<AuditSeverity, number> = { error: 3, warn: 2, info: 1, pass: 0 };

/** 总体严重度 = 各检查项最高严重度 */
export function overallAuditSeverity(checks: AuditCheck[]): AuditSeverity {
  let max: AuditSeverity = 'pass';
  for (const c of checks) {
    if (SEVERITY_RANK[c.severity] > SEVERITY_RANK[max]) max = c.severity;
  }
  return max;
}

/** 扁平化全部检查条目 */
export function flattenAuditItems(checks: AuditCheck[]): AuditItem[] {
  return checks.flatMap((c) => c.items);
}

function validateStats(v: unknown, label: string, errors: string[]): void {
  if (!isObj(v)) {
    errors.push(`${label} 必须为对象`);
    return;
  }
  for (const k of ['province', 'city', 'county', 'town']) {
    if (!isNonNegInt(v[k])) errors.push(`${label}.${k} 必须为非负整数`);
  }
}

/**
 * 校验审计结果。现有 reports/data-audit.json 可直接通过（扩展字段可选）；
 * 附加 auditId/versionId/severity/items 的增强报告同样通过。
 */
export function validateRegionAudit(input: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(input)) return { valid: false, errors: ['审计结果必须是对象'] };
  const a = input;

  if (!isIsoDatetime(a.generatedAt)) errors.push('generatedAt 必须为可解析的 ISO 时间');
  if (!isNonEmptyString(a.dataFile)) errors.push('dataFile 必须为非空字符串');
  if (!isObj(a.meta)) errors.push('meta 必须为对象');
  validateStats(a.declaredStats, 'declaredStats', errors);
  validateStats(a.recomputedStats, 'recomputedStats', errors);
  if (typeof a.statsMatch !== 'boolean') errors.push('statsMatch 必须为布尔值');
  if (!isNonNegInt(a.totalNodes)) errors.push('totalNodes 必须为非负整数');

  if (!isObj(a.summary)) errors.push('summary 必须为对象');
  else {
    for (const k of ['totalChecks', 'errorChecks', 'warnChecks', 'totalProblems']) {
      if (!isNonNegInt(a.summary[k])) errors.push(`summary.${k} 必须为非负整数`);
    }
    if (!isNonEmptyString(a.summary.verdict)) errors.push('summary.verdict 必须为非空字符串');
  }

  if (!Array.isArray(a.checks)) errors.push('checks 必须为数组');
  else {
    a.checks.forEach((c, i) => {
      if (!isObj(c)) {
        errors.push(`checks[${i}] 必须为对象`);
        return;
      }
      if (typeof c.id !== 'number') errors.push(`checks[${i}].id 必须为数字`);
      if (!isNonEmptyString(c.title)) errors.push(`checks[${i}].title 必须为非空字符串`);
      if (!inEnum(c.severity, AUDIT_SEVERITIES)) errors.push(`checks[${i}].severity 非法（须为 error/warn/info/pass）`);
      if (!Array.isArray(c.items)) errors.push(`checks[${i}].items 必须为数组`);
      else {
        if (!isNonNegInt(c.count)) errors.push(`checks[${i}].count 必须为非负整数`);
        else if (c.count !== c.items.length) errors.push(`checks[${i}].count 与 items.length 不一致`);
        c.items.forEach((it, j) => {
          if (!isObj(it)) errors.push(`checks[${i}].items[${j}] 必须为对象`);
        });
      }
      if (typeof c.note !== 'string') errors.push(`checks[${i}].note 必须为字符串`);
    });
  }

  if (!isObj(a.appendix)) errors.push('appendix 必须为对象');
  else {
    if (!Array.isArray(a.appendix.noTownshipCounties)) errors.push('appendix.noTownshipCounties 必须为数组');
    if (!Array.isArray(a.appendix.missingNodes)) errors.push('appendix.missingNodes 必须为数组');
    if (!isNonNegInt(a.appendix.townNoTypeCount)) errors.push('appendix.townNoTypeCount 必须为非负整数');
    if (!Array.isArray(a.appendix.metaMissingFields)) errors.push('appendix.metaMissingFields 必须为数组');
  }

  // 可选扩展字段
  if (a.auditId !== undefined && !isNonEmptyString(a.auditId)) errors.push('auditId 必须为非空字符串');
  if (a.versionId !== undefined && !isNonEmptyString(a.versionId)) errors.push('versionId 必须为非空字符串');
  if (a.severity !== undefined && !inEnum(a.severity, AUDIT_SEVERITIES)) errors.push('severity 非法');
  if (a.items !== undefined && !Array.isArray(a.items)) errors.push('items 必须为数组');

  return result(errors);
}