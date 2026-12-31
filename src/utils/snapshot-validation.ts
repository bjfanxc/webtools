/**
 * 年度快照纯函数校验（第三阶段 · 任务 1）
 * ------------------------------------------------------------
 * 不依赖 Node / 浏览器 API，可独立测试与复现：
 *  - validateSnapshotManifest：manifest 结构校验（含 RegionVersion 共有字段）
 *  - validateVersionRegistry：注册表结构 + 默认版本必须指向 published
 *  - validateSnapshotRecords：记录数量 / 逐条模型校验 / id 与代码唯一 /
 *    父子关系一致性，并重算 levelStats
 *  - validateSnapshotTree：投影树与记录逐节点比对（数量/代码/名称/级别/
 *    父代码），防孤立、防环
 * 文件存在性与 SHA-256 复核在 scripts/lib/snapshot-builder.ts（Node 侧）。
 */
import type { RegionNode, RegionStats } from '../types/region.ts';
import type { RegionRecord } from '../types/region-record.ts';
import { NATIONAL_ROOT_CODE } from '../types/region-record.ts';
import type {
  SnapshotManifest,
  VersionRegistry,
  VersionRegistryEntry,
} from '../types/region-snapshot.ts';
import { SNAPSHOT_SCHEMA_VERSION } from '../types/region-snapshot.ts';
import { VERSION_STATUSES } from '../types/region-version.ts';
import {
  validateRegionRecord,
  validateRegionVersion,
  type ValidationResult,
} from './model-validation.ts';

const ok = (): ValidationResult => ({ valid: true, errors: [] });
const result = (errors: string[]): ValidationResult =>
  errors.length ? { valid: false, errors } : ok();

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}
function isSha256(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
}
function isNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}
function isIsoDatetime(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && !Number.isNaN(Date.parse(v));
}

export const EMPTY_STATS: RegionStats = { province: 0, city: 0, county: 0, town: 0 };

/** 由记录重算四级统计 */
export function computeLevelStats(records: readonly RegionRecord[]): RegionStats {
  const stats: RegionStats = { ...EMPTY_STATS };
  for (const r of records) {
    if (r.level === 1) stats.province++;
    else if (r.level === 2) stats.city++;
    else if (r.level === 3) stats.county++;
    else if (r.level === 4) stats.town++;
  }
  return stats;
}

// ============ Manifest ============

export function validateSnapshotManifest(input: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(input)) return { valid: false, errors: ['manifest 必须是对象'] };
  const m = input;

  // 共有字段直接复用第二阶段 RegionVersion 校验
  const base = validateRegionVersion(m);
  errors.push(...base.errors);

  if (!isNonEmptyString(m.versionId)) errors.push('versionId 必须为非空字符串');
  else if (!/^\d{4}$/.test(m.versionId)) errors.push('versionId 必须为 4 位年度（如 2025）');
  if (!isNonNegInt(m.recordCount)) errors.push('recordCount 必须为非负整数');
  if (m.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
    errors.push(`schemaVersion 必须为 ${SNAPSHOT_SCHEMA_VERSION}`);
  }
  if (!isNonEmptyString(m.adapterVersion)) errors.push('adapterVersion 必须为非空字符串');
  if (m.validationStatus !== 'passed' && m.validationStatus !== 'failed') {
    errors.push('validationStatus 必须为 passed/failed');
  }

  // levelStats
  if (!isObj(m.levelStats)) errors.push('levelStats 必须为对象');
  else {
    for (const k of ['province', 'city', 'county', 'town'] as const) {
      if (!isNonNegInt(m.levelStats[k])) errors.push(`levelStats.${k} 必须为非负整数`);
    }
  }

  // files
  if (!Array.isArray(m.files) || m.files.length === 0) {
    errors.push('files 必须为非空数组');
  } else {
    const roles = new Set<string>();
    for (const f of m.files) {
      if (!isObj(f)) {
        errors.push('files 条目必须为对象');
        continue;
      }
      if (!isNonEmptyString(f.file)) errors.push('files.file 必须为非空字符串');
      if (f.role !== 'records' && f.role !== 'tree') errors.push('files.role 必须为 records/tree');
      else roles.add(f.role);
      if (!isSha256(f.sha256)) errors.push(`files[${String(f.file)}].sha256 必须为 64 位十六进制小写`);
      if (!isNonNegInt(f.bytes)) errors.push(`files[${String(f.file)}].bytes 必须为非负整数`);
    }
    if (!roles.has('records')) errors.push('files 缺少 role=records 的数据文件');
    if (!roles.has('tree')) errors.push('files 缺少 role=tree 的投影文件');
  }

  // archiveFiles（允许为空数组：尚未归档；有条目则逐项校验）
  if (!Array.isArray(m.archiveFiles)) errors.push('archiveFiles 必须为数组');
  else {
    for (const a of m.archiveFiles) {
      if (!isObj(a)) {
        errors.push('archiveFiles 条目必须为对象');
        continue;
      }
      if (!isNonEmptyString(a.path)) errors.push('archiveFiles.path 必须为非空字符串');
      if (!isNonEmptyString(a.originalPath)) errors.push('archiveFiles.originalPath 必须为非空字符串');
      if (!isSha256(a.sha256)) errors.push('archiveFiles.sha256 必须为 64 位十六进制小写');
      if (!isNonNegInt(a.bytes)) errors.push('archiveFiles.bytes 必须为非负整数');
    }
  }

  // 一致性：totalNodes 与 recordCount 对应同一批实体
  if (isNonNegInt(m.totalNodes) && isNonNegInt(m.recordCount) && m.totalNodes !== m.recordCount) {
    errors.push('totalNodes 必须等于 recordCount（记录与投影节点一一对应）');
  }
  return result(errors);
}

// ============ 注册表 ============

export function validateVersionRegistry(input: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(input)) return { valid: false, errors: ['注册表必须是对象'] };
  const reg = input;
  if (reg.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
    errors.push(`schemaVersion 必须为 ${SNAPSHOT_SCHEMA_VERSION}`);
  }
  if (!isIsoDatetime(reg.updatedAt)) errors.push('updatedAt 必须为可解析的 ISO 时间');
  if (!Array.isArray(reg.versions)) {
    return result([...errors, 'versions 必须为数组']);
  }

  const ids = new Set<string>();
  const versionIds = new Set<string>();
  const versions = new Set<string>();
  let publishedCount = 0;
  for (const e of reg.versions) {
    const base = validateRegionVersion(e);
    errors.push(...base.errors.map((x) => `条目 ${isObj(e) ? String(e.id) : '?'}: ${x}`));
    if (!isObj(e)) continue;
    if (!isNonEmptyString(e.versionId)) errors.push('条目 versionId 必须为非空字符串');
    if (!isNonEmptyString(e.manifestPath)) errors.push('条目 manifestPath 必须为非空字符串');
    if (!isSha256(e.manifestChecksum)) errors.push('条目 manifestChecksum 必须为 sha256');
    if (isNonEmptyString(e.id)) {
      if (ids.has(e.id)) errors.push(`重复条目 id: ${e.id}`);
      ids.add(e.id);
    }
    if (isNonEmptyString(e.versionId)) {
      if (versionIds.has(e.versionId)) errors.push(`重复 versionId: ${e.versionId}`);
      versionIds.add(e.versionId);
    }
    if (isNonEmptyString(e.version)) {
      if (versions.has(e.version)) errors.push(`重复官方版本号: ${e.version}`);
      versions.add(e.version);
    }
    if (e.status === 'published') publishedCount++;
  }

  // 默认版本规则：null 或必须指向 published 条目
  if (reg.defaultVersionId !== null) {
    if (!isNonEmptyString(reg.defaultVersionId)) {
      errors.push('defaultVersionId 必须为 null 或非空字符串');
    } else {
      const target = (reg.versions as unknown[]).find(
        (e) => isObj(e) && e.versionId === reg.defaultVersionId
      ) as VersionRegistryEntry | undefined;
      if (!target) errors.push(`defaultVersionId ${reg.defaultVersionId} 不在注册表中`);
      else if (target.status !== 'published') {
        errors.push('defaultVersionId 只能指向 published 版本');
      }
    }
  } else if (publishedCount > 0) {
    errors.push('存在 published 版本时 defaultVersionId 不得为 null');
  }
  return result(errors);
}

// ============ 记录集合 ============

export interface SnapshotRecordsValidation {
  validation: ValidationResult;
  total: number;
  levelStats: RegionStats;
}

/** 记录集合校验：逐条模型校验 + 唯一性 + 父子关系 + 统计重算 */
export function validateSnapshotRecords(input: unknown): SnapshotRecordsValidation {
  const errors: string[] = [];
  if (!Array.isArray(input)) {
    return { validation: { valid: false, errors: ['记录必须为数组'] }, total: 0, levelStats: { ...EMPTY_STATS } };
  }
  const records = input as RegionRecord[];
  const byId = new Map<string, RegionRecord>();
  const byCode = new Map<string, RegionRecord>();

  records.forEach((r, i) => {
    const v = validateRegionRecord(r);
    if (!v.valid) errors.push(`记录[${i}] ${String(r?.name)}: ${v.errors.join('；')}`);
    if (!isObj(r)) return;
    if (isNonEmptyString(r.id)) {
      if (byId.has(r.id)) errors.push(`重复 id: ${r.id}`);
      else byId.set(r.id, r);
    }
    if (isNonEmptyString(r.code)) {
      if (byCode.has(r.code)) errors.push(`重复代码: ${r.code}`);
      else byCode.set(r.code, r);
    }
  });

  // 父子关系：parentCode 必须能定位到唯一记录，parentId 与之一致
  for (const r of records) {
    if (!isObj(r)) continue;
    if (r.level === 1) {
      if (r.parentCode !== NATIONAL_ROOT_CODE) errors.push(`省级 ${r.name} parentCode 必须为 ${NATIONAL_ROOT_CODE}`);
      continue;
    }
    if (r.parentCode === '') continue; // 父级资料暂缺的特殊情况
    const parent = byCode.get(r.parentCode);
    if (!parent) {
      errors.push(`记录 ${r.name}(${r.code}) 的父代码 ${r.parentCode} 不存在（孤立节点）`);
      continue;
    }
    if (r.parentId !== parent.id) {
      errors.push(`记录 ${r.name}(${r.code}) parentId 与父代码对应记录不一致`);
    }
  }

  return {
    validation: result(errors),
    total: records.length,
    levelStats: computeLevelStats(records),
  };
}

// ============ 投影树 ============

/** 投影树与记录逐节点比对（数量/代码/名称/级别/父代码），防环防孤立 */
export function validateSnapshotTree(provinces: unknown, records: readonly RegionRecord[]): ValidationResult {
  const errors: string[] = [];
  if (!Array.isArray(provinces)) return { valid: false, errors: ['投影树必须为省级节点数组'] };
  const byCode = new Map<string, RegionRecord>();
  for (const r of records) {
    if (r.code !== '') byCode.set(r.code, r);
  }

  let count = 0;
  const seen = new Set<string>();
  const stats: RegionStats = { ...EMPTY_STATS };
  const roots = provinces as RegionNode[];
  for (const p of roots) {
    if (p.level !== 1) errors.push(`根节点 ${p.name} 不是省级`);
    if (p.parentCode !== NATIONAL_ROOT_CODE) errors.push(`根节点 ${p.name} parentCode 必须为 ${NATIONAL_ROOT_CODE}`);
  }

  const walk = (n: RegionNode, parent: RegionNode | null): void => {
    count++;
    const key = n.code !== '' ? `code:${n.code}` : `missing:${parent ? parent.code : ''}:${n.name}`;
    if (seen.has(key)) {
      errors.push(`投影树存在重复节点: ${n.name}(${n.code})`);
      return; // 防环：重复出现立即截断
    }
    seen.add(key);
    if (n.level === 1) stats.province++;
    else if (n.level === 2) stats.city++;
    else if (n.level === 3) stats.county++;
    else if (n.level === 4) stats.town++;

    const rec = n.code !== '' ? byCode.get(n.code) : undefined;
    if (n.code !== '' && !rec) {
      errors.push(`投影节点 ${n.name}(${n.code}) 在记录中不存在`);
    } else if (rec) {
      if (rec.name !== n.name) errors.push(`名称不一致: ${n.code} 树=${n.name} 记录=${rec.name}`);
      if (rec.level !== n.level) errors.push(`级别不一致: ${n.code} 树=L${n.level} 记录=L${rec.level}`);
      if (rec.parentCode !== n.parentCode) {
        errors.push(`父代码不一致: ${n.code} 树=${n.parentCode} 记录=${rec.parentCode}`);
      }
    }
    if (parent && n.parentCode !== parent.code) {
      errors.push(`树内父子关系不一致: ${n.name}(${n.code}) parentCode=${n.parentCode} 实际父=${parent.code}`);
    }
    for (const c of n.children) walk(c, n);
  };
  roots.forEach((p) => walk(p, null));

  if (count !== records.length) {
    errors.push(`投影节点数 ${count} 与记录数 ${records.length} 不一致`);
  }
  const expected = computeLevelStats(records);
  for (const k of ['province', 'city', 'county', 'town'] as const) {
    if (stats[k] !== expected[k]) errors.push(`levelStats.${k} 树=${stats[k]} 记录=${expected[k]}`);
  }
  return result(errors);
}

// ============ 投影树 vs Manifest（运行时加载校验，第三阶段 · 任务 2） ============

/**
 * 运行时（浏览器/Node 通用）投影树校验：不下载 21.6MB 记录文件，
 * 直接以 manifest 钉住的数量与四级统计为基准校验投影树：
 * 根节点级别/父代码、防重复防环、树内父子一致、节点总数、levelStats。
 * 记录级逐条校验与 records 文件 SHA-256 由构建期/独立校验（verify-snapshot）负责。
 */
export function validateTreeAgainstManifest(
  provinces: unknown,
  manifest: SnapshotManifest
): ValidationResult {
  const errors: string[] = [];
  if (!Array.isArray(provinces)) return { valid: false, errors: ['投影树必须为省级节点数组'] };
  const roots = provinces as RegionNode[];
  for (const p of roots) {
    if (!isObj(p)) {
      errors.push('投影树根节点必须为对象');
      continue;
    }
    if (p.level !== 1) errors.push(`根节点 ${String(p.name)} 不是省级`);
    if (p.parentCode !== NATIONAL_ROOT_CODE) {
      errors.push(`根节点 ${String(p.name)} parentCode 必须为 ${NATIONAL_ROOT_CODE}`);
    }
  }

  let count = 0;
  const seen = new Set<string>();
  const stats: RegionStats = { ...EMPTY_STATS };
  const walk = (n: RegionNode, parent: RegionNode | null): void => {
    if (!isObj(n) || !Array.isArray(n.children)) {
      errors.push(`投影节点结构非法: ${String(n?.name)}`);
      return;
    }
    count++;
    const key = n.code !== '' ? `code:${n.code}` : `missing:${parent ? parent.code : ''}:${n.name}`;
    if (seen.has(key)) {
      errors.push(`投影树存在重复节点: ${n.name}(${n.code})`);
      return; // 防环：重复出现立即截断
    }
    seen.add(key);
    if (n.level === 1) stats.province++;
    else if (n.level === 2) stats.city++;
    else if (n.level === 3) stats.county++;
    else if (n.level === 4) stats.town++;
    else errors.push(`投影节点 ${n.name}(${n.code}) 级别非法: ${String(n.level)}`);
    if (parent && n.parentCode !== parent.code) {
      errors.push(`树内父子关系不一致: ${n.name}(${n.code}) parentCode=${n.parentCode} 实际父=${parent.code}`);
    }
    for (const c of n.children) walk(c, n);
  };
  roots.forEach((p) => walk(p, null));

  if (count !== manifest.recordCount) {
    errors.push(`投影节点数 ${count} 与 manifest.recordCount ${manifest.recordCount} 不一致`);
  }
  if (count !== manifest.totalNodes) {
    errors.push(`投影节点数 ${count} 与 manifest.totalNodes ${manifest.totalNodes} 不一致`);
  }
  for (const k of ['province', 'city', 'county', 'town'] as const) {
    if (stats[k] !== manifest.levelStats[k]) {
      errors.push(`levelStats.${k} 树=${stats[k]} manifest=${manifest.levelStats[k]}`);
    }
  }
  return result(errors);
}

/** 供 Node 侧构建器使用的汇总入口 */
export function validateSnapshotData(
  records: unknown,
  provinces: unknown
): { records: SnapshotRecordsValidation; tree: ValidationResult } {
  const rec = validateSnapshotRecords(records);
  const tree = rec.validation.valid
    ? validateSnapshotTree(provinces, records as RegionRecord[])
    : { valid: false, errors: ['记录校验未通过，跳过树比对'] };
  return { records: rec, tree };
}

export type { SnapshotManifest, VersionRegistry };