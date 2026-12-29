<script setup lang="ts">
import { computed } from 'vue';
import type { RegionNode } from '@/types/region';
import { useRegionStore } from '@/stores/region';
import { useRegionTree } from '@/composables/useRegionTree';

const props = defineProps<{ node: RegionNode }>();

const store = useRegionStore();
const { isExpanded, toggle } = useRegionTree();

const hasChildren = computed(() => props.node.children.length > 0);
const expanded = computed(() => isExpanded(props.node.code));
const highlighted = computed(() => store.highlightCode === props.node.code);
// 选中态：详情面板正展示该节点时保持高亮
const selected = computed(
  () => store.detailVisible && store.detailNode?.code === props.node.code
);

function onRowClick() {
  store.openDetail(props.node);
}

function onTwistyClick() {
  if (hasChildren.value) toggle(props.node.code);
}
</script>

<template>
  <div :id="node.code ? `node-${node.code}` : undefined" class="region-node">
    <div
      class="node-row"
      :class="[`lv${node.level}`, { highlighted, selected, expandable: hasChildren }]"
      @click="onRowClick"
    >
      <!-- 统一展开/折叠图标：可展开节点用 chevron，叶子节点用圆点 -->
      <span
        v-if="hasChildren"
        class="twisty"
        :class="{ open: expanded }"
        @click.stop="onTwistyClick"
      >
        <svg viewBox="0 0 16 16" width="12" height="12" fill="none">
          <path
            d="M6 3.5l4.5 4.5L6 12.5"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </span>
      <span v-else class="leaf-dot" :class="{ town: node.level === 4 }" />

      <span class="node-name" :title="node.name">{{ node.name }}</span>
      <span v-if="hasChildren" class="count">{{ node.children.length }}</span>
    </div>

    <!-- 懒渲染：仅展开时才渲染下级内容 -->
    <div
      v-if="expanded && hasChildren"
      class="children"
      :class="{ towns: node.level === 3 }"
    >
      <RegionNode v-for="c in node.children" :key="c.code || c.name" :node="c" />
    </div>
  </div>
</template>

<style scoped lang="scss">
.region-node {
  min-width: 0;
}

.node-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  min-width: 0;
  transition: background 0.12s ease;

  &:hover {
    background: var(--hover-bg);

    .twisty {
      color: var(--twisty-active);
    }
  }

  // 详情面板选中态
  &.selected {
    background: var(--selected-bg);

    .node-name {
      color: var(--brand);
    }
  }

  // 搜索定位高亮（约 2 秒）
  &.highlighted {
    background: var(--hl-bg);
    animation: node-pulse 1.4s ease 2;
  }
}

.twisty {
  flex: none;
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--twisty-color);
  transition: transform 0.18s ease, color 0.12s ease;

  &.open {
    transform: rotate(90deg);
  }
}

.leaf-dot {
  flex: none;
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;

  &::before {
    content: '';
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--leaf-dot);
  }

  &.town::before {
    width: 3px;
    height: 3px;
  }
}

.node-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

// 弱化数量徽标：无底色、低对比、等宽数字
.count {
  flex: none;
  font-size: 10.5px;
  color: var(--text-faint);
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
}

// 地级：半粗体
.lv2 .node-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-title);
}

// 区县：常规字重
.lv3 .node-name {
  font-size: 12.5px;
  font-weight: 400;
  color: var(--text-body);
}

// 乡镇：进一步弱化
.lv4 {
  padding: 3px 8px;

  .node-name {
    font-size: 12px;
    font-weight: 400;
    color: var(--text-muted);
  }
}

// 层级缩进 + 极淡引导线
.children {
  margin-left: 7px;
  padding-left: 9px;
  border-left: 1px solid var(--guide-line);
}

// 乡级列表双列排布，提高空间利用率
.children.towns {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 4px;
}

@media (max-width: 480px) {
  .children.towns {
    grid-template-columns: 1fr;
  }
}
</style>