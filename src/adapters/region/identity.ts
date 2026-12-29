/**
 * 稳定身份机制（第二阶段 · 任务 2）
 * ------------------------------------------------------------
 * 目标：为 RegionRecord 分配跨版本稳定、重复导入一致的内部 id。
 *
 * 核心规则：
 *  1. RegionRecord.id 绝不复用行政区划代码，统一为 `rgn_` + FNV-1a 64 位哈希。
 *  2. 首次导入：非空代码以 `标准:L级别:code:代码` 为身份键确定性生成 id；
 *     空代码节点（资料暂缺）以 `标准:L级别:missing-code:父代码:名称#序号`
 *     为身份键确定性生成 id（不写入基于代码的 Map，天然避免键冲突）。
 *  3. 相同数据重复导入（新注册表或同一注册表）得到完全相同的 id；
 *     同一身份键重复解析不会新增绑定。
 *  4. 代码变更：身份键随代码变化，**不会**仅凭名称相同自动沿用旧 id。
 *     必须通过 registerIdentityMapping() 显式登记新旧代码的身份关联
 *     （官方变更依据 + 生效版本 + 审核状态），解析新代码时才会复用旧 id。
 *  5. 显式映射必须携带 relationConfidence / verificationStatus；未核验的
 *     映射可被解析但会标记 needsReview=true，由上层写入警告与 metadata。
 *  6. 注册表可序列化为 JSON 快照，跨版本复用 / 审计。
 *
 * 边界：FNV-1a 64 位用于身份键到 id 的确定性映射；若极端情况下发生哈希
 * 碰撞会直接抛错（绝不静默合并两个不同实体）。64 位碰撞概率可忽略。
 */
import { CodeStandard, CODE_STANDARDS } from '../../types/region-standard.ts';
import type { RegionLevel } from '../../types/region.ts';
import type {
  RelationConfidence,
  VerificationStatus,
} from '../../types/region-change.ts';
import type {
  ExplicitIdentityMapping,
  IdentityBinding,
  IdentityKeyInput,
  IdentityMappingInput,
  IdentityRegistrySnapshot,
  IdentityResolution,
  IdentityResolutionInput,
} from './identity-types.ts';

export const IDENTITY_SCHEMA_VERSION = 1 as const;
export const RECORD_ID_PREFIX = 'rgn_';

// ============ FNV-1a 64 位 ============

const FNV_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const UINT64_MASK = 0xffffffffffffffffn;

/** FNV-1a 64 位哈希（16 位小写十六进制，跨 Node/浏览器确定性一致） */
export function fnv1a64(input: string): string {
  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < input.length; i++) {
    hash ^= BigInt(input.charCodeAt(i));
    hash = (hash * FNV_PRIME) & UINT64_MASK;
  }
  return hash.toString(16).padStart(16, '0');
}

/** 由身份键确定性生成记录 id（rgn_ + 16 位 hex） */
export function deterministicRecordId(identityKey: string): string {
  return `${RECORD_ID_PREFIX}${fnv1a64(identityKey)}`;
}

// ============ 身份键 ============

function codeKey(standard: CodeStandard, level: RegionLevel, code: string): string {
  return `${standard}:L${level}:code:${code}`;
}

/**
 * 生成身份键。
 * - 非空代码：`${standard}:L${level}:code:${code}`（跨版本同码同级 → 同键）
 * - 空代码：`${standard}:L${level}:missing-code:${parentCode}:${name}#${siblingIndex}`
 *   （需要同级序号避免同名同父的空代码节点冲突）
 */
export function identityKeyFor(input: IdentityKeyInput): string {
  if (input.code !== '') {
    return codeKey(input.codeStandard, input.level, input.code);
  }
  return `${input.codeStandard}:L${input.level}:missing-code:${input.parentCode}:${input.name}#${input.siblingIndex}`;
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function isLevel(v: unknown): v is RegionLevel {
  return v === 1 || v === 2 || v === 3 || v === 4;
}

function cloneBinding(b: IdentityBinding): IdentityBinding {
  return { ...b, keys: [...b.keys] };
}

// ============ 身份注册表 ============

export class RegionIdentityRegistry {
  private readonly standard: CodeStandard;
  private readonly bindings = new Map<string, IdentityBinding>();
  private readonly keyToId = new Map<string, string>();
  private readonly mappings: ExplicitIdentityMapping[] = [];

  constructor(codeStandard: CodeStandard = CodeStandard.MCA) {
    if (!(CODE_STANDARDS as readonly string[]).includes(codeStandard)) {
      throw new Error(`未知代码标准: ${String(codeStandard)}`);
    }
    this.standard = codeStandard;
  }

  get codeStandard(): CodeStandard {
    return this.standard;
  }

  get bindingCount(): number {
    return this.bindings.size;
  }

  get mappingCount(): number {
    return this.mappings.length;
  }

  /** 读取绑定（只读副本） */
  getBinding(id: string): IdentityBinding | undefined {
    const b = this.bindings.get(id);
    return b ? cloneBinding(b) : undefined;
  }

  /** 读取全部绑定（按 id 排序的只读副本） */
  listBindings(): IdentityBinding[] {
    return [...this.bindings.values()].sort((a, b) => a.id.localeCompare(b.id)).map(cloneBinding);
  }

  /** 读取全部显式映射（只读副本） */
  listMappings(): ExplicitIdentityMapping[] {
    return this.mappings.map((m) => ({ ...m }));
  }

  /**
   * 解析一条记录的身份。
   * 解析顺序：显式映射（生效版本内且未被驳回）→ 已有身份键绑定 → 新建确定性绑定。
   */
  resolve(input: IdentityResolutionInput): IdentityResolution {
    const standard = input.codeStandard ?? this.standard;
    if (standard !== this.standard) {
      throw new Error(
        `代码标准不一致：注册表为 ${this.standard}，输入为 ${standard}（三种代码标准不得混用）`
      );
    }
    const version = input.version ?? '';
    const key = identityKeyFor({
      code: input.code,
      level: input.level,
      parentCode: input.parentCode,
      name: input.name,
      codeStandard: standard,
      siblingIndex: input.siblingIndex,
    });

    // 1. 显式身份映射（代码变更等经确认的跨版本关联）
    const mapping = this.findApplicableMapping(key, version);
    if (mapping) {
      const binding = this.bindings.get(mapping.id);
      if (!binding) {
        throw new Error(`身份注册表损坏：映射 ${mapping.newKey} 指向不存在的 id ${mapping.id}`);
      }
      this.bindKey(binding, key);
      this.touchBinding(binding, input, version);
      return {
        id: binding.id,
        identityKey: key,
        strategy: 'explicit-mapping',
        created: false,
        binding: cloneBinding(binding),
        mapping: { ...mapping },
        needsReview:
          mapping.verificationStatus === 'pending' ||
          mapping.relationConfidence === 'uncertain',
      };
    }

    // 2. 已有身份键（同码同级重复导入 / 同注册表再次导入）
    const existingId = this.keyToId.get(key);
    if (existingId) {
      const binding = this.bindings.get(existingId)!;
      this.touchBinding(binding, input, version);
      return {
        id: binding.id,
        identityKey: key,
        strategy: 'existing-binding',
        created: false,
        binding: cloneBinding(binding),
        needsReview: false,
      };
    }

    // 3. 新建确定性绑定（首次导入）
    const id = deterministicRecordId(key);
    if (this.bindings.has(id)) {
      throw new Error(
        `身份 ID 哈希碰撞：身份键 "${key}" 与已有记录 ${id} 冲突，拒绝静默合并`
      );
    }
    const binding: IdentityBinding = {
      id,
      identityKey: key,
      codeStandard: standard,
      level: input.level,
      code: input.code,
      name: input.name,
      parentCode: input.parentCode,
      firstSeenVersion: version,
      lastSeenVersion: version,
      keys: [key],
    };
    this.bindings.set(id, binding);
    this.keyToId.set(key, id);
    return {
      id,
      identityKey: key,
      strategy: input.code === '' ? 'missing-code-hash' : 'code-hash',
      created: true,
      binding: cloneBinding(binding),
      needsReview: false,
    };
  }

  /**
   * 显式登记跨版本身份关联（典型场景：官方代码变更）。
   * 必须提供 fromCode（已导入过的旧代码）、toCode、生效版本、原因；
   * 未核验的关联默认 verificationStatus='pending'（解析时会标记待核验）。
   */
  registerIdentityMapping(input: IdentityMappingInput): ExplicitIdentityMapping {
    if (!isNonEmptyString(input.fromCode) || !isNonEmptyString(input.toCode)) {
      throw new Error('fromCode / toCode 必须为非空字符串');
    }
    if (!isNonEmptyString(input.effectiveVersion)) {
      throw new Error('effectiveVersion 必须为非空字符串');
    }
    if (!isNonEmptyString(input.reason)) {
      throw new Error('reason 必须为非空字符串（显式关联须说明依据）');
    }
    if (input.fromCode === input.toCode) {
      throw new Error('fromCode 与 toCode 不得相同');
    }
    const confidence: RelationConfidence = input.relationConfidence ?? 'probable';
    const verification: VerificationStatus = input.verificationStatus ?? 'pending';
    if (confidence === 'uncertain' && verification === 'verified') {
      throw new Error('relationConfidence=uncertain 时不得直接标记 verified');
    }

    // 查找旧代码对应的已有绑定
    const fromBinding = this.findBindingByCode(input.fromCode, input.fromLevel);
    if (!fromBinding) {
      throw new Error(`未找到旧代码 ${input.fromCode} 对应的已导入记录，无法登记身份映射`);
    }
    const toLevel = input.toLevel ?? fromBinding.level;
    const oldKey = codeKey(this.standard, input.fromLevel ?? fromBinding.level, input.fromCode);
    const newKey = codeKey(this.standard, toLevel, input.toCode);
    const boundId = this.keyToId.get(newKey);
    if (boundId && boundId !== fromBinding.id) {
      throw new Error(`新代码 ${input.toCode} 已绑定到其他记录 ${boundId}，拒绝覆盖`);
    }

    const existing = this.mappings.find(
      (m) => m.newKey === newKey && m.effectiveVersion === input.effectiveVersion
    );
    if (existing) {
      if (existing.id !== fromBinding.id) {
        throw new Error(`映射 ${newKey}@${input.effectiveVersion} 已指向其他记录`);
      }
      return { ...existing };
    }

    const mapping: ExplicitIdentityMapping = {
      id: fromBinding.id,
      oldKey,
      newKey,
      oldCode: input.fromCode,
      newCode: input.toCode,
      oldLevel: fromBinding.level,
      newLevel: toLevel,
      codeStandard: this.standard,
      effectiveVersion: input.effectiveVersion,
      reason: input.reason,
      relationConfidence: confidence,
      verificationStatus: verification,
      ...(input.officialEvidence ? { officialEvidence: input.officialEvidence } : {}),
    };
    this.mappings.push(mapping);
    return { ...mapping };
  }

  /** 导出可序列化快照（确定性排序，便于跨版本复用与审计） */
  toSnapshot(): IdentityRegistrySnapshot {
    return {
      schemaVersion: IDENTITY_SCHEMA_VERSION,
      codeStandard: this.standard,
      bindings: this.listBindings(),
      mappings: [...this.mappings].sort(
        (a, b) => a.newKey.localeCompare(b.newKey) || a.effectiveVersion.localeCompare(b.effectiveVersion)
      ),
    };
  }

  /** 从快照恢复注册表（校验基本结构与键冲突） */
  static fromSnapshot(snapshot: IdentityRegistrySnapshot): RegionIdentityRegistry {
    if (!snapshot || typeof snapshot !== 'object') {
      throw new Error('无效的身份注册表快照');
    }
    if (snapshot.schemaVersion !== IDENTITY_SCHEMA_VERSION) {
      throw new Error(`不支持的注册表快照版本: ${String(snapshot.schemaVersion)}`);
    }
    if (!(CODE_STANDARDS as readonly string[]).includes(snapshot.codeStandard)) {
      throw new Error(`快照中的代码标准非法: ${String(snapshot.codeStandard)}`);
    }
    const registry = new RegionIdentityRegistry(snapshot.codeStandard);
    if (!Array.isArray(snapshot.bindings) || !Array.isArray(snapshot.mappings)) {
      throw new Error('注册表快照缺少 bindings / mappings 数组');
    }
    for (const b of snapshot.bindings) {
      if (!isNonEmptyString(b.id) || !isNonEmptyString(b.identityKey)) {
        throw new Error('绑定缺少 id / identityKey');
      }
      if (!isLevel(b.level) || typeof b.code !== 'string' || !isNonEmptyString(b.name)) {
        throw new Error(`绑定 ${b.id} 字段非法`);
      }
      if (!Array.isArray(b.keys) || b.keys.length === 0) {
        throw new Error(`绑定 ${b.id} 缺少 keys`);
      }
      if (registry.bindings.has(b.id)) {
        throw new Error(`快照中存在重复绑定 id: ${b.id}`);
      }
      const copy = cloneBinding(b);
      registry.bindings.set(copy.id, copy);
      for (const key of copy.keys) {
        const owner = registry.keyToId.get(key);
        if (owner && owner !== copy.id) {
          throw new Error(`快照中身份键冲突: ${key}`);
        }
        registry.keyToId.set(key, copy.id);
      }
    }
    for (const m of snapshot.mappings) {
      if (!isNonEmptyString(m.id) || !isNonEmptyString(m.newKey) || !isNonEmptyString(m.effectiveVersion)) {
        throw new Error('显式映射字段缺失');
      }
      if (!registry.bindings.has(m.id)) {
        throw new Error(`显式映射引用不存在的绑定 ${m.id}`);
      }
      registry.mappings.push({ ...m });
    }
    return registry;
  }

  // ---- 内部辅助 ----

  private bindKey(binding: IdentityBinding, key: string): void {
    const owner = this.keyToId.get(key);
    if (owner && owner !== binding.id) {
      throw new Error(`身份键 ${key} 已被其他记录占用`);
    }
    this.keyToId.set(key, binding.id);
    if (!binding.keys.includes(key)) binding.keys.push(key);
  }

  private touchBinding(
    binding: IdentityBinding,
    input: IdentityResolutionInput,
    version: string
  ): void {
    binding.code = input.code;
    binding.level = input.level;
    binding.name = input.name;
    binding.parentCode = input.parentCode;
    if (version) {
      if (!binding.firstSeenVersion) binding.firstSeenVersion = version;
      binding.lastSeenVersion = version;
    }
  }

  private findApplicableMapping(newKey: string, version: string): ExplicitIdentityMapping | null {
    let best: ExplicitIdentityMapping | null = null;
    for (const m of this.mappings) {
      if (m.newKey !== newKey) continue;
      if (m.verificationStatus === 'rejected') continue;
      if (version && version < m.effectiveVersion) continue;
      if (!best || m.effectiveVersion > best.effectiveVersion) best = m;
    }
    return best;
  }

  private findBindingByCode(code: string, level?: RegionLevel): IdentityBinding | undefined {
    const hits: IdentityBinding[] = [];
    for (const binding of this.bindings.values()) {
      if (level !== undefined) {
        const key = codeKey(this.standard, level, code);
        if (binding.keys.includes(key)) return binding;
      } else if (binding.keys.some((k) => k.endsWith(`:code:${code}`))) {
        hits.push(binding);
      }
    }
    if (hits.length > 1) {
      throw new Error(`旧代码 ${code} 匹配到多条记录，请显式指定 fromLevel`);
    }
    return hits[0];
  }
}
