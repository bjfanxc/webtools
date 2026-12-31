<script setup lang="ts">
import type { ProvinceSpatialStat } from '@/types/region-spatial';

defineProps<{
  ranking: ProvinceSpatialStat[];
  affectedProvinces: number;
  mappedChanges: number;
  unmappedChanges: number;
  maxProvinceTotal: number;
}>();

defineEmits<{
  (e: 'select', provinceName: string): void;
}>();
</script>

<template>
  <div class="rank-card">
    <div class="rank-head">
      省份变更排名
      <span class="rank-sub">{{ affectedProvinces }} 省有变更 · 已归属 {{ mappedChanges }} 条<template v-if="unmappedChanges"> · 未归属 {{ unmappedChanges }} 条</template></span>
    </div>
    <div v-if="!ranking.length" class="rank-empty">两版本数据完全一致，无空间差异</div>
    <button
      v-for="(p, i) in ranking"
      :key="p.provinceCode || p.provinceName"
      class="rank-row"
      @click="$emit('select', p.provinceName)"
    >
      <span class="rank-idx mono">{{ i + 1 }}</span>
      <span class="rank-name">{{ p.provinceName }}</span>
      <span class="rank-bar"><i :style="{ width: (p.total / (maxProvinceTotal || 1)) * 100 + '%' }" /></span>
      <span class="rank-num mono">{{ p.total }}</span>
      <span v-if="p.pendingReview" class="rank-pending">待核验 {{ p.pendingReview }}</span>
    </button>
  </div>
</template>

<style scoped lang="scss">
.rank-card {
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
  padding: 12px 14px;
  max-height: 640px;
  overflow: auto;
}
.rank-head {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-title);
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-bottom: 8px;
}
.rank-sub {
  font-size: 11px;
  font-weight: 400;
  color: var(--text-muted);
}
.rank-empty {
  padding: 24px 0;
  text-align: center;
  font-size: 12px;
  color: var(--text-muted);
}
.rank-row {
  display: grid;
  grid-template-columns: 24px minmax(70px, 1fr) 70px 36px auto;
  gap: 8px;
  align-items: center;
  width: 100%;
  border: none;
  background: none;
  padding: 6px 4px;
  border-radius: var(--radius-xs);
  cursor: pointer;
  font-size: 12px;
  color: var(--text-body);
  text-align: left;

  &:hover { background: var(--hover-bg); }
}
.rank-idx {
  color: var(--text-faint);
  font-size: 11px;
}
.rank-name {
  font-weight: 600;
  color: var(--text-title);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rank-bar {
  height: 8px;
  background: var(--surface-subtle);
  border-radius: 4px;
  overflow: hidden;
  i {
    display: block;
    height: 100%;
    background: var(--brand);
    border-radius: 4px;
  }
}
.rank-num {
  font-weight: 700;
  color: var(--brand);
  text-align: right;
}
.rank-pending {
  font-size: 10.5px;
  color: #b45309;
  white-space: nowrap;
}
.mono {
  font-family: 'SF Mono', ui-monospace, Consolas, monospace;
  font-size: 11.5px;
}
</style>
