import type { RegionNode, SearchEntry, SearchResult } from '@/types/region';
import { namePinyin } from './pinyin.ts';

/**
 * 纯函数搜索模块：索引构建 + 匹配打分。
 * 与 Vue 解耦，便于在 Node 中做自动化验收测试。
 */

/** 加载时一次性构建扁平搜索索引（含拼音），避免每次输入递归遍历树 */
export function buildSearchIndex(provinces: RegionNode[]): SearchEntry[] {
  const entries: SearchEntry[] = [];
  const walk = (n: RegionNode, path: string[], provinceCode: string) => {
    const here = [...path, n.name];
    if (n.code) {
      const { full, initials } = namePinyin(n.name);
      entries.push({
        code: n.code,
        name: n.name,
        lowerName: n.name.toLowerCase(),
        py: full,
        initials,
        level: n.level,
        path: here,
        provinceCode,
        node: n,
      });
    }
    for (const c of n.children) walk(c, here, provinceCode);
  };
  for (const p of provinces) walk(p, [], p.code);
  return entries;
}

export type QueryKind = 'code' | 'latin' | 'han';

/** 归一化查询：去首尾空格、转小写、ü→v、拉丁查询去内部空格 */
export function normalizeQuery(raw: string): string {
  let kw = raw.trim().toLowerCase().replace(/ü/g, 'v');
  if (/^[a-z\s]+$/.test(kw)) kw = kw.replace(/\s+/g, '');
  return kw;
}

export function classifyQuery(kw: string): QueryKind {
  if (/^\d+$/.test(kw)) return 'code';
  if (/^[a-z]+$/.test(kw)) return 'latin';
  return 'han';
}

/** 单条索引匹配打分（0 表示不匹配） */
export function scoreEntry(e: SearchEntry, kw: string, kind: QueryKind): number {
  if (kind === 'code') {
    if (e.code === kw) return 120;
    if (e.code.startsWith(kw)) return 90;
    if (e.code.includes(kw)) return 55;
    return 0;
  }
  if (kind === 'latin') {
    if (e.initials === kw) return 105;
    if (e.py === kw) return 104;
    if (e.initials.startsWith(kw)) return 92;
    if (e.py.startsWith(kw)) return 88;
    if (e.py.includes(kw)) return 62;
    if (e.initials.includes(kw)) return 50;
    return 0;
  }
  // 中文（含混合）名称匹配
  if (e.lowerName === kw) return 110;
  if (e.lowerName.startsWith(kw)) return 85;
  if (e.lowerName.includes(kw)) return 65;
  return 0;
}

/**
 * 在预建索引上检索：线性扫描 + 打分排序 + 数量限制。
 * 级别越高（省级）越靠前，同分按代码稳定排序。
 */
export function searchEntries(
  index: SearchEntry[],
  rawQuery: string,
  limit = 50
): SearchResult[] {
  const kw = normalizeQuery(rawQuery);
  if (!kw) return [];
  const kind = classifyQuery(kw);
  const out: SearchResult[] = [];
  for (const e of index) {
    const base = scoreEntry(e, kw, kind);
    if (base > 0) {
      out.push({ ...e, score: base + (5 - e.level) * 2 });
    }
  }
  out.sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
  return out.slice(0, limit);
}