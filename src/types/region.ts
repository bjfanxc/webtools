/** 行政区划级别：1 省级 / 2 地级 / 3 县级 / 4 乡级 */
export type RegionLevel = 1 | 2 | 3 | 4;

/** 行政区划节点（标准数据结构） */
export interface RegionNode {
  /** 行政区划代码：省/地/县 6 位，乡级 9 位；数据暂缺时为空字符串 */
  code: string;
  /** 行政区划名称 */
  name: string;
  /** 行政区划级别 */
  level: RegionLevel;
  /** 上级行政区划代码；100000 表示全国根节点 */
  parentCode: string;
  /** 建制类型（直辖市/地级市/市辖区/县/自治县等，来自官方数据） */
  type: string;
  /** 有效状态：active 正常 / missing 数据暂缺 */
  status: 'active' | 'missing';
  /** 下级行政区划 */
  children: RegionNode[];
}

/** 数据集元信息 */
export interface RegionMeta {
  source: string;
  sourceUrl: string;
  standard: string;
  version: string;
  /** 数据截止日期 */
  dataAsOf: string;
  /** 官方发布时间 */
  publishedAt: string;
  /** 本地抓取时间 */
  fetchedAt: string;
  codeRule: string;
  notes: string[];
}

/** 各级行政区划数量统计（由实际数据动态计算） */
export interface RegionStats {
  province: number;
  city: number;
  county: number;
  town: number;
}

/** 完整数据集 */
export interface RegionDataset {
  meta: RegionMeta;
  stats: RegionStats;
  provinces: RegionNode[];
}

/** 搜索索引条目 */
export interface SearchEntry {
  code: string;
  name: string;
  /** 小写名称，用于模糊匹配 */
  lowerName: string;
  /** 全拼（无声调、ü→v），如 beijingshi */
  py: string;
  /** 拼音首字母，如 bjs */
  initials: string;
  level: RegionLevel;
  /** 完整路径名称（不含全国），如 ["河北省","石家庄市","长安区"] */
  path: string[];
  /** 所属省级代码，用于卡片定位 */
  provinceCode: string;
  node: RegionNode;
}

/** 搜索结果（附加匹配得分） */
export interface SearchResult extends SearchEntry {
  score: number;
}

/** 关键词高亮分段 */
export interface HighlightPart {
  text: string;
  hit: boolean;
}