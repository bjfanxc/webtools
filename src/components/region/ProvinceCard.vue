<script setup lang="ts">
import { computed } from 'vue';
import { ArrowDown, ArrowUp } from '@element-plus/icons-vue';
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
        :title="expanded ? '折叠该省' : '展开该省'"
        @click.stop="toggle(province.code)"
      >
        <el-icon><ArrowUp v-if="expanded" /><ArrowDown v-else /></el-icon>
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
  border: 1px solid var(--card-border);
  border-radius: var(--radius-card);
  box-shadow: var(--card-shadow);
  overflow: hidden;
  transition: box-shadow 0.2s, border-color 0.2s;

  &:hover {
    box-shadow: var(--card-shadow-hover);
    border-color: #d7e2f2;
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
  gap: 10px;
  padding: 11px 12px;
  cursor: pointer;
  user-select: none;
  background: linear-gradient(180deg, #ffffff, #f7faff);
  border-bottom: 1px solid #eef2f8;

  &:hover .name {
    color: var(--brand);
  }
}

.badge {
  flex: none;
  width: 34px;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 9px;
  font-size: 16px;
  font-weight: 700;
  color: #fff;
  background: linear-gradient(135deg, #3d8bff, #1d5fd6);
  box-shadow: 0 2px 6px rgba(29, 95, 214, 0.3);

  &.missing {
    background: linear-gradient(135deg, #b7c3d8, #93a3bd);
    box-shadow: none;
  }
}

.head-text {
  flex: 1;
  min-width: 0;
  line-height: 1.3;
}

.name {
  font-size: 14.5px;
  font-weight: 700;
  color: #1f2d3d;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 0.15s;
}

.sub {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 1px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fold-btn {
  flex: none;
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #e2e9f4;
  border-radius: 7px;
  background: #fff;
  color: #7c8ba6;
  cursor: pointer;
  font-size: 12px;
  transition: all 0.15s;

  &:hover {
    color: var(--brand);
    border-color: #bcd4f7;
    background: #f0f6ff;
  }
}

.card-body {
  height: 400px;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 6px 8px 8px;
}

.empty-note {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  text-align: center;
  font-size: 12.5px;
  color: #a2b1c9;
  line-height: 1.6;

  small {
    font-size: 11px;
    color: #bcc9dd;
  }

  &.folded {
    font-size: 12px;
  }
}

.empty-icon {
  font-size: 22px;
  color: #c9d5e8;
}
</style>