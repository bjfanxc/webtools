/**
 * 布局工具：响应式列数断点 + 真实渲染列数读取。
 *
 * 列数规则（视觉重构规范）：
 *   ≥1920px        → 6 列
 *   1440 ~ 1919px  → 5 列
 *   1200 ~ 1439px  → 4 列
 *   1024 ~ 1199px  → 3 列
 *   640 ~ 1023px   → 2 列（平板）
 *   <640px         → 1 列（手机）
 *
 * 用户可在 Header 设置中手动覆盖列数（2~6），选择持久化到 localStorage。
 */

/** 手动列数模式：auto 跟随断点，其余为固定列数 */
export type ColumnMode = 'auto' | 2 | 3 | 4 | 5 | 6;

export const COLUMN_MODES: { value: ColumnMode; label: string }[] = [
  { value: 'auto', label: '自动' },
  { value: 2, label: '2 列' },
  { value: 3, label: '3 列' },
  { value: 4, label: '4 列' },
  { value: 5, label: '5 列' },
  { value: 6, label: '6 列' },
];

/** 根据视口宽度按断点推算自动列数 */
export function autoColumns(viewportWidth: number): number {
  if (viewportWidth >= 1920) return 6;
  if (viewportWidth >= 1440) return 5;
  if (viewportWidth >= 1200) return 4;
  if (viewportWidth >= 1024) return 3;
  if (viewportWidth >= 640) return 2;
  return 1;
}

/** 从 grid 计算样式读取真实渲染列数（用于校验/展示） */
export function readGridColumns(gridEl: HTMLElement | null): number {
  if (!gridEl) return 0;
  const template = getComputedStyle(gridEl).gridTemplateColumns;
  if (!template || template === 'none') return 0;
  return template.split(' ').filter(Boolean).length;
}