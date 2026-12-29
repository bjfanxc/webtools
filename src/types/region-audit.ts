/**
 * RegionAudit —— 数据质量审计结果模型（第二阶段 · 任务 1）
 * ------------------------------------------------------------
 * 与现有 scripts/audit-data.mjs 的输出结构（reports/data-audit.json）
 * 完全兼容：现有产物可直接视为 RegionAudit（新增字段均为可选）。
 *  - 兼容字段：generatedAt / dataFile / meta / declaredStats /
 *    recomputedStats / statsMatch / totalNodes / summary / checks / appendix
 *  - 扩展字段（可选）：auditId / versionId / severity（总体严重度）/
 *    items（全部问题条目扁平化）。可由 utils/model-validation.ts 的
 *    overallAuditSeverity() / flattenAuditItems() 从现有报告派生。
 *  - checks[].items 为异构条目（不同检查项字段不同），因此 AuditItem
 *    采用"常见可选字段 + 索引签名"的开放结构。
 */
import type { RegionMeta, RegionStats } from './region.ts';

/** 检查项严重度（与 audit-data.mjs 的取值一致） */
export const AUDIT_SEVERITIES = ['error', 'warn', 'info', 'pass'] as const;
export type AuditSeverity = (typeof AUDIT_SEVERITIES)[number];

export const AUDIT_SEVERITY_LABELS: Record<AuditSeverity, string> = {
  error: '错误',
  warn: '警告',
  info: '说明',
  pass: '通过',
};

/** 单条审计问题/提示条目（异构开放结构） */
export interface AuditItem {
  code?: string;
  name?: string;
  level?: number;
  status?: string;
  parentCode?: string;
  path?: string;
  children?: number;
  legitimate?: boolean;
  reason?: string;
  record?: string;
  occurrences?: number;
  records?: string[];
  key?: string;
  expect?: string;
  actual?: string;
  [key: string]: unknown;
}

/** 单项检查（与 audit-data.mjs addCheck 输出一致） */
export interface AuditCheck {
  id: number;
  title: string;
  severity: AuditSeverity;
  count: number;
  items: AuditItem[];
  note: string;
}

/** 审计汇总（与现有 summary 一致） */
export interface AuditSummary {
  totalChecks: number;
  errorChecks: number;
  warnChecks: number;
  totalProblems: number;
  verdict: string;
}

/** 无乡级下级的县级单位条目 */
export interface NoTownshipCountyItem {
  code: string;
  name: string;
  type: string;
  path: string;
}

/** 资料暂缺节点条目 */
export interface MissingNodeItem {
  code: string;
  name: string;
  level: number;
  path: string;
}

/** 完整性附录（与现有 appendix 一致） */
export interface AuditAppendix {
  noTownshipCounties: NoTownshipCountyItem[];
  missingNodes: MissingNodeItem[];
  townNoTypeCount: number;
  metaMissingFields: string[];
}

/** 审计结果（兼容现有产物 + 可选扩展字段） */
export interface RegionAudit {
  /** 审计批次 id（扩展，可选） */
  auditId?: string;
  /** 关联数据版本 id（扩展，可选） */
  versionId?: string;
  /** 审计生成时间（ISO 8601） */
  generatedAt: string;
  /** 被审计数据文件 */
  dataFile: string;
  /** 数据集元信息（原样保留） */
  meta: RegionMeta;
  /** 数据文件声明的统计 */
  declaredStats: RegionStats;
  /** 审计重算的统计 */
  recomputedStats: RegionStats;
  /** 声明与重算是否一致 */
  statsMatch: boolean;
  /** 节点总数 */
  totalNodes: number;
  /** 汇总 */
  summary: AuditSummary;
  /** 总体严重度（扩展，可选；= 各检查项最高严重度） */
  severity?: AuditSeverity;
  /** 全部问题条目扁平化（扩展，可选） */
  items?: AuditItem[];
  /** 逐项检查 */
  checks: AuditCheck[];
  /** 完整性附录 */
  appendix: AuditAppendix;
}