<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useRoute, useRouter } from 'vue-router';
import { useRegionStore } from '@/stores/region';
import { useVersionStore } from '@/stores/version';
import { useGridLayout } from '@/composables/useGridLayout';
import StatsBar from '@/components/common/StatsBar.vue';
import ProvinceCard from '@/components/region/ProvinceCard.vue';
import ProvinceAnchorBar from '@/components/region/ProvinceAnchorBar.vue';

const store = useRegionStore();
const version = useVersionStore();
const { provinces } = storeToRefs(store);
const {
  initializing,
  initError,
  fallbackWarning,
  switchError,
  currentVersionId,
  dataSource,
} = storeToRefs(version);
const { columns } = useGridLayout();

const route = useRoute();
const router = useRouter();

onMounted(() => {
  const prefer = typeof route.query.version === 'string' ? route.query.version : null;
  version.init(prefer);
});

// 初始化完成后规范化 ?version=（URL 指定版本不存在 / 回退默认等场景）
watch([initializing, currentVersionId], ([busy, id]) => {
  if (busy || !id || dataSource.value !== 'snapshot') return;
  if (route.query.version !== id) {
    router.replace({ query: { ...route.query, version: id } });
  }
});

function retry() {
  version.retry();
}
</script>

<template>
  <div class="overview">
    <StatsBar :columns="columns" />

    <el-alert
      v-if="fallbackWarning"
      class="data-alert"
      type="warning"
      show-icon
      :closable="false"
      :title="fallbackWarning"
    />
    <el-alert
      v-if="switchError"
      class="data-alert"
      type="error"
      show-icon
      :title="switchError"
      @close="version.clearSwitchError()"
    />

    <ProvinceAnchorBar v-if="provinces.length" :provinces="provinces" />

    <div v-if="initializing && !provinces.length" class="state-wrap">
      <el-skeleton animated :rows="10" />
    </div>

    <div v-else-if="initError" class="state-wrap">
      <el-empty :description="initError">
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

.data-alert {
  flex: none;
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