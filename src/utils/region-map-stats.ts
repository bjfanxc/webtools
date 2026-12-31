/**
 * 当前版本行政区划地图统计（纯函数）
 * ------------------------------------------------------------
 * 从当前版本的 RegionNode 省级树汇总各省下级规模，供行政区划地图
 * 分级填色与点击下钻展示。只读、确定性、不臆造缺失资料。
 *
 * 红线：
 *  - 台湾省在民政部数据中代码为空（资料暂缺），不补代码、不编造下级；
 *  - 统计覆盖范围以当前版本真实节点为准，缺失明确标识。
 */
import type { RegionNode } from '../types/region.ts';

export interface CityMapStat {
  code: string;
  name: string;
  countyCount: number;
  townCount: number;
  status: RegionNode['status'];
}

export interface ProvinceMapStat {
  /** 民政部省级代码；台湾省为空字符串（资料暂缺） */
  code: string;
  name: string;
  status: RegionNode['status'];
  /** 资料暂缺（如台湾省）时为 true，不参与分级填色 */
  missingData: boolean;
  cityCount: number;
  countyCount: number;
  townCount: number;
  /** 下级节点总数（不含省级自身） */
  subTotal: number;
  cities: CityMapStat[];
}

export interface RegionMapStats {
  provinces: ProvinceMapStat[];
  byCode: Map<string, ProvinceMapStat>;
  byName: Map<string, ProvinceMapStat>;
  totalCities: number;
  totalCounties: number;
  totalTowns: number;
  maxSubTotal: number;
  /** 资料暂缺的省份名称 */
  missingProvinces: string[];
}

export type MapMetric = 'subTotal' | 'cityCount' | 'countyCount';

export const MAP_METRIC_LABELS: Record<MapMetric, string> = {
  subTotal: '下级总数',
  cityCount: '地级单位',
  countyCount: '县级单位',
};

/** 由当前版本省级树构建确定性地图统计 */
export function buildRegionMapStats(provinces: readonly RegionNode[]): RegionMapStats {
  const out: ProvinceMapStat[] = [];
  let totalCities = 0;
  let totalCounties = 0;
  let totalTowns = 0;
  let maxSubTotal = 0;

  for (const p of provinces) {
    const cities: CityMapStat[] = [];
    let countyCount = 0;
    let townCount = 0;
    for (const c of p.children) {
      let cc = 0;
      let tc = 0;
      for (const county of c.children) {
        cc++;
        tc += county.children.length;
      }
      countyCount += cc;
      townCount += tc;
      cities.push({ code: c.code, name: c.name, countyCount: cc, townCount: tc, status: c.status });
    }
    const subTotal = p.children.length + countyCount + townCount;
    const missingData = p.status === 'missing' || p.code === '';
    const stat: ProvinceMapStat = {
      code: p.code,
      name: p.name,
      status: p.status,
      missingData,
      cityCount: p.children.length,
      countyCount,
      townCount,
      subTotal,
      cities,
    };
    out.push(stat);
    if (!missingData) {
      totalCities += stat.cityCount;
      totalCounties += countyCount;
      totalTowns += townCount;
      maxSubTotal = Math.max(maxSubTotal, subTotal);
    }
  }

  // 确定性排序：有代码者按代码升序，无代码（资料暂缺）排最后
  out.sort((a, b) => {
    if (!a.code && b.code) return 1;
    if (a.code && !b.code) return -1;
    return a.code < b.code ? -1 : a.code > b.code ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });

  const byCode = new Map<string, ProvinceMapStat>();
  const byName = new Map<string, ProvinceMapStat>();
  for (const s of out) {
    if (s.code) byCode.set(s.code, s);
    byName.set(s.name, s);
  }

  return {
    provinces: out,
    byCode,
    byName,
    totalCities,
    totalCounties,
    totalTowns,
    maxSubTotal: Math.max(1, maxSubTotal),
    missingProvinces: out.filter((s) => s.missingData).map((s) => s.name),
  };
}

/** 下钻各级通用统计项（均按当前版本真实展示树统计，不混用顶层官方口径） */
export interface DivisionStat {
  code: string;
  name: string;
  level: 1 | 2 | 3;
  childCount: number;
  grandChildCount: number;
  subTotal: number;
  missingData: boolean;
}
export interface DivisionMapStats {
  items: DivisionStat[];
  byCode: Map<string, DivisionStat>;
  byName: Map<string, DivisionStat>;
  maxSubTotal: number;
}

/** 构建省 / 地 / 县三级下钻统计（与当前版本真实节点一致） */
export function buildDivisionMapStats(
  provinces: readonly RegionNode[],
  level: 1 | 2 | 3,
  provinceCode = '',
  cityCode = ''
): DivisionMapStats {
  let nodes: readonly RegionNode[] = [];
  if (level === 1) {
    nodes = provinces;
  } else {
    const province = provinces.find((p) => p.code === provinceCode);
    if (province) {
      nodes = level === 2 ? province.children : (province.children.find((c) => c.code === cityCode)?.children ?? []);
    }
  }
  const items: DivisionStat[] = nodes.map((n) => {
    const childCount = n.children.length;
    const grandChildCount = n.children.reduce((sum, c) => sum + c.children.length, 0);
    return {
      code: n.code,
      name: n.name,
      level,
      childCount,
      grandChildCount,
      subTotal: childCount + grandChildCount,
      missingData: n.status === 'missing' || n.code === '',
    };
  });
  items.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const byCode = new Map<string, DivisionStat>();
  const byName = new Map<string, DivisionStat>();
  for (const s of items) {
    if (s.code) byCode.set(s.code, s);
    byName.set(s.name, s);
  }
  return {
    items,
    byCode,
    byName,
    maxSubTotal: Math.max(1, ...items.filter((i) => !i.missingData).map((i) => i.subTotal)),
  };
}
