/**
 * 行政区划适配器层 —— 公共类型定义（第二阶段 · 任务 2）
 * ------------------------------------------------------------
 * 数据流（单向、职责分离）：
 *   官方原始数据（三级树 + 乡级缓存）
 *        │  raw-data.adapter.ts（解析、补零、挂接乡级、问题报告）
 *        ▼
 *   NormalizedRawNode[]（规范化原始树，保留 rawCode 等原始信息）
 *        │  region-record.adapter.ts（身份解析 + 元数据映射 + 单条校验）
 *        ▼
 *   RegionRecord[]（统一源记录模型，id 为跨版本稳定身份）
 *        │  region-tree.adapter.ts（按 parentId 重建树，防重复/孤立/环）
 *        ▼
 *   RegionNode[]（现有展示树投影，store / 搜索 / 组件直接可用）
 *
 * 设计约束：
 *  - 本目录不依赖 Vue / Pinia / 浏览器 API，可在 Node 中直接测试。
 *  - 所有无法识别的原始数据都必须产生显式 AdapterIssue，不允许静默丢弃。
 *  - 展示模型 RegionNode 与统一记录模型 RegionRecord 均不在此处修改。
 */
import type { RegionLevel, RegionNode, RegionStats } from '../../types/region.ts';

// ============ 原始官方数据结构（输入，逐字段做运行时校验） ============

/** 官方三级树节点（字段可能缺省/类型异常，适配器逐项校验） */
export interface RawOfficialNode {
  code?: unknown;
  name?: unknown;
  level?: unknown;
  type?: unknown;
  children?: RawOfficialNode[] | null;
  [key: string]: unknown;
}

/** 官方树形接口响应（xzqh/getList） */
export interface RawOfficialTreeFile {
  status?: unknown;
  message?: unknown;
  total?: unknown;
  tag?: unknown;
  data?: {
    code?: unknown;
    name?: unknown;
    level?: unknown;
    type?: unknown;
    children?: RawOfficialNode[] | null;
    [key: string]: unknown;
  } | null;
  [key: string]: unknown;
}

/** 官方树输入：完整响应对象，或直接传入省级节点数组 */
export type RawOfficialTreeInput = RawOfficialTreeFile | RawOfficialNode[];

/** 乡级缓存条目（xzqh/getCodeList2 清洗后的 { code, name }） */
export interface TownshipRawEntry {
  code?: unknown;
  name?: unknown;
  [key: string]: unknown;
}

/**
 * 乡级缓存：键为县级代码或不设区地级市代码（6 位），值为该父级下的乡级数组。
 * 值为 unknown 以强制适配器做运行时校验（空数组 = 官方返回无乡级）。
 */
export type TownshipCache = Record<string, unknown>;

/** 官方来源与版本信息（适配器原样写入 RegionRecord，不臆造） */
export interface RawSourceInfo {
  /** 数据来源机构 */
  source: string;
  /** 官方来源地址 */
  sourceUrl: string;
  /** 官方数据版本号（如 Xzqh20251231） */
  version: string;
  /** 数据截止日期（YYYY-MM-DD） */
  dataAsOf: string;
  /** 官方发布时间（YYYY-MM 或 YYYY-MM-DD） */
  publishedAt: string;
  /** 官方标准说明（可选） */
  standard?: string;
  /** 代码规则说明（可选） */
  codeRule?: string;
  /** 本地抓取时间（可选） */
  fetchedAt?: string;
  /** 官方备注（可选） */
  notes?: string[];
}

// ============ 适配器问题报告 ============

export type IssueSeverity = 'error' | 'warning' | 'info';
export type AdapterStage = 'raw-data' | 'identity' | 'record' | 'tree';

/** 显式问题条目：任何无法映射/被修正/待核验的情况都必须记录 */
export interface AdapterIssue {
  severity: IssueSeverity;
  /** 机器可读问题代码，如 RAW_LEVEL_INVALID / TREE_ORPHAN_NODE */
  code: string;
  /** 人类可读说明 */
  message: string;
  /** 节点路径（名称以 " / " 连接）或缓存键路径 */
  path: string;
  /** 所属适配阶段 */
  stage: AdapterStage;
  /** 原始代码（如 "资料暂缺"、"11"） */
  rawCode?: string;
  /** 记录 id（若已解析） */
  recordId?: string;
  /** 附加现场信息 */
  context?: Record<string, unknown>;
}

export function isErrorIssue(issue: AdapterIssue): boolean {
  return issue.severity === 'error';
}

export function countIssues(issues: readonly AdapterIssue[]): {
  errors: number;
  warnings: number;
  infos: number;
} {
  let errors = 0;
  let warnings = 0;
  let infos = 0;
  for (const it of issues) {
    if (it.severity === 'error') errors++;
    else if (it.severity === 'warning') warnings++;
    else infos++;
  }
  return { errors, warnings, infos };
}

// ============ RawDataAdapter 输出 ============

export type RawNodeOrigin = 'official-tree' | 'township-cache';

/** 乡级缓存对该目标父级的响应状态 */
export type TownshipCacheStatus = 'present' | 'empty' | 'missing' | 'invalid';

/** 规范化原始节点的附加元信息（保留原始字段，供 RegionRecord.metadata 继承） */
export interface RawNodeMetadata {
  /** 官方原始代码（补零之前），如 "11"、"1301"、"资料暂缺" */
  rawCode: string;
  /** 官方原始 level 值 */
  rawLevel: unknown;
  /** 官方原始 type 值 */
  rawType: string;
  /** 数据来自三级树还是乡级缓存 */
  origin: RawNodeOrigin;
  /** 代码是否发生过补零（省 2→6、地 4→6；或乡级不足 9 位补 0） */
  codePadded: boolean;
  /** 官方未提供建制类型（乡级接口默认如此；L1-L3 若缺失则为异常） */
  typeMissing?: boolean;
  /** 官方返回无乡级下级的县级单位（真实建制，不是抓取缺失） */
  noTownshipData?: boolean;
  /** 作为乡级目标父级时缓存的状态 */
  townshipCacheStatus?: TownshipCacheStatus;
  /** 官方代码为「资料暂缺」或空（目前仅台湾省） */
  missingCode?: boolean;
  /** 备注 */
  notes?: string[];
}

/** 规范化原始节点（挂接了乡级后的完整四级树节点） */
export interface NormalizedRawNode {
  /** 补零后的 MCA 代码；资料暂缺为空字符串 */
  code: string;
  /** 官方原始代码字符串 */
  rawCode: string;
  name: string;
  level: RegionLevel;
  /** 省级为 100000；其余为父节点规范代码 */
  parentCode: string;
  type: string;
  /** 原始数据二值状态：missing 仅表示官方资料暂缺 */
  status: 'active' | 'missing';
  children: NormalizedRawNode[];
  origin: RawNodeOrigin;
  metadata: RawNodeMetadata;
}

export interface RawDataSummary {
  totalNodes: number;
  stats: RegionStats;
  missingCodeNodes: Array<{ name: string; level: RegionLevel }>;
  noTownshipCounties: Array<{ code: string; name: string }>;
  townshipTargets: number;
  townshipMatchedKeys: number;
  townshipEmptyKeys: string[];
  townshipMissingKeys: string[];
  townshipOrphanKeys: string[];
  townshipAttached: number;
}

export interface RawDataAdapterOptions {
  /** 官方来源与版本信息（必填，避免产生无来源记录） */
  source: RawSourceInfo;
  /** 乡级缓存；缺省视为空缓存（所有目标会报 TOWNSHIP_CACHE_MISSING 警告） */
  townships?: TownshipCache | null;
}

export interface RawDataAdapterResult {
  provinces: NormalizedRawNode[];
  issues: AdapterIssue[];
  source: RawSourceInfo;
  summary: RawDataSummary;
}

// ============ RegionRecordAdapter 输出 ============

export interface RegionRecordSummary {
  total: number;
  byLevel: RegionStats;
  missingCompleteness: number;
  partialCompleteness: number;
  /** 通过显式身份映射解析出的记录数 */
  explicitMappingResolved: number;
  /** 显式映射尚未核验通过（pending）的记录数 */
  pendingVerification: number;
  /** 单条记录校验失败数 */
  validationFailures: number;
}

/** 身份映射来源信息（写入 RegionRecord.metadata.identityMapping） */
export interface IdentityMappingMetadata {
  strategy: IdentityStrategy;
  fromCode?: string;
  toCode?: string;
  effectiveVersion?: string;
  verificationStatus?: string;
  relationConfidence?: string;
  reason?: string;
}

export type IdentityStrategy =
  | 'existing-binding'
  | 'explicit-mapping'
  | 'code-hash'
  | 'missing-code-hash';

// ============ RegionTreeAdapter 输出 ============

export interface RegionTreeSummary {
  inputRecords: number;
  outputNodes: number;
  provinces: number;
  city: number;
  county: number;
  town: number;
  skipped: number;
}

export interface RegionTreeAdapterResult {
  provinces: RegionNode[];
  issues: AdapterIssue[];
  summary: RegionTreeSummary;
}
