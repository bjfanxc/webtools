<script setup lang="ts">
import { CHANGE_TYPES, CHANGE_TYPE_LABELS, type ChangeType } from '@/types/region-change';
import type { RegionLevel } from '@/types/region';
import { LEVEL_LABELS } from '@/utils/change-view';

const typeFilter = defineModel<ChangeType | ''>('typeFilter', { required: true });
const levelFilter = defineModel<RegionLevel | ''>('levelFilter', { required: true });
const provinceFilter = defineModel<string>('provinceFilter', { required: true });
const keyword = defineModel<string>('keyword', { required: true });

defineProps<{
  provinceOptions: string[];
  byType: Record<ChangeType, number>;
  byLevel: Record<RegionLevel, number>;
  filteredCount: number;
}>();

defineEmits<{
  (e: 'reset'): void;
  (e: 'export-csv'): void;
  (e: 'export-json'): void;
}>();
</script>

<template>
  <div class="filter-bar">
    <el-select v-model="typeFilter" clearable placeholder="变更类型" class="f-type">
      <el-option v-for="t in CHANGE_TYPES" :key="t" :value="t" :label="`${CHANGE_TYPE_LABELS[t]}（${byType[t]}）`" />
    </el-select>
    <el-select v-model="levelFilter" clearable placeholder="级别" class="f-level">
      <el-option v-for="(label, lv) in LEVEL_LABELS" :key="lv" :value="Number(lv)" :label="`${label}（${byLevel[Number(lv) as RegionLevel]}）`" />
    </el-select>
    <el-select v-model="provinceFilter" clearable filterable placeholder="所属省份" class="f-province">
      <el-option v-for="p in provinceOptions" :key="p" :value="p" :label="p" />
    </el-select>
    <el-input v-model="keyword" clearable placeholder="搜索名称 / 代码" class="f-kw" />
    <el-button text @click="$emit('reset')">重置</el-button>
    <el-button v-if="filteredCount" size="small" plain @click="$emit('export-csv')">导出 CSV</el-button>
    <el-button v-if="filteredCount" size="small" plain @click="$emit('export-json')">JSON</el-button>
    <span class="filter-count">共 {{ filteredCount }} 条</span>
  </div>
</template>

<style scoped lang="scss">
.filter-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.f-type {
  width: 200px;
}
.f-level {
  width: 130px;
}
.f-province {
  width: 160px;
}
.f-kw {
  width: 220px;
}

.filter-count {
  font-size: 12px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

@media (max-width: 860px) {
  .f-type,
  .f-level,
  .f-province,
  .f-kw {
    width: 100%;
  }
}
</style>
