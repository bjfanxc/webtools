/**
 * 年度快照类型（第三阶段 · 任务 1）
 * ------------------------------------------------------------
 * 复用第二阶段模型，不重复造轮子：
 *  - SnapshotManifest 扩展 RegionVersion（./region-version.ts），因此
 *    manifest 本身可直接通过 validateRegionVersion 校验；
 *  - VersionRegistryEntry 同样扩展 RegionVersion，附加 versionId /
 *    manifestPath / manifestChecksum；
 *  - 身份映射文件直接使用第二阶段的 IdentityRegistrySnapshot
 *    （src/adapters/region/identity-types.ts），不另造结构。
 *
 * 目录约定（rootDir = 项目根）：
 *   public/data/versions/<versionId>/manifest.json      版本清单（公开）
 *   public/data/versions/<versionId>/region-records.json RegionRecord[]（公开）
 *   public/data/versions/<versionId>/region-tree.json    RegionNode[]（公开）
 *   public/data/registry/versions.json                   版本注册表（公开）
 *   public/data/registry/identity-map.json               身份注册表快照（公开）
 *   data-archive/<versionId>/                            官方原始归档（不公开，
 *                                                        位于 public 之外，Vite 不会 serve）
 *
 * 三个时间语义严格区分：
 *  - publishedAt：官方发布日期（YYYY-MM 或 YYYY-MM-DD，来自官方 meta）
 *  - dataAsOf：  数据截止日期（YYYY-MM-DD，如 2025-12-31）
 *  - importedAt：本地实际导入/构建时间（ISO 8601）
 */
import type { RegionStats } from './region.ts';
import type { RegionVersion, VersionStatus } from './region-version.ts';

/** 快照结构版本（manifest / registry 的 schemaVersion） */
export const SNAPSHOT_SCHEMA_VERSION = 1 as const;

/** 适配器体系版本（第二阶段任务 2 交付的适配器管线） */
export const ADAPTER_VERSION = '2.0.0';

/** 快照数据校验状态 */
export const SNAPSHOT_VALIDATION_STATUSES = ['passed', 'failed'] as const;
export type SnapshotValidationStatus = (typeof SNAPSHOT_VALIDATION_STATUSES)[number];

/** 快照内数据文件角色 */
export type SnapshotFileRole = 'records' | 'tree';

/** 快照数据文件条目（path 相对版本目录） */
export interface SnapshotFileEntry {
  /** 文件名（相对版本目录），如 region-records.json */
  file: string;
  role: SnapshotFileRole;
  /** 文件内容 SHA-256（64 位十六进制小写） */
  sha256: string;
  /** 文件字节数 */
  bytes: number;
}

/** 原始归档文件条目（path 相对项目根；归档不公开） */
export interface ArchiveFileEntry {
  /** 归档文件路径（相对项目根），如 data-archive/2025/xzqh_level3_raw.json */
  path: string;
  /** 归档来源（原始文件路径，相对项目根） */
  originalPath: string;
  sha256: string;
  bytes: number;
}

/**
 * 版本清单。继承 RegionVersion 全部字段：
 * id / version / source / sourceUrl / publishedAt / dataAsOf / importedAt /
 * checksum / totalNodes / status / description。
 * 其中 checksum = 主数据文件 region-records.json 的 SHA-256；
 * totalNodes = recordCount（记录与投影节点一一对应）。
 */
export interface SnapshotManifest extends RegionVersion {
  /** 版本目录标识（年度，如 "2025"），即 versions/<versionId>/ */
  versionId: string;
  /** RegionRecord 条数 */
  recordCount: number;
  /** 四级数量统计（由记录实际重算，不允许写死） */
  levelStats: RegionStats;
  /** 生成所用适配器体系版本 */
  adapterVersion: string;
  /** 快照结构版本 */
  schemaVersion: typeof SNAPSHOT_SCHEMA_VERSION;
  /** 构建时完整性/模型/数量/父子校验结论 */
  validationStatus: SnapshotValidationStatus;
  /** 快照数据文件清单（含 SHA-256） */
  files: SnapshotFileEntry[];
  /** 官方原始归档清单（不公开，仅登记校验和与路径） */
  archiveFiles: ArchiveFileEntry[];
}

/** 注册表条目：RegionVersion + 定位信息 */
export interface VersionRegistryEntry extends RegionVersion {
  /** 版本目录标识（与 manifest.versionId 一致） */
  versionId: string;
  /** manifest 路径（相对 public/，便于前端直接 fetch），如 data/versions/2025/manifest.json */
  manifestPath: string;
  /** manifest.json 文件本身的 SHA-256（防清单篡改） */
  manifestChecksum: string;
}

/** 版本注册表（public/data/registry/versions.json） */
export interface VersionRegistry {
  schemaVersion: typeof SNAPSHOT_SCHEMA_VERSION;
  /** 注册表最近更新时间（ISO 8601） */
  updatedAt: string;
  /** 默认版本：只能指向 status=published 的条目；无已发布版本时为 null */
  defaultVersionId: string | null;
  versions: VersionRegistryEntry[];
}

/** 身份映射文件包装信息（文件本体即 IdentityRegistrySnapshot） */
export const IDENTITY_MAP_FILE = 'identity-map.json';
export const VERSIONS_REGISTRY_FILE = 'versions.json';

/** 版本状态迁移规则（仅注册表元数据，绝不触碰数据文件） */
export const VERSION_STATUS_TRANSITIONS: Record<VersionStatus, readonly VersionStatus[]> = {
  draft: ['published'],
  published: ['archived'],
  archived: ['published'],
};