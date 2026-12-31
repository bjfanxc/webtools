<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { Expand, Fold } from '@element-plus/icons-vue';
import { useRegionStore } from '@/stores/region';
import { useRegionTree } from '@/composables/useRegionTree';
import { formatNumber } from '@/utils/region';

withDefaults(
  defineProps<{
    columns: number;
    showTreeActions?: boolean;
  }>(),
  { showTreeActions: true }
);

const store = useRegionStore();
const { stats } = storeToRefs(store);
const { expandAll, collapseAll } = useRegionTree();

const items = [
  { key: 'province', label: '省级', desc: '省 · 自治区 · 直辖市 · 特别行政区' },
  { key: 'city', label: '地级', desc: '地级市 · 地区 · 自治州 · 盟' },
  { key: 'county', label: '县级', desc: '市辖区 · 县级市 · 县 · 旗' },
  { key: 'town', label: '乡级', desc: '街道 · 镇 · 乡 · 苏木' },
] as const;
</script>

<template>
  <div class="stats-overview">
    <div class="metric-row">
      <div v-for="it in items" :key="it.key" class="metric-card">
        <span class="metric-label">{{ it.label }}行政区划</span>
        <span class="metric-value">
          {{ formatNumber(stats[it.key]) }}
          <span class="metric-unit">个</span>
        </span>
        <span class="metric-desc">{{ it.desc }}</span>
      </div>
    </div>

    <div v-if="showTreeActions" class="toolbar">
      <span v-if="columns" class="col-info">{{ columns }} 列布局</span>
      <el-button size="small" :icon="Expand" @click="expandAll">全部展开</el-button>
      <el-button size="small" :icon="Fold" @click="collapseAll">全部折叠</el-button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.stats-overview {
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.metric-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  flex: 1;
  min-width: 0;
}

.metric-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px 18px;
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-xs);
}

.metric-label {
  font-size: 12px;
  color: var(--text-muted);
  font-weight: 500;
}

.metric-value {
  font-size: 26px;
  font-weight: 650;
  line-height: 1.15;
  color: var(--text-title);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.3px;
}

.metric-unit {
  font-size: 12px;
  font-weight: 400;
  color: var(--text-muted);
  margin-left: 3px;
}

.metric-desc {
  font-size: 11px;
  color: var(--text-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.toolbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
}

.col-info {
  font-size: 12px;
  color: var(--text-muted);
  margin-right: 4px;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 1100px) {
  .metric-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 900px) {
  .col-info {
    display: none;
  }
  .metric-card {
    padding: 12px 14px;
  }
  .metric-value {
    font-size: 22px;
  }
  .metric-desc {
    display: none;
  }
}

@media (max-width: 640px) {
  .stats-overview {
    gap: 12px;
  }
  .metric-row {
    gap: 10px;
  }
  .toolbar {
    width: 100%;
    justify-content: flex-end;
  }
}
</style>