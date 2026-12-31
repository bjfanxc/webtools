<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { useRegionStore } from '@/stores/region';
import { compactName } from '@/utils/region';
import type { RegionNode } from '@/types/region';

/**
 * 省份快速锚点条：一键滚动定位到对应省级卡片（配合移动端默认仅展开到省级）。
 * 仅展示当前数据中真实存在的省级节点，不改动任何数据。
 */
defineProps<{ provinces: RegionNode[] }>();

const store = useRegionStore();
const { locatedProvince } = storeToRefs(store);

function jump(p: RegionNode) {
  const code = p.code || p.name;
  store.locateProvince(code);
}

function labelOf(p: RegionNode): string {
  return p.code ? compactName(p.name) : p.name.replace(/(省|市)$/, '');
}
</script>

<template>
  <nav class="anchor-bar" aria-label="省份快速跳转">
    <span class="anchor-title">快速定位</span>
    <div class="anchor-list">
      <button
        v-for="p in provinces"
        :key="p.code || p.name"
        type="button"
        class="anchor-chip"
        :class="{ active: locatedProvince === (p.code || p.name), missing: p.status === 'missing' }"
        :title="p.name"
        @click="jump(p)"
      >
        {{ labelOf(p) }}
      </button>
    </div>
  </nav>
</template>

<style scoped lang="scss">
.anchor-bar {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 8px 12px;
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-xs);
}

.anchor-title {
  flex: none;
  padding-top: 4px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-muted);
  letter-spacing: 0.2px;
}

.anchor-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}

.anchor-chip {
  padding: 3px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: var(--surface-subtle);
  color: var(--text-body);
  font-size: 11.5px;
  line-height: 1.5;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.14s, color 0.14s, border-color 0.14s;

  &:hover {
    background: var(--brand-soft);
    color: var(--brand);
  }

  &:focus-visible {
    outline: 2px solid var(--brand);
    outline-offset: 1px;
  }

  &.active {
    background: var(--brand);
    border-color: var(--brand);
    color: #fff;
    font-weight: 600;
  }

  &.missing {
    color: var(--text-muted);
    border-color: var(--border-strong);
    border-style: dashed;
  }
}

@media (max-width: 760px) {
  .anchor-bar {
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
  }
  .anchor-title {
    padding-top: 0;
  }
  .anchor-list {
    flex-wrap: nowrap;
    overflow-x: auto;
    width: 100%;
    padding-bottom: 2px;
    -webkit-overflow-scrolling: touch;
  }
}
</style>
