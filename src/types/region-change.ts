/**
 * RegionChange —— 行政区划历史变更模型（第二阶段 · 任务 1）
 * ------------------------------------------------------------
 *  - 仅类型定义；差异比较引擎在第四阶段实现，本次不开发。
 *  - 关联基数不假设一对一：
 *      created        0 -> 1（新增）
 *      revoked        1 -> 0（撤销）
 *      merged         N -> 1（多对一，N>=2）
 *      split          1 -> N（一对多，N>=2）
 *      renamed / code_changed / parent_changed / level_changed  1 -> 1
 *      uncertain      任意基数，关联待人工核验
 *    因此 oldRecordId / newRecordId 允许 string | string[] | null。
 *  - 代码变更不能简单视为"新增+撤销"：code_changed 必须结合官方变更
 *    依据（evidence）关联识别；无法确认的关联 relationConfidence 置为
 *    uncertain，verificationStatus 置为 pending（待人工核验）。
 *  - 变更审核状态（verificationStatus）与记录状态（RegionRecord.status）
 *    是两个维度，互不混用。
 */

/** 历史变更类型 */
export const CHANGE_TYPES = [
  'created',
  'revoked',
  'renamed',
  'code_changed',
  'parent_changed',
  'level_changed',
  'merged',
  'split',
  'uncertain',
] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];

export const CHANGE_TYPE_LABELS: Record<ChangeType, string> = {
  created: '新增',
  revoked: '撤销',
  renamed: '名称变更',
  code_changed: '代码变更',
  parent_changed: '上级行政区划调整',
  level_changed: '级别变化',
  merged: '合并（多对一）',
  split: '拆分（一对多）',
  uncertain: '关联不确定（待人工核验）',
};

/** 关联置信度 */
export const RELATION_CONFIDENCES = ['confirmed', 'probable', 'uncertain'] as const;
export type RelationConfidence = (typeof RELATION_CONFIDENCES)[number];

export const RELATION_CONFIDENCE_LABELS: Record<RelationConfidence, string> = {
  confirmed: '已确认（有官方变更依据）',
  probable: '较可能（规则推断，建议复核）',
  uncertain: '不确定（必须人工核验）',
};

/** 变更审核状态 */
export const VERIFICATION_STATUSES = ['pending', 'verified', 'rejected'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const VERIFICATION_STATUS_LABELS: Record<VerificationStatus, string> = {
  pending: '待人工核验',
  verified: '已核验通过',
  rejected: '核验驳回（关联不成立）',
};

/** 变更依据来源类型 */
export const EVIDENCE_KINDS = [
  'official_announcement',
  'official_website',
  'gb_standard',
  'rule_inference',
  'manual',
] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

/** 单条变更依据 */
export interface ChangeEvidence {
  /** 依据类型 */
  kind: EvidenceKind;
  /** 文件/公告标题 */
  title?: string;
  /** 来源链接 */
  url?: string;
  /** 官方文号（如 民函〔2025〕xx 号） */
  documentNumber?: string;
  /** 依据日期（YYYY-MM-DD） */
  date?: string;
  /** 说明 */
  note?: string;
}

/** 记录引用：单个 id、多个 id（合并/拆分）或 null（新增/撤销的另一侧） */
export type RecordRef = string | string[];

/** 历史变更记录 */
export interface RegionChange {
  /** 变更记录 id */
  id: string;
  /** 变更前记录 id（created 为 null；merged 为数组） */
  oldRecordId: RecordRef | null;
  /** 变更后记录 id（revoked 为 null；split 为数组） */
  newRecordId: RecordRef | null;
  /** 变更前代码（与 oldRecordId 基数一致） */
  oldCode: RecordRef | null;
  /** 变更后代码（与 newRecordId 基数一致） */
  newCode: RecordRef | null;
  /** 变更前名称 */
  oldName: RecordRef | null;
  /** 变更后名称 */
  newName: RecordRef | null;
  /** 变更类型 */
  changeType: ChangeType;
  /** 新旧记录关联置信度 */
  relationConfidence: RelationConfidence;
  /** 审核状态 */
  verificationStatus: VerificationStatus;
  /** 变更依据（官方公告/文件/规则推断说明） */
  evidence: ChangeEvidence[];
  /** 变更前版本（RegionVersion.version） */
  oldVersion: string;
  /** 变更后版本 */
  newVersion: string;
}