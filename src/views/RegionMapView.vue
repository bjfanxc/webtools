<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useRouter } from 'vue-router';
import { useRegionStore } from '@/stores/region';
import { useVersionStore } from '@/stores/version';
import { useGridLayout } from '@/composables/useGridLayout';
import { buildRegionMapStats } from '@/utils/region-map-stats';
import { exportCsv, exportJson, sanitizeFilename } from '@/utils/export';
import { ElMessage } from 'element-plus/es/components/message/index';
import StatsBar from '@/components/common/StatsBar.vue';
import RegionMap from '@/components/region/RegionMap.vue';

const store = useRegionStore();
const version = useVersionStore();
const { provinces, meta } = storeToRefs(store);
const {
  initializing,
  initError,
  fallbackWarning,
  switchError,
  dataSource,
} = storeToRefs(version);
const { columns } = useGridLayout();
const router = useRouter();

const mapRef = ref<InstanceType<typeof RegionMap> | null>(null);
const selectedName = ref('');
const drill = ref<{
  level: 1 | 2 | 3;
  provinceCode: string;
  provinceName: string;
  cityCode: string;
  cityName: string;
}>({ level: 1, provinceCode: '', provinceName: '', cityCode: '', cityName: '' });

onMounted(() => {
  version.init(null);
});

const mapStats = computed(() => buildRegionMapStats(provinces.value));

const selectedProvince = computed(() =>
  selectedName.value ? mapStats.value.byName.get(selectedName.value) ?? null : null
);
const provinceNode = computed(() =>
  provinces.value.find((p) => p.code === drill.value.provinceCode) ??
  (selectedProvince.value ? provinces.value.find((p) => p.name === selectedProvince.value!.name) : null) ??
  null
);
const selectedCity = computed(() =>
  provinceNode.value?.children.find((c) => c.name === selectedName.value) ?? null
);
const selectedCounty = computed(() =>
  provinceNode.value?.children
    .flatMap((c) => c.children)
    .find((x) => x.name === selectedName.value) ?? null
);

const activeCity = computed(() =>
  selectedCity.value ?? provinceNode.value?.children.find((c) => c.code === drill.value.cityCode) ?? null
);
/** 面板层级由「当前选中的真实节点」决定：省→地级清单、地→县级清单、县→乡级清单 */
const panelMode = computed<'province' | 'city' | 'county'>(() => {
  if (selectedProvince.value) return 'province';
  if (selectedCounty.value) return 'county';
  if (activeCity.value && drill.value.level >= 2) return 'city';
  return 'province';
});
const panelTitle = computed(() =>
  selectedName.value || (drill.value.level > 1 ? drill.value.provinceName : '选择省份')
);
const panelCode = computed(() => {
  if (panelMode.value === 'province') return selectedProvince.value?.code ?? '';
  if (panelMode.value === 'city') return activeCity.value?.code ?? '';
  return selectedCounty.value?.code ?? '';
});
const panelMissing = computed(() =>
  panelMode.value === 'province' && Boolean(selectedProvince.value?.missingData)
);

interface PanelItem {
  code: string;
  name: string;
  counts: string;
  action: 'drill-city' | 'select-county' | 'detail';
}
const panelItems = computed<PanelItem[]>(() => {
  if (panelMode.value === 'province') {
    return (selectedProvince.value?.cities ?? []).map((c) => ({
      code: c.code,
      name: c.name,
      counts: `${c.countyCount} 县 / ${c.townCount} 乡`,
      action: 'drill-city',
    }));
  }
  if (panelMode.value === 'city') {
    return (activeCity.value?.children ?? []).map((x) => ({
      code: x.code,
      name: x.name,
      counts: `${x.children.length} 乡`,
      action: 'select-county',
    }));
  }
  return (selectedCounty.value?.children ?? []).map((t) => ({
    code: t.code,
    name: t.name,
    counts: t.type || '乡级',
    action: 'detail',
  }));
});
const panelSubhead = computed(() => {
  if (panelMode.value === 'province') return `下级地级行政区（${panelItems.value.length}）`;
  if (panelMode.value === 'city') return `下级县级行政区（${panelItems.value.length}）`;
  return `下级乡级行政区（${panelItems.value.length}）`;
});

watch(mapStats, (s) => {
  if (selectedName.value && !s.byName.has(selectedName.value)) selectedName.value = '';
});

function onSelect(name: string): void {
  selectedName.value = name;
}

function onDrill(info: typeof drill.value): void {
  drill.value = info;
  if (info.level === 1) {
    selectedName.value = '';
  } else if (info.level === 2 && !info.cityCode && selectedCounty.value) {
    selectedName.value = info.provinceName;
  }
}

function onPanelItemClick(item: PanelItem): void {
  if (item.action === 'drill-city') {
    const provCode = drill.value.provinceCode || selectedProvince.value?.code || '';
    const provName = drill.value.provinceName || selectedProvince.value?.name || '';
    selectedName.value = item.name;
    if (provCode && item.code && mapRef.value?.canDrill) {
      mapRef.value.drillToCity(provCode, provName, item.code, item.name);
    } else if (item.code) {
      const node = store.nodeMap.get(item.code);
      if (node) store.openDetail(node);
    }
    return;
  }
  if (item.action === 'select-county') {
    selectedName.value = item.name;
    return;
  }
  if (item.code) {
    const node = store.nodeMap.get(item.code);
    if (node) store.openDetail(node);
  }
}

function openCurrentDetail(): void {
  if (!panelCode.value) return;
  const node = store.nodeMap.get(panelCode.value);
  if (node) store.openDetail(node);
}

function exportPanelCsv(): void {
  if (!panelItems.value.length) return;
  const base = sanitizeFilename(`map_${panelCode.value || panelTitle.value}_${meta.value?.version ?? 'current'}`);
  exportCsv(
    base,
    ['行政区划代码', '名称', '下级统计（展示树口径）', '上级名称', '代码标准', '数据版本'],
    panelItems.value.map((i) => [i.code, i.name, i.counts, panelTitle.value, 'mca', meta.value?.version ?? ''])
  );
  ElMessage.success(`已导出 ${panelItems.value.length} 条记录（CSV）`);
}

function exportPanelJson(): void {
  if (!panelItems.value.length) return;
  const base = sanitizeFilename(`map_${panelCode.value || panelTitle.value}_${meta.value?.version ?? 'current'}`);
  exportJson(
    base,
    {
      title: `${panelTitle.value} 下级清单`,
      source: meta.value?.source,
      version: meta.value?.version,
      dataAsOf: meta.value?.dataAsOf,
      codeStandard: 'mca',
      note: '下级计数按展示树统计，与民政部官方层级总数口径区分',
    },
    panelItems.value.map((i) => ({ code: i.code, name: i.name, counts: i.counts }))
  );
  ElMessage.success(`已导出 ${panelItems.value.length} 条记录（JSON）`);
}

async function locateInOverview(code: string): Promise<void> {
  if (!code) return;
  await router.push('/');
  await nextTick();
  await store.locate(code);
}
</script>

<template>
  <div class="region-map-view">
    <StatsBar :columns="columns" :show-tree-actions="false" />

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

    <div v-if="initializing && !provinces.length" class="state-wrap">
      <el-skeleton animated :rows="10" />
    </div>

    <div v-else-if="initError" class="state-wrap">
      <el-empty :description="initError">
        <el-button type="primary" @click="version.retry()">重新加载</el-button>
      </el-empty>
    </div>

    <div v-else class="map-layout">
      <RegionMap
        ref="mapRef"
        :stats="mapStats"
        :selected-name="selectedName"
        :provinces="provinces"
        @select="onSelect"
        @drill="onDrill"
      />

      <aside class="detail-panel">
        <div class="panel-head">
          <div>
            <div class="panel-kicker">
              当前版本 · {{ meta?.version ?? '—' }}
              <template v-if="drill.level > 1"> · {{ drill.level === 2 ? '地级下钻' : '县级下钻' }}</template>
            </div>
            <h2 class="panel-title">{{ panelTitle }}</h2>
          </div>
          <span v-if="panelCode" class="panel-code mono">{{ panelCode }}</span>
        </div>

        <div v-if="!selectedName && drill.level === 1" class="panel-hint">
          点击地图上的省份，可直接下钻查看地级、县级多边形，并在右侧浏览真实下级行政区划
          （数据截至 {{ meta?.dataAsOf ?? '—' }}）。
        </div>

        <template v-else-if="panelMissing">
          <div class="panel-missing">
            民政部官方数据中该省代码与下级资料暂缺，本平台不臆造代码或区划，保持原始「资料暂缺」状态。
          </div>
        </template>

        <template v-else>
          <div class="panel-metrics">
            <template v-if="panelMode === 'province' && selectedProvince">
              <div><span>地级</span><b>{{ selectedProvince.cityCount }}</b></div>
              <div><span>县级</span><b>{{ selectedProvince.countyCount }}</b></div>
              <div><span>乡级</span><b>{{ selectedProvince.townCount }}</b></div>
            </template>
            <template v-else-if="panelMode === 'city' && activeCity">
              <div><span>县级</span><b>{{ activeCity.children.length }}</b></div>
              <div><span>乡级</span><b>{{ activeCity.children.reduce((s, c) => s + c.children.length, 0) }}</b></div>
            </template>
            <template v-else-if="panelMode === 'county'">
              <div><span>乡级</span><b>{{ panelItems.length }}</b></div>
            </template>
          </div>

          <div class="panel-subhead">
            <span>{{ panelSubhead }}</span>
            <div v-if="panelCode" class="panel-actions">
              <el-button v-if="panelItems.length" link size="small" @click="exportPanelCsv">CSV</el-button>
              <el-button v-if="panelItems.length" link size="small" @click="exportPanelJson">JSON</el-button>
              <el-button link size="small" @click="openCurrentDetail">详情</el-button>
              <el-button
                link
                type="primary"
                size="small"
                @click="locateInOverview(panelCode)"
              >
                在总览中查看 →
              </el-button>
            </div>
          </div>

          <ul class="city-list">
            <li v-for="c in panelItems" :key="c.code || c.name">
              <button
                type="button"
                class="city-btn"
                @click="onPanelItemClick(c)"
              >
                <span class="city-name">{{ c.name }}</span>
                <span class="city-counts mono">{{ c.counts }}</span>
              </button>
            </li>
          </ul>
          <p v-if="!panelItems.length" class="panel-hint">该级暂无下级行政区划。</p>
        </template>

        <div class="panel-foot">
          数据源：{{ meta?.source ?? '中华人民共和国民政部 · 国家地名信息库' }}
          <template v-if="dataSource === 'legacy'">（显式兜底数据源）</template>
          <br />
          注：各级明细按展示树层级统计；顶部统计条为民政部官方口径，二者不混用。
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped lang="scss">
.region-map-view {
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
.map-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.7fr) minmax(300px, 1fr);
  gap: 16px;
  align-items: start;
}
.detail-panel {
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
  padding: 16px 18px;
  min-height: 420px;
  display: flex;
  flex-direction: column;
}
.panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.panel-kicker {
  font-size: 11px;
  color: var(--text-muted);
  letter-spacing: 0.2px;
}
.panel-title {
  margin: 4px 0 0;
  font-size: 17px;
  font-weight: 600;
  color: var(--text-title);
}
.panel-code {
  font-size: 11px;
  color: var(--brand);
  background: var(--brand-soft);
  padding: 3px 7px;
  border-radius: 5px;
}
.panel-hint {
  margin: 18px 0 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--text-muted);
}
.panel-missing {
  margin-top: 18px;
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
  font-size: 12.5px;
  line-height: 1.7;
}
.panel-metrics {
  margin-top: 16px;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  div {
    background: var(--page-bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  span { font-size: 11px; color: var(--text-muted); }
  b { font-size: 18px; font-weight: 600; color: var(--text-title); font-variant-numeric: tabular-nums; }
}
.panel-subhead {
  margin: 18px 0 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-body);
}
.panel-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.city-list {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 420px;
  overflow-y: auto;
  li {
    border-bottom: 1px solid var(--border);
  }
}
.city-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 6px;
  border: none;
  border-radius: var(--radius-xs);
  background: transparent;
  font: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
  &:hover {
    background: var(--hover-bg);
    .city-name {
      color: var(--brand);
    }
  }
  &:focus-visible {
    outline: 2px solid var(--brand-ring);
    outline-offset: -1px;
  }
}
.city-name {
  color: var(--text-body);
}
.city-counts {
  font-size: 11px;
  color: var(--text-muted);
  flex: none;
}
.panel-foot {
  margin-top: auto;
  padding-top: 16px;
  font-size: 11px;
  color: var(--text-faint);
  line-height: 1.6;
}
@media (max-width: 1080px) {
  .map-layout {
    grid-template-columns: 1fr;
  }
  .detail-panel {
    min-height: auto;
  }
  .city-list {
    max-height: 280px;
  }
}
</style>
