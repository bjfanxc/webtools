/**
 * 历史数据治理纯函数（官方声明变更 + 身份映射人工核验）
 * ------------------------------------------------------------
 * 供浏览器只读展示（version-diff.ts）与 Node CLI（scripts/register-change.ts、
 * scripts/review-identity.ts）共同复用，保证校验规则唯一、零重复实现。
 *
 * 红线：
 *  - 官方声明变更必须附带依据（evidence 非空），严格校验基数约束；
 *  - pending 绝不自动升级 verified；uncertain 关联禁止标为 verified；
 *  - 所有变更与核验操作均校验后返回新对象（不可变），拒绝冲突覆写。
 */
import {
  CHANGE_TYPES,
  EVIDENCE_KINDS,
  RELATION_CONFIDENCES,
  VERIFICATION_STATUSES,
  type ChangeEvidence,
  type ChangeType,
  type RelationConfidence,
  type VerificationStatus,
} from '../types/region-change.ts';
import type { DeclaredChange } from '../types/region-diff.ts';
import type {
  ExplicitIdentityMapping,
  IdentityRegistrySnapshot,
} from '../adapters/region/identity-types.ts';
import { fnv1a64, RegionIdentityRegistry } from '../adapters/region/identity.ts';

export const DECLARED_CHANGES_PATH = 'data/registry/declared-changes.json';
export const DECLARED_CHANGES_SCHEMA_VERSION = 1 as const;

export interface DeclaredChangeEntry extends DeclaredChange {
  /** 确定性 id（dcl_ + FNV-1a64） */
  id: string;
  /** 旧版本目录 id（如 2024） */
  oldVersionId: string;
  /** 新版本目录 id（如 2025） */
  newVersionId: string;
  /** 登记时间（ISO 8601） */
  registeredAt: string;
  /** 登记人或来源说明 */
  registeredBy?: string;
}

export interface DeclaredChangesRegistry {
  schemaVersion: 1;
  updatedAt: string;
  entries: DeclaredChangeEntry[];
}

export interface DeclaredChangeInput extends DeclaredChange {
  oldVersionId: string;
  newVersionId: string;
  registeredBy?: string;
}

export interface IdentityReviewInput {
  oldCode: string;
  newCode: string;
  effectiveVersion: string;
  verificationStatus: 'verified' | 'rejected';
  reviewer: string;
  officialEvidence: string;
  relationConfidence?: RelationConfidence;
  note?: string;
}

export interface IdentityReviewResult {
  snapshot: IdentityRegistrySnapshot;
  previous: ExplicitIdentityMapping;
  updated: ExplicitIdentityMapping;
  auditRecord: {
    reviewedAt: string;
    reviewer: string;
    oldCode: string;
    newCode: string;
    effectiveVersion: string;
    fromStatus: VerificationStatus;
    toStatus: 'verified' | 'rejected';
    fromConfidence: RelationConfidence;
    toConfidence: RelationConfidence;
    officialEvidence: string;
    note?: string;
  };
}

function isNonEmpty(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function hasUniqueStrings(arr: readonly string[]): boolean {
  return new Set(arr).size === arr.length;
}

function checkCardinality(type: ChangeType, oldLen: number, newLen: number): string | null {
  switch (type) {
    case 'created':
      return oldLen === 0 && newLen === 1 ? null : 'created 基数须为 0→1';
    case 'revoked':
      return oldLen === 1 && newLen === 0 ? null : 'revoked 基数须为 1→0';
    case 'merged':
      return oldLen >= 2 && newLen === 1 ? null : 'merged 基数须为 N→1（N>=2）';
    case 'split':
      return oldLen === 1 && newLen >= 2 ? null : 'split 基数须为 1→N（N>=2）';
    case 'uncertain':
      return oldLen + newLen >= 1 ? null : 'uncertain 至少一侧非空';
    default:
      return oldLen === 1 && newLen === 1 ? null : `${type} 基数须为 1→1`;
  }
}

export function deterministicDeclaredId(input: {
  oldVersionId: string;
  newVersionId: string;
  changeType: ChangeType;
  oldCodes: readonly string[];
  newCodes: readonly string[];
}): string {
  const o = [...input.oldCodes].sort().join(',');
  const n = [...input.newCodes].sort().join(',');
  return `dcl_${fnv1a64(`${input.oldVersionId}->${input.newVersionId}|${input.changeType}|${o}|${n}`)}`;
}

function validateEvidence(ev: unknown, index: number): string[] {
  const errs: string[] = [];
  if (!ev || typeof ev !== 'object') {
    errs.push(`evidence[${index}] 必须为对象`);
    return errs;
  }
  const e = ev as Partial<ChangeEvidence>;
  if (!(EVIDENCE_KINDS as readonly string[]).includes(String(e.kind))) {
    errs.push(`evidence[${index}].kind 非法：${String(e.kind)}`);
  }
  if (!isNonEmpty(e.title) && !isNonEmpty(e.documentNumber) && !isNonEmpty(e.url) && !isNonEmpty(e.note)) {
    errs.push(`evidence[${index}] 至少需提供 title / documentNumber / url / note 之一`);
  }
  if (e.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(e.date)) {
    errs.push(`evidence[${index}].date 须为 YYYY-MM-DD 格式`);
  }
  return errs;
}

/** 校验单条官方声明变更 */
export function validateDeclaredChange(input: unknown): string[] {
  const errs: string[] = [];
  if (!input || typeof input !== 'object') return ['声明记录必须为对象'];
  const d = input as Partial<DeclaredChangeInput>;

  if (!isNonEmpty(d.oldVersionId) || !isNonEmpty(d.newVersionId)) {
    errs.push('oldVersionId / newVersionId 必须为非空字符串');
  } else if (d.oldVersionId === d.newVersionId) {
    errs.push('oldVersionId 与 newVersionId 不得相同');
  }

  if (!(CHANGE_TYPES as readonly string[]).includes(String(d.changeType))) {
    errs.push(`changeType 非法：${String(d.changeType)}`);
  }

  if (!Array.isArray(d.oldCodes) || !d.oldCodes.every(isNonEmpty)) {
    errs.push('oldCodes 必须为非空代码字符串数组');
  } else if (!hasUniqueStrings(d.oldCodes)) {
    errs.push('oldCodes 存在重复代码');
  }

  if (!Array.isArray(d.newCodes) || !d.newCodes.every(isNonEmpty)) {
    errs.push('newCodes 必须为非空代码字符串数组');
  } else if (!hasUniqueStrings(d.newCodes)) {
    errs.push('newCodes 存在重复代码');
  }

  if (
    Array.isArray(d.oldCodes) &&
    Array.isArray(d.newCodes) &&
    (CHANGE_TYPES as readonly string[]).includes(String(d.changeType))
  ) {
    const cardErr = checkCardinality(d.changeType as ChangeType, d.oldCodes.length, d.newCodes.length);
    if (cardErr) errs.push(cardErr);
  }

  if (!Array.isArray(d.evidence) || d.evidence.length === 0) {
    errs.push('evidence 必须至少包含一条官方依据（禁止无依据关联）');
  } else {
    d.evidence.forEach((ev, idx) => errs.push(...validateEvidence(ev, idx)));
  }

  const confidence: RelationConfidence = d.relationConfidence ?? 'confirmed';
  const verification: VerificationStatus = d.verificationStatus ?? 'pending';
  if (!(RELATION_CONFIDENCES as readonly string[]).includes(confidence)) {
    errs.push(`relationConfidence 非法：${String(confidence)}`);
  }
  if (!(VERIFICATION_STATUSES as readonly string[]).includes(verification)) {
    errs.push(`verificationStatus 非法：${String(verification)}`);
  }
  if (confidence === 'uncertain' && verification === 'verified') {
    errs.push('relationConfidence=uncertain 时禁止直接标记 verificationStatus=verified');
  }

  return errs;
}

/** 校验完整声明变更注册表 */
export function validateDeclaredChangesRegistry(raw: unknown): string[] {
  const errs: string[] = [];
  if (!raw || typeof raw !== 'object') return ['声明注册表必须为对象'];
  const r = raw as Partial<DeclaredChangesRegistry>;
  if (r.schemaVersion !== DECLARED_CHANGES_SCHEMA_VERSION) {
    errs.push(`不支持的 schemaVersion：${String(r.schemaVersion)}`);
  }
  if (!isNonEmpty(r.updatedAt)) {
    errs.push('updatedAt 必须为非空字符串');
  }
  if (!Array.isArray(r.entries)) {
    errs.push('entries 必须为数组');
    return errs;
  }
  const ids = new Set<string>();
  r.entries.forEach((entry, idx) => {
    const entryErrs = validateDeclaredChange(entry);
    for (const e of entryErrs) errs.push(`entries[${idx}]: ${e}`);
    if (!isNonEmpty(entry?.id)) {
      errs.push(`entries[${idx}]: 缺少 id`);
    } else if (ids.has(entry.id)) {
      errs.push(`entries[${idx}]: id 重复 ${entry.id}`);
    } else {
      ids.add(entry.id);
    }
    if (!isNonEmpty(entry?.registeredAt)) {
      errs.push(`entries[${idx}]: 缺少 registeredAt`);
    }
  });
  return errs;
}

/** 追加官方声明变更（不可变返回新注册表，拒绝重复或非法项） */
export function appendDeclaredChange(
  registry: DeclaredChangesRegistry,
  input: DeclaredChangeInput,
  now: string = new Date().toISOString()
): { registry: DeclaredChangesRegistry; entry: DeclaredChangeEntry } {
  const errs = validateDeclaredChange(input);
  if (errs.length) throw new Error(`声明校验失败：${errs.join('；')}`);
  const regErrs = validateDeclaredChangesRegistry(registry);
  if (regErrs.length) throw new Error(`既有声明注册表非法：${regErrs.join('；')}`);

  const oldCodes = [...input.oldCodes].sort();
  const newCodes = [...input.newCodes].sort();
  const id = deterministicDeclaredId({
    oldVersionId: input.oldVersionId,
    newVersionId: input.newVersionId,
    changeType: input.changeType,
    oldCodes,
    newCodes,
  });
  if (registry.entries.some((e) => e.id === id)) {
    throw new Error(`声明已存在（${id}），拒绝重复登记或静默覆写`);
  }

  const entry: DeclaredChangeEntry = {
    id,
    oldVersionId: input.oldVersionId,
    newVersionId: input.newVersionId,
    changeType: input.changeType,
    oldCodes,
    newCodes,
    evidence: input.evidence.map((e) => ({ ...e })),
    relationConfidence: input.relationConfidence ?? 'confirmed',
    verificationStatus: input.verificationStatus ?? 'pending',
    ...(input.note ? { note: input.note } : {}),
    registeredAt: now,
    ...(input.registeredBy ? { registeredBy: input.registeredBy } : {}),
  };

  return {
    entry,
    registry: {
      schemaVersion: DECLARED_CHANGES_SCHEMA_VERSION,
      updatedAt: now,
      entries: [...registry.entries, entry],
    },
  };
}

/** 筛选指定版本对（oldVersionId -> newVersionId）的声明变更 */
export function filterDeclaredChangesForPair(
  registry: DeclaredChangesRegistry,
  oldVersionId: string,
  newVersionId: string
): DeclaredChangeEntry[] {
  return registry.entries.filter(
    (e) => e.oldVersionId === oldVersionId && e.newVersionId === newVersionId
  );
}

/**
 * 人工核验回写身份映射审核状态（不可变返回新快照 + 审计记录）。
 * 强制要求 reviewer 与 officialEvidence，且禁止 uncertain + verified。
 */
export function applyIdentityReview(
  snapshot: IdentityRegistrySnapshot,
  input: IdentityReviewInput,
  now: string = new Date().toISOString()
): IdentityReviewResult {
  // 先用真实注册表校验输入快照完整性与键冲突
  const normalized = RegionIdentityRegistry.fromSnapshot(snapshot).toSnapshot();

  if (input.verificationStatus !== 'verified' && input.verificationStatus !== 'rejected') {
    throw new Error(`核验状态仅允许 verified / rejected，收到：${String(input.verificationStatus)}`);
  }
  if (!isNonEmpty(input.reviewer)) {
    throw new Error('reviewer 必须为非空字符串');
  }
  if (!isNonEmpty(input.officialEvidence)) {
    throw new Error('officialEvidence 必须为非空字符串（人工核验须附依据）');
  }

  const idx = normalized.mappings.findIndex(
    (m) =>
      m.oldCode === input.oldCode &&
      m.newCode === input.newCode &&
      m.effectiveVersion === input.effectiveVersion
  );
  if (idx < 0) {
    throw new Error(
      `未找到身份映射：${input.oldCode} → ${input.newCode}（effectiveVersion=${input.effectiveVersion}）`
    );
  }

  const prev = normalized.mappings[idx];
  const nextConfidence: RelationConfidence = input.relationConfidence ?? prev.relationConfidence;
  if (!(RELATION_CONFIDENCES as readonly string[]).includes(nextConfidence)) {
    throw new Error(`relationConfidence 非法：${String(nextConfidence)}`);
  }
  if (nextConfidence === 'uncertain' && input.verificationStatus === 'verified') {
    throw new Error('relationConfidence=uncertain 时禁止将审核状态改为 verified');
  }

  const updated: ExplicitIdentityMapping = {
    ...prev,
    relationConfidence: nextConfidence,
    verificationStatus: input.verificationStatus,
    officialEvidence: input.officialEvidence,
  };

  const nextMappings = normalized.mappings.map((m, i) => (i === idx ? updated : { ...m }));
  const nextSnapshot: IdentityRegistrySnapshot = {
    ...normalized,
    mappings: nextMappings,
  };
  // 再校验一次输出快照
  RegionIdentityRegistry.fromSnapshot(nextSnapshot);

  return {
    snapshot: nextSnapshot,
    previous: { ...prev },
    updated,
    auditRecord: {
      reviewedAt: now,
      reviewer: input.reviewer.trim(),
      oldCode: prev.oldCode,
      newCode: prev.newCode,
      effectiveVersion: prev.effectiveVersion,
      fromStatus: prev.verificationStatus,
      toStatus: input.verificationStatus,
      fromConfidence: prev.relationConfidence,
      toConfidence: nextConfidence,
      officialEvidence: input.officialEvidence.trim(),
      ...(input.note ? { note: input.note.trim() } : {}),
    },
  };
}
