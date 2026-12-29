import { defineStore } from 'pinia';
import { computed, reactive, ref, nextTick } from 'vue';
import axios from 'axios';
import type {
  RegionDataset,
  RegionNode,
  RegionStats,
  SearchEntry,
} from '@/types/region';

/**
 * 行政区划全局状态：
 * - 数据集加载（运行时 fetch JSON，数据更新无需改前端代码）
 * - 节点索引 / 路径索引 / 搜索索引（一次预处理）
 * - 展开状态集合（懒渲染：仅展开节点渲染下级）
 * - 搜索定位与高亮
 */
export const useRegionStore = defineStore('region', () => {
  const dataset = ref<RegionDataset | null>(null);
  const loading = ref(false);
  const loadError = ref('');

  /** code -> 节点 */
  const nodeMap = new Map<string, RegionNode>();
  /** code -> 完整路径名称 */
  const pathMap = new Map<string, string[]>();
  /** code -> 所属省级代码 */
  const provinceCodeMap = new Map<string, string>();
  /** 搜索索引（扁平化全部节点） */
  const searchIndex = ref<SearchEntry[]>([]);

  /** 展开的节点代码集合 */
  const expanded = reactive(new Set<string>());
  /** 当前定位高亮的节点代码 */
  const highlightCode = ref('');
  /** 当前定位的省级卡片代码（卡片描边提示） */
  const locatedProvince = ref('');
  /** 详情抽屉 */
  const detailVisible = ref(false);
  const detailNode = ref<RegionNode | null>(null);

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
    const entries: SearchEntry[] = [];
    const walk = (n: RegionNode, path: string[], provinceCode: string) => {
      const here = [...path, n.name];
      nodeMap.set(n.code, n);
      pathMap.set(n.code, here);
      provinceCodeMap.set(n.code, provinceCode);
      if (n.code) {
        entries.push({
          code: n.code,
          name: n.name,
          lowerName: n.name.toLowerCase(),
          level: n.level,
          path: here,
          provinceCode,
          node: n,
        });
      }
      n.children.forEach((c) => walk(c, here, provinceCode));
    };
    provinces.value.forEach((p) => walk(p, [], p.code));
    searchIndex.value = entries;
  }

  /** 默认展开深度：省级 + 地级（县级可见，乡级按需展开，避免一次性渲染数万节点） */
  function applyDefaultExpansion() {
    expanded.clear();
    const walk = (n: RegionNode) => {
      if (n.level === 1 || n.level === 2) {
        if (n.children.length) expanded.add(n.code);
      }
      if (n.level < 3) n.children.forEach(walk);
    };
    provinces.value.forEach(walk);
  }

  async function loadDataset() {
    if (dataset.value) return;
    loading.value = true;
    loadError.value = '';
    try {
      const { data } = await axios.get<RegionDataset>(
        `${import.meta.env.BASE_URL}data/region-data.json`,
        { timeout: 30000 }
      );
      dataset.value = data;
      buildIndex();
      applyDefaultExpansion();
    } catch (err) {
      loadError.value =
        err instanceof Error ? err.message : '数据加载失败，请检查网络后重试';
    } finally {
      loading.value = false;
    }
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
    }, 3000);
  }

  function openDetail(node: RegionNode) {
    detailNode.value = node;
    detailVisible.value = true;
  }

  return {
    dataset,
    loading,
    loadError,
    provinces,
    meta,
    stats,
    searchIndex,
    expanded,
    highlightCode,
    locatedProvince,
    detailVisible,
    detailNode,
    loadDataset,
    isExpanded,
    toggle,
    expand,
    expandAll,
    collapseAll,
    locate,
    openDetail,
    provinceCodeOf,
    pathOf,
    parentOf,
    nodeMap,
  };
});