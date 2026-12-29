import { computed, ref } from 'vue';
import { autoColumns, type ColumnMode } from '@/utils/layout';

/**
 * 网格布局设置（模块级单例，Header 设置面板与总览页共享）。
 * - 自动模式：跟随视口断点（见 utils/layout.ts）
 * - 手动模式：固定 2~6 列，持久化到 localStorage
 * 仅管理 UI 布局偏好，不涉及行政区划数据与搜索索引。
 */
const STORAGE_KEY = 'region-grid-column-mode';

function readStoredMode(): ColumnMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === 'auto') return 'auto';
    const n = Number(raw);
    if (n >= 2 && n <= 6) return n as ColumnMode;
  } catch {
    /* localStorage 不可用时回退自动 */
  }
  return 'auto';
}

const mode = ref<ColumnMode>(readStoredMode());
const viewportWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 1440);

let listening = false;
function ensureResizeListener() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener(
    'resize',
    () => {
      viewportWidth.value = window.innerWidth;
    },
    { passive: true }
  );
}

export function useGridLayout() {
  ensureResizeListener();

  /** 当前生效列数（自动断点或手动固定） */
  const columns = computed(() =>
    mode.value === 'auto' ? autoColumns(viewportWidth.value) : mode.value
  );
  const isAuto = computed(() => mode.value === 'auto');

  function setMode(m: ColumnMode) {
    mode.value = m;
    try {
      localStorage.setItem(STORAGE_KEY, String(m));
    } catch {
      /* 忽略持久化失败 */
    }
  }

  return { mode, columns, isAuto, setMode, viewportWidth };
}