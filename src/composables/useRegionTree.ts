import { storeToRefs } from 'pinia';
import { useRegionStore } from '../stores/region.ts';

/**
 * 树形展开/折叠交互封装。
 * 展开状态集中在 Pinia store，组件按需读取，避免整页重渲染。
 */
export function useRegionTree() {
  const store = useRegionStore();
  const { expanded, highlightCode, locatedProvince } = storeToRefs(store);

  return {
    expanded,
    highlightCode,
    locatedProvince,
    isExpanded: store.isExpanded,
    toggle: store.toggle,
    expand: store.expand,
    expandAll: store.expandAll,
    collapseAll: store.collapseAll,
    locate: store.locate,
  };
}