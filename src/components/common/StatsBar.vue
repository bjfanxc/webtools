<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { Expand, Fold } from '@element-plus/icons-vue';
import { useRegionStore } from '@/stores/region';
import { useRegionTree } from '@/composables/useRegionTree';
import { formatNumber } from '@/utils/region';

defineProps<{ columns: number }>();

const store = useRegionStore();
const { stats, meta } = storeToRefs(store);
const { expandAll, collapseAll } = useRegionTree();

const items = [
  { key: 'province', label: '省级', color: '#1d5fd6' },
  { key: 'city', label: '地级', color: '#2f8bff' },
  { key: 'county', label: '县级', color: '#0e9f7a' },
  { key: 'town', label: '乡级', color: '#8b5cf6' },
] as const;
</script>

<template>
  <div class="stats-bar">
    <div class="stats-left">
      <div v-for="it in items" :key="it.key" class="stat-chip">
        <span class="stat-dot" :style="{ background: it.color }" />
        <span class="stat-label">{{ it.label }}</span>
        <span class="stat-value">{{ formatNumber(stats[it.key]) }}</span>
      </div>
      <span class="asof">数据截至 {{ meta?.dataAsOf ?? '—' }}</span>
    </div>
    <div class="stats-right">
      <span v-if="columns" class="col-info">{{ columns }} 列布局</span>
      <el-button size="small" plain :icon="Expand" @click="expandAll">
        全部展开
      </el-button>
      <el-button size="small" plain :icon="Fold" @click="collapseAll">
        全部折叠
      </el-button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.stats-bar {
  position: sticky;
  top: 0;
  z-index: 15;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  padding: 9px 20px;
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid #e5ebf5;
}

.stats-left {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}

.stat-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
}

.stat-dot {
  width: 8px;
  height: 8px;
  border-radius: 3px;
}

.stat-label {
  color: var(--text-secondary);
}

.stat-value {
  font-weight: 700;
  font-size: 14px;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.asof {
  font-size: 11.5px;
  color: #9aa9c4;
  padding-left: 14px;
  border-left: 1px solid #e5ebf5;
}

.stats-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.col-info {
  font-size: 11.5px;
  color: #9aa9c4;
  margin-right: 4px;
}

@media (max-width: 900px) {
  .asof,
  .col-info {
    display: none;
  }
}
</style>