/**
 * ECharts 地图 option 构建（纯函数，可单元测试）
 * ------------------------------------------------------------
 * 统一两幅地图（当前版本 /map 与差异空间分布 /compare）的 series、着色、标签、
 * tooltip、南海诸岛插图与缩放漫游配置；组件只负责数据准备与钻取交互。
 */
import type { EChartsCoreOption } from 'echarts/core';
import { MAP_MISSING_FILL, MAP_ZERO_FILL, MAP_LABEL_DARK, MAP_LABEL_LIGHT } from './map-colors.ts';

export const MAP_FONT =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';

export function escapeHtmlText(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface TooltipRow {
  label: string;
  value: string | number;
}

/** 地图 tooltip 内的 HTML 片段（行内样式，避免依赖全局样式） */
export function buildTooltipHtml(opts: {
  title: string;
  code?: string;
  rows?: TooltipRow[];
  warn?: string;
  note?: string;
}): string {
  const parts: string[] = [];
  parts.push(
    `<div style="font-size:13px;font-weight:600;color:#0f172a;line-height:1.4">${escapeHtmlText(opts.title)}</div>`
  );
  if (opts.code) {
    parts.push(
      `<div style="margin-top:2px;font-size:11px;color:#64748b;font-family:ui-monospace,SFMono-Regular,Menlo,monospace">${escapeHtmlText(
        opts.code
      )}</div>`
    );
  }
  if (opts.warn) {
    parts.push(`<div style="margin-top:5px;font-size:11.5px;color:#b45309">${escapeHtmlText(opts.warn)}</div>`);
  }
  if (opts.note) {
    parts.push(`<div style="margin-top:5px;font-size:11.5px;color:#94a3b8">${escapeHtmlText(opts.note)}</div>`);
  }
  if (opts.rows && opts.rows.length) {
    const cells = opts.rows
      .map(
        (r) =>
          `<span>${escapeHtmlText(r.label)} <b style="color:#2563eb;font-size:13px;font-variant-numeric:tabular-nums">${escapeHtmlText(
            String(r.value)
          )}</b></span>`
      )
      .join('');
    parts.push(
      `<div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px 10px;font-size:11.5px;color:#64748b">${cells}</div>`
    );
  }
  return `<div style="min-width:140px;max-width:240px;line-height:1.5">${parts.join('')}</div>`;
}

export interface ChoroplethDatum {
  name: string;
  value: number;
  color: string;
  labelColor?: string;
  tooltipHtml?: string;
  borderColor?: string;
  borderWidth?: number;
}

export interface MapInsetInput {
  mapName: string;
  label?: string;
  /** 插图大小（px） */
  size?: number;
  /** 插图中心（px 数值或相对容器百分比） */
  center?: Array<string | number>;
  /** 插图框（像素坐标，与 center/size 配合绘制虚线框与说明文字） */
  box?: { x: number; y: number; w: number; h: number };
}

export interface ChoroplethOptionInput {
  mapName: string;
  data: ChoroplethDatum[];
  showLabels?: boolean;
  labelFormatter?: (name: string) => string;
  labelFontSize?: number;
  /** 个别省份标签像素偏移（视觉避让，不影响几何与统计） */
  labelOffset?: (name: string) => readonly [number, number] | undefined;
  roam?: boolean;
  scaleLimit?: { min: number; max: number };
  aspectScale?: number;
  layoutCenter?: Array<string | number>;
  layoutSize?: string | number;
  /** 主地图显示范围 [[minLng,minLat],[maxLng,maxLat]]（不传则使用数据完整包围盒） */
  boundingCoords?: number[][];
  inset?: MapInsetInput | null;
  /** 无数据/空地图时的占位说明 */
  emptyText?: string;
}

const DEFAULT_BORDER = '#ffffff';
const HOVER_BORDER = '#2563eb';

export function buildChoroplethOption(input: ChoroplethOptionInput): EChartsCoreOption {
  const showLabels = input.showLabels !== false;
  const labelFormatter = input.labelFormatter ?? ((name: string) => name);
  const labelFontSize = input.labelFontSize ?? 12;
  const series: Array<Record<string, unknown>> = [
    {
      id: 'main',
      name: 'main',
      type: 'map',
      map: input.mapName,
      roam: input.roam === true,
      scaleLimit: input.scaleLimit ?? { min: 1, max: 8 },
      selectedMode: false,
      zoom: 1,
      aspectScale: input.aspectScale ?? 0.82,
      ...(input.layoutCenter ? { layoutCenter: input.layoutCenter } : {}),
      ...(input.layoutSize ? { layoutSize: input.layoutSize } : {}),
      ...(input.boundingCoords ? { boundingCoords: input.boundingCoords } : {}),
      label: {
        show: showLabels,
        formatter: (p: { name: string }) => labelFormatter(p.name),
        fontSize: labelFontSize,
        fontWeight: 600,
        color: MAP_LABEL_LIGHT,
        textBorderColor: 'rgba(255,255,255,0.92)',
        textBorderWidth: 3,
        textBorderType: 'round',
      },
      itemStyle: {
        areaColor: MAP_MISSING_FILL,
        borderColor: DEFAULT_BORDER,
        borderWidth: 0.8,
      },
      emphasis: {
        label: { show: showLabels },
        itemStyle: { borderColor: HOVER_BORDER, borderWidth: 1.8 },
      },
      data: input.data.map((d) => {
        const offset = input.labelOffset?.(d.name);
        // 深色填充用白字时，描边改为深色以保证对比度（避免白字+白描边糊成白块）
        const label =
          d.labelColor || offset
            ? {
                ...(d.labelColor ? { color: d.labelColor } : {}),
                ...(d.labelColor === MAP_LABEL_DARK ? { textBorderColor: 'rgba(15,32,66,0.72)' } : {}),
                ...(offset ? { offset: [offset[0], offset[1]] } : {}),
              }
            : undefined;
        return {
          name: d.name,
          value: d.value,
          tip: d.tooltipHtml ?? escapeHtmlText(d.name),
          itemStyle: {
            areaColor: d.color,
            borderColor: d.borderColor ?? DEFAULT_BORDER,
            borderWidth: d.borderWidth ?? 0.8,
          },
          ...(label ? { label } : {}),
        };
      }),
    },
  ];

  if (input.inset) {
    series.push({
      id: 'inset',
      name: 'inset',
      type: 'map',
      map: input.inset.mapName,
      roam: false,
      selectedMode: false,
      silent: true,
      z: 3,
      label: { show: false },
      itemStyle: { areaColor: '#c5d6fa', borderColor: '#ffffff', borderWidth: 0.5 },
      emphasis: { disabled: true },
      layoutCenter: input.inset.center ?? ['91%', '88%'],
      layoutSize: input.inset.size ?? 104,
    });
  }

  return {
    animation: true,
    animationDuration: 220,
    animationDurationUpdate: 140,
    backgroundColor: 'transparent',
    textStyle: { fontFamily: MAP_FONT },
    tooltip: {
      trigger: 'item',
      confine: true,
      backgroundColor: '#ffffff',
      borderColor: '#cbd5e1',
      borderWidth: 1,
      padding: [8, 10],
      textStyle: { color: '#1e293b', fontSize: 12 },
      extraCssText: 'box-shadow: 0 6px 20px rgba(15, 23, 42, 0.14); border-radius: 6px;',
      formatter: (params: { data?: { tip?: string }; name?: string }) =>
        params?.data?.tip ?? escapeHtmlText(params?.name ?? ''),
    },
    graphic: input.inset ? buildInsetGraphic(input.inset) : [],
    series,
  } as EChartsCoreOption;
}

/** 按容器尺寸计算南海诸岛插图的位置与虚线框（右下角，避开主图） */
export function buildInsetPlacement(width: number, height: number, mapName: string): MapInsetInput {
  if (!width || !height) {
    return { mapName, label: '南海诸岛', size: 104, center: ['90%', '87%'] };
  }
  const compact = width < 480;
  const w = compact ? 62 : 94;
  const h = compact ? 78 : 122;
  const margin = compact ? 8 : 14;
  const labelH = 16;
  const x = width - w - margin;
  const y = height - h - margin;
  const mapH = h - labelH - 2;
  return {
    mapName,
    label: '南海诸岛',
    size: mapH,
    center: [x + w / 2, y + 4 + mapH / 2],
    box: { x, y, w, h },
  };
}

function buildInsetGraphic(inset: MapInsetInput): Array<Record<string, unknown>> {
  const title = inset.label ?? '南海诸岛';
  if (!inset.box) {
    return [
      {
        type: 'text',
        right: 14,
        bottom: 8,
        silent: true,
        z: 4,
        style: { text: title, fill: '#64748b', fontSize: 11, fontFamily: MAP_FONT },
      },
    ];
  }
  const { x, y, w, h } = inset.box;
  return [
    {
      type: 'rect',
      silent: true,
      z: 3,
      shape: { x, y, width: w, height: h },
      style: {
        fill: 'rgba(255,255,255,0.72)',
        stroke: '#cbd5e1',
        lineWidth: 1,
        lineDash: [3, 2],
      },
    },
    {
      type: 'text',
      silent: true,
      z: 4,
      x: x + w / 2,
      y: y + h - 5,
      style: {
        text: title,
        fill: '#64748b',
        fontSize: 10,
        fontFamily: MAP_FONT,
        textAlign: 'center',
        textVerticalAlign: 'bottom',
      },
    },
  ];
}
