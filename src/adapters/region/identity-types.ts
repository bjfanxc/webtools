/**
 * 身份注册表相关类型（与 identity.ts 分离，便于纯类型引用）
 */
import type { CodeStandard } from '../../types/region-standard.ts';
import type { RegionLevel } from '../../types/region.ts';
import type {
  RelationConfidence,
  VerificationStatus,
} from '../../types/region-change.ts';
import type { IdentityStrategy } from './types.ts';

/** 生成身份键所需字段 */
export interface IdentityKeyInput {
  code: string;
  name: string;
  level: RegionLevel;
  parentCode: string;
  codeStandard: CodeStandard;
  /** 同一父级下的序号（仅空代码节点身份键使用） */
  siblingIndex: number;
}

/** 身份解析输入 */
export interface IdentityResolutionInput extends IdentityKeyInput {
  /** 当前导入的数据版本（用于判断显式映射是否生效） */
  version?: string;
}

/** 一条记录的身份绑定（id 为稳定身份，keys 记录该身份使用过的全部身份键） */
export interface IdentityBinding {
  id: string;
  /** 首次导入时的身份键（主键） */
  identityKey: string;
  codeStandard: CodeStandard;
  level: RegionLevel;
  /** 最近一次解析时的官方代码 */
  code: string;
  name: string;
  parentCode: string;
  firstSeenVersion: string;
  lastSeenVersion: string;
  /** 该身份对应的全部身份键（代码变更时新键会追加，旧键保留） */
  keys: string[];
}

/** 显式登记跨版本身份关联的输入（代码变更等） */
export interface IdentityMappingInput {
  /** 旧官方代码（必须已作为记录导入过） */
  fromCode: string;
  /** 旧级别（省略时按代码唯一匹配；匹配多条须显式指定） */
  fromLevel?: RegionLevel;
  /** 新官方代码 */
  toCode: string;
  /** 新级别（默认与旧记录相同） */
  toLevel?: RegionLevel;
  /** 新代码开始生效的数据版本（如 Xzqh20261231） */
  effectiveVersion: string;
  /** 关联依据说明（必填，禁止无依据关联） */
  reason: string;
  /** 关联置信度，默认 probable */
  relationConfidence?: RelationConfidence;
  /** 审核状态，默认 pending（未核验，解析时标记待人工核验） */
  verificationStatus?: VerificationStatus;
  /** 官方变更依据（文号/公告/链接等，可选） */
  officialEvidence?: string;
}

/** 显式身份映射（持久化到注册表快照） */
export interface ExplicitIdentityMapping {
  /** 复用的稳定 id（即旧代码所属记录 id） */
  id: string;
  oldKey: string;
  newKey: string;
  oldCode: string;
  newCode: string;
  oldLevel: RegionLevel;
  newLevel: RegionLevel;
  codeStandard: CodeStandard;
  effectiveVersion: string;
  reason: string;
  relationConfidence: RelationConfidence;
  verificationStatus: VerificationStatus;
  officialEvidence?: string;
}

/** 单次身份解析结果 */
export interface IdentityResolution {
  id: string;
  identityKey: string;
  strategy: IdentityStrategy;
  /** 本次解析是否新建了绑定 */
  created: boolean;
  binding: IdentityBinding;
  /** 若通过显式映射解析，返回所用映射 */
  mapping?: ExplicitIdentityMapping;
  /** 是否需人工核验（显式映射 pending 或置信度 uncertain） */
  needsReview: boolean;
}

/** 可 JSON 序列化的注册表快照 */
export interface IdentityRegistrySnapshot {
  schemaVersion: 1;
  codeStandard: CodeStandard;
  bindings: IdentityBinding[];
  mappings: ExplicitIdentityMapping[];
}
