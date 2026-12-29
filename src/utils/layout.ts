/**
 * 布局工具：根据视口宽度推算参考列数。
 * 实际列数由 CSS Grid auto-fill + minmax 自动完成，
 * 此函数用于工具栏展示与断点校验。
 */
export const CARD_MIN_WIDTH = 238;
export const GRID_GAP = 12;

export function calcColumns(viewportWidth: number, horizontalPadding = 40): number {
  const usable = Math.max(viewportWidth - horizontalPadding, CARD_MIN_WIDTH);
  return Math.max(1, Math.floor((usable + GRID_GAP) / (CARD_MIN_WIDTH + GRID_GAP)));
}

/** 从 grid 计算样式读取真实渲染列数 */
export function readGridColumns(gridEl: HTMLElement | null): number {
  if (!gridEl) return 0;
  const template = getComputedStyle(gridEl).gridTemplateColumns;
  if (!template || template === 'none') return 0;
  return template.split(' ').filter(Boolean).length;
}