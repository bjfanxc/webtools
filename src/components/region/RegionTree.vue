<script setup lang="ts">
import type { RegionNode } from '@/types/region';
import RegionNodeItem from './RegionNode.vue';

defineProps<{ nodes: RegionNode[] }>();
</script>

<template>
  <div class="region-tree">
    <RegionNodeItem v-for="n in nodes" :key="n.code || n.name" :node="n" />
  </div>
</template>

<style scoped lang="scss">
.region-tree {
  display: flex;
  flex-direction: column;
}
</style>