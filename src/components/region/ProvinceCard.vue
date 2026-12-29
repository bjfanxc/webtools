<script setup lang="ts">
import { computed } from 'vue';
import type { RegionNode } from '@/types/region';
import { useRegionTree } from '@/composables/useRegionTree';
import { provinceBadge } from '@/utils/region';
import RegionTree from './RegionTree.vue';

const props = defineProps<{ province: RegionNode }>();

const { isExpanded, toggle, locatedProvince } = useRegionTree();

const expanded = computed(() => isExpanded(props.province.code));
const badge = computed(() => provinceBadge(props.province));
const located = computed(() => locatedProvince.value === props.province.code);
const childCount = computed(() => props.province.children.length);
const isMissing = computed(() => props.province.status === 'missing');
</script>

<template>
  <section
    :id="`card-${province.code || province.name}`"
    class="province-card"
    :class="{ located }"
  >
    <header class="card-head" @click="toggle(province.code)">
      <span class="badge" :class="{ missing: isMissing }">{{ badge }}</span>
      <div class="head-text">
        <div class="name" :title="province.name">{{ province.name }}</div>
        <div class="sub">
          {{ province.type || '省级' }}
          <template v-if="childCount"> · {{ childCount }} 个下级</template>
        </div>
      </div>
      <button
        class="fold-btn"
        :class="{ collapsed: !expanded }"
        :title="expanded ? '折叠该省' : '展开该省'"
        @click.stop="toggle(province.code)"
      >
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none">
          <path
            d="M3.5 6l4.5 4.5L12.5 6"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    </header>

    <div class="card-body">
      <template v-if="isMissing">
        <div class="empty-note">
          <span class="empty-icon">◌</span>
          资料暂缺<br />
          <small>以官方发布为准</small>
        </div>
      </template>
      <template v-else-if="!childCount">
        <div class="empty-note">
          <span class="empty-icon">◌</span>
          未发布下级区划数据
        </div>
      </template>
      <template v-else-if="expanded">
        <RegionTree :nodes="province.children" />
      </template>
      <template v-else>
        <div class="empty-note folded">
          已折叠 · 点击上方展开 {{ childCount }} 个下级区划
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped lang="scss">
.province-card {
  display: flex;
  flex-direction: column;
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
  overflow: hidden;
  transition: box-shadow 0.2s ease, border-color 0.2s ease;

  &:hover {
    box-shadow: var(--shadow-card-hover);
    border-color: var(--border-strong);

    .card-head {
      background: var(--hover-bg);
    }
  }

  &.located {
    border-color: var(--hl-ring);
    animation: card-ring 1.2s ease 2;
  }
}

.card-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 14px 16px;
  cursor: pointer;
  user-select: none;
  background: var(--card-bg);
  border-bottom: 1px solid var(--border);
  transition: background 0.15s ease;

  &:hover .name {
    color: var(--brand);
  }
}

// 统一省份徽标：浅蓝底 + 品牌蓝字（无渐变）
.badge {
  flex: none;
  width: 34px;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-md);
  font-size: 15px;
  font-weight: 600;
  color: var(--brand);
  background: var(--brand-soft);

  &.missing {
    color: var(--text-muted);
    background: var(--surface-subtle);
  }
}

.head-text {
  flex: 1;
  min-width: 0;
  line-height: 1.3;
}

.name {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-title);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 0.15s;
}

.sub {
  font-size: 11.5px;
  color: var(--text-muted);
  margin-top: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fold-btn {
  flex: none;
  width: 26px;
  height: 26px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: all 0.18s ease;

  svg {
    transition: transform 0.2s ease;
  }

  &.collapsed svg {
    transform: rotate(-180deg);
  }

  &:hover {
    color: var(--brand);
    background: var(--brand-soft);
  }
}

// 自然高度，无独立滚动条，随全页纵向滚动
.card-body {
  padding: 6px 10px 12px;
}

.empty-note {
  min-height: 132px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  text-align: center;
  font-size: 12.5px;
  color: var(--text-muted);
  line-height: 1.6;

  small {
    font-size: 11px;
    color: var(--text-faint);
  }

  &.folded {
    min-height: 88px;
    font-size: 12px;
  }
}

.empty-icon {
  font-size: 22px;
  color: var(--text-faint);
}
</style>