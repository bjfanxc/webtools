/**
 * 地图边界独立版本管理纯校验逻辑
 * ------------------------------------------------------------
 * - 地图版本与行政区划年度版本分别管理，兼容关系必须显式声明；
 * - 已发布 / 已归档地图版本不可覆盖，失败不注册；
 * - SHA-256 格式与清单结构校验，历史版本只读保留。
 */
import {
  MAP_VERSION_VALIDATION_STATUSES,
  type MapVersionManifest,
  type MapVersionRegistry,
  type MapVersionValidationStatus,
} from '../types/map-boundary.ts';

const SHA256_RE = /^[0-9a-f]{64}$/;

export function isSha256(value: unknown): value is string {
  return typeof value === 'string' && SHA256_RE.test(value);
}

/** 校验地图版本清单 */
export function validateMapVersionManifest(input: unknown): string[] {
  const errors: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return ['manifest 必须为对象'];
  }
  const m = input as Partial<MapVersionManifest>;
  if (m.schemaVersion !== 1) errors.push('schemaVersion 必须为 1');
  if (typeof m.versionId !== 'string' || !/^[A-Za-z0-9._-]+$/.test(m.versionId)) errors.push('versionId 非法');
  if (typeof m.source !== 'string' || !m.source.trim()) errors.push('source 缺失');
  if (typeof m.sourceUrl !== 'string' || !m.sourceUrl.trim()) errors.push('sourceUrl 缺失');
  if (typeof m.importedAt !== 'string' || Number.isNaN(Date.parse(m.importedAt))) errors.push('importedAt 非法');
  if (typeof m.dataAsOf !== 'string') errors.push('dataAsOf 必须为字符串（未知时为空，不得默认等于行政区划截止日）');
  if (typeof m.coordinateSystem !== 'string' || !m.coordinateSystem.trim()) errors.push('coordinateSystem 缺失');
  if (typeof m.boundaryCount !== 'number' || !Number.isInteger(m.boundaryCount) || m.boundaryCount < 0) {
    errors.push('boundaryCount 必须为非负整数');
  }
  if (!isSha256(m.checksum)) errors.push('checksum 必须为 sha256（64 位十六进制小写）');
  if (!m.validationStatus || !MAP_VERSION_VALIDATION_STATUSES.includes(m.validationStatus)) {
    errors.push('validationStatus 非法');
  }
  if (!m.status || !['draft', 'published', 'archived'].includes(m.status)) errors.push('status 非法');
  if (!Array.isArray(m.compatibleRegionVersions) || !m.compatibleRegionVersions.every((v) => typeof v === 'string' && v.length > 0)) {
    errors.push('compatibleRegionVersions 必须为非空字符串数组（显式声明兼容的行政区划版本）');
  }
  if (typeof m.precision !== 'number' || !Number.isInteger(m.precision) || m.precision < 0) errors.push('precision 必须为非负整数');
  if (!Array.isArray(m.files) || m.files.length === 0) {
    errors.push('files 至少包含一个数据文件');
  } else {
    const seen = new Set<string>();
    for (const f of m.files) {
      if (!f || typeof f.file !== 'string' || !f.file.trim()) errors.push('files[].file 缺失');
      else if (seen.has(f.file)) errors.push(`重复文件条目：${f.file}`);
      else seen.add(f.file);
      if (!isSha256(f.sha256)) errors.push(`${f.file} sha256 非法`);
      if (typeof f.bytes !== 'number' || !Number.isInteger(f.bytes) || f.bytes < 0) errors.push(`${f.file} bytes 非法`);
    }
  }
  return errors;
}

/** 校验地图版本注册表 */
export function validateMapVersionRegistry(input: unknown): string[] {
  const errors: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['registry 必须为对象'];
  const r = input as Partial<MapVersionRegistry>;
  if (r.schemaVersion !== 1) errors.push('schemaVersion 必须为 1');
  if (typeof r.updatedAt !== 'string' || Number.isNaN(Date.parse(r.updatedAt))) errors.push('updatedAt 非法');
  if (!Array.isArray(r.versions)) {
    errors.push('versions 必须为数组');
    return errors;
  }
  const ids = new Set<string>();
  for (const e of r.versions) {
    if (!e || typeof e.versionId !== 'string' || !e.versionId) errors.push('条目 versionId 缺失');
    else if (ids.has(e.versionId)) errors.push(`重复版本 id：${e.versionId}`);
    else ids.add(e.versionId);
    if (!isSha256(e.manifestChecksum)) errors.push(`${e.versionId} manifestChecksum 非法`);
    if (typeof e.manifestPath !== 'string' || !/^(?:data\/geo\/)?versions\//.test(e.manifestPath)) {
      errors.push(`${e.versionId} manifestPath 必须指向 versions/ 下的 manifest`);
    }
    if (!isSha256(e.checksum)) errors.push(`${e.versionId} checksum 非法`);
    if (!e.validationStatus || !MAP_VERSION_VALIDATION_STATUSES.includes(e.validationStatus as MapVersionValidationStatus)) {
      errors.push(`${e.versionId} validationStatus 非法`);
    }
  }
  if (r.defaultVersionId !== null && r.defaultVersionId !== undefined) {
    if (typeof r.defaultVersionId !== 'string' || !ids.has(r.defaultVersionId)) {
      errors.push('defaultVersionId 指向不存在的版本');
    }
  }
  return errors;
}

/** 已发布 / 归档版本禁止覆盖；仅 draft 允许重建 */
export function canOverwriteMapVersion(
  registry: MapVersionRegistry | null,
  versionId: string,
  options: { allowArchivedRebuild?: boolean } = {}
): { allowed: boolean; reason: string } {
  const existing = registry?.versions.find((v) => v.versionId === versionId);
  if (!existing) return { allowed: true, reason: '新版本' };
  if (existing.status === 'draft') return { allowed: true, reason: '草稿版本允许重建' };
  if (existing.status === 'archived' && options.allowArchivedRebuild) {
    return { allowed: true, reason: '已显式允许归档版本重建（保留原归档副本）' };
  }
  return { allowed: false, reason: `已${existing.status === 'published' ? '发布' : '归档'}的地图版本不可直接覆盖：${versionId}` };
}

/** 显式兼容判定：不得默认认为地图发布日期等于行政区划数据截止日期 */
export function isMapVersionCompatible(manifest: MapVersionManifest, regionVersionId: string): boolean {
  return manifest.compatibleRegionVersions.includes(regionVersionId);
}

/** 按版本 id 从注册表查找条目 */
export function findMapVersionEntry(registry: MapVersionRegistry, versionId: string) {
  return registry.versions.find((v) => v.versionId === versionId) ?? null;
}
