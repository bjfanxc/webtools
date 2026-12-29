<script setup lang="ts">
import { onMounted } from 'vue';
import { storeToRefs } from 'pinia';
import { useRegionStore } from '@/stores/region';
import { useGridLayout } from '@/composables/useGridLayout';
import StatsBar from '@/components/common/StatsBar.vue';
import ProvinceCard from '@/components/region/ProvinceCard.vue';

const store = useRegionStore();
const { provinces, loading, loadError } = storeToRefs(store);
const { columns } = useGridLayout();

onMounted(() => {
  store.loadDataset();
});

function retry() {
  store.dataset = null;
  store.loadDataset();
}
</script>

<template>
  <div class="overview">
    <StatsBar :columns="columns" />

    <div v-if="loading" class="state-wrap">
      <el-skeleton animated :rows="10" />
    </div>

    <div v-else-if="loadError" class="state-wrap">
      <el-empty :description="`数据加载失败：${loadError}`">
        <el-button type="primary" @click="retry">重新加载</el-button>
      </el-empty>
    </div>

    <div v-else class="province-grid" :style="{ '--grid-cols': columns }">
      <ProvinceCard
        v-for="p in provinces"
        :key="p.code || p.name"
        :province="p"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.overview {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 20px var(--page-pad) 32px;
}

.state-wrap {
  max-width: 900px;
  margin: 0 auto;
  padding: 40px 24px;
}

// 响应式多列网格：列数由断点/手动设置驱动（--grid-cols）
// align-items: start → 卡片自然高度，无独立滚动，全页纵向滚动
.province-grid {
  display: grid;
  grid-template-columns: repeat(var(--grid-cols, 6), minmax(0, 1fr));
  gap: var(--grid-gap);
  align-items: start;
}
</style>