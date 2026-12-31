<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { registerMap } from 'echarts/core';
import type { SpatialDiffReport, ProvinceSpatialStat } from '@/types/region-spatial';
import type { GeoMapCollection, GeoMapFeature, GeoMapMeta } from '@/types/geo-map';
import { CHANGE_TYPES, CHANGE_TYPE_LABELS, type ChangeType } from '@/types/region-change';
import { shortProvinceName, PROVINCE_LABEL_OFFSETS } from '@/utils/region-map-labels';
import {
  MAP_MISSING_FILL,
  MAP_ZERO_FILL,
  buildLegendStops,
  mapFillColor,
  mapLabelColor,
} from '@/utils/map-colors';
import {
  buildChoroplethOption,
  buildInsetPlacement,
  buildTooltipHtml,
  type ChoroplethDatum,
} from '@/utils/echarts-map-options';
import { useEChartsMap, type MapSeriesView } from '@/composables/useEChartsMap';
import { loadMapMeta, loadProvinceGeo } from '@/services/geo-map-loader';

/**
 * 差异空间分布 choropleth（ECharts · 只读 · 零运行时 key）
 * ------------------------------------------------------------
 * 与当前版本地图共用 public/data/maps 省级边界与 option 构建器；
 * 支持按变更总数或按变更类型（新增/撤销/更名/代码变更…）分层填色、滚轮缩放与拖拽平移；
 * hover 显示省名 + 变更总数 + 类型明细，点击省份联动比较页筛选。
 * 统计优先按民政部代码匹配，无代码省份（台湾省）按名称匹配，不臆造代码。
 */
const props = defineProps<{
  spatial: SpatialDiffReport | null;
  activeProvinceCode?: string;
  activeProvinceName?: string;
}>();
const emit = defineEmits<{ (e: 'select', provinceName: string): void }>();

const INSET_MAP = 'xzqh-south-sea';
const MIN_ZOOM = 1;
const MAX_ZOOM = 8;
const SELECTED_BORDER = '#1d4ed8';
const CHINA_BOUNDS: number[][] = [
  [72.5, 17],
  [136, 55],
];

const geo = shallowRef<GeoMapCollection | null>(null);
const meta = shallowRef<GeoMapMeta | null>(null);
const loadError = ref('');
const loading = ref(true);

/** 填色口径：'total' 全部变更数；否则按该变更类型计数分层填色 */
type FillMetric = 'total' | ChangeType;
const metric = ref<FillMetric>('total');
const metricOptions = computed<Array<{ key: FillMetric; label: string }>>(() => [
  { key: 'total', label: '全部变更' },
  ...CHANGE_TYPES.map((t) => ({ key: t as FillMetric, label: CHANGE_TYPE_LABELS[t] })),
]);

const view = reactive<MapSeriesView>({ zoom: 1, center: undefined });
const isZoomed = computed(() => view.zoom > 1.001);

const registered = new Map<string, GeoMapCollection>();
function registerGeo(name: string, collection: GeoMapCollection): void {
  if (registered.get(name) === collection) return;
  registerMap(name, collection as unknown as Parameters<typeof registerMap>[1]);
  registered.set(name, collection);
}

const {
  containerRef: chartContainer,
  width: chartWidth,
  height: chartHeight,
  applyOption,
  readView,
} = useEChartsMap({
  onSelect: (name) => emit('select', name),
  onRoam: () => syncView(),
});

function syncView(): void {
  const v = readView();
  view.zoom = v.zoom;
  view.center = v.center;
}

const statByCode = computed(() => {
  const m = new Map<string, ProvinceSpatialStat>();
  for (const p of props.spatial?.provinces ?? []) if (p.provinceCode) m.set(p.provinceCode, p);
  return m;
});
/** 仅供民政部无代码省份（台湾省）按名称对齐统计，不臆造代码 */
const statByName = computed(() => {
  const m = new Map<string, ProvinceSpatialStat>();
  for (const p of props.spatial?.provinces ?? []) if (!p.provinceCode && p.provinceName) m.set(p.provinceName, p);
  return m;
});

function findStat(f: GeoMapFeature): ProvinceSpatialStat | null {
  const code = f.properties.regionCode ?? '';
  if (code) return statByCode.value.get(code) ?? null;
  return statByName.value.get(f.properties.name) ?? null;
}

function metricValue(stat: ProvinceSpatialStat | null): number {
  if (!stat) return 0;
  if (metric.value === 'total') return stat.total;
  return stat.byType[metric.value] ?? 0;
}

const maxMetric = computed(() => {
  let max = 0;
  for (const f of geo.value?.features ?? []) max = Math.max(max, metricValue(findStat(f)));
  return Math.max(1, max);
});

const hasBoundary = computed(() => {
  const codes = new Set<string>();
  const names = new Set<string>();
  for (const f of geo.value?.features ?? []) {
    if (f.properties.regionCode) codes.add(f.properties.regionCode);
    names.add(f.properties.name);
  }
  return { codes, names };
});

const missingBoundaryWithChanges = computed(() =>
  (props.spatial?.provinces ?? []).filter((p) => {
    if (p.total <= 0) return false;
    if (p.provinceCode) return !hasBoundary.value.codes.has(p.provinceCode);
    return !hasBoundary.value.names.has(p.provinceName);
  })
);

const legendTitle = computed(() =>
  metric.value === 'total' ? '变更数' : `${CHANGE_TYPE_LABELS[metric.value]}数`
);
const legendStops = computed(() => buildLegendStops(maxMetric.value));

function tooltipFor(f: GeoMapFeature, stat: ProvinceSpatialStat | null): string {
  const name = f.properties.name;
  if (!stat) return buildTooltipHtml({ title: name, note: '无变更' });
  const types = (Object.keys(stat.byType) as ChangeType[])
    .filter((t) => stat.byType[t] > 0)
    .map((t) => `${CHANGE_TYPE_LABELS[t]} ${stat.byType[t]}`);
  const rows = [
    { label: '变更', value: stat.total },
    ...(stat.pendingReview ? [{ label: '待核验', value: stat.pendingReview }] : []),
  ];
  return buildTooltipHtml({
    title: name,
    code: f.properties.regionCode || undefined,
    rows,
    note: types.length ? types.join(' · ') : '无变更',
  });
}

function isActive(f: GeoMapFeature): boolean {
  if (props.activeProvinceName) return f.properties.name === props.activeProvinceName;
  const code = f.properties.regionCode ?? '';
  return Boolean(code && props.activeProvinceCode && code === props.activeProvinceCode);
}

function renderChart(): void {
  const collection = geo.value;
  if (!collection) return;
  registerGeo('xzqh-china', collection);
  const max = maxMetric.value;
  const data: ChoroplethDatum[] = collection.features.map((f) => {
    const stat = findStat(f);
    const value = metricValue(stat);
    const active = isActive(f);
    return {
      name: f.properties.name,
      value,
      color: stat ? mapFillColor(value, max) : MAP_MISSING_FILL,
      labelColor: mapLabelColor(value, max),
      tooltipHtml: tooltipFor(f, stat),
      ...(active ? { borderColor: SELECTED_BORDER, borderWidth: 2 } : {}),
    };
  });
  const option = buildChoroplethOption({
    mapName: 'xzqh-china',
    data,
    showLabels: true,
    labelFormatter: shortProvinceName,
    labelFontSize: 12,
    labelOffset: (n) => PROVINCE_LABEL_OFFSETS[n],
    roam: true,
    scaleLimit: { min: MIN_ZOOM, max: MAX_ZOOM },
    boundingCoords: CHINA_BOUNDS,
    inset: buildInsetPlacement(chartWidth.value, chartHeight.value, INSET_MAP),
  });
  applyOption(option, { zoom: view.zoom, center: view.center });
}

function zoomBy(factor: number): void {
  const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(view.zoom * factor * 100) / 100));
  if (next === view.zoom) return;
  view.zoom = next;
  renderChart();
}

function resetView(): void {
  view.zoom = 1;
  view.center = undefined;
  renderChart();
}

watch(
  [geo, metric, () => props.spatial, () => props.activeProvinceCode, () => props.activeProvinceName, chartWidth, chartHeight],
  () => {
    void nextTick(renderChart);
  },
  { flush: 'post' }
);

onMounted(async () => {
  try {
    const [collection, m] = await Promise.all([loadProvinceGeo(), loadMapMeta().catch(() => null)]);
    const hainan = collection.features.find((f) => f.properties.name === '海南省');
    if (hainan) registerGeo(INSET_MAP, { type: 'FeatureCollection', features: [hainan] });
    geo.value = collection;
    meta.value = m;
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err);
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="spatial-map">
    <div class="map-bar">
      <div class="metric-switch" role="group" aria-label="填色口径（按变更类型分层）">
        <button
          v-for="o in metricOptions"
          :key="o.key"
          type="button"
          :class="{ active: metric === o.key }"
          :aria-pressed="metric === o.key"
          @click="metric = o.key"
        >
          {{ o.label }}
        </button>
      </div>
    </div>

    <div class="map-wrap">
      <div
        ref="chartContainer"
        class="map-chart"
        role="img"
        :aria-label="`行政区划变更空间分布图（${legendTitle}），可滚轮缩放与拖拽平移`"
      />
      <div v-if="loading" class="map-overlay">加载边界数据…</div>
      <div v-else-if="loadError" class="map-overlay err">边界数据加载失败：{{ loadError }}</div>
      <div v-if="!loading && !loadError" class="zoom-controls" aria-label="地图缩放控制">
        <button type="button" title="放大" aria-label="放大" :disabled="view.zoom >= MAX_ZOOM" @click.stop="zoomBy(1.3)">+</button>
        <button type="button" title="缩小" aria-label="缩小" :disabled="view.zoom <= MIN_ZOOM" @click.stop="zoomBy(1 / 1.3)">−</button>
        <button type="button" title="复位视角" aria-label="复位视角" :disabled="!isZoomed" @click.stop="resetView">复位</button>
        <span v-if="isZoomed" class="zoom-badge mono">{{ Math.round(view.zoom * 100) }}%</span>
      </div>
    </div>

    <div class="map-foot">
      <div class="legend">
        <span class="legend-title">{{ legendTitle }}</span>
        <span v-for="s in legendStops" :key="s.t" class="legend-stop">
          <i :style="{ background: s.color }" />{{ s.n }}
        </span>
      </div>
      <div class="map-meta">
        <span v-if="meta">边界来源：{{ meta.provider }}（{{ meta.coordinateSystem }}）</span>
        <span v-if="missingBoundaryWithChanges.length" class="meta-warn">
          {{ missingBoundaryWithChanges.length }} 个有变更省份暂无边界（见排名）
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.spatial-map {
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
  padding: 12px 14px 14px;
}
.map-bar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 8px;
}
.metric-switch {
  display: inline-flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--page-bg);
  max-width: 100%;
  button {
    border: 0;
    background: transparent;
    color: var(--text-muted);
    font-size: 11.5px;
    padding: 4px 8px;
    border-radius: 5px;
    cursor: pointer;
    white-space: nowrap;
    transition: all 0.15s;
    &:hover { color: var(--text-body); }
    &:focus-visible {
      outline: 2px solid var(--brand);
      outline-offset: 1px;
    }
    &.active {
      background: var(--card-bg);
      color: var(--brand);
      font-weight: 600;
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
    }
  }
}
.map-wrap {
  position: relative;
  width: 100%;
  border-radius: var(--radius-sm);
  overflow: hidden;
}
.map-chart {
  width: 100%;
  height: clamp(320px, 38vw, 520px);
}
.map-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  color: var(--text-muted);
  background: rgba(255, 255, 255, 0.86);
  z-index: 5;
  &.err { color: #b45309; }
}
.zoom-controls {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 4;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  background: rgba(255, 255, 255, 0.92);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  box-shadow: var(--shadow-xs);
  button {
    min-width: 24px;
    height: 24px;
    padding: 0 6px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text-body);
    font-size: 12.5px;
    line-height: 1;
    cursor: pointer;
    transition: background 0.14s, color 0.14s;
    &:hover:not(:disabled) {
      background: var(--brand-soft);
      color: var(--brand);
    }
    &:disabled {
      color: var(--text-faint);
      cursor: not-allowed;
    }
  }
  .zoom-badge {
    padding: 0 5px;
    font-size: 11px;
    color: var(--text-muted);
  }
}
.map-foot {
  margin-top: 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.legend {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: var(--text-muted);
  flex-wrap: wrap;
}
.legend-title {
  font-weight: 600;
  color: var(--text-body);
}
.legend-stop {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-variant-numeric: tabular-nums;
  i {
    width: 16px;
    height: 10px;
    border-radius: 2px;
    border: 1px solid var(--border);
  }
}
.map-meta {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 11px;
  color: var(--text-muted);
}
.meta-warn {
  color: #b45309;
}
@media (max-width: 760px) {
  .metric-switch {
    justify-content: flex-start;
    button { font-size: 11px; padding: 4px 6px; }
  }
  .map-bar { justify-content: flex-start; }
  .map-chart { height: 320px; }
}
</style>
