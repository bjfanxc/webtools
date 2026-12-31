<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';

/**
 * 回到顶部悬浮按钮：
 * - 本项目主滚动区为 .app-main（内部滚动），监听其 scroll 事件；
 * - 滚动超过阈值后出现，点击平滑回到顶部并把焦点交还主内容区；
 * - 位置固定于页脚上方，避免遮挡页脚；移动端仅显示图标。
 */
const props = withDefaults(
  defineProps<{
    /** 滚动容器选择器 */
    container?: string;
    /** 滚动超过该距离（px）后显示 */
    threshold?: number;
    /** 与页脚之间的间距（px） */
    gap?: number;
  }>(),
  { container: '.app-main', threshold: 360, gap: 18 }
);

const route = useRoute();

const visible = ref(false);
const footerHeight = ref(0);

const buttonStyle = computed(() => ({ bottom: `${footerHeight.value + props.gap}px` }));

let scroller: HTMLElement | null = null;
let footerEl: HTMLElement | null = null;
let resizeObserver: ResizeObserver | null = null;
let rafId = 0;

function sync(): void {
  rafId = 0;
  visible.value = (scroller?.scrollTop ?? 0) > props.threshold;
}

function onScroll(): void {
  if (rafId) return;
  rafId = window.requestAnimationFrame(sync);
}

function measureFooter(): void {
  footerEl = document.querySelector<HTMLElement>('.app-footer');
  footerHeight.value = footerEl?.offsetHeight ?? 0;
}

function toTop(): void {
  const el = scroller;
  if (!el) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const prevBehavior = el.style.scrollBehavior;
  if (reduce) el.style.scrollBehavior = 'auto';
  el.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  if (reduce) {
    // 恢复内联样式，下一次滚动仍遵循 CSS 的 scroll-behavior
    requestAnimationFrame(() => {
      el.style.scrollBehavior = prevBehavior;
    });
  }
  // 把焦点交还内容区，避免按钮隐藏后焦点丢失
  el.focus({ preventScroll: true });
  sync();
}

onMounted(() => {
  scroller = document.querySelector<HTMLElement>(props.container);
  if (scroller) {
    scroller.addEventListener('scroll', onScroll, { passive: true });
  }
  measureFooter();
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(measureFooter);
    if (footerEl) resizeObserver.observe(footerEl);
  }
  window.addEventListener('resize', measureFooter);
  sync();
});

onBeforeUnmount(() => {
  if (scroller) scroller.removeEventListener('scroll', onScroll);
  if (rafId) cancelAnimationFrame(rafId);
  resizeObserver?.disconnect();
  window.removeEventListener('resize', measureFooter);
});

// 切换路由后滚动位置可能被重置，重新同步显隐
watch(
  () => route.fullPath,
  () => {
    nextTick(() => {
      measureFooter();
      sync();
    });
  }
);
</script>

<template>
  <Transition name="back-top">
    <button
      v-if="visible"
      type="button"
      class="back-top"
      aria-label="回到页面顶部"
      title="回到顶部"
      :style="buttonStyle"
      @click="toTop"
    >
      <svg
        class="back-top-icon"
        viewBox="0 0 16 16"
        width="14"
        height="14"
        aria-hidden="true"
        focusable="false"
      >
        <path
          d="M8 13V3.5M3.75 7.5 8 3.25l4.25 4.25"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <span class="back-top-text">顶部</span>
    </button>
  </Transition>
</template>

<style scoped lang="scss">
.back-top {
  position: fixed;
  right: max(20px, env(safe-area-inset-right, 0px));
  z-index: 60;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 38px;
  padding: 0 13px 0 11px;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(8px);
  box-shadow: var(--shadow-card);
  color: var(--text-body);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  transition:
    color 0.16s,
    border-color 0.16s,
    box-shadow 0.16s,
    background 0.16s,
    transform 0.16s;

  &:hover {
    color: var(--brand);
    border-color: var(--brand-ring);
    background: #fff;
    box-shadow: var(--shadow-card-hover);
  }

  &:active {
    transform: translateY(1px);
  }

  &:focus-visible {
    outline: 2px solid var(--brand);
    outline-offset: 2px;
  }
}

.back-top-icon {
  flex: none;
}

.back-top-enter-active,
.back-top-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}

.back-top-enter-from,
.back-top-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

@media (max-width: 760px) {
  .back-top {
    right: max(12px, env(safe-area-inset-right, 0px));
    width: 40px;
    height: 40px;
    padding: 0;
  }
  .back-top-text {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .back-top,
  .back-top-enter-active,
  .back-top-leave-active {
    transition: none;
  }
}
</style>
