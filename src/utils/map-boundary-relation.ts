/**
 * 地图边界 ↔ 行政区划代码关联器（纯函数，可审核、可追溯）
 * ------------------------------------------------------------
 * 红线：
 *  - 优先使用行政区划代码匹配，禁止把「名称模糊匹配」直接认定为准确关联；
 *  - 服务商 adcode 与民政部 MCA 代码严格区分，只有显式转换规则命中且名称
 *    完全一致时才可标记 verified，否则降为 pending 并记录证据；
 *  - 同一版本内一对多 / 多对一关联全部形成 error 问题清单，不静默选择。
 */
import type {
  BoundarySourceStandard,
  MapBoundaryRelation,
  MapMatchType,
  MapReviewStatus,
  MapValidationIssue,
} from '../types/map-boundary.ts';
import type { RegionRecord } from '../types/region-record.ts';
import type { CodeStandard } from '../types/region-standard.ts';
import type { RegionLevel } from '../types/region.ts';
import { CodeStandard as CS } from '../types/region-standard.ts';

export interface BoundaryCandidate {
  boundaryId: string;
  sourceCode: string;
  sourceCodeStandard: BoundarySourceStandard;
  name: string;
  level: RegionLevel;
  checksum?: string;
}

export interface CodeConversionRule {
  id: string;
  from: BoundarySourceStandard;
  to: CodeStandard;
  levels: readonly RegionLevel[];
  transform: (code: string) => string;
  evidence: string;
  requireNameMatch: boolean;
  confidence: number;
}

/**
 * 显式代码标准转换规则表。
 * 只登记经抽样核验、口径一致的规则；NBS 12 位 → MCA 6 位严禁自动转换。
 */
export const CODE_CONVERSION_RULES: readonly CodeConversionRule[] = [
  {
    id: 'amap_adcode_6_to_mca_6',
    from: 'amap_adcode',
    to: CS.MCA,
    levels: [1, 2, 3],
    transform: (code) => (/^\d{6}$/.test(code) ? code : ''),
    evidence: '高德 Web服务行政区域 adcode 与民政部 GB/T 2260 六级代码抽样核验一致；仅作显式转换并保留双方代码',
    requireNameMatch: true,
    confidence: 0.9,
  },
];

export interface RelationBuildResult {
  relations: MapBoundaryRelation[];
  issues: MapValidationIssue[];
  stats: {
    totalRecords: number;
    totalBoundaries: number;
    matchedByCode: number;
    matchedByConversion: number;
    nameCandidates: number;
    unmatchedRecords: number;
    unmatchedBoundaries: number;
    conflictOneToMany: number;
    conflictManyToOne: number;
    pendingReview: number;
  };
  /** 无法确认关联的问题清单（含代码与名称） */
  problemList: Array<{ kind: 'unmatched_record' | 'unmatched_boundary' | 'conflict' | 'pending'; code: string; name: string; detail: string }>;
}

function issue(severity: 'error' | 'warning', code: string, message: string, regionCode?: string, boundaryId?: string): MapValidationIssue {
  return { severity, code, message, regionCode, boundaryId };
}

/** 名称严格相等（去空白，不做模糊相似度） */
function nameEquals(a: string, b: string): boolean {
  return a.replace(/\s+/g, '') === b.replace(/\s+/g, '') && a.trim().length > 0;
}

/**
 * 构建关联与问题清单。
 * 输入 records 为单一行政区划年度版本的 RegionRecord[]；
 * boundaries 为单一地图版本的边界候选列表。
 */
export function buildMapBoundaryRelations(
  records: RegionRecord[],
  boundaries: BoundaryCandidate[]
): RelationBuildResult {
  const issues: MapValidationIssue[] = [];
  const problemList: RelationBuildResult['problemList'] = [];
  const draft: MapBoundaryRelation[] = [];

  const byCode = new Map<string, RegionRecord[]>();
  for (const r of records) {
    if (!r.code || !r.id) continue;
    const key = `${r.codeStandard}|${r.code}`;
    const arr = byCode.get(key) ?? [];
    arr.push(r);
    byCode.set(key, arr);
  }

  const usedBoundary = new Set<string>();
  const usedRegion = new Set<string>();

  for (const b of boundaries) {
    // 统一走显式代码标准转换规则，不把服务商 adcode 视为民政部代码
    const rule = CODE_CONVERSION_RULES.find(
      (r) => r.from === b.sourceCodeStandard && r.levels.includes(b.level)
    );
    const converted = rule ? rule.transform(b.sourceCode) : '';
    const ruleMatch = Boolean(rule && converted && byCode.get(`${rule.to}|${converted}`)?.length);

    let candidates: RegionRecord[] = [];
    let matchType: MapMatchType = 'unmatched';
    let evidence: string[] = [];
    let confidence = 0;
    let reviewStatus: MapReviewStatus = 'pending';

    if (ruleMatch && rule) {
      candidates = byCode.get(`${rule.to}|${converted}`) ?? [];
      matchType = 'code_converted';
      confidence = rule.confidence;
      evidence = [rule.id, rule.evidence, `转换 ${b.sourceCode} → ${converted}`];
    }

    if (candidates.length > 0) {
      // 名称一致性决定审核状态：名称不符或同代码多记录均需人工审核
      for (const r of candidates) {
        const nameOk = nameEquals(r.name, b.name);
        if (rule?.requireNameMatch && !nameOk) {
          confidence = Math.min(confidence, 0.6);
          reviewStatus = 'pending';
          evidence.push(`名称不一致：民政部「${r.name}」 vs 服务商「${b.name}」`);
        } else if (candidates.length > 1) {
          reviewStatus = 'pending';
          confidence = Math.min(confidence, 0.7);
          evidence.push(`同一代码命中 ${candidates.length} 条行政区划记录，需人工确认`);
        } else if (nameOk || !rule?.requireNameMatch) {
          reviewStatus = 'verified';
          if (!nameOk) evidence.push(`名称不一致（代码已精确匹配）：民政部「${r.name}」 vs 服务商「${b.name}」`);
        } else {
          reviewStatus = 'pending';
        }
        draft.push({
          regionId: r.id,
          regionCode: r.code,
          boundaryId: b.boundaryId,
          sourceCode: b.sourceCode,
          matchType,
          matchConfidence: confidence,
          reviewStatus,
          evidence,
        });
      }
      continue;
    }

    // 仅名称候选：低置信度 + pending，绝不 verified
    // 允许「民政部代码资料暂缺」的记录进入名称候选（低置信度 + pending），但绝不自造代码或直接认定
    const sameName = records.filter(
      (r) => r.level === b.level && nameEquals(r.name, b.name)
    );
    if (sameName.length === 1) {
      const r = sameName[0];
      draft.push({
        regionId: r.id,
        regionCode: r.code,
        boundaryId: b.boundaryId,
        sourceCode: b.sourceCode,
        matchType: 'name_candidate',
        matchConfidence: 0.45,
        reviewStatus: 'pending',
        evidence: [
          r.code
            ? `仅名称相同（${r.name}），服务商代码 ${b.sourceCode} ≠ 民政部 ${r.code}，禁止直接认定`
            : `民政部代码资料暂缺（code=''），仅名称相同「${r.name}」，不自造代码，待人工核验`,
        ],
      });
      issues.push(
        issue('warning', 'NAME_ONLY_CANDIDATE', `名称候选待人工核验：${b.name}（${b.sourceCode} ↔ ${r.code}）`, r.code, b.boundaryId)
      );
      problemList.push({
        kind: 'pending',
        code: b.sourceCode,
        name: b.name,
        detail: `名称候选待审，民政部代码 ${r.code}`,
      });
    } else {
      issues.push(
        issue('error', 'UNMATCHED_BOUNDARY', `边界无法关联：${b.name}（${b.sourceCode}，同名候选 ${sameName.length} 个）`, undefined, b.boundaryId)
      );
      problemList.push({ kind: 'unmatched_boundary', code: b.sourceCode, name: b.name, detail: '无可靠关联' });
    }
  }

  // 同版本冲突检测：一个 regionId 多个边界（一对多）；一个 boundaryId 多个 regionId（多对一）
  const byRegion = new Map<string, MapBoundaryRelation[]>();
  const byBoundary = new Map<string, MapBoundaryRelation[]>();
  for (const rel of draft) {
    if (!rel.regionId) continue;
    const arr = byRegion.get(rel.regionId) ?? [];
    arr.push(rel);
    byRegion.set(rel.regionId, arr);
    const barr = byBoundary.get(rel.boundaryId) ?? [];
    barr.push(rel);
    byBoundary.set(rel.boundaryId, barr);
  }

  let conflictOneToMany = 0;
  let conflictManyToOne = 0;
  for (const [regionId, arr] of byRegion) {
    if (arr.length <= 1) continue;
    conflictOneToMany++;
    arr.sort((a, b) =>
      b.matchConfidence - a.matchConfidence ||
      (a.reviewStatus === 'verified' ? -1 : 1) - (b.reviewStatus === 'verified' ? -1 : 1) ||
      (a.boundaryId < b.boundaryId ? -1 : a.boundaryId > b.boundaryId ? 1 : 0)
    );
    for (const extra of arr.slice(1)) {
      extra.reviewStatus = 'rejected';
      extra.evidence.push('一对多冲突：同 regionId 关联多个边界，已拒绝');
      issues.push(
        issue('error', 'CONFLICT_ONE_TO_MANY', `一对多关联冲突：regionId=${regionId} 命中 ${arr.length} 个边界`, extra.regionCode, extra.boundaryId)
      );
      problemList.push({ kind: 'conflict', code: extra.regionCode || extra.sourceCode, name: '', detail: `一对多关联冲突：${extra.boundaryId}` });
    }
  }
  for (const [boundaryId, arr] of byBoundary) {
    if (arr.length <= 1) continue;
    conflictManyToOne++;
    arr.sort((a, b) => (a.regionId < b.regionId ? -1 : a.regionId > b.regionId ? 1 : 0));
    for (const extra of arr.slice(1)) {
      extra.reviewStatus = 'rejected';
      extra.evidence.push('多对一冲突：同 boundaryId 关联多个行政区划记录，已拒绝');
      issues.push(
        issue('error', 'CONFLICT_MANY_TO_ONE', `多对一关联冲突：${boundaryId} 命中 ${arr.length} 条记录`, extra.regionCode, boundaryId)
      );
      problemList.push({ kind: 'conflict', code: extra.regionCode || extra.sourceCode, name: '', detail: `多对一关联冲突：${boundaryId}` });
    }
  }

  const relations = draft.filter((r) => r.reviewStatus !== 'rejected');
  for (const r of relations) {
    usedRegion.add(r.regionId);
    usedBoundary.add(r.boundaryId);
  }
  for (const r of records) {
    if (r.code && r.id && !usedRegion.has(r.id)) {
      issues.push(issue('warning', 'UNMATCHED_RECORD', `行政区划记录暂无对应边界：${r.name}（${r.code}）`, r.code));
      problemList.push({ kind: 'unmatched_record', code: r.code, name: r.name, detail: '无任何边界关联候选' });
    }
  }

  return {
    relations,
    issues,
    problemList,
    stats: {
      totalRecords: records.length,
      totalBoundaries: boundaries.length,
      matchedByCode: relations.filter((r) => r.matchType === 'code_exact' && r.reviewStatus === 'verified').length,
      matchedByConversion: relations.filter((r) => r.matchType === 'code_converted' && r.reviewStatus === 'verified').length,
      nameCandidates: relations.filter((r) => r.matchType === 'name_candidate').length,
      unmatchedRecords: records.filter((r) => r.code && r.id && !usedRegion.has(r.id)).length,
      unmatchedBoundaries: boundaries.filter((b) => !usedBoundary.has(b.boundaryId)).length,
      conflictOneToMany,
      conflictManyToOne,
      pendingReview: relations.filter((r) => r.reviewStatus === 'pending').length,
    },
  };
}
