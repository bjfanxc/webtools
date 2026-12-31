/**
 * 差异空间聚合（第五阶段 · 地图可视化 · 纯函数）
 * ------------------------------------------------------------
 * 把 RegionDiffReport.changes 按代表记录所属省级行政区聚合，输出
 * 确定性 SpatialDiffReport，供 choropleth 填色 / 省份排名 / 联动筛选。
 *
 * 红线：
 *  - 不臆造归属：解析不到省份的变更计入 unmappedChanges。
 *  - 单归属不重复计数：Σ provinces.total == mappedChanges。
 *  - pending / uncertain 单独计数，不混入已确认口径。
 *  - 输出不含时间戳，排序不依赖 locale（同输入必同输出，可 deepEqual）。
 */
import type { RegionLevel } from '../types/region.ts';
import type { RegionRecord } from '../types/region-record.ts';
import { CHANGE_TYPES, type ChangeType } from '../types/region-change.ts';
import type { RegionDiffReport } from '../types/region-diff.ts';
import type { ProvinceSpatialStat, SpatialDiffReport } from '../types/region-spatial.ts';

/** 省级归属引用（代码 + 全称） */
export interface ProvinceRef {
  code: string;
  name: string;
}

const UNKNOWN: ProvinceRef = { code: '', name: '（未知）' };

function emptyByType(): Record<ChangeType, number> {
  const o = {} as Record<ChangeType, number>;
  for (const t of CHANGE_TYPES) o[t] = 0;
  return o;
}

function emptyByLevel(): Record<RegionLevel, number> {
  return { 1: 0, 2: 0, 3: 0, 4: 0 };
}

/** 记录引用取代表 id（数组取首个；null → ''） */
function primaryId(ref: string | string[] | null): string {
  if (ref === null) return '';
  return Array.isArray(ref) ? (ref[0] ?? '') : ref;
}

/**
 * 构建「记录 id → 省级归属」索引：沿 parentId/parentCode 上溯到 level=1
 * 祖先，取其 code/name。新版记录优先（同 id 覆盖旧版）。带环保护与记忆化。
 */
export function buildProvinceRefLookup(records: readonly RegionRecord[]): Map<string, ProvinceRef> {
  const byId = new Map<string, RegionRecord>();
  const byCode = new Map<string, RegionRecord>();
  for (const r of records) {
    byId.set(r.id, r);
    if (r.code !== '') byCode.set(r.code, r);
  }
  const memo = new Map<string, ProvinceRef>();
  const resolve = (r: RegionRecord, seen: Set<string>): ProvinceRef => {
    const cached = memo.get(r.id);
    if (cached) return cached;
    if (seen.has(r.id)) return UNKNOWN;
    seen.add(r.id);
    let ref: ProvinceRef;
    if (r.level === 1) {
      ref = { code: r.code, name: r.name };
    } else {
      const parent =
        (r.parentId ? byId.get(r.parentId) : undefined) ??
        (r.parentCode !== '' ? byCode.get(r.parentCode) : undefined) ??
        null;
      ref = parent ? resolve(parent, seen) : UNKNOWN;
    }
    memo.set(r.id, ref);
    return ref;
  };
  // 同 id 新旧记录共存时以最后出现者（新版）为准，避免省级更名后归属显示旧名
  const out = new Map<string, ProvinceRef>();
  for (const [id, r] of byId) out.set(id, resolve(r, new Set()));
  return out;
}

export interface SpatialInput {
  report: RegionDiffReport;
  oldRecords: readonly RegionRecord[];
  newRecords: readonly RegionRecord[];
}

/** 由差异报告 + 两版本 records 生成确定性空间分布报告 */
export function buildSpatialDiff(input: SpatialInput): SpatialDiffReport {
  const { report, oldRecords, newRecords } = input;
  // 新版优先合并（同 id 以新记录为准），与比较页 views 的口径一致
  const combined: RegionRecord[] = [...oldRecords];
  const newIds = new Set(newRecords.map((r) => r.id));
  const merged = combined.filter((r) => !newIds.has(r.id)).concat(newRecords);
  const lookup = buildProvinceRefLookup(merged);
  const byId = new Map<string, RegionRecord>(merged.map((r) => [r.id, r]));

  const provMap = new Map<string, ProvinceSpatialStat>();
  const ensure = (ref: ProvinceRef): ProvinceSpatialStat => {
    const key = ref.code || `name:${ref.name}`;
    let s = provMap.get(key);
    if (!s) {
      s = {
        provinceCode: ref.code,
        provinceName: ref.name,
        total: 0,
        byType: emptyByType(),
        byLevel: emptyByLevel(),
        pendingReview: 0,
        uncertain: 0,
      };
      provMap.set(key, s);
    }
    return s;
  };

  const byType = emptyByType();
  let mapped = 0;
  let unmapped = 0;

  for (const c of report.changes) {
    const nid = primaryId(c.newRecordId);
    const oid = primaryId(c.oldRecordId);
    const repId = nid || oid;
    const ref = (repId && lookup.get(repId)) || UNKNOWN;
    const rec = repId ? byId.get(repId) : undefined;
    const level: RegionLevel = (rec?.level ?? 1) as RegionLevel;

    byType[c.changeType] += 1;
    if (ref.code === '' && ref.name === UNKNOWN.name) {
      unmapped += 1;
      // 未知归属也保留一条聚合，便于 UI 提示「未归属」
      const s = ensure(UNKNOWN);
      s.total += 1;
      s.byType[c.changeType] += 1;
      s.byLevel[level] += 1;
      if (c.verificationStatus === 'pending') s.pendingReview += 1;
      if (c.changeType === 'uncertain') s.uncertain += 1;
      continue;
    }
    mapped += 1;
    const s = ensure(ref);
    s.total += 1;
    s.byType[c.changeType] += 1;
    s.byLevel[level] += 1;
    if (c.verificationStatus === 'pending') s.pendingReview += 1;
    if (c.changeType === 'uncertain') s.uncertain += 1;
  }

  // 确定性排序：有代码者按代码升序，未知（''）排最后
  const provinces = [...provMap.values()].sort((a, b) => {
    if (a.provinceCode === '' && b.provinceCode !== '') return 1;
    if (a.provinceCode !== '' && b.provinceCode === '') return -1;
    return a.provinceCode < b.provinceCode ? -1 : a.provinceCode > b.provinceCode ? 1 : 0;
  });

  const affected = provinces.filter((p) => p.total > 0 && p.provinceCode !== '').length;
  const max = provinces.reduce((m, p) => (p.provinceCode !== '' ? Math.max(m, p.total) : m), 0);

  return {
    oldVersion: report.oldVersion,
    newVersion: report.newVersion,
    provinces,
    totalChanges: report.changes.length,
    mappedChanges: mapped,
    unmappedChanges: unmapped,
    affectedProvinces: affected,
    maxProvinceTotal: Math.max(1, max),
    byType,
  };
}