import { defineStore } from 'pinia';
import { computed, reactive, ref, shallowRef, nextTick } from 'vue';
import type {
  RegionDataset,
  RegionNode,
  RegionStats,
  SearchEntry,
} from '../types/region.ts';
import { buildSearchIndex } from '../utils/search.ts';

/**
 * 行政区划全局状态：
 * - 数据集由版本 store 经加载服务校验后注入（applyDataset），本 store 不做网络请求
 * - 节点索引 / 路径索引 / 搜索索引（每次注入一次性预处理）
 * - 展开状态集合（懒渲染：仅展开节点渲染下级）
 * - 搜索定位与高亮
 * - datasetRevision：每次注入递增，供搜索等局部状态感知"换数据"并自行重置
 */
export const useRegionStore = defineStore('region', () => {
  // 数据集与索引为静态只读数据，使用 shallowRef 避免对 4.2 万节点做深度响应式代理
  const dataset = shallowRef<RegionDataset | null>(null);
  /** 每次注入数据集递增：搜索框等局部状态据此清空关键词/结果 */
  const datasetRevision = ref(0);

  /** code -> 节点 */
  const nodeMap = new Map<string, RegionNode>();
  /** code -> 完整路径名称 */
  const pathMap = new Map<string, string[]>();
  /** code -> 所属省级代码 */
  const provinceCodeMap = new Map<string, string>();
  /** 搜索索引（扁平化全部节点，含拼音，加载时一次性预处理） */
  const searchIndex = shallowRef<SearchEntry[]>([]);

  /** 展开的节点代码集合 */
  const expanded = reactive(new Set<string>());
  /** 当前定位高亮的节点代码 */
  const highlightCode = ref('');
  /** 当前定位的省级卡片代码（卡片描边提示） */
  const locatedProvince = ref('');
  /** 详情抽屉 */
  const detailVisible = ref(false);
  const detailNode = shallowRef<RegionNode | null>(null);

  let highlightTimer: ReturnType<typeof setTimeout> | null = null;

  const provinces = computed(() => dataset.value?.provinces ?? []);
  const meta = computed(() => dataset.value?.meta ?? null);

  /** 统计数字由实际数据动态计算 */
  const stats = computed<RegionStats>(() => {
    const s: RegionStats = { province: 0, city: 0, county: 0, town: 0 };
    const walk = (n: RegionNode) => {
      if (n.level === 1) s.province++;
      else if (n.level === 2) s.city++;
      else if (n.level === 3) s.county++;
      else if (n.level === 4) s.town++;
      n.children.forEach(walk);
    };
    provinces.value.forEach(walk);
    return s;
  });

  function buildIndex() {
    nodeMap.clear();
    pathMap.clear();
    provinceCodeMap.clear();
    // 路径/父级索引覆盖全部节点（含无代码的"资料暂缺"节点）
    const walk = (n: RegionNode, path: string[], provinceCode: string) => {
      const here = [...path, n.name];
      nodeMap.set(n.code, n);
      pathMap.set(n.code, here);
      provinceCodeMap.set(n.code, provinceCode);
      n.children.forEach((c) => walk(c, here, provinceCode));
    };
    provinces.value.forEach((p) => walk(p, [], p.code));
    // 搜索索引（含拼音）由纯函数模块一次性构建
    searchIndex.value = buildSearchIndex(provinces.value);
  }

  /** 窄屏（移动端）判定：仅用于默认展开深度，不涉及数据语义 */
  function isCompactViewport(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 768px)').matches
    );
  }

  /**
   * 默认展开深度：
   * - 桌面端：省级 + 地级（县级可见，乡级按需展开，避免一次性渲染数万节点）
   * - 移动端（≤768px）：仅展开到省级（直接显示地级列表），县级及以下按需点开，
   *   避免 34 省 × 数百市县全量挂载 DOM 造成超长页面与滚动卡顿。
   */
  function applyDefaultExpansion() {
    expanded.clear();
    const compact = isCompactViewport();
    const maxExpandLevel = compact ? 1 : 2;
    const walk = (n: RegionNode) => {
      if (n.level <= maxExpandLevel && n.children.length) {
        expanded.add(n.code);
      }
      if (n.level < maxExpandLevel) n.children.forEach(walk);
    };
    provinces.value.forEach(walk);
  }

  /**
   * 注入已通过校验的数据集（版本 store 唯一入口）：
   * 重建全部索引 + 恢复默认展开 + 清空定位/高亮/详情 + revision 递增。
   * 切换版本失败时版本 store 不调用本函数，旧数据与交互状态完整保留。
   */
  function applyDataset(next: RegionDataset) {
    dataset.value = next;
    buildIndex();
    applyDefaultExpansion();
    if (highlightTimer) {
      clearTimeout(highlightTimer);
      highlightTimer = null;
    }
    highlightCode.value = '';
    locatedProvince.value = '';
    detailVisible.value = false;
    detailNode.value = null;
    datasetRevision.value++;
  }

  /** 清空数据集（重试前回到空态） */
  function resetDataset() {
    dataset.value = null;
    searchIndex.value = [];
    nodeMap.clear();
    pathMap.clear();
    provinceCodeMap.clear();
    expanded.clear();
    highlightCode.value = '';
    locatedProvince.value = '';
    detailVisible.value = false;
    detailNode.value = null;
    datasetRevision.value++;
  }

  function isExpanded(code: string): boolean {
    return expanded.has(code);
  }

  function toggle(code: string) {
    if (expanded.has(code)) expanded.delete(code);
    else expanded.add(code);
  }

  function expand(code: string) {
    expanded.add(code);
  }

  /** 全部展开：展开至县级（乡级节点数量巨大，按需单独展开，保证滚动流畅） */
  function expandAll() {
    const walk = (n: RegionNode) => {
      if (n.level < 3 && n.children.length) expanded.add(n.code);
      if (n.level < 3) n.children.forEach(walk);
    };
    provinces.value.forEach(walk);
  }

  /** 全部折叠：保留省级展开（卡片仍显示地级列表），折叠地级及以下 */
  function collapseAll() {
    for (const code of [...expanded]) {
      const n = nodeMap.get(code);
      if (!n || n.level !== 1) expanded.delete(code);
    }
  }

  function provinceCodeOf(code: string): string {
    return provinceCodeMap.get(code) ?? '';
  }

  function pathOf(code: string): string[] {
    return pathMap.get(code) ?? [];
  }

  function parentOf(code: string): RegionNode | null {
    const n = nodeMap.get(code);
    if (!n) return null;
    return nodeMap.get(n.parentCode) ?? null;
  }

  /** 搜索定位：展开上级链路 -> 滚动到节点 -> 高亮 */
  async function locate(code: string) {
    const n = nodeMap.get(code);
    if (!n) return;
    // 展开所有上级
    let cur: RegionNode | null = n;
    while (cur && cur.parentCode && cur.parentCode !== '100000') {
      const parent = nodeMap.get(cur.parentCode);
      if (!parent) break;
      expanded.add(parent.code);
      cur = parent;
    }
    const provinceCode = provinceCodeOf(code);
    locatedProvince.value = provinceCode;
    highlightCode.value = code;

    await nextTick();
    requestAnimationFrame(() => {
      const el = document.getElementById(`node-${code}`);
      const card = document.getElementById(`card-${provinceCode}`);
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    if (highlightTimer) clearTimeout(highlightTimer);
    highlightTimer = setTimeout(() => {
      highlightCode.value = '';
      locatedProvince.value = '';
    }, 2000);
  }

  /** 省份快速锚点：高亮并滚动到对应省级卡片 */
  function locateProvince(code: string) {
    const card = document.getElementById(`card-${code}`);
    if (!card) return;
    locatedProvince.value = code;
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (highlightTimer) clearTimeout(highlightTimer);
    highlightTimer = setTimeout(() => {
      locatedProvince.value = '';
    }, 2000);
  }

  function openDetail(node: RegionNode) {
    detailNode.value = node;
    detailVisible.value = true;
  }

  return {
    dataset,
    datasetRevision,
    provinces,
    meta,
    stats,
    searchIndex,
    expanded,
    highlightCode,
    locatedProvince,
    detailVisible,
    detailNode,
    applyDataset,
    resetDataset,
    isExpanded,
    toggle,
    expand,
    expandAll,
    collapseAll,
    locate,
    locateProvince,
    openDetail,
    provinceCodeOf,
    pathOf,
    parentOf,
    nodeMap,
  };
});