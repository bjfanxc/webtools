import { computed, ref, watch } from 'vue';
import { useRegionStore } from '../stores/region.ts';
import { searchEntries } from '../utils/search.ts';
import type { SearchResult } from '../types/region.ts';

const MAX_RESULTS = 50;
const DEBOUNCE_MS = 120;

/**
 * 全局搜索：
 * - 基于加载时预处理的扁平索引（含拼音），线性扫描，不递归遍历树
 * - 支持中文名称 / 行政区划代码 / 全拼 / 拼音首字母 / 部分模糊匹配
 * - 输入防抖，实时检索；结果按相关度排序并限制数量
 * - 搜索状态仅存在于本组件，输入不会触发省份卡片重渲染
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
      debouncedKeyword.value = v;
      activeIndex.value = 0;
    }, DEBOUNCE_MS);
  });

  const results = computed<SearchResult[]>(() =>
    searchEntries(store.searchIndex, debouncedKeyword.value, MAX_RESULTS)
  );

  const hasKeyword = computed(() => debouncedKeyword.value.trim().length > 0);

  function select(result: SearchResult) {
    store.locate(result.code);
  }

  function clear() {
    keyword.value = '';
    debouncedKeyword.value = '';
    activeIndex.value = 0;
  }

  // 版本切换 / 数据重新注入：清空关键词与结果，避免旧关键词在新索引上产生误导结果
  watch(
    () => store.datasetRevision,
    () => clear()
  );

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