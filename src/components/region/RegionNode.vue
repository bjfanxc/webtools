<script setup lang="ts">
import { computed } from 'vue';
import { CaretRight } from '@element-plus/icons-vue';
import type { RegionNode } from '@/types/region';
import { useRegionStore } from '@/stores/region';
import { useRegionTree } from '@/composables/useRegionTree';

const props = defineProps<{ node: RegionNode }>();

const store = useRegionStore();
const { isExpanded, toggle } = useRegionTree();

const hasChildren = computed(() => props.node.children.length > 0);
const expanded = computed(() => isExpanded(props.node.code));
const highlighted = computed(() => store.highlightCode === props.node.code);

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
      :class="[`lv${node.level}`, { highlighted, expandable: hasChildren }]"
      @click="onRowClick"
    >
      <span
        v-if="node.level === 2"
        class="twisty arrow"
        :class="{ open: expanded, leaf: !hasChildren }"
        @click.stop="onTwistyClick"
      >
        <el-icon><CaretRight /></el-icon>
      </span>
      <span
        v-else-if="node.level === 3"
        class="twisty dot"
        :class="{ leaf: !hasChildren }"
        @click.stop="onTwistyClick"
      />
      <span v-else class="twisty town-dot" />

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
  padding: 3.5px 6px;
  border-radius: 6px;
  cursor: pointer;
  min-width: 0;
  transition: background 0.12s;

  &:hover {
    background: #f3f7fd;
  }

  &.highlighted {
    background: var(--hl-bg);
    animation: node-pulse 1.4s ease 2;
  }
}

.twisty {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.arrow {
  width: 14px;
  height: 14px;
  color: var(--city-arrow);
  font-size: 12px;
  transition: transform 0.15s;

  &.open {
    transform: rotate(90deg);
  }

  &.leaf {
    opacity: 0.3;
  }
}

.dot {
  width: 6px;
  height: 6px;
  margin: 0 4px;
  border-radius: 50%;
  background: var(--county-dot);

  &.leaf {
    opacity: 0.45;
  }
}

.town-dot {
  width: 3px;
  height: 3px;
  margin: 0 5px;
  border-radius: 50%;
  background: var(--town-dot);
}

.node-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.count {
  flex: none;
  font-size: 10px;
  color: #9aa9c4;
  background: #f1f4fa;
  border-radius: 8px;
  padding: 1px 6px;
  line-height: 1.4;
}

// 地级：蓝色箭头 + 加粗名称
.lv2 {
  .node-name {
    font-size: 13px;
    font-weight: 600;
    color: #24344d;
  }
}

// 县级：蓝色圆点
.lv3 {
  .node-name {
    font-size: 12.5px;
    color: #3c4d68;
  }
}

// 乡级：更小字号
.lv4 {
  padding: 2.5px 6px;

  .node-name {
    font-size: 12px;
    color: #6b7d99;
  }
}

.children {
  padding-left: 13px;
}

// 乡级列表双列排布，提高卡片空间利用率
.children.towns {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 4px;
  padding-left: 12px;
}

@media (max-width: 480px) {
  .children.towns {
    grid-template-columns: 1fr;
  }
}
</style>