<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Search } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus/es/components/message/index';
import { useRegionSearch } from '@/composables/useRegionSearch';
import { highlightParts, levelLabel, copyText } from '@/utils/region';
import type { SearchResult } from '@/types/region';

const {
  keyword,
  results,
  hasKeyword,
  activeIndex,
  select,
  clear,
  moveActive,
} = useRegionSearch();

const route = useRoute();
const router = useRouter();

const open = ref(false);
const rootRef = ref<HTMLElement | null>(null);
const listRef = ref<HTMLElement | null>(null);
const inputRef = ref<HTMLInputElement | null>(null);

function focusSearch(selectAll = false) {
  const el = inputRef.value;
  if (!el) return;
  el.focus();
  if (selectAll) el.select();
}

/** 全局快捷键：`/` 聚焦搜索；Ctrl/Cmd+K 聚焦并全选当前关键词 */
function onGlobalKeydown(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing) return;
  const target = e.target as HTMLElement | null;
  const tag = target?.tagName?.toLowerCase();
  const editing =
    tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable === true;

  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    focusSearch(true);
    open.value = true;
    return;
  }
  if (e.key === '/' && !editing && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    focusSearch();
    open.value = true;
  }
}

const levelClass = (lv: number) => `lv-tag lv${lv}`;

function partsOf(name: string) {
  return highlightParts(name, keyword.value.trim());
}

function pathText(r: SearchResult): string {
  return r.path.slice(0, -1).join(' / ') || '全国';
}

function onInputFocus() {
  open.value = true;
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    open.value = true;
    moveActive(1);
    scrollActiveIntoView();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    moveActive(-1);
    scrollActiveIntoView();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const target = results.value[activeIndex.value];
    if (target) {
      void locateResult(target);
    }
  } else if (e.key === 'Escape') {
    open.value = false;
  }
}

function scrollActiveIntoView() {
  requestAnimationFrame(() => {
    const el = listRef.value?.querySelector<HTMLElement>('.result-item.active');
    el?.scrollIntoView({ block: 'nearest' });
  });
}

async function locateResult(r: SearchResult) {
  open.value = false;
  if (route.path !== '/') {
    await router.push('/');
    await nextTick();
  }
  select(r);
}

function pick(r: SearchResult) {
  void locateResult(r);
}

async function copyCode(code: string) {
  const ok = await copyText(code);
  if (ok) ElMessage.success(`已复制代码 ${code}`);
  else ElMessage.error('复制失败，请手动复制');
}

function onDocMousedown(e: MouseEvent) {
  if (rootRef.value && !rootRef.value.contains(e.target as Node)) {
    open.value = false;
  }
}

onMounted(() => {
  document.addEventListener('mousedown', onDocMousedown);
  document.addEventListener('keydown', onGlobalKeydown);
});
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocMousedown);
  document.removeEventListener('keydown', onGlobalKeydown);
});

const showPanel = computed(() => open.value && hasKeyword.value);
</script>

<template>
  <div ref="rootRef" class="region-search">
    <div class="search-box">
      <el-icon class="search-icon"><Search /></el-icon>
      <input
        ref="inputRef"
        v-model="keyword"
        class="search-input"
        type="text"
        role="combobox"
        aria-label="搜索行政区划"
        aria-autocomplete="list"
        :aria-expanded="showPanel"
        :aria-controls="showPanel ? 'region-search-list' : undefined"
        placeholder="搜索名称 / 代码 / 拼音 / 首字母，如：海淀区、110108、haidian、bj"
        autocomplete="off"
        spellcheck="false"
        @focus="onInputFocus"
        @keydown="onKeydown"
      />
      <kbd v-if="!keyword" class="search-kbd" title="按 / 或 Ctrl+K 聚焦搜索">/</kbd>
      <button v-if="keyword" class="clear-btn" title="清空" @click="clear">
        <svg viewBox="0 0 16 16" width="13" height="13">
          <path
            d="M4 4l8 8M12 4l-8 8"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
          />
        </svg>
      </button>
    </div>

    <transition name="panel">
      <div v-if="showPanel" class="search-panel">
        <div v-if="results.length" id="region-search-list" ref="listRef" class="result-list" role="listbox">
          <button
            v-for="(r, i) in results"
            :key="r.code || `${r.name}-${i}`"
            class="result-item"
            role="option"
            :aria-selected="i === activeIndex"
            :class="{ active: i === activeIndex }"
            @mouseenter="activeIndex = i"
            @click="pick(r)"
          >
            <span class="result-main">
              <span class="result-name">
                <template v-for="(p, pi) in partsOf(r.name)" :key="pi">
                  <mark v-if="p.hit">{{ p.text }}</mark>
                  <template v-else>{{ p.text }}</template>
                </template>
              </span>
              <span :class="levelClass(r.level)">{{ levelLabel(r.level) }}</span>
            </span>
            <span class="result-path">{{ pathText(r) }}</span>
            <span class="result-side">
              <span class="result-code">{{ r.code || '资料暂缺' }}</span>
              <button
                v-if="r.code"
                class="copy-btn"
                title="复制行政区划代码"
                aria-label="复制行政区划代码"
                @click.stop="copyCode(r.code)"
              >
                <svg viewBox="0 0 16 16" width="13" height="13" fill="none">
                  <rect x="5" y="5" width="8" height="8" rx="1.5" stroke="currentColor" stroke-width="1.4" />
                  <path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" stroke="currentColor" stroke-width="1.4" />
                </svg>
              </button>
            </span>
          </button>
        </div>
        <div v-else class="result-empty">未找到匹配的行政区划，请更换关键词</div>
        <div class="panel-footer">
          <span>共 {{ results.length }} 条结果{{ results.length >= 50 ? '（仅显示前 50 条）' : '' }}</span>
          <span class="keys">↑↓ 选择 · Enter 定位 · Esc 关闭</span>        </div>
      </div>
    </transition>
  </div>
</template>

<style scoped lang="scss">
.region-search {
  position: relative;
}

.search-box {
  display: flex;
  align-items: center;
  gap: 9px;
  height: 40px;
  padding: 0 13px;
  border-radius: var(--radius-md);
  background: var(--surface-subtle);
  border: 1px solid transparent;
  transition: background 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease;

  &:hover {
    border-color: var(--border);
  }

  &:focus-within {
    background: var(--card-bg);
    border-color: var(--brand);
    box-shadow: 0 0 0 3px var(--brand-ring);
  }
}

.search-icon {
  color: var(--text-muted);
  font-size: 16px;
  flex: none;
}

.search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  font-size: 13.5px;
  color: var(--text-title);
  background: transparent;

  &::placeholder {
    color: var(--text-muted);
  }
}

.search-kbd {
  flex: none;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--card-bg);
  font-size: 11px;
  font-family: 'SFMono-Regular', Consolas, 'Courier New', monospace;
  color: var(--text-muted);
  line-height: 1;
}

.clear-btn {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 50%;
  background: var(--border);
  color: var(--text-body);
  cursor: pointer;
  transition: background 0.15s;

  &:hover {
    background: var(--border-strong);
    color: var(--text-title);
  }
}

.search-panel {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  right: 0;
  min-width: 440px;
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-pop);
  overflow: hidden;
  color: var(--text-title);
  z-index: 100;
}

.result-list {
  max-height: 400px;
  overflow-y: auto;
  padding: 6px;
}

.result-item {
  display: grid;
  grid-template-columns: 1fr auto;
  grid-template-rows: auto auto;
  column-gap: 10px;
  row-gap: 2px;
  width: 100%;
  padding: 8px 10px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  text-align: left;
  cursor: pointer;
  font: inherit;
  transition: background 0.12s;

  &.active {
    background: var(--brand-soft);
  }
}

.result-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.result-name {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text-title);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.lv-tag {
  flex: none;
  font-size: 10.5px;
  line-height: 1;
  padding: 3px 6px;
  border-radius: var(--radius-xs);
  font-weight: 600;

  &.lv1 {
    background: var(--brand);
    color: #fff;
  }
  &.lv2 {
    background: var(--brand-soft);
    color: var(--brand);
  }
  &.lv3 {
    background: #f1f5f9;
    color: #64748b;
  }
  &.lv4 {
    background: #f8fafc;
    color: var(--text-muted);
  }
}

.result-path {
  grid-column: 1;
  font-size: 11.5px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.result-side {
  grid-column: 2;
  grid-row: 1 / span 2;
  align-self: center;
  display: flex;
  align-items: center;
  gap: 6px;
}

.result-code {
  font-size: 11.5px;
  font-family: 'SFMono-Regular', Consolas, 'Courier New', monospace;
  color: var(--text-muted);
}

.copy-btn {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 1px solid var(--border);
  border-radius: var(--radius-xs);
  background: var(--card-bg);
  color: var(--text-muted);
  cursor: pointer;
  transition: all 0.15s;

  &:hover {
    color: var(--brand);
    border-color: var(--brand);
    background: var(--brand-soft);
  }
}

.result-empty {
  padding: 26px 16px;
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
}

.panel-footer {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 14px;
  border-top: 1px solid var(--border);
  background: var(--page-bg);
  font-size: 11.5px;
  color: var(--text-muted);
}

.panel-enter-active,
.panel-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}
.panel-enter-from,
.panel-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

@media (max-width: 760px) {
  .search-panel {
    min-width: 0;
  }
  .panel-footer .keys {
    display: none;
  }
}
</style>