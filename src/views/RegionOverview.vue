<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useRegionStore } from '@/stores/region';
import { readGridColumns } from '@/utils/layout';
import StatsBar from '@/components/common/StatsBar.vue';
import ProvinceCard from '@/components/region/ProvinceCard.vue';

const store = useRegionStore();
const { provinces, loading, loadError } = storeToRefs(store);

const gridRef = ref<HTMLElement | null>(null);
const columns = ref(0);
let observer: ResizeObserver | null = null;

function measure() {
  columns.value = readGridColumns(gridRef.value);
}

function setupObserver() {
  observer?.disconnect();
  if (!gridRef.value) return;
  observer = new ResizeObserver(() => measure());
  observer.observe(gridRef.value);
  measure();
}

watch(provinces, async () => {
  await nextTick();
  setupObserver();
});

onMounted(() => {
  store.loadDataset();
});

onBeforeUnmount(() => observer?.disconnect());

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

    <div v-else ref="gridRef" class="province-grid">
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
}

.state-wrap {
  max-width: 900px;
  margin: 0 auto;
  padding: 40px 24px;
}

.province-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(238px, 1fr));
  gap: 12px;
  padding: 14px 20px 24px;
  align-items: stretch;
}

@media (max-width: 560px) {
  .province-grid {
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    padding: 10px 12px 20px;
  }
}
</style>