import { computed, ref, watch } from 'vue';
import { useRegionStore } from '@/stores/region';
import type { SearchResult } from '@/types/region';

const MAX_RESULTS = 50;
const DEBOUNCE_MS = 120;

/**
 * 全局搜索：
 * - 基于加载时预处理的扁平索引，名称模糊匹配 + 代码前缀匹配
 * - 输入防抖，实时检索
 * - 结果按相关度排序，携带完整行政区划路径
 */
export function useRegionSearch() {
  const store = useRegionStore();
  const keyword = ref('');
  const debouncedKeyword = ref('');
  const activeIndex = ref(0);
  let timer: ReturnType<typeof setTimeout> | null = null;

  watch(keyword, (v) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      debouncedKeyword.value = v.trim();
      activeIndex.value = 0;
    }, DEBOUNCE_MS);
  });

  const results = computed<SearchResult[]>(() => {
    const kw = debouncedKeyword.value.toLowerCase();
    if (!kw) return [];
    const isCodeQuery = /^\d+$/.test(kw);
    const out: SearchResult[] = [];
    for (const entry of store.searchIndex) {
      let score = 0;
      if (isCodeQuery) {
        if (entry.code === kw) score = 120;
        else if (entry.code.startsWith(kw)) score = 90;
        else if (entry.code.includes(kw)) score = 55;
      } else {
        if (entry.lowerName === kw) score = 110;
        else if (entry.lowerName.startsWith(kw)) score = 85;
        else if (entry.lowerName.includes(kw)) score = 65;
      }
      if (score > 0) {
        // 级别越高（省级）越靠前，同级别按代码排序保证稳定
        score += (5 - entry.level) * 2;
        out.push({ ...entry, score });
      }
    }
    out.sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
    return out.slice(0, MAX_RESULTS);
  });

  const hasKeyword = computed(() => debouncedKeyword.value.length > 0);

  function select(result: SearchResult) {
    store.locate(result.code);
  }

  function clear() {
    keyword.value = '';
    debouncedKeyword.value = '';
    activeIndex.value = 0;
  }

  function moveActive(delta: number) {
    const len = results.value.length;
    if (!len) return;
    activeIndex.value = (activeIndex.value + delta + len) % len;
  }

  function selectActive() {
    const r = results.value[activeIndex.value];
    if (r) select(r);
  }

  return {
    keyword,
    debouncedKeyword,
    results,
    hasKeyword,
    activeIndex,
    select,
    clear,
    moveActive,
    selectActive,
  };
}