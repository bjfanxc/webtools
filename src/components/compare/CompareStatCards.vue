<script setup lang="ts">
import { CHANGE_TYPES, CHANGE_TYPE_LABELS, type ChangeType } from '@/types/region-change';

defineProps<{
  byType: Record<ChangeType, number>;
  activeType: ChangeType | '';
}>();

defineEmits<{
  (e: 'toggle', t: ChangeType): void;
}>();
</script>

<template>
  <div class="stat-grid">
    <button
      v-for="t in CHANGE_TYPES"
      :key="t"
      class="stat-cell"
      :class="{ active: activeType === t, zero: !byType[t] }"
      :aria-pressed="activeType === t"
      @click="$emit('toggle', t)"
    >
      <span class="stat-num mono">{{ byType[t] }}</span>
      <span class="stat-label">{{ CHANGE_TYPE_LABELS[t] }}</span>
    </button>
  </div>
</template>

<style scoped lang="scss">
.stat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(128px, 1fr));
  gap: 10px;
}

.stat-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
  align-items: flex-start;
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
  padding: 10px 14px;
  cursor: pointer;
  transition: all 0.15s;
  text-align: left;

  &:hover {
    border-color: var(--border-strong);
    background: var(--hover-bg);
  }

  &.active {
    border-color: var(--brand);
    background: var(--brand-soft);
  }

  &.zero {
    opacity: 0.55;
  }
}

.stat-num {
  font-size: 18px;
  font-weight: 700;
  color: var(--text-title);
}

.stat-label {
  font-size: 11px;
  color: var(--text-muted);
}

.mono {
  font-family: 'SF Mono', ui-monospace, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}
</style>
