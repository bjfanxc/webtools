/**
 * 地图代码关联器测试（合成夹具均为「非真实数据」）
 * 覆盖：代码关联、显式标准转换、禁止名称模糊认定、无匹配记录/边界、
 * 一对多与多对一冲突。
 * 运行：node --experimental-strip-types tests/maps/map-boundary-relation.test.ts
 */
import { buildMapBoundaryRelations, CODE_CONVERSION_RULES, type BoundaryCandidate } from '../../src/utils/map-boundary-relation.ts';
import { CodeStandard } from '../../src/types/region-standard.ts';
import type { RegionRecord } from '../../src/types/region-record.ts';
import { createAsyncSuite } from '../versions/_helpers.ts';

const suite = createAsyncSuite('地图代码关联器（合成夹具，非真实数据）');

function rec(id: string, code: string, name: string, level: 1 | 2 | 3 = 3): RegionRecord {
  return {
    id,
    code,
    name,
    level,
    parentCode: level === 1 ? '100000' : code.slice(0, 4) + '00',
    parentId: level === 1 ? null : 'rgn_parent',
    source: '合成数据源（非真实数据）',
    sourceVersion: 'FIXTURE-ONLY',
    codeStandard: CodeStandard.MCA,
    effectiveDate: '2025-12-31',
    status: 'active',
    completeness: 'complete',
    type: '合成类型',
  };
}
function cand(boundaryId: string, sourceCode: string, name: string, level: 1 | 2 | 3 = 3): BoundaryCandidate {
  return { boundaryId, sourceCode, sourceCodeStandard: 'amap_adcode', name, level };
}

const records = [
  rec('rgn_a', '110101', '甲区'),
  rec('rgn_b', '110102', '乙区'),
  rec('rgn_c', '110103', '丙县'),
  rec('rgn_d', '110104', '丁市'),
];
const boundaries = [
  cand('bnd_a', '110101', '甲区'),
  cand('bnd_b', '110102', '乙区改名'), // 代码一致、名称不一致 → pending
  cand('bnd_x', '999999', '新增边界'), // 无匹配
  cand('bnd_c', '110103', '丙县'),
];

const res = buildMapBoundaryRelations(records, boundaries);

// 1. 代码优先匹配 + 显式转换规则
await suite.equal('显式转换规则存在', CODE_CONVERSION_RULES.length >= 1, true);
await suite.equal('代码转换且名称一致 → verified', res.relations.find((r) => r.boundaryId === 'bnd_a')?.reviewStatus, 'verified');
await suite.equal('匹配类型为显式代码转换', res.relations.find((r) => r.boundaryId === 'bnd_a')?.matchType, 'code_converted');
await suite.equal('转换置信度 ≤0.9', (res.relations.find((r) => r.boundaryId === 'bnd_a')?.matchConfidence ?? 1) <= 0.9, true);
await suite.equal('证据可追溯', (res.relations.find((r) => r.boundaryId === 'bnd_a')?.evidence.length ?? 0) >= 2, true);
await suite.equal('代码一致但名称不符 → pending', res.relations.find((r) => r.boundaryId === 'bnd_b')?.reviewStatus, 'pending');
await suite.equal('名称不符证据已记录', res.relations.some((r) => r.boundaryId === 'bnd_b' && r.evidence.some((e) => e.includes('名称不一致'))), true);

// 2. 名称候选绝不直接认定
const nameOnly = buildMapBoundaryRelations(
  [rec('rgn_n', '110199', '同名县')],
  [cand('bnd_n', '220199', '同名县')]
);
const nr = nameOnly.relations.find((r) => r.boundaryId === 'bnd_n');
await suite.equal('仅名称相同仍生成候选', nr?.matchType, 'name_candidate');
await suite.equal('名称候选必须 pending', nr?.reviewStatus, 'pending');
await suite.equal('名称候选置信度 ≤0.5', (nr?.matchConfidence ?? 1) <= 0.5, true);
await suite.equal('名称候选告警', nameOnly.issues.some((i) => i.code === 'NAME_ONLY_CANDIDATE'), true);

// 3. 无匹配记录与边界
await suite.equal('无匹配边界记录问题', res.issues.some((i) => i.code === 'UNMATCHED_BOUNDARY' && i.boundaryId === 'bnd_x'), true);
await suite.equal('无匹配行政区划记录问题', res.issues.some((i) => i.code === 'UNMATCHED_RECORD' && i.regionCode === '110104'), true);
await suite.equal('统计：无匹配边界 1', res.stats.unmatchedBoundaries, 1);
await suite.equal('统计：无匹配记录 1', res.stats.unmatchedRecords, 1);
await suite.equal('问题清单含未匹配项', res.problemList.some((p) => p.kind === 'unmatched_boundary'), true);

// 4. 一对多冲突（同一 regionId 两条边界）
const oneToMany = buildMapBoundaryRelations(
  [rec('rgn_a', '110101', '甲区')],
  [cand('bnd_1', '110101', '甲区'), cand('bnd_2', '110101', '甲区')]
);
await suite.equal('一对多冲突报错', oneToMany.issues.some((i) => i.code === 'CONFLICT_ONE_TO_MANY'), true);
await suite.equal('一对多冲突计数', oneToMany.stats.conflictOneToMany, 1);
await suite.equal('只保留 1 条有效关联', oneToMany.relations.length, 1);

// 5. 多对一冲突（同一 boundaryId 关联两个 regionId）
const manyToOne = buildMapBoundaryRelations(
  [rec('rgn_a', '110101', '甲区'), rec('rgn_b', '110101', '甲区')],
  [cand('bnd_same', '110101', '甲区')]
);
await suite.equal('多对一冲突报错', manyToOne.issues.some((i) => i.code === 'CONFLICT_MANY_TO_ONE'), true);
await suite.equal('多对一冲突计数', manyToOne.stats.conflictManyToOne, 1);
await suite.equal('多对一只保留 1 条关联', manyToOne.relations.length, 1);

// 6. 禁止名称模糊匹配（同名多于 1 个时不产生候选）
const ambiguous = buildMapBoundaryRelations(
  [rec('rgn_1', '110101', '重名'), rec('rgn_2', '110102', '重名')],
  [cand('bnd_amb', '220199', '重名')]
);
await suite.equal('同名多义不产生候选', ambiguous.relations.length, 0);
await suite.equal('同名多义记无匹配错误', ambiguous.issues.some((i) => i.code === 'UNMATCHED_BOUNDARY'), true);

suite.finish();
