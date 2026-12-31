/**
 * 地图 choropleth 顺序色阶（纯函数，地图专用）
 * ------------------------------------------------------------
 * 单一蓝色顺序色阶：0 / 缺失 → 中性浅灰；>0 → 浅蓝 → 深蓝（幂次 0.7 拉开低值段）。
 */
export type Rgb = readonly [number, number, number];

export const MAP_SCALE_LO: Rgb = [224, 236, 253];
export const MAP_SCALE_HI: Rgb = [37, 99, 235];
export const MAP_MISSING_FILL = '#eef0f4';
export const MAP_ZERO_FILL = '#f1f3f7';
export const MAP_LABEL_LIGHT = '#1e3a5f';
export const MAP_LABEL_DARK = '#ffffff';

const clampByte = (n: number): number => Math.max(0, Math.min(255, Math.round(n)));
const hex = (n: number): string => clampByte(n).toString(16).padStart(2, '0');

/** 线性插值 RGB 色阶（t 自动夹到 [0,1]） */
export function lerpColor(from: Rgb, to: Rgb, t: number): string {
  const k = Math.max(0, Math.min(1, t));
  return `#${hex(from[0] + (to[0] - from[0]) * k)}${hex(from[1] + (to[1] - from[1]) * k)}${hex(from[2] + (to[2] - from[2]) * k)}`;
}

/** 数值 → 色阶比例（0 → 0；>0 → pow(min(1, v/max), 0.7)） */
export function mapRatio(value: number, max: number): number {
  if (!(value > 0)) return 0;
  return Math.pow(Math.min(1, value / Math.max(1, max)), 0.7);
}

/** 填充色：0 → 浅灰；>0 → 蓝色阶 */
export function mapFillColor(value: number, max: number): string {
  if (!(value > 0)) return MAP_ZERO_FILL;
  return lerpColor(MAP_SCALE_LO, MAP_SCALE_HI, mapRatio(value, max));
}

/** 深色填充用白字，浅色填充用深蓝字（阈值 0.58） */
export function mapLabelColor(value: number, max: number): string {
  return value > 0 && mapRatio(value, max) >= 0.58 ? MAP_LABEL_DARK : MAP_LABEL_LIGHT;
}

export interface LegendStop {
  t: number;
  n: number;
  color: string;
}

/** 图例刻度（t=0 用零值浅灰，其余用同一色阶） */
export function buildLegendStops(max: number, steps: readonly number[] = [0, 0.25, 0.5, 0.75, 1]): LegendStop[] {
  const m = Math.max(1, max);
  return steps.map((t) => ({
    t,
    n: Math.round(m * t),
    color: t === 0 ? MAP_ZERO_FILL : lerpColor(MAP_SCALE_LO, MAP_SCALE_HI, Math.pow(t, 0.7)),
  }));
}
