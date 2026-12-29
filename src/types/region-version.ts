/**
 * RegionVersion / RegionVersionData —— 数据版本与版本快照元数据
 * （第二阶段 · 任务 1：仅类型定义，版本管理功能在后续任务实现）
 * ------------------------------------------------------------
 *  - RegionVersion：一个年度官方数据版本的注册信息（来源、发布、校验和）。
 *  - RegionVersionData：该版本快照的文件级元数据（数据文件、原始文件、
 *    记录数），保证"每个年度独立保存、不覆盖历史、原始数据可溯源"。
 *  - 与现有 RegionMeta（./region.ts）的关系：RegionMeta 是单数据集内嵌
 *    元信息，RegionVersion 是跨版本注册表条目；字段映射见 docs/field-mapping.md。
 */

/** 版本生命周期状态 */
export const VERSION_STATUSES = ['draft', 'published', 'archived'] as const;
export type VersionStatus = (typeof VERSION_STATUSES)[number];

export const VERSION_STATUS_LABELS: Record<VersionStatus, string> = {
  draft: '导入中 / 草稿（未对外生效）',
  published: '已发布（当前可展示）',
  archived: '已归档（历史版本，只读保留）',
};

/** 数据版本注册条目 */
export interface RegionVersion {
  /** 版本内部 id（稳定标识，如 ver_xzqh20251231） */
  id: string;
  /** 官方版本号（如 Xzqh20251231） */
  version: string;
  /** 数据来源机构 */
  source: string;
  /** 官方来源地址 */
  sourceUrl: string;
  /** 官方发布时间（YYYY-MM 或 YYYY-MM-DD） */
  publishedAt: string;
  /** 数据截止日期（YYYY-MM-DD） */
  dataAsOf: string;
  /** 本地导入时间（ISO 8601） */
  importedAt: string;
  /** 数据文件校验和（sha256，64 位十六进制小写） */
  checksum: string;
  /** 节点总数 */
  totalNodes: number;
  /** 版本状态 */
  status: VersionStatus;
  /** 版本说明 */
  description: string;
}

/** 版本快照元数据（文件级） */
export interface RegionVersionData {
  /** 所属版本 id（关联 RegionVersion.id） */
  versionId: string;
  /** 标准化数据文件相对路径（如 data/versions/Xzqh20251231/region-data.json） */
  dataFile: string;
  /** 原始数据文件（单个路径、多个路径或 null=尚未归档） */
  rawDataFile: string | string[] | null;
  /** 数据文件校验和（sha256，64 位十六进制小写） */
  checksum: string;
  /** 记录条数 */
  recordCount: number;
  /** 快照创建时间（ISO 8601） */
  createdAt: string;
}