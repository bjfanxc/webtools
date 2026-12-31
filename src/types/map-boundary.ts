/**
 * 地图边界数据模型（地图可视化阶段 · 任务 1）
 * ------------------------------------------------------------
 * 与行政区划核心模型严格解耦：
 *  - MapBoundaryRecord 描述「地理边界」实体，不修改 RegionRecord 核心字段；
 *  - MapBoundaryVersion 独立管理地图版本，不默认等于行政区划年度版本；
 *  - MapBoundaryRelation 记录边界与 RegionRecord 的关联依据、置信度与审核状态。
 * 复用 src/types/region-standard.ts 的 CodeStandard 与 RegionLevel，
 * 不重复定义代码体系，不把服务商 adcode 混作民政部代码。
 */
import type { CodeStandard } from './region-standard.ts';
import type { RegionLevel } from './region.ts';

/** 边界几何类型（GeoJSON RFC 7946 子集） */
export const BOUNDARY_GEOMETRY_TYPES = ['Polygon', 'MultiPolygon'] as const;
export type BoundaryGeometryType = (typeof BOUNDARY_GEOMETRY_TYPES)[number];

/** 边界记录状态 */
export const MAP_BOUNDARY_STATUSES = ['active', 'archived', 'invalid'] as const;
export type MapBoundaryStatus = (typeof MAP_BOUNDARY_STATUSES)[number];

/** 地图版本校验状态 */
export const MAP_VERSION_VALIDATION_STATUSES = ['passed', 'warning', 'failed'] as const;
export type MapVersionValidationStatus = (typeof MAP_VERSION_VALIDATION_STATUSES)[number];

/** 关联匹配类型（名称候选绝不可直接认定为准确关联） */
export const MAP_MATCH_TYPES = ['code_exact', 'code_converted', 'name_candidate', 'unmatched'] as const;
export type MapMatchType = (typeof MAP_MATCH_TYPES)[number];

/** 关联审核状态 */
export const MAP_REVIEW_STATUSES = ['verified', 'pending', 'rejected'] as const;
export type MapReviewStatus = (typeof MAP_REVIEW_STATUSES)[number];

/** 服务商代码标准（与民政部 / 统计局标准区分） */
export const BOUNDARY_SOURCE_STANDARDS = ['amap_adcode', 'tencent_adcode'] as const;
export type BoundarySourceStandard = (typeof BOUNDARY_SOURCE_STANDARDS)[number];

/** GeoJSON 几何结构（经度在前，纬度在后） */
export interface BoundaryGeometry {
  type: BoundaryGeometryType;
  coordinates: number[][][] | number[][][][];
}

/** 地图边界记录（逻辑模型；存储时 geometry 由 GeoJSON feature 承载） */
export interface MapBoundaryRecord {
  /** 内部稳定边界 id（不得等于 regionId 或服务商 adcode） */
  id: string;
  /** 关联到的 RegionRecord.id；未确认关联时为空字符串 */
  regionId: string;
  /** 民政部行政区划代码；资料暂缺为空字符串 */
  regionCode: string;
  /** 关联后采用的代码标准 */
  codeStandard: CodeStandard;
  /** 服务商原始边界代码（如高德 adcode），与 regionCode 严格分离 */
  sourceCode: string;
  /** 服务商代码标准 */
  sourceCodeStandard: BoundarySourceStandard;
  /** 对应行政区划级别 1 省 / 2 地 / 3 县 */
  level: RegionLevel;
  /** 服务商行政区名称（仅作证据，不用于直接认定关联） */
  name: string;
  /** 几何类型 */
  geometryType: BoundaryGeometryType;
  /** 几何对象 */
  geometry: BoundaryGeometry;
  /** 数据来源机构 */
  source: string;
  /** 来源数据版本 */
  sourceVersion: string;
  /** 来源数据截止日期（未知时为空字符串，不臆造） */
  dataAsOf: string;
  /** 几何规范化 SHA-256（64 位十六进制小写） */
  checksum: string;
  /** 坐标系（如 GCJ-02） */
  coordinateSystem: string;
  /** 坐标小数位数 */
  precision: number;
  /** 边界状态 */
  status: MapBoundaryStatus;
  /** 行政中心 [lng, lat]，可为空 */
  center: [number, number] | null;
}

/** 地图版本清单条目（独立版本，不覆盖历史） */
export interface MapBoundaryVersion {
  /** 地图版本 id（如 geo_amap_20251231_v1） */
  versionId: string;
  /** 数据来源 */
  source: string;
  /** 来源地址 */
  sourceUrl: string;
  /** 本地导入时间 ISO 8601 */
  importedAt: string;
  /** 地图数据截止日期（未知为空，不得默认等于行政区划 dataAsOf） */
  dataAsOf: string;
  /** 坐标系 */
  coordinateSystem: string;
  /** 边界总数 */
  boundaryCount: number;
  /** 主清单文件 SHA-256 */
  checksum: string;
  /** 校验结论 */
  validationStatus: MapVersionValidationStatus;
  /** 兼容的行政区划年度版本 id 列表（显式声明，非默认推断） */
  compatibleRegionVersions: string[];
  /** 坐标小数位数 */
  precision: number;
  /** 版本状态（与行政区划版本状态语义一致） */
  status: 'draft' | 'published' | 'archived';
  /** 描述 */
  description: string;
}

/** 地图版本内文件条目 */
export interface MapVersionFileEntry {
  file: string;
  role: 'provinces' | 'cities' | 'counties' | 'relations' | 'report';
  sha256: string;
  bytes: number;
  boundaryCount?: number;
}

/** 地图版本完整清单（public/data/geo/versions/<versionId>/manifest.json） */
export interface MapVersionManifest extends MapBoundaryVersion {
  schemaVersion: 1;
  files: MapVersionFileEntry[];
  /** 来源授权说明 */
  licenseNote: string;
  /** 抽稀信息 */
  simplification?: {
    algorithm: string;
    maxToleranceDeg: number;
    precisionDigits: number;
    originalPoints: number;
    retainedPoints: number;
  };
  /** 校验报告摘要 */
  errorCount: number;
  warningCount: number;
}

/** 地图版本注册表（public/data/geo/registry/versions.json） */
export interface MapVersionRegistry {
  schemaVersion: 1;
  updatedAt: string;
  defaultVersionId: string | null;
  versions: Array<
    MapBoundaryVersion & {
      manifestPath: string;
      manifestChecksum: string;
    }
  >;
}

/** 边界 ↔ 行政区划记录关联 */
export interface MapBoundaryRelation {
  regionId: string;
  regionCode: string;
  boundaryId: string;
  sourceCode: string;
  matchType: MapMatchType;
  /** 0..1，代码精确=1，显式转换≤0.9，名称候选≤0.5 */
  matchConfidence: number;
  reviewStatus: MapReviewStatus;
  /** 可追溯的关联依据（代码标准、规则、名称比对结论等） */
  evidence: string[];
}

/** 校验 / 关联问题条目（不得静默忽略） */
export interface MapValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  regionCode?: string;
  boundaryId?: string;
}

/** 结构化校验报告 */
export interface MapValidationReport {
  versionId: string;
  passed: boolean;
  errorCount: number;
  warningCount: number;
  issues: MapValidationIssue[];
  stats: {
    totalFeatures: number;
    validBoundaries: number;
    polygonCount: number;
    multiPolygonCount: number;
    duplicateBoundaries: number;
    matchedByCode: number;
    matchedByConversion: number;
    nameCandidates: number;
    unmatchedRecords: number;
    unmatchedBoundaries: number;
    conflictOneToMany: number;
    conflictManyToOne: number;
  };
}
