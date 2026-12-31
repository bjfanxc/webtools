<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import type { RegionNode } from '@/types/region';
import type { MapVersionManifest } from '@/types/map-boundary';
import type { RegionMapStats, MapMetric, ProvinceMapStat, DivisionStat } from '@/utils/region-map-stats';
import { MAP_METRIC_LABELS, buildDivisionMapStats } from '@/utils/region-map-stats';
import { shortProvinceName, shortDivisionName, placeProvinceLabel, type LabelPlacement } from '@/utils/region-map-labels';
import {
  VB_W,
  VB_H,
  INSET,
  projectNational,
  createFittedProjector,
  collectBounds,
  buildFeaturePath,
  buildInsetPath,
  lerpColor,
  type Projector,
} from '@/utils/map-projection';
import { useMapViewport } from '@/composables/useMapViewport';
import {
  loadDefaultMapManifest,
  loadBoundaryFile,
  loadMapProblemList,
  loadLegacyProvinceAsset,
  type BoundaryFeature,
  type MapProblemItem,
} from '@/services/map-boundary-loader';

/**
 * 当前版本行政区划地图（只读 · 零运行时 key）
 * ------------------------------------------------------------
 * 优先加载独立版本化的地图边界资产（注册表 → manifest SHA-256 → 分省 GeoJSON SHA-256），
 * 支持 全国省级 → 省内地级 → 地内县级 三级下钻多边形着色；
 * 地图版本清单不可用时回退旧静态资产并显式标注（不伪造数据）。
 * 数据来自当前 version/region store 的真实节点，缺资料省份明确标识，
 * 严格区分 mcaCode（民政部）与 adcode（服务商）。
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

const provinceFeatures = shallowRef<BoundaryFeature[]>([]);
const cityFeatures = shallowRef<BoundaryFeature[]>([]);
const countyFeatures = shallowRef<BoundaryFeature[]>([]);
const loadedCityProvince = ref('');
const loadedCountyProvince = ref('');
const manifest = shallowRef<MapVersionManifest | null>(null);
const provenance = ref<Record<string, unknown>>({});
const loadError = ref('');
const drillError = ref('');
const loading = ref(true);
const drillLoading = ref(false);
const legacyFallback = ref(false);
const metric = ref<MapMetric>('subTotal');
const showLabels = ref(true);
const drillLevel = ref<1 | 2 | 3>(1);
const provinceCode = ref('');
const provinceName = ref('');
const cityCode = ref('');
const cityName = ref('');

const problemItems = shallowRef<MapProblemItem[]>([]);

// 视图缩放与平移（SVG transform；不影响投影坐标数据）
const {
  MIN_ZOOM,
  MAX_ZOOM,
  containerRef: mapWrapRef,
  zoom,
  panX,
  panY,
  isDragging,
  viewTransform,
  isZoomed,
  zoomAt,
  resetView,
  onWheel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  shouldSuppressClick,
} = useMapViewport();

const currentProblems = computed(() => {
  const items = problemItems.value;
  if (!items.length) return [];
  if (drillLevel.value === 1) return items.filter((p) => p.kind === 'pending' || p.kind === 'missing_boundary');
  const prefix = drillLevel.value === 3 && cityCode.value ? cityCode.value.slice(0, 4) : provinceCode.value.slice(0, 2);
  if (!prefix) return [];
  return items.filter((p) => (p.kind === 'pending' || p.kind === 'missing_boundary') && p.code.startsWith(prefix));
});

// 下钻视图投影：按当前要素集合包围盒自适应；全国视图用固定投影常量（公共工具）
const project = computed<Projector>(() => {
  if (drillLevel.value === 1 || currentFeatures.value.length === 0) return projectNational;
  const bounds = collectBounds(currentFeatures.value.map((f) => f.geometry.coordinates));
  return bounds ? createFittedProjector(bounds, { padding: 46 }) : projectNational;
});

function featurePath(f: BoundaryFeature, proj: Projector): string {
  return buildFeaturePath(f.geometry, proj);
}

const currentFeatures = computed<BoundaryFeature[]>(() => {
  if (drillLevel.value === 1) return provinceFeatures.value;
  if (drillLevel.value === 2) return cityFeatures.value;
  return countyFeatures.value.filter(
    (f) => f.properties.parentCode === cityCode.value || (!f.properties.parentCode && f.properties.regionCode.startsWith(cityCode.value.slice(0, 4)))
  );
});

const divisionStats = computed(() =>
  buildDivisionMapStats(props.provinces ?? [], drillLevel.value, provinceCode.value, cityCode.value)
);

interface RenderProvince {
  adcode: string;
  mcaCode: string;
  fullname: string;
  name: string;
  d: string;
  label: LabelPlacement | null;
  feature: BoundaryFeature;
}
const renderProvinces = computed<RenderProvince[]>(() => {
  const proj = project.value;
  return currentFeatures.value.map((f) => ({
    adcode: String(f.properties.sourceCode ?? f.properties.boundaryId),
    mcaCode: f.properties.regionCode ?? '',
    fullname: f.properties.fullname || f.properties.name,
    name: f.properties.name,
    d: featurePath(f, proj),
    label: f.properties.center
      ? placeProvinceLabel(
          f.properties.fullname || f.properties.name,
          proj(f.properties.center[0], f.properties.center[1])
        )
      : null,
    feature: f,
  }));
});

/** 名称标签：省级用简称+避让表；地县级用去行政后缀简称且无避让偏移 */
const displayLabels = computed(() =>
  renderProvinces.value.map((p) => ({
    ...p,
    label: p.label
      ? {
          ...p.label,
          text: drillLevel.value === 1 ? shortProvinceName(p.fullname) : shortDivisionName(p.fullname),
          ...(drillLevel.value === 1 ? {} : { pos: p.label.anchor, leader: false }),
        }
      : null,
  }))
);

function findStat(f: BoundaryFeature): ProvinceMapStat | DivisionStat | null {
  const code = f.properties.regionCode ?? '';
  const name = f.properties.fullname || f.properties.name;
  if (drillLevel.value === 1) {
    const s = props.stats;
    if (!s) return null;
    return (code ? s.byCode.get(code) : null) ?? s.byName.get(name) ?? null;
  }
  const d = divisionStats.value;
  return (code ? d.byCode.get(code) : null) ?? d.byName.get(name) ?? null;
}

function metricValue(s: ProvinceMapStat | DivisionStat | null): number {
  if (!s || s.missingData) return 0;
  if ('cityCount' in s) {
    if (metric.value === 'cityCount') return s.cityCount;
    if (metric.value === 'countyCount') return s.countyCount;
    return s.subTotal;
  }
  const d = s as DivisionStat;
  if (metric.value === 'cityCount') return d.childCount;
  if (metric.value === 'countyCount') return d.grandChildCount;
  return d.subTotal;
}

const metricLabels = computed<Record<MapMetric, string>>(() => {
  if (drillLevel.value === 1) return MAP_METRIC_LABELS;
  if (drillLevel.value === 2) return { subTotal: '下级总数', cityCount: '县级单位', countyCount: '乡级单位' };
  return { subTotal: '乡级单位', cityCount: '乡级单位', countyCount: '乡级单位' };
});

const maxMetric = computed(() => {
  const items = drillLevel.value === 1 ? (props.stats?.provinces ?? []) : divisionStats.value.items;
  return Math.max(1, ...items.filter((s) => !s.missingData).map((s) => metricValue(s)));
});

const SCALE_LO = [224, 236, 253];
const SCALE_HI = [37, 99, 235];
function metricRatio(f: BoundaryFeature): number {
  const s = findStat(f);
  if (!s || s.missingData) return -1;
  const n = metricValue(s);
  if (n === 0) return 0;
  return Math.pow(Math.min(1, n / maxMetric.value), 0.7);
}
function fillFor(f: BoundaryFeature): string {
  const t = metricRatio(f);
  if (t < 0) return '#eef0f4';
  if (t === 0) return '#f1f3f7';
  return lerpColor(SCALE_LO, SCALE_HI, t);
}
function labelDark(f: BoundaryFeature): boolean {
  return metricRatio(f) < 0.58;
}

function isSelected(f: BoundaryFeature): boolean {
  const fullname = f.properties.fullname || f.properties.name;
  return Boolean(props.selectedName && (fullname === props.selectedName || f.properties.name === props.selectedName));
}

const unmatchedBoundary = computed(() => {
  if (!props.stats) return [];
  const have = new Set(provinceFeatures.value.map((f) => f.properties.regionCode ?? ''));
  const haveNames = new Set(provinceFeatures.value.map((f) => f.properties.fullname || f.properties.name));
  return props.stats.provinces
    .filter((p) => (p.code ? !have.has(p.code) : !haveNames.has(p.name)))
    .map((p) => p.name);
});

// hover tooltip
const hover = ref<{ id: string; x: number; y: number } | null>(null);
const hoverFeature = computed(() =>
  currentFeatures.value.find((f) => String(f.properties.boundaryId) === hover.value?.id) ?? null
);
const hoverStat = computed(() => (hoverFeature.value ? findStat(hoverFeature.value) : null));
const hoverCounts = computed<Array<{ label: string; value: number }>>(() => {
  const s = hoverStat.value;
  if (!s) return [];
  if ('cityCount' in s) {
    return [
      { label: '地级', value: s.cityCount },
      { label: '县级', value: s.countyCount },
      { label: '乡级', value: s.townCount },
    ];
  }
  const d = s as DivisionStat;
  return [
    { label: '下级', value: d.childCount },
    { label: '下级总数', value: d.subTotal },
  ];
});

function onMove(e: MouseEvent, id: string): void {
  const rect = (e.currentTarget as SVGElement).closest('.map-wrap')!.getBoundingClientRect();
  hover.value = { id, x: e.clientX - rect.left, y: e.clientY - rect.top };
}
function onLeave(): void {
  hover.value = null;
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

function onClick(f: BoundaryFeature): void {
  if (shouldSuppressClick()) return;
  const fullname = f.properties.fullname || f.properties.name;
  emit('select', fullname);
  // 仅当独立地图版本（含分级分省边界文件）可用时允许下钻；旧静态资产只支持省级选中
  if (!manifest.value) return;
  if (drillLevel.value === 1) {
    provinceCode.value = f.properties.regionCode ?? '';
    provinceName.value = fullname;
    cityCode.value = '';
    cityName.value = '';
    drillLevel.value = 2;
    resetView();
  } else if (drillLevel.value === 2) {
    cityCode.value = f.properties.regionCode ?? '';
    cityName.value = fullname;
    drillLevel.value = 3;
    resetView();
  }
  emitDrill();
}

/** 键盘可达性：Enter / Space 等效点击（下钻或选中） */
function onActivateByKey(f: BoundaryFeature): void {
  if (shouldSuppressClick()) return;
  onClick(f);
}

function ariaFor(f: BoundaryFeature): string {
  const name = f.properties.fullname || f.properties.name;
  if (!manifest.value) return `${name}，按回车或空格选中`;
  return drillLevel.value < 3 ? `${name}，按回车或空格下钻` : `${name}，按回车或空格选中`;
}

function goLevel(level: 1 | 2 | 3): void {
  drillLevel.value = level;
  hover.value = null;
  resetView();
  if (level === 1) {
    provinceCode.value = '';
    provinceName.value = '';
    cityCode.value = '';
    cityName.value = '';
    cityFeatures.value = [];
    countyFeatures.value = [];
    loadedCityProvince.value = '';
    loadedCountyProvince.value = '';
  } else if (level === 2) {
    cityCode.value = '';
    cityName.value = '';
  }
  emitDrill();
}

function drillToCity(targetProvinceCode: string, targetProvinceName: string, targetCityCode: string, targetCityName: string): void {
  if (!manifest.value || !targetProvinceCode || !targetCityCode) return;
  provinceCode.value = targetProvinceCode;
  provinceName.value = targetProvinceName;
  cityCode.value = targetCityCode;
  cityName.value = targetCityName;
  hover.value = null;
  drillLevel.value = 3;
  resetView();
  emitDrill();
}

defineExpose({
  drillToCity,
  goLevel,
  canDrill: computed(() => Boolean(manifest.value)),
});

// 南海诸岛插图（合规）：仅在全国省级视图显示
const hainanInsetPath = computed(() => {
  const f = provinceFeatures.value.find((x) => x.properties.sourceCode === '460000');
  return f ? buildInsetPath(f.geometry) : '';
});

const legendStops = computed(() => {
  const max = maxMetric.value;
  return [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    t,
    n: Math.round(max * t),
    color: t === 0 ? '#f1f3f7' : lerpColor(SCALE_LO, SCALE_HI, Math.pow(t, 0.7)),
  }));
});

async function loadDrillFiles(): Promise<void> {
  drillError.value = '';
  if (drillLevel.value === 1 || !manifest.value || !provinceCode.value) return;
  const targetProvince = provinceCode.value;
  drillLoading.value = true;
  try {
    if (drillLevel.value === 2 && loadedCityProvince.value !== targetProvince) {
      cityFeatures.value = [];
      const asset = await loadBoundaryFile(manifest.value, 'cities', targetProvince);
      if (provinceCode.value !== targetProvince) return;
      cityFeatures.value = asset.features;
      loadedCityProvince.value = targetProvince;
    }
    if (drillLevel.value === 3 && loadedCountyProvince.value !== targetProvince) {
      countyFeatures.value = [];
      const asset = await loadBoundaryFile(manifest.value, 'counties', targetProvince);
      if (provinceCode.value !== targetProvince) return;
      countyFeatures.value = asset.features;
      loadedCountyProvince.value = targetProvince;
    }
  } catch (err) {
    drillError.value = err instanceof Error ? err.message : String(err);
  } finally {
    drillLoading.value = false;
  }
}

watch([drillLevel, provinceCode], () => {
  void loadDrillFiles();
});

onMounted(async () => {
  try {
    const m = await loadDefaultMapManifest();
    const asset = await loadBoundaryFile(m, 'provinces');
    manifest.value = m;
    provenance.value = asset.provenance ?? {};
    provinceFeatures.value = asset.features;
    // 读取版本化问题清单（非阻塞，缺失不影响地图主渲染）
    void loadMapProblemList(m)
      .then((list) => {
        problemItems.value = list;
      })
      .catch(() => {});
  } catch {
    // 版本化资产不可用时回退旧静态资产并显式标注，不伪造数据
    legacyFallback.value = true;
    try {
      const asset = await loadLegacyProvinceAsset();
      provinceFeatures.value = asset.features;
      provenance.value = asset.provenance;
    } catch (err) {
      loadError.value = err instanceof Error ? err.message : String(err);
    }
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
        <span class="map-title-sub">当前版本真实数据 · 省级明细按展示树统计 · 点击省份下钻</span>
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
        <div class="metric-switch" role="group" aria-label="填色口径">
          <button
            v-for="(label, key) in metricLabels"
            :key="key"
            :class="{ active: metric === key }"
            @click="metric = key as MapMetric"
          >
            {{ label }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="drillLevel > 1" class="map-breadcrumb">
      <button @click="goLevel(1)">全国</button>
      <span class="crumb-sep">/</span>
      <button :class="{ current: drillLevel === 2 }" @click="goLevel(2)">{{ provinceName }}</button>
      <template v-if="drillLevel === 3">
        <span class="crumb-sep">/</span>
        <span class="crumb-current">{{ cityName }}</span>
      </template>
      <span class="crumb-hint">点击多边形继续下钻</span>
    </div>

    <div v-if="loading" class="map-state">加载边界数据…</div>
    <div v-else-if="loadError" class="map-state err">边界数据加载失败：{{ loadError }}</div>
    <template v-else>
      <div v-if="drillError" class="map-state err">下钻边界加载失败：{{ drillError }}</div>
      <div v-else-if="drillLoading" class="map-state">加载下级边界…</div>
      <div
        ref="mapWrapRef"
        class="map-wrap"
        :class="{ zoomable: zoom > 1.001, dragging: isDragging }"
        @wheel="onWheel"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @pointerleave="onPointerUp"
      >
        <div class="zoom-controls" aria-label="地图缩放控制">
          <button type="button" title="放大" aria-label="放大" :disabled="zoom >= MAX_ZOOM" @click.stop="zoomAt(1.3)">+</button>
          <button type="button" title="缩小" aria-label="缩小" :disabled="zoom <= MIN_ZOOM" @click.stop="zoomAt(1 / 1.3)">−</button>
          <button type="button" title="复位视角" aria-label="复位视角" :disabled="!isZoomed" @click.stop="resetView">复位</button>
          <span v-if="isZoomed" class="zoom-badge mono">{{ Math.round(zoom * 100) }}%</span>
        </div>
        <svg :viewBox="`0 0 ${VB_W} ${VB_H}`" class="map-svg" role="img" aria-label="中国行政区划地图">
          <g :transform="viewTransform">
            <path
              v-for="p in renderProvinces"
              :key="p.adcode"
              :d="p.d"
              :fill="fillFor(p.feature)"
              :class="{
                selected: isSelected(p.feature),
                missing: findStat(p.feature)?.missingData,
              }"
              fill-rule="evenodd"
              tabindex="0"
              role="button"
              :aria-label="ariaFor(p.feature)"
              @mousemove="onMove($event, String(p.feature.properties.boundaryId))"
              @mouseleave="onLeave"
              @click="onClick(p.feature)"
              @keydown.enter.prevent="onActivateByKey(p.feature)"
              @keydown.space.prevent="onActivateByKey(p.feature)"
            />
          </g>
          <!-- 省/地/县名称标签（含密集省份引线避让；不拦截指针事件） -->
          <g v-if="showLabels" class="map-labels" :transform="viewTransform" aria-hidden="true">
            <template v-for="p in displayLabels" :key="`lb-${p.adcode}`">
              <template v-if="p.label">
                <line
                  v-if="p.label.leader"
                  :x1="p.label.anchor[0]"
                  :y1="p.label.anchor[1]"
                  :x2="p.label.pos[0]"
                  :y2="p.label.pos[1]"
                  class="label-leader"
                />
                <circle
                  v-if="p.label.leader"
                  :cx="p.label.anchor[0]"
                  :cy="p.label.anchor[1]"
                  r="1.6"
                  class="label-dot"
                />
                <text
                  :x="p.label.pos[0]"
                  :y="p.label.pos[1]"
                  text-anchor="middle"
                  dominant-baseline="central"
                  :class="{ dark: labelDark(p.feature), missing: findStat(p.feature)?.missingData, drill: drillLevel > 1 }"
                >
                  {{ p.label.text }}
                </text>
              </template>
            </template>
          </g>
          <!-- 南海诸岛插图（合规，仅全国视图） -->
          <g v-if="drillLevel === 1" class="inset">
            <rect :x="INSET.x" :y="INSET.y" :width="INSET.w" :height="INSET.h" rx="6" />
            <path v-if="hainanInsetPath" :d="hainanInsetPath" class="inset-land" fill-rule="evenodd" />
            <text :x="INSET.x + INSET.w / 2" :y="INSET.y + INSET.h - 8" text-anchor="middle">南海诸岛</text>
          </g>
        </svg>

        <div
          v-if="hover && hoverFeature"
          class="map-tip"
          :style="{ left: Math.min(hover.x + 14, 620) + 'px', top: hover.y + 14 + 'px' }"
        >
          <div class="tip-name">{{ hoverFeature.properties.fullname }}</div>
          <div v-if="findStat(hoverFeature)?.missingData" class="tip-missing">
            民政部代码资料暂缺 · 无下级数据
          </div>
          <template v-else-if="hoverStat">
            <div class="tip-code mono">{{ hoverFeature.properties.regionCode || '—' }}</div>
            <div class="tip-grid">
              <span v-for="c in hoverCounts" :key="c.label">{{ c.label }} <b>{{ c.value }}</b></span>
            </div>
          </template>
          <div v-else class="tip-zero">无当前版本数据</div>
        </div>
      </div>

      <div class="map-foot">
        <div class="legend">
          <span class="legend-title">{{ metricLabels[metric] }}</span>
          <span v-for="s in legendStops" :key="s.t" class="legend-stop">
            <i :style="{ background: s.color }" />{{ s.n }}
          </span>
          <span class="legend-missing"><i class="missing-swatch" />资料暂缺</span>
        </div>
        <div class="map-meta">
          <span v-if="provenance?.provider">边界来源：{{ String(provenance.provider) }}（{{ String(provenance.coordinateSystem ?? '') }}）</span>
          <span v-if="manifest" class="meta-ver">地图版本 {{ manifest.versionId }} · SHA-256 校验通过</span>
          <span v-else class="meta-warn">旧静态资产（未纳入独立地图版本管理）</span>
          <span v-if="currentProblems.length" class="meta-warn">
            当前视图含 {{ currentProblems.length }} 项边界/关联待说明
            <router-link to="/quality" class="meta-link">查看质量报告 →</router-link>
          </span>
          <span v-if="unmatchedBoundary.length" class="meta-warn">
            {{ unmatchedBoundary.length }} 省无对应边界（{{ unmatchedBoundary.join('、') }}）
          </span>
        </div>
      </div>
    </template>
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
.metric-switch {
  display: inline-flex;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--page-bg);
  button {
    border: 0;
    background: transparent;
    color: var(--text-muted);
    font-size: 11.5px;
    padding: 5px 10px;
    border-radius: 5px;
    cursor: pointer;
    transition: all 0.15s;
    &:hover { color: var(--text-body); }
    &.active {
      background: var(--card-bg);
      color: var(--brand);
      font-weight: 600;
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
    }
  }
}
.map-breadcrumb {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 2px 0 8px;
  font-size: 12px;
  color: var(--text-muted);
  button {
    border: 0;
    background: transparent;
    color: var(--brand);
    cursor: pointer;
    padding: 2px 4px;
    font-size: 12px;
    &.current { font-weight: 600; color: var(--text-title); cursor: default; }
  }
  .crumb-sep { color: var(--text-faint); }
  .crumb-current { color: var(--text-title); font-weight: 600; }
  .crumb-hint { margin-left: auto; font-size: 11px; color: var(--text-faint); }
}
.map-state {
  padding: 60px 0;
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
  &.err { color: #b45309; padding: 16px 0; }
}
.map-wrap {
  position: relative;
  width: 100%;
  overflow: hidden;
  border-radius: var(--radius-sm);
  user-select: none;
  &.zoomable {
    cursor: grab;
  }
  &.dragging {
    cursor: grabbing;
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
.meta-link {
  color: var(--brand);
  text-decoration: none;
  margin-left: 4px;
  &:hover { text-decoration: underline; }
}
.map-svg {
  width: 100%;
  height: auto;
  display: block;

  path {
    stroke: #ffffff;
    stroke-width: 0.8;
    cursor: pointer;
    transition: fill 0.15s, stroke 0.15s;

    &:hover {
      stroke: var(--brand);
      stroke-width: 1.6;
    }
    &:focus-visible {
      outline: none;
      stroke: var(--brand-ink);
      stroke-width: 2.4;
    }
    &.selected {
      stroke: var(--brand-ink);
      stroke-width: 2.2;
    }
    &.missing {
      stroke-dasharray: 3 2;
      stroke: var(--border-strong);
    }
  }
}
.map-labels {
  pointer-events: none;
  text {
    font-size: 14px;
    font-weight: 600;
    fill: #1e3a5f;
    paint-order: stroke;
    stroke: rgba(255, 255, 255, 0.92);
    stroke-width: 3.2px;
    stroke-linejoin: round;
    letter-spacing: 0.2px;
    &.drill { font-size: 11px; }
    &.dark {
      fill: #ffffff;
      stroke: rgba(15, 32, 66, 0.72);
      stroke-width: 3px;
    }
    &.missing {
      fill: #92400e;
    }
  }
  .label-leader {
    stroke: #94a3b8;
    stroke-width: 0.85;
  }
  .label-dot {
    fill: #64748b;
  }
}
.inset {
  rect {
    fill: var(--card-bg);
    stroke: var(--border-strong);
    stroke-width: 1;
    stroke-dasharray: 3 2;
  }
  .inset-land {
    fill: #c5d6fa;
    stroke: #ffffff;
    stroke-width: 0.5;
  }
  text {
    font-size: 11px;
    fill: var(--text-muted);
  }
}
.map-tip {
  position: absolute;
  z-index: 5;
  pointer-events: none;
  background: var(--card-bg);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  box-shadow: var(--shadow-pop);
  padding: 8px 10px;
  min-width: 156px;
  max-width: 240px;
}
.tip-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-title);
}
.tip-code {
  margin-top: 2px;
  font-size: 11px;
  color: var(--text-muted);
}
.tip-grid {
  margin-top: 6px;
  display: flex;
  gap: 10px;
  font-size: 11.5px;
  color: var(--text-muted);
  b { color: var(--brand); font-size: 13px; font-variant-numeric: tabular-nums; }
}
.tip-missing,
.tip-zero {
  margin-top: 5px;
  font-size: 11.5px;
  color: #b45309;
}
.tip-zero { color: var(--text-faint); }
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
.meta-ver {
  color: var(--brand);
}
.meta-warn {
  color: #b45309;
}
@media (max-width: 760px) {
  .metric-switch button { padding: 5px 7px; font-size: 11px; }
}
</style>
