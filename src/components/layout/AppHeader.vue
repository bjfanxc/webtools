<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { Setting } from '@element-plus/icons-vue';
import { useRegionStore } from '@/stores/region';
import { useGridLayout } from '@/composables/useGridLayout';
import { COLUMN_MODES } from '@/utils/layout';
import RegionSearch from '@/components/region/RegionSearch.vue';
import VersionSwitcher from '@/components/layout/VersionSwitcher.vue';

const store = useRegionStore();
const { meta } = storeToRefs(store);
const { mode, columns, isAuto, setMode } = useGridLayout();
</script>

<template>
  <header class="app-header">
    <div class="header-left">
      <div class="logo" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none">
          <path
            d="M12 2.5c-3.9 0-7 3.05-7 6.85 0 5.1 7 12.15 7 12.15s7-7.05 7-12.15c0-3.8-3.1-6.85-7-6.85z"
            fill="currentColor"
            opacity="0.16"
          />
          <path
            d="M12 2.5c-3.9 0-7 3.05-7 6.85 0 5.1 7 12.15 7 12.15s7-7.05 7-12.15c0-3.8-3.1-6.85-7-6.85z"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linejoin="round"
          />
          <circle cx="12" cy="9.3" r="2.5" fill="currentColor" />
        </svg>
      </div>
      <div class="title-block">
        <h1 class="site-title">中国行政区划查询</h1>
        <p class="site-subtitle">China Administrative Divisions</p>
      </div>
      <nav class="header-nav" aria-label="主导航">
        <router-link to="/" class="nav-link">总览</router-link>
        <router-link to="/map" class="nav-link">地图</router-link>
        <router-link to="/versions" class="nav-link">版本</router-link>
        <router-link to="/compare" class="nav-link">比较</router-link>
        <router-link to="/quality" class="nav-link">质量</router-link>
      </nav>
    </div>

    <RegionSearch class="header-search" />

    <div class="header-right">
      <div class="meta-block">
        <VersionSwitcher />
        <span class="asof">数据截至 {{ meta?.dataAsOf ?? '—' }}</span>
      </div>

      <el-popover placement="bottom-end" :width="264" trigger="click" popper-class="settings-pop">
        <template #reference>
          <button class="icon-btn" title="布局设置" aria-label="布局设置">
            <el-icon :size="17"><Setting /></el-icon>
          </button>
        </template>
        <div class="settings-panel">
          <div class="settings-title">布局列数</div>
          <div class="col-options">
            <button
              v-for="opt in COLUMN_MODES"
              :key="String(opt.value)"
              class="col-option"
              :class="{ active: mode === opt.value }"
              @click="setMode(opt.value)"
            >
              {{ opt.label }}
            </button>
          </div>
          <p class="settings-hint">
            当前 {{ columns }} 列{{ isAuto ? '（跟随屏幕宽度自动调整）' : '（手动固定）' }}
          </p>
        </div>
      </el-popover>
    </div>
  </header>
</template>

<style scoped lang="scss">
.app-header {
  flex: none;
  height: var(--header-h);
  display: flex;
  align-items: center;
  gap: 24px;
  padding: 0 var(--page-pad);
  background: var(--card-bg);
  border-bottom: 1px solid var(--border);
  position: relative;
  z-index: 20;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 11px;
  flex: none;
}

.logo {
  width: 38px;
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-md);
  background: var(--brand-soft);
  color: var(--brand);
  flex: none;
}

.title-block {
  line-height: 1.25;
}

.site-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.2px;
  color: var(--text-title);
}

.site-subtitle {
  margin: 2px 0 0;
  font-size: 11px;
  color: var(--text-muted);
  letter-spacing: 0.3px;
}

.header-nav {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-left: 12px;
  padding: 3px;
  background: var(--page-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
}
.nav-link {
  padding: 5px 10px;
  border-radius: var(--radius-sm);
  font-size: 12.5px;
  color: var(--text-muted);
  text-decoration: none;
  white-space: nowrap;
  transition: all 0.15s;
  &:hover {
    color: var(--text-body);
  }
  &.router-link-active {
    background: var(--card-bg);
    color: var(--brand);
    font-weight: 600;
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
  }
}

.header-search {
  flex: 1;
  max-width: 560px;
  margin: 0 auto;
}

.header-right {
  flex: none;
  display: flex;
  align-items: center;
  gap: 14px;
}

.meta-block {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
}

.asof {
  font-size: 11px;
  color: var(--text-muted);
}

.icon-btn {
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--card-bg);
  color: var(--text-body);
  cursor: pointer;
  transition: all 0.15s;

  &:hover {
    color: var(--brand);
    border-color: var(--border-strong);
    background: var(--hover-bg);
  }
}

.settings-panel {
  padding: 2px;
}

.settings-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-title);
  margin-bottom: 10px;
}

.col-options {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}

.col-option {
  padding: 7px 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--card-bg);
  color: var(--text-body);
  font-size: 12.5px;
  cursor: pointer;
  transition: all 0.15s;

  &:hover {
    border-color: var(--border-strong);
    background: var(--hover-bg);
  }

  &.active {
    border-color: var(--brand);
    background: var(--brand-soft);
    color: var(--brand);
    font-weight: 600;
  }
}

.settings-hint {
  margin: 10px 0 0;
  font-size: 11.5px;
  color: var(--text-muted);
  line-height: 1.5;
}

@media (max-width: 1100px) {
  .asof {
    display: none;
  }
  .header-nav {
    margin-left: 4px;
  }
  .nav-link {
    padding: 5px 7px;
  }
}

@media (max-width: 760px) {
  .app-header {
    height: auto;
    flex-wrap: wrap;
    gap: 10px;
    padding: 10px 14px;
  }
  .header-left {
    flex-wrap: wrap;
    gap: 8px;
  }
  .header-nav {
    margin-left: 0;
    flex-basis: 100%;
  }
  .header-search {
    order: 3;
    flex-basis: 100%;
    max-width: none;
  }
  .header-right {
    margin-left: auto;
  }
  .site-subtitle {
    display: none;
  }
  .site-title {
    font-size: 15px;
  }
}
</style>