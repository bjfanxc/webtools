import { computed, ref, type Ref } from 'vue';
import { VB_W, VB_H } from '@/utils/map-projection';

/**
 * SVG 地图视口交互（滚轮缩放 + 拖拽平移 + 复位）
 * ------------------------------------------------------------
 * 仅作用于 SVG 视图 transform，不改变任何投影坐标与地理数据。
 * RegionMap（当前版本地图）与 DiffSpatialMap（差异空间分布）共用。
 */
export function useMapViewport(options: { width?: number; height?: number; maxZoom?: number } = {}) {
  const W = options.width ?? VB_W;
  const H = options.height ?? VB_H;
  const MIN_ZOOM = 1;
  const MAX_ZOOM = options.maxZoom ?? 8;

  const containerRef: Ref<HTMLElement | null> = ref(null);
  const zoom = ref(1);
  const panX = ref(0);
  const panY = ref(0);
  const isDragging = ref(false);

  let dragStart = { x: 0, y: 0, panX: 0, panY: 0, moved: false };
  let suppressNextClick = false;

  const viewTransform = computed(
    () => `translate(${panX.value} ${panY.value}) scale(${zoom.value})`
  );
  const isZoomed = computed(
    () => zoom.value > 1.001 || Math.abs(panX.value) > 0.5 || Math.abs(panY.value) > 0.5
  );

  function clampPan(nextZoom: number, x: number, y: number): { x: number; y: number } {
    return {
      x: Math.max(-W * nextZoom + 120, Math.min(W - 120, x)),
      y: Math.max(-H * nextZoom + 120, Math.min(H - 120, y)),
    };
  }

  /** 以屏幕坐标（相对容器）为锚点缩放 */
  function zoomAt(factor: number, clientX?: number, clientY?: number): void {
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(zoom.value * factor * 100) / 100));
    if (Math.abs(next - zoom.value) < 0.001) return;
    if (next === 1) {
      resetView();
      return;
    }
    let anchorX = W / 2;
    let anchorY = H / 2;
    const wrap = containerRef.value;
    if (wrap && clientX !== undefined && clientY !== undefined) {
      const rect = wrap.getBoundingClientRect();
      anchorX = ((clientX - rect.left) / rect.width) * W;
      anchorY = ((clientY - rect.top) / rect.height) * H;
    }
    const ratio = next / zoom.value;
    const nextX = anchorX - (anchorX - panX.value) * ratio;
    const nextY = anchorY - (anchorY - panY.value) * ratio;
    const clamped = clampPan(next, nextX, nextY);
    zoom.value = next;
    panX.value = Math.round(clamped.x * 100) / 100;
    panY.value = Math.round(clamped.y * 100) / 100;
  }

  function resetView(): void {
    zoom.value = 1;
    panX.value = 0;
    panY.value = 0;
  }

  function onWheel(e: WheelEvent): void {
    e.preventDefault();
    zoomAt(e.deltaY < 0 ? 1.25 : 1 / 1.25, e.clientX, e.clientY);
  }

  function onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 || zoom.value <= 1.001) return;
    isDragging.value = true;
    dragStart = { x: e.clientX, y: e.clientY, panX: panX.value, panY: panY.value, moved: false };
  }

  function onPointerMove(e: PointerEvent): void {
    if (!isDragging.value || !containerRef.value) return;
    const rect = containerRef.value.getBoundingClientRect();
    const dx = e.clientX - dragStart.x;
    const dy = e.clientY - dragStart.y;
    if (!dragStart.moved && Math.hypot(dx, dy) > 4) {
      dragStart.moved = true;
    }
    if (!dragStart.moved) return;
    const vbDx = (dx / rect.width) * W;
    const vbDy = (dy / rect.height) * H;
    const clamped = clampPan(zoom.value, dragStart.panX + vbDx, dragStart.panY + vbDy);
    panX.value = Math.round(clamped.x * 100) / 100;
    panY.value = Math.round(clamped.y * 100) / 100;
  }

  function onPointerUp(): void {
    if (isDragging.value && dragStart.moved) {
      suppressNextClick = true;
      setTimeout(() => {
        suppressNextClick = false;
      }, 0);
    }
    isDragging.value = false;
  }

  /** 拖拽结束时浏览器会补发一次 click，需忽略之，避免误触发下钻/选中 */
  function shouldSuppressClick(): boolean {
    return suppressNextClick;
  }

  return {
    MIN_ZOOM,
    MAX_ZOOM,
    containerRef,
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
  };
}
