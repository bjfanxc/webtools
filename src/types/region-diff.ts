/**
 * 历史差异引擎类型（第四阶段）
 * ------------------------------------------------------------
 * 复用第二阶段 RegionChange 模型（./region-change.ts），不另造变更结构：
 *  - DeclaredChange：官方声明变更输入（合并/拆分/代码变更等须附官方依据，
 *    由 CLI / 人工登记提供；引擎绝不凭空推断合并/拆分）。
 *  - RegionDiffReport：纯函数 diffRegionVersions 的确定性输出。
 *
 * 语义红线（与 docs/region-adapter-design.md、data-model.md 一致）：
 *  - 代码变更 ≠ 新增 + 撤销：同稳定 id 的代码变化须有显式身份映射依据；
 *    无映射的同名候选只能标记 uncertain + pending，等待人工核验。
 *  - pending 绝不自动升级为 verified；verificationStatus 与记录 status 正交。
 *  - 输出不含时间戳等不确定量，保证同输入同输出（可 deepEqual 复现）。
 */
import type { RegionLevel } from './region.ts';
import type {
  ChangeEvidence,
  ChangeType,
  RegionChange,
  RelationConfidence,
  VerificationStatus,
} from './region-change.ts';
import type { RegionRecord } from './region-record.ts';
import type { IdentityRegistrySnapshot } from '../adapters/region/identity-types.ts';

/**
 * 官方声明变更（人工 / CLI 登记输入）。
 * 基数约束与 RegionChange 一致：
 *   created 0→1；revoked 1→0；merged N→1（N>=2）；split 1→N（N>=2）；
 *   renamed / code_changed / parent_changed / level_changed 1→1；
 *   uncertain 任意（至少一侧非空）。
 * evidence 必须非空（禁止无依据关联）。
 */
export interface DeclaredChange {
  changeType: ChangeType;
  /** 旧版本中的官方代码列表（created 为空数组） */
  oldCodes: string[];
  /** 新版本中的官方代码列表（revoked 为空数组） */
  newCodes: string[];
  /** 变更依据（至少一条；官方公告/文件/标准等） */
  evidence: ChangeEvidence[];
  /** 关联置信度，默认 confirmed（有官方依据） */
  relationConfidence?: RelationConfidence;
  /** 审核状态，默认 pending（绝不因有依据而自动 verified） */
  verificationStatus?: VerificationStatus;
  /** 补充说明 */
  note?: string;
}

/** 差异统计（全部由引擎重算，不允许写死） */
export interface DiffStats {
  oldTotal: number;
  newTotal: number;
  /** 两版本中稳定 id 相同的实体数 */
  matched: number;
  /** 匹配且 code/name/level/隶属 均未变化的实体数 */
  unchanged: number;
  /** 匹配但至少一个维度变化（含被官方声明覆盖）的实体数 */
  changedEntities: number;
  /** 因父级代码变更而 parentCode 被动变化的实体数（不计为隶属调整） */
  cascadedParentCode: number;
  /** 按变更类型计数（含 0 项，便于 UI 直接渲染） */
  byType: Record<ChangeType, number>;
  /** 按变更涉及级别计数（取新记录级别；撤销取旧记录级别） */
  byLevel: Record<RegionLevel, number>;
  /** verificationStatus=pending 的变更条数 */
  pendingReview: number;
  /** changeType=uncertain 的变更条数 */
  uncertain: number;
  /** relationConfidence=uncertain 的变更条数（含缺映射依据的代码变更） */
  uncertainConfidence: number;
  /** 官方声明成功应用条数 */
  declaredApplied: number;
  /** 官方声明被拒绝条数（代码缺失/基数不符/缺依据/冲突） */
  declaredRejected: number;
}

/** 差异报告（确定性输出：同输入必同输出） */
export interface RegionDiffReport {
  /** 旧版本官方版本号（RegionVersion.version，如 Xzqh20241231） */
  oldVersion: string;
  /** 新版本官方版本号 */
  newVersion: string;
  /** 变更清单（确定性排序：类型 → 级别 → 代码 → id） */
  changes: RegionChange[];
  stats: DiffStats;
  /** 确定性警告（歧义候选、声明被拒原因、缺映射依据等，去重排序） */
  warnings: string[];
}

/** 差异引擎输入 */
export interface DiffInput {
  oldVersion: string;
  newVersion: string;
  oldRecords: readonly RegionRecord[];
  newRecords: readonly RegionRecord[];
  /** 身份注册表快照（可选）：为代码变更检索显式映射依据 */
  identity?: IdentityRegistrySnapshot | null;
  /** 官方声明变更（可选）：合并/拆分等只能由此输入，引擎不自动推断 */
  declaredChanges?: readonly DeclaredChange[];
}