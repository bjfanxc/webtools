<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import type { SpatialDiffReport, ProvinceSpatialStat } from '@/types/region-spatial';
import { CHANGE_TYPES, CHANGE_TYPE_LABELS, type ChangeType } from '@/types/region-change';
import { placeProvinceLabel, type LabelPlacement } from '@/utils/region-map-labels';
import {
  VB_W,
  VB_H,
  INSET,
  projectNational,
  buildFeaturePath,
  buildInsetPath,
  lerpColor,
} from '@/utils/map-projection';
import { useMapViewport } from '@/composables/useMapViewport';
import {
  loadDefaultMapManifest,
  loadBoundaryFile,
  loadLegacyProvinceAsset,
  type BoundaryFeature,
} from '@/services/map-boundary-loader';

/**
 * 差异空间分布 choropleth（第五阶段 · 只读 · 零运行时 key）
 * ------------------------------------------------------------
 * 优先经 map-boundary-loader 读取独立版本化地图资产（注册表 → manifest SHA-256 →
 * provinces.json SHA-256 校验）；不可用时回退旧静态资产并显式标注。
 * 复用公共地图工具（投影 / 路径 / 南海插图 / 视口缩放平移）：
 * 支持按变更总数或按变更类型（新增/撤销/更名/代码变更…）分层填色、滚轮缩放与拖拽平移；
 * hover 显示省名+数量+类型明细，点击省份联动比较页筛选。
 * 严格区分 regionCode（民政部代码，台湾省为空）与 sourceCode（服务商边界标识）：
 * 统计优先按民政部代码匹配，无代码省份按名称匹配，不臆造代码。
 */
const props = defineProps<{
  spatial: SpatialDiffReport | null;
  activeProvinceCode?: string;
  activeProvinceName?: string;
}>();
const emit = defineEmits<{ (e: 'select', provinceName: string): void }>();

const features = shallowRef<BoundaryFeature[]>([]);
const provenance = ref<Record<string, unknown>>({});
const mapVersionId = ref('');
const legacyFallback = ref(false);
const loadError = ref('');
const loading = ref(true);

/** 填色口径：'total' 全部变更数；否则按该变更类型计数分层填色 */
type FillMetric = 'total' | ChangeType;
const metric = ref<FillMetric>('total');
const metricOptions = computed<Array<{ key: FillMetric; label: string }>>(() => [
  { key: 'total', label: '全部变更' },
  ...CHANGE_TYPES.map((t) => ({ key: t as FillMetric, label: CHANGE_TYPE_LABELS[t] })),
]);

// 视图缩放与平移（复用公共视口 composable；仅变换 SVG，不改变地理数据）
const {
  MIN_ZOOM,
  MAX_ZOOM,
  containerRef: mapWrapRef,
  zoom,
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

interface RenderProvince {
  key: string;
  adcode: string;
  mcaCode: string;
  fullname: string;
  name: string;
  d: string;
  label: LabelPlacement | null;
  feature: BoundaryFeature;
}

const renderProvinces = computed<RenderProvince[]>(() =>
  features.value.map((f) => ({
    key: String(f.properties.boundaryId || f.properties.sourceCode),
    adcode: String(f.properties.sourceCode ?? ''),
    mcaCode: f.properties.regionCode ?? '',
    fullname: f.properties.fullname || f.properties.name,
    name: f.properties.name,
    d: buildFeaturePath(f.geometry, projectNational),
    label: f.properties.center
      ? placeProvinceLabel(f.properties.fullname || f.properties.name, projectNational(f.properties.center[0], f.properties.center[1]))
      : null,
    feature: f,
  }))
);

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
function findStat(f: BoundaryFeature): ProvinceSpatialStat | null {
  const mca = f.properties.regionCode ?? '';
  if (mca) return statByCode.value.get(mca) ?? null;
  const fullname = f.properties.fullname || f.properties.name;
  return statByName.value.get(fullname) ?? statByName.value.get(f.properties.name) ?? null;
}
function isActive(f: BoundaryFeature): boolean {
  if (props.activeProvinceName) {
    return f.properties.fullname === props.activeProvinceName || f.properties.name === props.activeProvinceName;
  }
  const code = f.properties.regionCode ?? '';
  return Boolean(code && props.activeProvinceCode && code === props.activeProvinceCode);
}

/** 当前填色口径下的数值 */
function metricValue(f: BoundaryFeature): number {
  const s = findStat(f);
  if (!s) return 0;
  if (metric.value === 'total') return s.total;
  return s.byType[metric.value] ?? 0;
}
const maxMetric = computed(() => {
  let max = 0;
  for (const f of features.value) max = Math.max(max, metricValue(f));
  return Math.max(1, max);
});

// 顺序蓝色色阶（数据编码）：0 → 中性浅灰；>0 → 浅蓝→深蓝
const SCALE_LO = [220, 232, 252];
const SCALE_HI = [30, 64, 175];
function ratioOf(f: BoundaryFeature): number {
  const n = metricValue(f);
  if (n === 0) return 0;
  return Math.pow(Math.min(1, n / maxMetric.value), 0.7);
}
function fillFor(f: BoundaryFeature): string {
  if (metricValue(f) === 0) return '#f1f3f7';
  return lerpColor(SCALE_LO, SCALE_HI, ratioOf(f));
}
function labelDark(f: BoundaryFeature): boolean {
  return ratioOf(f) < 0.58;
}

const hasBoundary = computed(() => {
  const s = new Set<string>();
  for (const f of features.value) {
    const mca = f.properties.regionCode ?? '';
    if (mca) s.add(mca);
    s.add(`name:${f.properties.name}`);
  }
  return s;
});
const missingBoundaryWithChanges = computed(() =>
  (props.spatial?.provinces ?? []).filter(
    (p) =>
      p.total > 0 &&
      !(p.provinceCode ? hasBoundary.value.has(p.provinceCode) : hasBoundary.value.has(`name:${p.provinceName}`))
  )
);

// hover tooltip
const hover = ref<{ key: string; x: number; y: number } | null>(null);
const hoverFeature = computed(() =>
  features.value.find((f) => String(f.properties.boundaryId || f.properties.sourceCode) === hover.value?.key) ?? null
);
const hoverStat = computed(() => (hoverFeature.value ? findStat(hoverFeature.value) : null));
const hoverTypes = computed(() => {
  const s = hoverStat.value;
  if (!s) return [] as Array<{ type: ChangeType; label: string; n: number }>;
  return (Object.keys(s.byType) as ChangeType[])
    .filter((t) => s.byType[t] > 0)
    .map((t) => ({ type: t, label: CHANGE_TYPE_LABELS[t], n: s.byType[t] }));
});

function onMove(e: MouseEvent, key: string): void {
  const wrap = (e.currentTarget as SVGElement).closest('.map-wrap');
  if (!wrap) return;
  const rect = wrap.getBoundingClientRect();
  hover.value = { key, x: e.clientX - rect.left, y: e.clientY - rect.top };
}
function onLeave(): void {
  hover.value = null;
}
function onClick(f: BoundaryFeature): void {
  if (shouldSuppressClick()) return;
  emit('select', f.properties.fullname || f.properties.name);
}

// 南海诸岛插图：海南（460000）多边形缩放绘入插图框（公共工具）
const hainanInsetPath = computed(() => {
  const f = features.value.find((x) => x.properties.sourceCode === '460000');
  return f ? buildInsetPath(f.geometry) : '';
});

const legendTitle = computed(() => (metric.value === 'total' ? '变更数' : `${CHANGE_TYPE_LABELS[metric.value]}数`));
const legendStops = computed(() => {
  const max = maxMetric.value;
  return [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    t,
    n: Math.round(max * t),
    color: t === 0 ? '#f1f3f7' : lerpColor(SCALE_LO, SCALE_HI, Math.pow(t, 0.7)),
  }));
});

onMounted(async () => {
  try {
    const manifest = await loadDefaultMapManifest();
    const asset = await loadBoundaryFile(manifest, 'provinces');
    mapVersionId.value = manifest.versionId;
    provenance.value = {
      ...(asset.provenance ?? {}),
      provider: String(asset.provenance?.source ?? manifest.source),
      coordinateSystem: String(asset.provenance?.coordinateSystem ?? manifest.coordinateSystem),
      complete: true,
    };
    features.value = asset.features;
  } catch {
    legacyFallback.value = true;
    try {
      const asset = await loadLegacyProvinceAsset();
      features.value = asset.features;
      provenance.value = asset.provenance ?? {};
    } catch (err) {
      loadError.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="spatial-map">
    <div v-if="loading" class="map-state">加载边界数据…</div>
    <div v-else-if="loadError" class="map-state err">边界数据加载失败：{{ loadError }}</div>
    <template v-else>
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
        <svg :viewBox="`0 0 ${VB_W} ${VB_H}`" class="map-svg" role="img" aria-label="行政区划变更空间分布图">
          <g :transform="viewTransform">
            <path
              v-for="p in renderProvinces"
              :key="p.key"
              :d="p.d"
              :fill="fillFor(p.feature)"
              :class="{ active: isActive(p.feature), hot: (findStat(p.feature)?.total ?? 0) > 0 }"
              fill-rule="evenodd"
              tabindex="0"
              role="button"
              :aria-label="`${p.fullname}，${legendTitle} ${metricValue(p.feature)}，按回车或空格筛选变更清单`"
              @mousemove="onMove($event, p.key)"
              @mouseleave="onLeave"
              @click="onClick(p.feature)"
              @keydown.enter.prevent="onClick(p.feature)"
              @keydown.space.prevent="onClick(p.feature)"
            />
          </g>
          <!-- 省名标签（含密集省份引线避让；不拦截指针事件） -->
          <g class="map-labels" :transform="viewTransform" aria-hidden="true">
            <template v-for="p in renderProvinces" :key="`lb-${p.key}`">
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
                  :class="{ dark: labelDark(p.feature) }"
                >
                  {{ p.label.text }}
                </text>
              </template>
            </template>
          </g>
          <!-- 南海诸岛插图（合规） -->
          <g class="inset">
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
          <div class="tip-name">{{ hoverFeature.properties.fullname || hoverFeature.properties.name }}</div>
          <div class="tip-total">
            变更 <b>{{ hoverStat?.total ?? 0 }}</b> 条
            <span v-if="hoverStat?.pendingReview" class="tip-pending">待核验 {{ hoverStat.pendingReview }}</span>
          </div>
          <div v-if="hoverTypes.length" class="tip-types">
            <span v-for="t in hoverTypes" :key="t.type">{{ t.label }} {{ t.n }}</span>
          </div>
          <div v-else class="tip-zero">无变更</div>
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
          <span v-if="provenance?.provider">边界来源：{{ provenance.provider }}（{{ provenance.coordinateSystem }}）</span>
          <span v-if="mapVersionId" class="meta-ver">地图版本 {{ mapVersionId }} · SHA-256 校验通过</span>
          <span v-else-if="legacyFallback" class="meta-warn">旧静态资产（未纳入独立地图版本管理）</span>
          <span v-if="provenance && provenance.complete === false" class="meta-warn">
            边界 {{ provenance.provinceCount }}/{{ provenance.expectedProvinceCount }} 省，待补全
          </span>
          <span v-if="missingBoundaryWithChanges.length" class="meta-warn">
            {{ missingBoundaryWithChanges.length }} 个有变更省份暂无边界（见排名）
          </span>
        </div>
      </div>
    </template>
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
.map-state {
  padding: 60px 0;
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
  &.err { color: #b45309; }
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
    &.active {
      stroke: var(--brand-ink);
      stroke-width: 2;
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
    &.dark {
      fill: #ffffff;
      stroke: rgba(15, 32, 66, 0.72);
      stroke-width: 3px;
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
  min-width: 150px;
  max-width: 240px;
}
.tip-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-title);
}
.tip-total {
  margin-top: 3px;
  font-size: 12px;
  color: var(--text-body);
  b { color: var(--brand); font-size: 14px; }
}
.tip-pending {
  margin-left: 6px;
  font-size: 11px;
  color: #b45309;
}
.tip-types {
  margin-top: 5px;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  font-size: 11px;
  color: var(--text-muted);
}
.tip-zero {
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--text-faint);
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
.meta-ver {
  color: var(--brand);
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
}
</style>
