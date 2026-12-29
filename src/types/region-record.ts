/**
 * RegionRecord —— 统一行政区划记录模型（第二阶段 · 任务 1）
 * ------------------------------------------------------------
 * 设计原则：
 *  - 与展示模型 RegionNode（./region.ts）完全解耦：RegionNode 继续作为
 *    展示树投影供 store / 搜索 / 组件使用，本模型是版本化的"源记录"。
 *  - id 是内部稳定身份标识，跨版本保持不变；code 是官方代码，可能随
 *    年度调整而变化，因此 id 绝不能直接用 code 充当。
 *  - 状态三分离：
 *      status        —— 当前记录状态（active/revoked/merged/historical）
 *      completeness  —— 数据完整性状态（complete/partial/missing）
 *    历史变更类型（renamed/code_changed/...）属于 RegionChange，不混入此处；
 *    变更审核状态属于 RegionChange.verificationStatus。
 *  - 本文件只含类型与枚举常量，不含业务逻辑；运行时校验见
 *    src/utils/model-validation.ts。
 */
import type { RegionLevel } from './region.ts';
import type { CodeStandard } from './region-standard.ts';

/** 全国根节点代码（虚拟根，不属于任何真实区划） */
export const NATIONAL_ROOT_CODE = '100000';

/** 当前记录状态（不含数据完整性、不含变更类型） */
export const RECORD_STATUSES = ['active', 'revoked', 'merged', 'historical'] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

export const RECORD_STATUS_LABELS: Record<RecordStatus, string> = {
  active: '现行有效',
  revoked: '已撤销',
  merged: '已并入其他行政区划',
  historical: '历史记录（已非现行，具体原因待跨版本核验）',
};

/** 数据完整性状态（与记录状态正交） */
export const DATA_COMPLETENESS = ['complete', 'partial', 'missing'] as const;
export type DataCompleteness = (typeof DATA_COMPLETENESS)[number];

export const DATA_COMPLETENESS_LABELS: Record<DataCompleteness, string> = {
  complete: '数据完整',
  partial: '部分数据缺失（如无乡级下级的特殊建制）',
  missing: '官方标注资料暂缺',
};

/** 记录附加元信息（可扩展） */
export interface RegionRecordMetadata {
  /** 建制类型缺失（官方乡级接口未返回 type） */
  typeMissing?: boolean;
  /** 无乡级下级的县级单位（官方真实建制，非抓取缺失） */
  noTownshipData?: boolean;
  /** 备注 */
  notes?: string[];
  /** 允许扩展字段 */
  [key: string]: unknown;
}

/**
 * 统一行政区划记录。
 * 同一行政实体在不同年度版本中共享同一 id，code/name/parentCode 等
 * 允许随版本变化，变化本身由 RegionChange 记录。
 */
export interface RegionRecord {
  /** 内部稳定身份标识（跨版本不变；不得等于 code，不得为空） */
  id: string;
  /** 官方代码：MCA 标准省/地/县 6 位、乡级 9 位；资料暂缺时为空字符串 */
  code: string;
  /** 行政区划名称 */
  name: string;
  /** 级别：1 省 / 2 地 / 3 县 / 4 乡 */
  level: RegionLevel;
  /** 上级官方代码；省级指向全国根 100000 */
  parentCode: string;
  /** 上级记录 id；省级为 null；父级资料暂缺无法关联时可为 null */
  parentId: string | null;
  /** 数据来源（如：中华人民共和国民政部 · 国家地名信息库） */
  source: string;
  /** 来源数据版本（如 Xzqh20251231） */
  sourceVersion: string;
  /** 代码标准（三类严格区分） */
  codeStandard: CodeStandard;
  /** 生效日期（YYYY-MM-DD，通常取版本数据截止日期） */
  effectiveDate: string;
  /** 当前记录状态 */
  status: RecordStatus;
  /** 数据完整性状态（空代码节点必须为 missing） */
  completeness: DataCompleteness;
  /** 建制类型（直辖市/地级市/市辖区/县/街道/镇等；乡级可能为空） */
  type: string;
  /** 附加元信息 */
  metadata?: RegionRecordMetadata;
}