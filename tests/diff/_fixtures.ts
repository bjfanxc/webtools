/**
 * 差异引擎测试夹具（第四阶段）
 * ------------------------------------------------------------
 * 全部为手工构造的**合成数据，非真实年度行政区划数据**，仅用于验证
 * 引擎判定规则；绝不写入 public/data。
 * 稳定 id 通过真实身份管线（RegionIdentityRegistry.resolve +
 * registerIdentityMapping）生成，与生产适配器行为一致。
 *
 * 覆盖场景：
 *  无变化 / 更名 / 代码变更（verified 映射）/ 代码变更（pending 映射）/
 *  隶属调整 / 级别变化（映射 toLevel）/ 父级代码变更级联（不计隶属调整）/
 *  撤销 / 新增 / 同名候选 uncertain / 歧义候选（不关联）/
 *  同名不同父（不关联）/ 空代码资料暂缺 / 乡级 9 位代码 /
 *  官方声明合并 N→1 / 拆分 1→N / 声明拒绝（缺代码/缺依据/基数不符/冲突）。
 */
import { CodeStandard } from '../../src/types/region-standard.ts';
import type { RegionRecord } from '../../src/types/region-record.ts';
import type { RegionLevel } from '../../src/types/region.ts';
import type { DeclaredChange } from '../../src/types/region-diff.ts';
import type { IdentityRegistrySnapshot } from '../../src/adapters/region/identity-types.ts';
import { RegionIdentityRegistry } from '../../src/adapters/region/identity.ts';
import { NATIONAL_ROOT_CODE } from '../../src/types/region-record.ts';

export const OLD_VERSION = 'Xzqh20231231-FIXTURE';
export const NEW_VERSION = 'Xzqh20241231-FIXTURE';

interface Spec {
  code: string;
  name: string;
  level: RegionLevel;
  /** 父级 spec key；省级为 null */
  parentKey: string | null;
  siblingIndex?: number;
}

const TYPE_BY_LEVEL: Record<RegionLevel, string> = { 1: '省', 2: '地级市', 3: '县', 4: '街道' };

/** 旧版本规格（key 用于父子引用与断言定位） */
export const OLD_SPECS: Record<string, Spec> = {
  provA: { code: '110000', name: '夹具省A', level: 1, parentKey: null },
  cityB: { code: '110100', name: '夹具市B', level: 2, parentKey: 'provA' },
  cityL: { code: '110300', name: '夹具市L', level: 2, parentKey: 'provA' },
  cRenamed: { code: '110101', name: '夹具县C旧名', level: 3, parentKey: 'cityB' },
  cCodeVerified: { code: '110102', name: '夹具县D', level: 3, parentKey: 'cityB' },
  cCodePending: { code: '110103', name: '夹具县E', level: 3, parentKey: 'cityB' },
  cRevoked: { code: '110104', name: '夹具撤销县F', level: 3, parentKey: 'cityB' },
  cParent: { code: '110107', name: '夹具隶属县G', level: 3, parentKey: 'cityB' },
  cCandidateOld: { code: '110108', name: '夹具候选县I', level: 3, parentKey: 'cityB' },
  cLevel: { code: '110110', name: '夹具升级县J', level: 3, parentKey: 'cityB' },
  cCascadeChild: { code: '110310', name: '夹具级联县M', level: 3, parentKey: 'cityL' },
  cMissing: { code: '', name: '夹具暂缺县N', level: 3, parentKey: 'cityB', siblingIndex: 0 },
  dupOld1: { code: '110113', name: '夹具重名县O', level: 3, parentKey: 'cityB' },
  dupOld2: { code: '110114', name: '夹具重名县O', level: 3, parentKey: 'cityB' },
  cMoveOut: { code: '110122', name: '夹具迁移县S', level: 3, parentKey: 'cityB' },
  mergeOld1: { code: '110116', name: '夹具合并县Q1', level: 3, parentKey: 'cityB' },
  mergeOld2: { code: '110117', name: '夹具合并县Q2', level: 3, parentKey: 'cityB' },
  splitOld: { code: '110119', name: '夹具拆分县R', level: 3, parentKey: 'cityB' },
  townC: { code: '110101001', name: '夹具街道T', level: 4, parentKey: 'cRenamed' },
};

/** 新版本规格 */
export const NEW_SPECS: Record<string, Spec> = {
  provA: { code: '110000', name: '夹具省A', level: 1, parentKey: null },
  cityB: { code: '110100', name: '夹具市B', level: 2, parentKey: 'provA' },
  cityL: { code: '110301', name: '夹具市L', level: 2, parentKey: 'provA' },
  cityH: { code: '110200', name: '夹具新设市H', level: 2, parentKey: 'provA' },
  cRenamed: { code: '110101', name: '夹具县C新名', level: 3, parentKey: 'cityB' },
  cCodeVerified: { code: '110105', name: '夹具县D', level: 3, parentKey: 'cityB' },
  cCodePending: { code: '110106', name: '夹具县E', level: 3, parentKey: 'cityB' },
  cParent: { code: '110107', name: '夹具隶属县G', level: 3, parentKey: 'cityH' },
  cCandidateNew: { code: '110109', name: '夹具候选县I', level: 3, parentKey: 'cityB' },
  cLevel: { code: '110111', name: '夹具升级县J', level: 2, parentKey: 'provA' },
  cCascadeChild: { code: '110310', name: '夹具级联县M', level: 3, parentKey: 'cityL' },
  cMissing: { code: '', name: '夹具暂缺县N', level: 3, parentKey: 'cityB', siblingIndex: 0 },
  dupNew: { code: '110115', name: '夹具重名县O', level: 3, parentKey: 'cityB' },
  cMoveIn: { code: '110123', name: '夹具迁移县S', level: 3, parentKey: 'cityH' },
  mergeNew: { code: '110118', name: '夹具合并县Q3', level: 3, parentKey: 'cityB' },
  splitNew1: { code: '110120', name: '夹具拆分县R1', level: 3, parentKey: 'cityB' },
  splitNew2: { code: '110121', name: '夹具拆分县R2', level: 3, parentKey: 'cityB' },
  townC: { code: '110101001', name: '夹具街道T', level: 4, parentKey: 'cRenamed' },
};

export interface DiffFixture {
  oldVersion: string;
  newVersion: string;
  oldRecords: RegionRecord[];
  newRecords: RegionRecord[];
  identity: IdentityRegistrySnapshot;
  declared: DeclaredChange[];
  /** key → 稳定 id（旧版本解析结果；同 id 实体在新版本一致） */
  ids: Record<string, string>;
  /** 新版本独有 key 的 id */
  newIds: Record<string, string>;
}

/** 构建夹具：真实身份管线解析 + 显式映射登记 */
export function createDiffFixture(): DiffFixture {
  const registry = new RegionIdentityRegistry(CodeStandard.MCA);
  const ids: Record<string, string> = {};
  const newIds: Record<string, string> = {};

  const resolveAll = (
    specs: Record<string, Spec>,
    version: string,
    idOut: Record<string, string>
  ): RegionRecord[] => {
    const out: RegionRecord[] = [];
    for (const [key, s] of Object.entries(specs)) {
      const parentCode = s.parentKey ? specs[s.parentKey].code : NATIONAL_ROOT_CODE;
      const parentId = s.parentKey ? idOut[s.parentKey] : null;
      const res = registry.resolve({
        code: s.code,
        name: s.name,
        level: s.level,
        parentCode,
        codeStandard: CodeStandard.MCA,
        siblingIndex: s.siblingIndex ?? 0,
        version,
      });
      idOut[key] = res.id;
      out.push({
        id: res.id,
        code: s.code,
        name: s.name,
        level: s.level,
        parentCode,
        parentId,
        source: '测试夹具（合成数据，非真实行政区划）',
        sourceVersion: version,
        codeStandard: CodeStandard.MCA,
        effectiveDate: `${version.slice(4, 8)}-12-31`,
        status: 'active',
        completeness: s.code === '' ? 'missing' : 'complete',
        type: TYPE_BY_LEVEL[s.level],
      });
    }
    return out;
  };

  const oldRecords = resolveAll(OLD_SPECS, OLD_VERSION, ids);

  // 显式身份映射（代码变更 / 级别变化的唯一合法身份沿用通道）
  registry.registerIdentityMapping({
    fromCode: '110102',
    toCode: '110105',
    effectiveVersion: NEW_VERSION,
    reason: '夹具：官方代码调整（测试依据，非真实文件）',
    relationConfidence: 'confirmed',
    verificationStatus: 'verified',
    officialEvidence: '民函〔2024〕1号（夹具，非真实文件）',
  });
  registry.registerIdentityMapping({
    fromCode: '110103',
    toCode: '110106',
    effectiveVersion: NEW_VERSION,
    reason: '夹具：代码调整待核验',
    relationConfidence: 'probable',
    verificationStatus: 'pending',
  });
  registry.registerIdentityMapping({
    fromCode: '110110',
    fromLevel: 3,
    toCode: '110111',
    toLevel: 2,
    effectiveVersion: NEW_VERSION,
    reason: '夹具：撤县设市（测试依据，非真实文件）',
    relationConfidence: 'confirmed',
    verificationStatus: 'verified',
    officialEvidence: '民函〔2024〕2号（夹具，非真实文件）',
  });
  registry.registerIdentityMapping({
    fromCode: '110300',
    toCode: '110301',
    effectiveVersion: NEW_VERSION,
    reason: '夹具：市级代码调整（测试依据）',
    relationConfidence: 'confirmed',
    verificationStatus: 'verified',
  });

  const newRecords = resolveAll(NEW_SPECS, NEW_VERSION, newIds);

  const declared: DeclaredChange[] = [
    {
      changeType: 'merged',
      oldCodes: ['110116', '110117'],
      newCodes: ['110118'],
      evidence: [
        {
          kind: 'official_announcement',
          title: '夹具合并公告（非真实文件）',
          documentNumber: '民函〔2024〕3号（夹具）',
          note: 'Q1、Q2 合并设立 Q3',
        },
      ],
      note: '测试声明：合并',
    },
    {
      changeType: 'split',
      oldCodes: ['110119'],
      newCodes: ['110120', '110121'],
      evidence: [
        {
          kind: 'official_announcement',
          title: '夹具拆分公告（非真实文件）',
          note: 'R 拆分为 R1、R2',
        },
      ],
    },
    // ---- 以下四条应被拒绝 ----
    {
      changeType: 'code_changed',
      oldCodes: ['999999'],
      newCodes: ['110105'],
      evidence: [{ kind: 'official_announcement', note: '旧代码不存在' }],
    },
    {
      changeType: 'renamed',
      oldCodes: ['110101'],
      newCodes: ['110101'],
      evidence: [], // 缺依据
    },
    {
      changeType: 'merged',
      oldCodes: ['110104'],
      newCodes: ['110118'],
      evidence: [{ kind: 'official_announcement', note: '基数不符（旧侧仅 1 条）' }],
    },
    {
      changeType: 'code_changed',
      oldCodes: ['110116'],
      newCodes: ['110118'],
      evidence: [{ kind: 'official_announcement', note: '与已应用合并声明冲突' }],
    },
  ];

  return {
    oldVersion: OLD_VERSION,
    newVersion: NEW_VERSION,
    oldRecords,
    newRecords,
    identity: registry.toSnapshot(),
    declared,
    ids,
    newIds,
  };
}

/** 夹具预期统计（手工推导，供断言对照）
 *  注：升级县 J 撤县设市后隶属由 市B → 省A，故产生 代码+级别+隶属 三条变更。 */
export const EXPECTED = {
  oldTotal: 19,
  newTotal: 18,
  matched: 11,
  unchanged: 5,
  changedEntities: 6,
  cascadedParentCode: 1,
  totalChanges: 18,
  byType: {
    created: 3,
    revoked: 4,
    renamed: 1,
    code_changed: 4,
    parent_changed: 2,
    level_changed: 1,
    merged: 1,
    split: 1,
    uncertain: 1,
  },
  byLevel: { 1: 0, 2: 5, 3: 13, 4: 0 },
  pendingReview: 15,
  uncertain: 1,
  uncertainConfidence: 1,
  declaredApplied: 2,
  declaredRejected: 4,
} as const;