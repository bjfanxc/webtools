/**
 * ECharts 地图实例生命周期 composable
 * ------------------------------------------------------------
 * 统一按需注册（MapChart / Tooltip / Graphic / SVG 渲染器）、初始化、ResizeObserver、
 * 点击与漫游事件、以及把当前缩放/中心注入 option（notMerge 重绘保持视角）。
 * 说明：SVG 渲染器便于自动化回归与清晰缩放；地图多边形不提供逐要素键盘焦点，
 * 键盘操作由右侧行政区划清单与面包屑按钮覆盖。
 */
import { onBeforeUnmount, onMounted, ref, shallowRef, type Ref } from 'vue';
import { init, use, type EChartsCoreOption, type EChartsType } from 'echarts/core';
import { MapChart } from 'echarts/charts';
import { GraphicComponent, TooltipComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';

let registered = false;
function ensureRegistered(): void {
  if (registered) return;
  use([MapChart, TooltipComponent, GraphicComponent, SVGRenderer]);
  registered = true;
}

export interface MapSeriesView {
  zoom: number;
  center: [number, number] | undefined;
}

export interface UseEChartsMapHandlers {
  onSelect?: (name: string) => void;
  onRoam?: () => void;
}

export interface UseEChartsMapResult {
  containerRef: Ref<HTMLElement | null>;
  /** 容器当前像素宽高（响应式，供插图尺寸/位置自适应） */
  width: Ref<number>;
  height: Ref<number>;
  applyOption: (option: EChartsCoreOption, view: MapSeriesView) => void;
  readView: () => MapSeriesView;
  resize: () => void;
}

export function useEChartsMap(handlers: UseEChartsMapHandlers = {}): UseEChartsMapResult {
  const containerRef = ref<HTMLElement | null>(null);
  const width = ref(0);
  const height = ref(0);
  const chartRef = shallowRef<EChartsType | null>(null);
  let resizeObserver: ResizeObserver | null = null;

  onMounted(() => {
    const el = containerRef.value;
    if (!el) return;
    ensureRegistered();
    width.value = el.clientWidth;
    height.value = el.clientHeight;
    const chart = init(el, undefined, { renderer: 'svg' });
    chartRef.value = chart;
    chart.on('click', (params: unknown) => {
      const p = params as { componentType?: string; seriesType?: string; name?: string };
      if (p.componentType === 'series' && p.seriesType === 'map' && typeof p.name === 'string') {
        handlers.onSelect?.(p.name);
      }
    });
    chart.on('georoam', () => {
      handlers.onRoam?.();
    });
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        width.value = el.clientWidth;
        height.value = el.clientHeight;
        chart.resize();
      });
      resizeObserver.observe(el);
    }
  });

  onBeforeUnmount(() => {
    resizeObserver?.disconnect();
    resizeObserver = null;
    chartRef.value?.dispose();
    chartRef.value = null;
  });

  function applyOption(option: EChartsCoreOption, view: MapSeriesView): void {
    const chart = chartRef.value;
    if (!chart) return;
    const opt = option as { series?: Array<Record<string, unknown>> };
    const main = opt.series?.find((s) => s.id === 'main');
    if (main) {
      main.zoom = view.zoom;
      if (view.center) main.center = view.center;
      else delete main.center;
    }
    chart.setOption(option, { notMerge: true });
  }

  function readView(): MapSeriesView {
    const chart = chartRef.value;
    if (!chart) return { zoom: 1, center: undefined };
    try {
      const opt = chart.getOption() as { series?: Array<Record<string, unknown>> };
      const main = opt.series?.find((s) => s.id === 'main') ?? opt.series?.[0];
      const zoom = Number(main?.zoom);
      const center = main?.center;
      const centerPair =
        Array.isArray(center) && center.length === 2 && typeof center[0] === 'number' && typeof center[1] === 'number'
          ? ([center[0], center[1]] as [number, number])
          : undefined;
      return { zoom: Number.isFinite(zoom) && zoom > 0 ? zoom : 1, center: centerPair };
    } catch {
      return { zoom: 1, center: undefined };
    }
  }

  function resize(): void {
    chartRef.value?.resize();
  }

  return { containerRef, width, height, applyOption, readView, resize };
}
