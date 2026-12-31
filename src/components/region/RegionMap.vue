<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { registerMap } from 'echarts/core';
import type { RegionNode } from '@/types/region';
import type { GeoMapCollection, GeoMapFeature, GeoMapMeta } from '@/types/geo-map';
import type { RegionMapStats, ProvinceMapStat, DivisionStat } from '@/utils/region-map-stats';
import { buildDivisionMapStats } from '@/utils/region-map-stats';
import { shortProvinceName, shortDivisionName, PROVINCE_LABEL_OFFSETS } from '@/utils/region-map-labels';
import {
  MAP_MISSING_FILL,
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
import {
  findFeatureByName,
  loadCityGeo,
  loadCountyGeo,
  loadMapMeta,
  loadProvinceGeo,
} from '@/services/geo-map-loader';

/**
 * 当前版本行政区划地图（ECharts · 只读 · 零运行时 key）
 * ------------------------------------------------------------
 * 静态边界资产 public/data/maps（2025 年高德 GCJ-02 简化边界）经 ECharts MapChart 渲染；
 * 支持 全国省级 → 省内地级（含省直辖县级）→ 地内县级 / 直辖市区县 三级下钻着色；
 * 填色口径固定为当前层级「下级总数」（县级视图为「乡级单位」），不提供口径切换；
 * 统计与代码始终来自当前版本行政区划真实数据，台湾省资料暂缺明确标识、不补造代码。
 */
const props = defineProps<{
  stats: RegionMapStats | null;
  selectedName?: string;
  provinces?: RegionNode[];
}>();
const emit = defineEmits<{
  (e: 'select', provinceName: string): void;
  (e: 'drill', info: { level: 1 | 2 | 3; provinceCode: string; provinceName: string; cityCode: string; cityName: string }): void;
}>();

const INSET_MAP = 'xzqh-south-sea';
const MIN_ZOOM = 1;
const MAX_ZOOM = 8;
const SELECTED_BORDER = '#1d4ed8';
/** 全国视图主图范围：聚焦大陆与海南岛，南海诸岛由右下角插图完整呈现（合规） */
const CHINA_BOUNDS: number[][] = [
  [72.5, 17],
  [136, 55],
];

const provinceGeo = shallowRef<GeoMapCollection | null>(null);
const citiesGeo = shallowRef<GeoMapCollection | null>(null);
const countiesGeo = shallowRef<GeoMapCollection | null>(null);
const meta = shallowRef<GeoMapMeta | null>(null);
const loading = ref(true);
const loadError = ref('');
const drillError = ref('');
const drillLoading = ref(false);
const showLabels = ref(true);
const drillLevel = ref<1 | 2 | 3>(1);
const provinceCode = ref('');
const provinceName = ref('');
const cityCode = ref('');
const cityName = ref('');

const view = reactive<MapSeriesView>({ zoom: 1, center: undefined });
const isZoomed = computed(() => view.zoom > 1.001);

const registered = new Map<string, GeoMapCollection>();
function registerGeo(name: string, geo: GeoMapCollection): void {
  if (registered.get(name) === geo) return;
  registerMap(name, geo as unknown as Parameters<typeof registerMap>[1]);
  registered.set(name, geo);
}

const {
  containerRef: chartContainer,
  width: chartWidth,
  height: chartHeight,
  applyOption,
  readView,
} = useEChartsMap({
  onSelect: (name) => onPolygonSelect(name),
  onRoam: () => syncView(),
});

function syncView(): void {
  const v = readView();
  view.zoom = v.zoom;
  view.center = v.center;
}

const hasCityLevel = computed(() => Boolean(citiesGeo.value));

/** 当前下钻层级的要素集合 */
const currentGeo = computed<GeoMapCollection | null>(() => {
  if (drillLevel.value === 1) return provinceGeo.value;
  const counties = countiesGeo.value?.features ?? [];
  if (drillLevel.value === 2) {
    const features = [...(citiesGeo.value?.features ?? [])];
    // 省直辖县级单位（仙桃、济源、海南 469xxx、新疆 659xxx 等）无地级边界，来自县级文件且直接隶属省级
    for (const f of counties) {
      if (f.properties.parentCode === provinceCode.value) features.push(f);
    }
    return features.length ? { type: 'FeatureCollection', features } : null;
  }
  const features = cityCode.value
    ? counties.filter((f) => f.properties.parentCode === cityCode.value)
    : counties.filter((f) => f.properties.parentCode === provinceCode.value);
  return features.length ? { type: 'FeatureCollection', features } : null;
});

const mapName = computed(() => {
  if (drillLevel.value === 1) return 'xzqh-china';
  if (drillLevel.value === 2) return `xzqh-prov-${provinceCode.value}`;
  return `xzqh-county-${cityCode.value || provinceCode.value}`;
});

const divisionStats = computed(() =>
  buildDivisionMapStats(props.provinces ?? [], drillLevel.value, provinceCode.value, cityCode.value)
);

function findStat(f: GeoMapFeature): ProvinceMapStat | DivisionStat | null {
  const code = f.properties.regionCode ?? '';
  const name = f.properties.name;
  if (drillLevel.value === 1) {
    const s = props.stats;
    if (!s) return null;
    return (code ? s.byCode.get(code) : null) ?? s.byName.get(name) ?? null;
  }
  const d = divisionStats.value;
  return (code ? d.byCode.get(code) : null) ?? d.byName.get(name) ?? null;
}

/** 统一填色指标：当前层级的下级总数（省级＝地级+县级+乡级，地级＝县级+乡级，县级＝乡级） */
function statValue(s: ProvinceMapStat | DivisionStat | null): number {
  if (!s || s.missingData) return 0;
  return s.subTotal;
}

const legendTitle = computed(() => (drillLevel.value === 3 ? '乡级单位' : '下级总数'));

const maxStat = computed(() => {
  const items = drillLevel.value === 1 ? (props.stats?.provinces ?? []) : divisionStats.value.items;
  return Math.max(1, ...items.filter((s) => !s.missingData).map((s) => statValue(s)));
});

const legendStops = computed(() => buildLegendStops(maxStat.value));

const unmatchedBoundary = computed(() => {
  if (!props.stats || !provinceGeo.value) return [];
  const haveCodes = new Set(
    provinceGeo.value.features.map((f) => f.properties.regionCode ?? '').filter((c) => c !== '')
  );
  const haveNames = new Set(provinceGeo.value.features.map((f) => f.properties.name));
  return props.stats.provinces
    .filter((p) => (p.code ? !haveCodes.has(p.code) : !haveNames.has(p.name)))
    .map((p) => p.name);
});

function tooltipFor(f: GeoMapFeature, stat: ProvinceMapStat | DivisionStat | null, missing: boolean): string {
  const name = f.properties.name;
  if (!stat) return buildTooltipHtml({ title: name, note: '无当前版本数据' });
  if (missing) return buildTooltipHtml({ title: name, warn: '民政部代码资料暂缺 · 无下级数据' });
  const code = f.properties.regionCode ?? '';
  if (drillLevel.value === 1) {
    const s = stat as ProvinceMapStat;
    return buildTooltipHtml({
      title: name,
      code: code || undefined,
      rows: [
        { label: '地级', value: s.cityCount },
        { label: '县级', value: s.countyCount },
        { label: '乡级', value: s.townCount },
      ],
    });
  }
  const d = stat as DivisionStat;
  return buildTooltipHtml({
    title: name,
    code: code || undefined,
    rows: [
      { label: '下级', value: d.childCount },
      { label: '下级总数', value: d.subTotal },
    ],
  });
}

function renderChart(): void {
  const geo = currentGeo.value;
  if (!geo || !geo.features.length) return;
  const name = mapName.value;
  registerGeo(name, geo);
  const max = maxStat.value;
  const selectedName = props.selectedName ?? '';
  const data: ChoroplethDatum[] = geo.features.map((f) => {
    const stat = findStat(f);
    const missing = !stat || stat.missingData;
    const value = missing ? 0 : statValue(stat);
    const selected = Boolean(selectedName && f.properties.name === selectedName);
    return {
      name: f.properties.name,
      value,
      color: missing ? MAP_MISSING_FILL : mapFillColor(value, max),
      labelColor: mapLabelColor(value, max),
      tooltipHtml: tooltipFor(f, stat, missing),
      ...(selected ? { borderColor: SELECTED_BORDER, borderWidth: 2.2 } : {}),
    };
  });
  const option = buildChoroplethOption({
    mapName: name,
    data,
    showLabels: showLabels.value,
    labelFormatter: drillLevel.value === 1 ? shortProvinceName : shortDivisionName,
    labelFontSize: drillLevel.value === 1 ? 12 : drillLevel.value === 2 ? 11 : 10,
    labelOffset: drillLevel.value === 1 ? (n) => PROVINCE_LABEL_OFFSETS[n] : undefined,
    roam: true,
    scaleLimit: { min: MIN_ZOOM, max: MAX_ZOOM },
    boundingCoords: drillLevel.value === 1 ? CHINA_BOUNDS : undefined,
    layoutCenter: drillLevel.value > 1 ? ['50%', '50%'] : undefined,
    layoutSize: drillLevel.value > 1 ? '96%' : undefined,
    inset:
      drillLevel.value === 1
        ? buildInsetPlacement(chartWidth.value, chartHeight.value, INSET_MAP)
        : null,
  });
  applyOption(option, { zoom: view.zoom, center: view.center });
}

function resetViewState(): void {
  view.zoom = 1;
  view.center = undefined;
}

function zoomBy(factor: number): void {
  const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(view.zoom * factor * 100) / 100));
  if (next === view.zoom) return;
  view.zoom = next;
  renderChart();
}

function resetView(): void {
  resetViewState();
  renderChart();
}

function emitDrill(): void {
  emit('drill', {
    level: drillLevel.value,
    provinceCode: provinceCode.value,
    provinceName: provinceName.value,
    cityCode: cityCode.value,
    cityName: cityName.value,
  });
}

let drillSeq = 0;

async function drillIntoProvince(feature: GeoMapFeature): Promise<void> {
  const code = feature.properties.regionCode ?? '';
  const fullname = feature.properties.name;
  if (!code || drillLevel.value !== 1) return;
  const seq = ++drillSeq;
  drillError.value = '';
  drillLoading.value = true;
  try {
    const [cities, counties] = await Promise.all([loadCityGeo(code), loadCountyGeo(code)]);
    if (seq !== drillSeq || drillLevel.value !== 1) return;
    // 港澳无下级边界文件：保持全国视图（仅选中），不伪造下级
    if (!cities && !counties) return;
    provinceCode.value = code;
    provinceName.value = fullname;
    cityCode.value = '';
    cityName.value = '';
    citiesGeo.value = cities;
    countiesGeo.value = counties;
    resetViewState();
    // 直辖市无地级文件：直接进入县级（区县）视图
    drillLevel.value = cities ? 2 : 3;
    emitDrill();
  } catch (err) {
    drillError.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (seq === drillSeq) drillLoading.value = false;
  }
}

function drillIntoLevel2(feature: GeoMapFeature): void {
  const code = feature.properties.regionCode ?? '';
  if (!code) return;
  const hasCountyChildren = (countiesGeo.value?.features ?? []).some((f) => f.properties.parentCode === code);
  // 省直辖县级单位没有县级边界：仅选中，不再下钻
  if (!hasCountyChildren) return;
  cityCode.value = code;
  cityName.value = feature.properties.name;
  resetViewState();
  drillLevel.value = 3;
  emitDrill();
}

function onPolygonSelect(name: string): void {
  const feature = findFeatureByName(currentGeo.value, name);
  if (!feature) return;
  emit('select', name);
  if (drillLevel.value === 1) {
    void drillIntoProvince(feature);
  } else if (drillLevel.value === 2) {
    drillIntoLevel2(feature);
  }
}

function goLevel(level: 1 | 2 | 3): void {
  if (level === drillLevel.value) return;
  if (level === 2 && !hasCityLevel.value) return;
  drillSeq++;
  drillLoading.value = false;
  drillError.value = '';
  drillLevel.value = level;
  if (level === 1) {
    provinceCode.value = '';
    provinceName.value = '';
    cityCode.value = '';
    cityName.value = '';
    citiesGeo.value = null;
    countiesGeo.value = null;
  } else {
    cityCode.value = '';
    cityName.value = '';
  }
  resetViewState();
  emitDrill();
}

async function drillToCity(
  targetProvinceCode: string,
  targetProvinceName: string,
  targetCityCode: string,
  targetCityName: string
): Promise<void> {
  if (!targetProvinceCode || !targetCityCode) return;
  try {
    if (provinceCode.value !== targetProvinceCode || (!countiesGeo.value && !citiesGeo.value)) {
      const seq = ++drillSeq;
      const [cities, counties] = await Promise.all([
        loadCityGeo(targetProvinceCode),
        loadCountyGeo(targetProvinceCode),
      ]);
      if (seq !== drillSeq) return;
      provinceCode.value = targetProvinceCode;
      provinceName.value = targetProvinceName;
      citiesGeo.value = cities;
      countiesGeo.value = counties;
    }
    // 直辖市：县级地图显示全部区县，按区名选中，不按区代码过滤多边形
    if (!citiesGeo.value) {
      cityCode.value = '';
      cityName.value = '';
      resetViewState();
      drillLevel.value = 3;
      emitDrill();
      return;
    }
    const hasCountyChildren = (countiesGeo.value?.features ?? []).some(
      (f) => f.properties.parentCode === targetCityCode
    );
    // 省直辖县级单位：仅由调用方更新选中态，地图停留在当前层级
    if (!hasCountyChildren) return;
    cityCode.value = targetCityCode;
    cityName.value = targetCityName;
    resetViewState();
    drillLevel.value = 3;
    emitDrill();
  } catch (err) {
    drillError.value = err instanceof Error ? err.message : String(err);
  }
}

defineExpose({
  drillToCity,
  goLevel,
  canDrill: computed(() => Boolean(provinceGeo.value)),
});

watch(
  [currentGeo, showLabels, () => props.selectedName, () => props.stats, divisionStats, chartWidth, chartHeight],
  () => {
    void nextTick(renderChart);
  },
  { flush: 'post' }
);

onMounted(async () => {
  try {
    const [geo, m] = await Promise.all([loadProvinceGeo(), loadMapMeta().catch(() => null)]);
    const hainan = geo.features.find((f) => f.properties.name === '海南省');
    if (hainan) {
      registerGeo(INSET_MAP, { type: 'FeatureCollection', features: [hainan] });
    }
    provinceGeo.value = geo;
    meta.value = m;
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err);
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="region-map">
    <div class="map-bar">
      <div class="map-title">
        <span class="map-title-main">全国行政区划地图</span>
        <span class="map-title-sub">当前版本真实数据 · 省级明细按展示树统计 · 点击区域下钻</span>
      </div>
      <div class="map-controls">
        <button
          class="label-toggle"
          :class="{ active: showLabels }"
          :aria-pressed="showLabels"
          @click="showLabels = !showLabels"
        >
          {{ drillLevel === 1 ? '省名' : '地名' }}
        </button>
      </div>
    </div>

    <div v-if="drillLevel > 1" class="map-breadcrumb">
      <button type="button" @click="goLevel(1)">全国</button>
      <span class="crumb-sep">/</span>
      <button
        type="button"
        :class="{ current: drillLevel === 2 || !hasCityLevel }"
        :disabled="!hasCityLevel && drillLevel === 3"
        @click="goLevel(2)"
      >
        {{ provinceName }}
      </button>
      <template v-if="drillLevel === 3 && hasCityLevel">
        <span class="crumb-sep">/</span>
        <span class="crumb-current">{{ cityName }}</span>
      </template>
      <span class="crumb-hint">点击地图区域继续下钻，或使用右侧清单</span>
    </div>

    <div class="map-wrap">
      <div
        ref="chartContainer"
        class="map-chart"
        role="img"
        :aria-label="`中国行政区划地图（${drillLevel === 1 ? '全国省级' : drillLevel === 2 ? provinceName + '地级' : (cityName || provinceName) + '县级'}），可滚轮缩放与拖拽平移`"
      />
      <div v-if="loading" class="map-overlay">加载边界数据…</div>
      <div v-else-if="loadError" class="map-overlay err">边界数据加载失败：{{ loadError }}</div>
      <div v-else-if="drillError" class="map-overlay err">下钻边界加载失败：{{ drillError }}</div>
      <div v-else-if="drillLoading" class="map-overlay subtle">加载下级边界…</div>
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
        <span class="legend-missing"><i class="missing-swatch" />资料暂缺</span>
      </div>
      <div class="map-meta">
        <span v-if="meta">边界来源：{{ meta.provider }}（{{ meta.coordinateSystem }}）· {{ meta.dataAsOf }} 年版</span>
        <span v-if="meta" class="meta-note" :title="meta.licenseNote">仅供数据可视化，非标准地图</span>
        <span v-if="unmatchedBoundary.length" class="meta-warn">
          {{ unmatchedBoundary.length }} 省无对应边界（{{ unmatchedBoundary.join('、') }}）
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.region-map {
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
  padding: 14px 16px 16px;
}
.map-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.map-title {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}
.map-title-main {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-title);
}
.map-title-sub {
  font-size: 11.5px;
  color: var(--text-muted);
}
.map-controls {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.label-toggle {
  border: 1px solid var(--border);
  background: var(--page-bg);
  color: var(--text-muted);
  font-size: 11.5px;
  padding: 5px 9px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: all 0.15s;
  &:hover { color: var(--text-body); }
  &.active {
    background: var(--card-bg);
    color: var(--brand);
    border-color: var(--brand);
    font-weight: 600;
  }
}
.map-breadcrumb {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 2px 0 8px;
  font-size: 12px;
  color: var(--text-muted);
  flex-wrap: wrap;
  button {
    border: 0;
    background: transparent;
    color: var(--brand);
    cursor: pointer;
    padding: 2px 4px;
    font-size: 12px;
    &.current { font-weight: 600; color: var(--text-title); cursor: default; }
    &:disabled { color: var(--text-title); cursor: default; }
  }
  .crumb-sep { color: var(--text-faint); }
  .crumb-current { color: var(--text-title); font-weight: 600; }
  .crumb-hint { margin-left: auto; font-size: 11px; color: var(--text-faint); }
}
.map-wrap {
  position: relative;
  width: 100%;
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: var(--card-bg);
}
.map-chart {
  width: 100%;
  height: clamp(360px, 42vw, 580px);
}
.map-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
  background: rgba(255, 255, 255, 0.86);
  z-index: 5;
  &.err { color: #b45309; }
  &.subtle {
    inset: auto 0 8px 0;
    margin: 0 auto;
    width: max-content;
    max-width: 90%;
    padding: 4px 10px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.94);
    box-shadow: var(--shadow-xs);
    font-size: 11.5px;
    z-index: 4;
  }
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
.legend-missing {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 4px;
  .missing-swatch {
    width: 16px;
    height: 10px;
    border-radius: 2px;
    border: 1px dashed var(--border-strong);
    background: #eef0f4;
  }
}
.map-meta {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 11px;
  color: var(--text-muted);
}
.meta-note {
  cursor: help;
  text-decoration: underline dotted;
}
.meta-warn {
  color: #b45309;
}
@media (max-width: 760px) {
  .map-chart {
    height: 340px;
  }
  .crumb-hint {
    display: none;
  }
}
</style>
