/**
 * 差异空间分布类型（第五阶段 · 地图可视化）
 * ------------------------------------------------------------
 * 把第四阶段 RegionDiffReport 的变更清单按所属省级行政区聚合，
 * 供 choropleth 地图填色与省份排名使用。纯函数输出、确定性排序，
 * 不含时间戳等不确定量（同输入必同输出）。
 *
 * 归属规则（与 docs/diff-engine-design.md 一致）：
 *  - 每条变更归属其「代表记录」所在省份：新版本记录优先（created/
 *    renamed/code_changed/level_changed/parent_changed 取新侧），
 *    撤销取旧侧；合并/拆分取首个记录。跨省变更按代表记录单归属，
 *    不重复计数（保证 Σ省份 total == mappedChanges）。
 *  - 省份以 6 位官方代码（adcode）为键，与合规边界数据按 adcode 连接；
 *    名称取省级记录全称。无法解析省份的变更计入 unmapped，不臆造归属。
 *  - pending / uncertain 单独计数，绝不混入「已确认」口径。
 */
import type { RegionLevel } from './region.ts';
import type { ChangeType } from './region-change.ts';

/** 单省空间统计 */
export interface ProvinceSpatialStat {
  /** 省级官方代码（6 位 adcode）；无法解析为 '' */
  provinceCode: string;
  /** 省级全称（如「内蒙古自治区」）；无法解析为「（未知）」 */
  provinceName: string;
  /** 归属本省的变更条数 */
  total: number;
  /** 按变更类型计数（含 0 项） */
  byType: Record<ChangeType, number>;
  /** 按变更涉及级别计数（代表记录级别） */
  byLevel: Record<RegionLevel, number>;
  /** verificationStatus=pending 条数 */
  pendingReview: number;
  /** changeType=uncertain 条数 */
  uncertain: number;
}

/** 空间分布报告（确定性输出） */
export interface SpatialDiffReport {
  oldVersion: string;
  newVersion: string;
  /** 省级统计，按 provinceCode 确定性升序（'' 未知排最后） */
  provinces: ProvinceSpatialStat[];
  /** 变更总数（== report.changes.length） */
  totalChanges: number;
  /** 成功归属省份的变更条数 */
  mappedChanges: number;
  /** 无法解析省份的变更条数 */
  unmappedChanges: number;
  /** 有变更（total>0）的省份数 */
  affectedProvinces: number;
  /** 单省最大变更数（色阶上限，至少 1） */
  maxProvinceTotal: number;
  /** 全局按类型计数（与 report.stats.byType 一致，供校验） */
  byType: Record<ChangeType, number>;
}