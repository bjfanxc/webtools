<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Search } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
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
  selectActive,
} = useRegionSearch();

const open = ref(false);
const rootRef = ref<HTMLElement | null>(null);
const listRef = ref<HTMLElement | null>(null);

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
    if (results.value.length) {
      selectActive();
      open.value = false;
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

function pick(r: SearchResult) {
  select(r);
  open.value = false;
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

onMounted(() => document.addEventListener('mousedown', onDocMousedown));
onBeforeUnmount(() => document.removeEventListener('mousedown', onDocMousedown));

const showPanel = computed(() => open.value && hasKeyword.value);
</script>

<template>
  <div ref="rootRef" class="region-search">
    <div class="search-box">
      <el-icon class="search-icon"><Search /></el-icon>
      <input
        v-model="keyword"
        class="search-input"
        type="text"
        placeholder="搜索名称 / 代码 / 拼音 / 首字母，如：海淀区、110108、haidian、bj"
        autocomplete="off"
        spellcheck="false"
        @focus="onInputFocus"
        @keydown="onKeydown"
      />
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
        <div v-if="results.length" ref="listRef" class="result-list">
          <button
            v-for="(r, i) in results"
            :key="r.code"
            class="result-item"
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
              <span class="result-code">{{ r.code }}</span>
              <button
                class="copy-btn"
                title="复制行政区划代码"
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
          <span class="keys">↑↓ 选择 · Enter 定位 · Esc 关闭</span>
        </div>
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
  height: 42px;
  padding: 0 14px;
  border-radius: 10px;
  background: #ffffff;
  box-shadow: 0 2px 10px rgba(9, 32, 84, 0.22);
  transition: box-shadow 0.2s;

  &:focus-within {
    box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.35), 0 2px 12px rgba(9, 32, 84, 0.28);
  }
}

.search-icon {
  color: #8b9bb5;
  font-size: 16px;
  flex: none;
}

.search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  font-size: 13.5px;
  color: var(--text-primary);
  background: transparent;

  &::placeholder {
    color: #a2b1c9;
  }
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
  background: #e8edf5;
  color: #7c8ba6;
  cursor: pointer;

  &:hover {
    background: #d8e0ee;
    color: #4a5b78;
  }
}

.search-panel {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  right: 0;
  min-width: 440px;
  background: #fff;
  border-radius: 12px;
  box-shadow: 0 12px 40px rgba(13, 40, 96, 0.22), 0 2px 8px rgba(13, 40, 96, 0.1);
  overflow: hidden;
  color: var(--text-primary);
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
  border-radius: 8px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  font: inherit;

  &.active {
    background: #f0f6ff;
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
  color: #24344d;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.lv-tag {
  flex: none;
  font-size: 10.5px;
  line-height: 1;
  padding: 3px 6px;
  border-radius: 4px;
  font-weight: 600;

  &.lv1 {
    background: #1d5fd6;
    color: #fff;
  }
  &.lv2 {
    background: #e3eeff;
    color: #1d5fd6;
  }
  &.lv3 {
    background: #e6f6f2;
    color: #0e9f7a;
  }
  &.lv4 {
    background: #f1f3f8;
    color: #7c8ba6;
  }
}

.result-path {
  grid-column: 1;
  font-size: 11.5px;
  color: #8b9bb5;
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
  color: #9aa9c4;
}

.copy-btn {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 1px solid #e2e9f4;
  border-radius: 6px;
  background: #fff;
  color: #8b9bb5;
  cursor: pointer;
  transition: all 0.15s;

  &:hover {
    color: var(--brand);
    border-color: #bcd4f7;
    background: #f0f6ff;
  }
}

.result-empty {
  padding: 26px 16px;
  text-align: center;
  font-size: 13px;
  color: #8b9bb5;
}

.panel-footer {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 14px;
  border-top: 1px solid #eef2f8;
  background: #fafcff;
  font-size: 11.5px;
  color: #9aa9c4;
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