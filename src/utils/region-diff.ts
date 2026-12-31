/**
 * 历史差异引擎（第四阶段 · 纯函数核心）
 * ------------------------------------------------------------
 * 输入：两版本 RegionRecord[] + 身份注册表快照（可选）+ 官方声明变更（可选）。
 * 输出：确定性 RegionDiffReport（RegionChange[] + 统计 + 警告）。
 *
 * 匹配与判定规则（与 docs/region-adapter-design.md §差异引擎 一致）：
 *  1. 官方声明优先：declaredChanges 先解析（代码→记录），成功者"认领"两侧
 *     记录，后续自动判定跳过被认领记录，避免重复计数；声明必须附依据、
 *     基数合法、代码可解析，否则拒绝并记警告（绝不编造）。
 *  2. 同稳定 id 比对：code/name/level/隶属 逐维度比较，每个变化维度生成
 *     一条 1→1 RegionChange（同一实体多维变化 → 多条，共享 old/newRecordId）。
 *     - 代码变更：检索身份注册表显式映射作为依据，继承其 relationConfidence /
 *       verificationStatus（pending 保持 pending，绝不自动升级）；找不到映射
 *       依据时降为 uncertain + pending 并记警告。
 *     - 隶属判定以 parentId（父级稳定身份）为准：父级身份不变而 parentCode
 *       变化属"父级代码变更的级联"，不计为隶属调整（cascadedParentCode 统计）。
 *  3. 未匹配记录：同名 + 同级 + 同父代码且两侧各仅一条、代码均非空 →
 *     uncertain 候选关联（uncertain + pending，规则推断依据），绝不自动
 *     认定为 code_changed；歧义（一侧多条）不关联，记警告提示可能合并/拆分。
 *  4. 剩余未匹配：旧有新无 → revoked；新有旧无 → created。二者为集合差异
 *     推断（可能是数据缺口），relationConfidence=probable + pending，建议复核。
 *  5. 合并/拆分只能来自官方声明（merged/split），引擎不做任何自动归并推断。
 *
 * 置信度语义：relationConfidence 描述"新旧记录关联"的置信度——
 *   同稳定 id / 官方声明 → confirmed；集合差异推断 → probable；
 *   同名候选 / 缺映射依据 → uncertain。
 * verificationStatus 描述变更的人工审核状态：自动生成一律 pending；
 * 仅显式映射或声明中已由人工核验（verified）时继承 verified。
 *
 * 确定性：输入记录先按 id 排序；变更按 类型→级别→代码→id 排序；
 * 字符串比较用码元序（不依赖 locale）；报告不含时间戳。
 * 本模块不依赖 Vue / Node / 浏览器 API，可独立测试。
 */
import type { RegionLevel } from '../types/region.ts';
import type { RegionRecord } from '../types/region-record.ts';
import {
  CHANGE_TYPES,
  type ChangeEvidence,
  type ChangeType,
  type RegionChange,
  type RelationConfidence,
  type VerificationStatus,
} from '../types/region-change.ts';
import type {
  ExplicitIdentityMapping,
  IdentityRegistrySnapshot,
} from '../adapters/region/identity-types.ts';
import { fnv1a64 } from '../adapters/region/identity.ts';
import type {
  DeclaredChange,
  DiffInput,
  DiffStats,
  RegionDiffReport,
} from '../types/region-diff.ts';

/** 码元序字符串比较（跨环境确定性，不依赖 locale） */
function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const TYPE_ORDER = new Map<ChangeType, number>(CHANGE_TYPES.map((t, i) => [t, i]));

/** 各变更类型的基数约束 [旧侧最小, 旧侧最大, 新侧最小, 新侧最大]（Infinity 表示不限） */
const CARDINALITY: Record<ChangeType, [number, number, number, number]> = {
  created: [0, 0, 1, 1],
  revoked: [1, 1, 0, 0],
  renamed: [1, 1, 1, 1],
  code_changed: [1, 1, 1, 1],
  parent_changed: [1, 1, 1, 1],
  level_changed: [1, 1, 1, 1],
  merged: [2, Infinity, 1, 1],
  split: [1, 1, 2, Infinity],
  uncertain: [0, Infinity, 0, Infinity],
};

function refOf(recs: readonly RegionRecord[], pick: (r: RegionRecord) => string): string | string[] | null {
  if (recs.length === 0) return null;
  if (recs.length === 1) return pick(recs[0]);
  return recs.map(pick);
}

/** 变更涉及级别：优先新记录，撤销取旧记录 */
function levelOfChange(oldRecs: readonly RegionRecord[], newRecs: readonly RegionRecord[]): RegionLevel {
  return (newRecs[0] ?? oldRecs[0])?.level ?? 1;
}

interface MakeChangeInput {
  type: ChangeType;
  oldRecs: readonly RegionRecord[];
  newRecs: readonly RegionRecord[];
  confidence: RelationConfidence;
  verification: VerificationStatus;
  evidence: ChangeEvidence[];
  /** 同一对记录的多维度变化用于区分 id（如 name / parentCode） */
  aspect?: string;
}

function makeChange(
  oldVersion: string,
  newVersion: string,
  input: MakeChangeInput
): RegionChange {
  const oldIds = input.oldRecs.map((r) => r.id).sort(cmpStr);
  const newIds = input.newRecs.map((r) => r.id).sort(cmpStr);
  const key = `${oldVersion}→${newVersion}|${input.type}|${input.aspect ?? ''}|${oldIds.join(',')}|${newIds.join(',')}`;
  return {
    id: `chg_${fnv1a64(key)}`,
    oldRecordId: refOf(input.oldRecs, (r) => r.id),
    newRecordId: refOf(input.newRecs, (r) => r.id),
    oldCode: refOf(input.oldRecs, (r) => r.code),
    newCode: refOf(input.newRecs, (r) => r.code),
    oldName: refOf(input.oldRecs, (r) => r.name),
    newName: refOf(input.newRecs, (r) => r.name),
    changeType: input.type,
    relationConfidence: input.confidence,
    verificationStatus: input.verification,
    evidence: input.evidence,
    oldVersion,
    newVersion,
  };
}

/** 在身份快照中检索代码变更的显式映射依据（生效版本不晚于新版本，取最近生效） */
function findMapping(
  identity: IdentityRegistrySnapshot | null | undefined,
  id: string,
  oldCode: string,
  newCode: string,
  newVersion: string
): ExplicitIdentityMapping | null {
  if (!identity) return null;
  let best: ExplicitIdentityMapping | null = null;
  for (const m of identity.mappings) {
    if (m.id !== id || m.oldCode !== oldCode || m.newCode !== newCode) continue;
    if (m.verificationStatus === 'rejected') continue;
    if (newVersion && m.effectiveVersion > newVersion) continue;
    if (!best || m.effectiveVersion > best.effectiveVersion) best = m;
  }
  return best;
}

function mappingEvidence(m: ExplicitIdentityMapping): ChangeEvidence[] {
  const list: ChangeEvidence[] = [
    {
      kind: m.officialEvidence ? 'official_announcement' : 'manual',
      title: '显式身份映射（代码变更关联）',
      note: m.reason,
    },
  ];
  if (m.officialEvidence) {
    list.push({ kind: 'official_announcement', note: m.officialEvidence });
  }
  return list;
}

const FIELD_LABELS: Record<string, string> = {
  code: '官方代码',
  name: '名称',
  level: '级别',
  parentCode: '上级隶属',
};

/** 同稳定 id 单维度变化的依据说明 */
function identityEvidence(id: string, aspect: string, oldVal: string, newVal: string): ChangeEvidence[] {
  return [
    {
      kind: 'rule_inference',
      title: '稳定身份比对',
      note: `两版本共享稳定 id ${id}；${FIELD_LABELS[aspect] ?? aspect}由「${oldVal}」变为「${newVal}」（关联由稳定身份确认，变更本身待人工核验）`,
    },
  ];
}

/** 主入口：双版本差异比较（纯函数，确定性输出） */
export function diffRegionVersions(input: DiffInput): RegionDiffReport {
  const { oldVersion, newVersion } = input;
  if (!oldVersion || !newVersion) {
    throw new Error('diffRegionVersions：oldVersion / newVersion 必须为非空字符串');
  }
  const warnings: string[] = [];
  const warn = (msg: string): void => {
    warnings.push(msg);
  };

  const oldRecords = [...input.oldRecords].sort((a, b) => cmpStr(a.id, b.id));
  const newRecords = [...input.newRecords].sort((a, b) => cmpStr(a.id, b.id));
  const oldById = new Map<string, RegionRecord>();
  const newById = new Map<string, RegionRecord>();
  const oldByCode = new Map<string, RegionRecord>();
  const newByCode = new Map<string, RegionRecord>();
  for (const r of oldRecords) {
    if (!r.id) throw new Error(`旧版本存在空 id 记录：${r.name}`);
    if (oldById.has(r.id)) throw new Error(`旧版本重复记录 id：${r.id}`);
    oldById.set(r.id, r);
    if (r.code !== '') oldByCode.set(r.code, r);
  }
  for (const r of newRecords) {
    if (!r.id) throw new Error(`新版本存在空 id 记录：${r.name}`);
    if (newById.has(r.id)) throw new Error(`新版本重复记录 id：${r.id}`);
    newById.set(r.id, r);
    if (r.code !== '') newByCode.set(r.code, r);
  }

  const changes: RegionChange[] = [];
  const claimedOld = new Set<string>();
  const claimedNew = new Set<string>();
  let declaredApplied = 0;
  let declaredRejected = 0;

  // ---- 1. 官方声明变更（优先认领，避免与自动判定重复计数） ----
  for (const d of input.declaredChanges ?? []) {
    const label = `声明 ${d.changeType} [${d.oldCodes.join(',') || '∅'} → ${d.newCodes.join(',') || '∅'}]`;
    const reject = (reason: string): void => {
      declaredRejected++;
      warn(`${label} 被拒绝：${reason}`);
    };
    if (!Array.isArray(d.evidence) || d.evidence.length === 0) {
      reject('缺少变更依据（禁止无依据关联）');
      continue;
    }
    const card = CARDINALITY[d.changeType];
    if (!card) {
      reject(`未知变更类型 ${String(d.changeType)}`);
      continue;
    }
    const [oMin, oMax, nMin, nMax] = card;
    if (d.oldCodes.length < oMin || d.oldCodes.length > oMax || d.newCodes.length < nMin || d.newCodes.length > nMax) {
      reject(`基数不符（${d.changeType} 要求旧侧 ${oMin}~${oMax}、新侧 ${nMin}~${nMax}）`);
      continue;
    }
    if (d.changeType === 'uncertain' && d.oldCodes.length + d.newCodes.length === 0) {
      reject('两侧均为空');
      continue;
    }
    if (new Set(d.oldCodes).size !== d.oldCodes.length || new Set(d.newCodes).size !== d.newCodes.length) {
      reject('代码列表存在重复');
      continue;
    }
    const confidence: RelationConfidence = d.relationConfidence ?? 'confirmed';
    const verification: VerificationStatus = d.verificationStatus ?? 'pending';
    if (confidence === 'uncertain' && verification === 'verified') {
      reject('relationConfidence=uncertain 不得直接标记 verified');
      continue;
    }
    const oldRecs: RegionRecord[] = [];
    const newRecs: RegionRecord[] = [];
    let missing = '';
    for (const c of d.oldCodes) {
      const r = oldByCode.get(c);
      if (!r) missing = `旧代码 ${c} 在 ${oldVersion} 中不存在`;
      else oldRecs.push(r);
    }
    if (!missing) {
      for (const c of d.newCodes) {
        const r = newByCode.get(c);
        if (!r) missing = `新代码 ${c} 在 ${newVersion} 中不存在`;
        else newRecs.push(r);
      }
    }
    if (missing) {
      reject(missing);
      continue;
    }
    const conflict =
      oldRecs.some((r) => claimedOld.has(r.id)) || newRecs.some((r) => claimedNew.has(r.id));
    if (conflict) {
      reject('涉及记录已被其他声明认领（冲突）');
      continue;
    }
    oldRecs.forEach((r) => claimedOld.add(r.id));
    newRecs.forEach((r) => claimedNew.add(r.id));
    const evidence: ChangeEvidence[] = [...d.evidence];
    if (d.note) evidence.push({ kind: 'manual', note: d.note });
    changes.push(
      makeChange(oldVersion, newVersion, {
        type: d.changeType,
        oldRecs,
        newRecs,
        confidence,
        verification,
        evidence,
        aspect: 'declared',
      })
    );
    declaredApplied++;
  }

  // ---- 2. 同稳定 id 逐维度比对 ----
  let matched = 0;
  let unchanged = 0;
  let changedEntities = 0;
  let cascadedParentCode = 0;

  for (const o of oldRecords) {
    const n = newById.get(o.id);
    if (!n) continue;
    matched++;
    if (claimedOld.has(o.id) || claimedNew.has(n.id)) {
      // 官方声明已覆盖该实体的变更，不再自动判定
      changedEntities++;
      continue;
    }
    let entityChanged = false;

    if (o.code !== n.code) {
      entityChanged = true;
      const m = findMapping(input.identity, o.id, o.code, n.code, newVersion);
      if (m) {
        changes.push(
          makeChange(oldVersion, newVersion, {
            type: 'code_changed',
            oldRecs: [o],
            newRecs: [n],
            confidence: m.relationConfidence,
            verification: m.verificationStatus,
            evidence: mappingEvidence(m),
            aspect: 'code',
          })
        );
      } else {
        warn(`稳定 id ${o.id} 代码变化（${o.code}→${n.code}）未找到显式身份映射依据，已标记 uncertain 待人工核验`);
        changes.push(
          makeChange(oldVersion, newVersion, {
            type: 'code_changed',
            oldRecs: [o],
            newRecs: [n],
            confidence: 'uncertain',
            verification: 'pending',
            evidence: [
              {
                kind: 'rule_inference',
                title: '稳定身份比对（缺映射依据）',
                note: `两版本共享稳定 id ${o.id}，但代码由 ${o.code} 变为 ${n.code} 且身份注册表中无对应显式映射，关联依据不足，须人工核验`,
              },
            ],
            aspect: 'code',
          })
        );
      }
    }
    if (o.name !== n.name) {
      entityChanged = true;
      changes.push(
        makeChange(oldVersion, newVersion, {
          type: 'renamed',
          oldRecs: [o],
          newRecs: [n],
          confidence: 'confirmed',
          verification: 'pending',
          evidence: identityEvidence(o.id, 'name', o.name, n.name),
          aspect: 'name',
        })
      );
    }
    if (o.level !== n.level) {
      entityChanged = true;
      changes.push(
        makeChange(oldVersion, newVersion, {
          type: 'level_changed',
          oldRecs: [o],
          newRecs: [n],
          confidence: 'confirmed',
          verification: 'pending',
          evidence: identityEvidence(o.id, 'level', `L${o.level}`, `L${n.level}`),
          aspect: 'level',
        })
      );
    }

    // 隶属：以父级稳定身份为准，区分真实调整与父级代码变更级联
    let parentChanged = false;
    if (o.parentId && n.parentId) {
      if (o.parentId !== n.parentId) {
        parentChanged = true;
      } else if (o.parentCode !== n.parentCode) {
        cascadedParentCode++;
      }
    } else if (o.parentCode !== n.parentCode) {
      parentChanged = true;
    }
    if (parentChanged) {
      entityChanged = true;
      changes.push(
        makeChange(oldVersion, newVersion, {
          type: 'parent_changed',
          oldRecs: [o],
          newRecs: [n],
          confidence: 'confirmed',
          verification: 'pending',
          evidence: identityEvidence(o.id, 'parentCode', o.parentCode || '（父级暂缺）', n.parentCode || '（父级暂缺）'),
          aspect: 'parent',
        })
      );
    }

    if (entityChanged) changedEntities++;
    else unchanged++;
  }

  // ---- 3. 未匹配记录的同名候选（uncertain，绝不自动认定代码变更） ----
  const unmatchedOld = oldRecords.filter((r) => !newById.has(r.id) && !claimedOld.has(r.id));
  const unmatchedNew = newRecords.filter((r) => !oldById.has(r.id) && !claimedNew.has(r.id));
  const candidateKey = (r: RegionRecord): string => `${r.name}|L${r.level}|${r.parentCode}`;
  const oldGroups = new Map<string, RegionRecord[]>();
  const newGroups = new Map<string, RegionRecord[]>();
  for (const r of unmatchedOld) {
    if (r.code === '') continue; // 空代码记录不参与代码变更候选
    const k = candidateKey(r);
    const g = oldGroups.get(k) ?? [];
    g.push(r);
    oldGroups.set(k, g);
  }
  for (const r of unmatchedNew) {
    if (r.code === '') continue;
    const k = candidateKey(r);
    const g = newGroups.get(k) ?? [];
    g.push(r);
    newGroups.set(k, g);
  }
  const candidateKeys = [...new Set([...oldGroups.keys(), ...newGroups.keys()])].sort(cmpStr);
  for (const k of candidateKeys) {
    const og = oldGroups.get(k) ?? [];
    const ng = newGroups.get(k) ?? [];
    if (og.length === 0 || ng.length === 0) continue;
    if (og.length === 1 && ng.length === 1 && og[0].code !== ng[0].code) {
      const o = og[0];
      const n = ng[0];
      claimedOld.add(o.id);
      claimedNew.add(n.id);
      changes.push(
        makeChange(oldVersion, newVersion, {
          type: 'uncertain',
          oldRecs: [o],
          newRecs: [n],
          confidence: 'uncertain',
          verification: 'pending',
          evidence: [
            {
              kind: 'rule_inference',
              title: '同名候选关联（待人工核验）',
              note: `名称/级别/父代码一致（${o.name}，L${o.level}，父 ${o.parentCode}），代码 ${o.code}→${n.code}；无显式身份映射或官方变更依据，不自动认定为代码变更，须人工核验后登记`,
            },
          ],
          aspect: 'candidate',
        })
      );
    } else if (og.length > 1 || ng.length > 1) {
      warn(`同名候选「${k}」旧侧 ${og.length} 条 / 新侧 ${ng.length} 条，存在歧义未自动关联（可能为合并/拆分或重名），请凭官方依据登记声明变更`);
    }
  }

  // ---- 4. 剩余未匹配 → 撤销 / 新增（集合差异推断，probable + pending） ----
  for (const o of unmatchedOld) {
    if (claimedOld.has(o.id)) continue;
    changes.push(
      makeChange(oldVersion, newVersion, {
        type: 'revoked',
        oldRecs: [o],
        newRecs: [],
        confidence: 'probable',
        verification: 'pending',
        evidence: [
          {
            kind: 'rule_inference',
            title: '稳定身份集合差异',
            note: `记录 ${o.name}(${o.code || '代码暂缺'}) 存在于 ${oldVersion} 而 ${newVersion} 中无同稳定 id 记录；未附官方撤销依据，可能为数据缺口，建议复核`,
          },
        ],
        aspect: 'set-diff',
      })
    );
  }
  for (const n of unmatchedNew) {
    if (claimedNew.has(n.id)) continue;
    changes.push(
      makeChange(oldVersion, newVersion, {
        type: 'created',
        oldRecs: [],
        newRecs: [n],
        confidence: 'probable',
        verification: 'pending',
        evidence: [
          {
            kind: 'rule_inference',
            title: '稳定身份集合差异',
            note: `记录 ${n.name}(${n.code || '代码暂缺'}) 存在于 ${newVersion} 而 ${oldVersion} 中无同稳定 id 记录；未附官方新增依据，建议复核`,
          },
        ],
        aspect: 'set-diff',
      })
    );
  }

  // ---- 5. 确定性排序与统计 ----
  const changeLevel = new Map<string, RegionLevel>();
  for (const c of changes) {
    const firstNew = Array.isArray(c.newRecordId) ? c.newRecordId[0] : c.newRecordId;
    const firstOld = Array.isArray(c.oldRecordId) ? c.oldRecordId[0] : c.oldRecordId;
    const rec =
      (firstNew ? newById.get(firstNew) : undefined) ??
      (firstOld ? oldById.get(firstOld) : undefined);
    changeLevel.set(c.id, rec?.level ?? 1);
  }
  const sortKeyOf = (c: RegionChange): string => {
    const code = c.newCode ?? c.oldCode ?? '';
    return Array.isArray(code) ? code.join(',') : code;
  };
  changes.sort(
    (a, b) =>
      (TYPE_ORDER.get(a.changeType) ?? 99) - (TYPE_ORDER.get(b.changeType) ?? 99) ||
      (changeLevel.get(a.id) ?? 1) - (changeLevel.get(b.id) ?? 1) ||
      cmpStr(sortKeyOf(a), sortKeyOf(b)) ||
      cmpStr(a.id, b.id)
  );

  const byType = Object.fromEntries(CHANGE_TYPES.map((t) => [t, 0])) as Record<ChangeType, number>;
  const byLevel: Record<RegionLevel, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  let pendingReview = 0;
  let uncertainConfidence = 0;
  for (const c of changes) {
    byType[c.changeType]++;
    byLevel[changeLevel.get(c.id) ?? 1]++;
    if (c.verificationStatus === 'pending') pendingReview++;
    if (c.relationConfidence === 'uncertain') uncertainConfidence++;
  }

  const stats: DiffStats = {
    oldTotal: oldRecords.length,
    newTotal: newRecords.length,
    matched,
    unchanged,
    changedEntities,
    cascadedParentCode,
    byType,
    byLevel,
    pendingReview,
    uncertain: byType.uncertain,
    uncertainConfidence,
    declaredApplied,
    declaredRejected,
  };

  return {
    oldVersion,
    newVersion,
    changes,
    stats,
    warnings: [...new Set(warnings)].sort(cmpStr),
  };
}

// ============ 展示辅助（纯函数） ============

/**
 * 记录 id → 所属省级名称。沿 parentId / parentCode 上溯至省级，
 * 带 memo 与防环；父级缺失/异常时给出显式标注（不编造归属）。
 */
export function buildProvinceLookup(records: readonly RegionRecord[]): Map<string, string> {
  const byId = new Map<string, RegionRecord>();
  const byCode = new Map<string, RegionRecord>();
  for (const r of records) {
    byId.set(r.id, r);
    if (r.code !== '') byCode.set(r.code, r);
  }
  const memo = new Map<string, string>();
  const resolve = (r: RegionRecord, seen: Set<string>): string => {
    const cached = memo.get(r.id);
    if (cached) return cached;
    if (seen.has(r.id)) return '（隶属异常）';
    seen.add(r.id);
    let name: string;
    if (r.level === 1) {
      name = r.name;
    } else {
      const parent =
        (r.parentId ? byId.get(r.parentId) : undefined) ??
        (r.parentCode !== '' ? byCode.get(r.parentCode) : undefined) ??
        null;
      name = parent ? resolve(parent, seen) : '（父级暂缺）';
    }
    memo.set(r.id, name);
    return name;
  };
  // 同 id 新旧记录共存时以最后出现者（新版）为准，避免省级更名后清单归属显示旧名
  const out = new Map<string, string>();
  for (const [id, r] of byId) out.set(id, resolve(r, new Set()));
  return out;
}