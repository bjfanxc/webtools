<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { useRegionStore } from '@/stores/region';
import RegionSearch from '@/components/region/RegionSearch.vue';

const store = useRegionStore();
const { meta } = storeToRefs(store);
</script>

<template>
  <header class="app-header">
    <div class="header-left">
      <div class="logo" aria-hidden="true">
        <svg viewBox="0 0 64 64" width="40" height="40">
          <rect x="4" y="4" width="56" height="56" rx="14" fill="rgba(255,255,255,0.16)" />
          <g stroke="rgba(255,255,255,0.4)" stroke-width="2" fill="none">
            <path d="M14 24h36M14 40h36M24 14v36M40 14v36" />
          </g>
          <path
            d="M32 16c-6.6 0-12 5.2-12 11.7 0 8.8 12 20.3 12 20.3s12-11.5 12-20.3C44 21.2 38.6 16 32 16z"
            fill="#ffffff"
          />
          <circle cx="32" cy="27.5" r="4.6" fill="#1d5fd6" />
        </svg>
      </div>
      <div class="title-block">
        <h1 class="site-title">中国行政区划查询</h1>
        <p class="site-subtitle">全国省、市、区、县、乡镇四级行政区划一览</p>
      </div>
    </div>

    <RegionSearch class="header-search" />

    <div class="header-right">
      <div class="version-chip">
        <span class="dot" />
        数据版本 {{ meta?.version ?? '—' }}
      </div>
      <div class="asof">数据截至 {{ meta?.dataAsOf ?? '—' }} · 民政部发布</div>
    </div>
  </header>
</template>

<style scoped lang="scss">
.app-header {
  flex: none;
  min-height: var(--header-h);
  display: flex;
  align-items: center;
  gap: 24px;
  padding: 12px 24px;
  color: #fff;
  background:
    radial-gradient(900px 220px at 85% -60%, rgba(255, 255, 255, 0.22), transparent 60%),
    radial-gradient(600px 200px at 10% 130%, rgba(9, 30, 80, 0.35), transparent 60%),
    linear-gradient(115deg, #0c3a8d 0%, #1d5fd6 52%, #2f8bff 100%);
  box-shadow: 0 2px 12px rgba(12, 58, 141, 0.28);
  position: relative;
  z-index: 20;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: none;
}

.logo {
  display: flex;
  align-items: center;
  justify-content: center;
  filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.18));
}

.title-block {
  line-height: 1.25;
}

.site-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: 1px;
}

.site-subtitle {
  margin: 3px 0 0;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.82);
  letter-spacing: 0.4px;
}

.header-search {
  flex: 1;
  max-width: 620px;
  margin: 0 auto;
}

.header-right {
  flex: none;
  text-align: right;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.version-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
  font-weight: 600;
  padding: 5px 12px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.16);
  border: 1px solid rgba(255, 255, 255, 0.32);
  backdrop-filter: blur(4px);

  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #7dffb2;
    box-shadow: 0 0 6px rgba(125, 255, 178, 0.9);
  }
}

.asof {
  font-size: 11.5px;
  color: rgba(255, 255, 255, 0.78);
}

@media (max-width: 1100px) {
  .site-subtitle {
    display: none;
  }
  .asof {
    display: none;
  }
}

@media (max-width: 760px) {
  .app-header {
    flex-wrap: wrap;
    gap: 10px;
    padding: 10px 14px;
  }
  .header-search {
    order: 3;
    flex-basis: 100%;
    max-width: none;
  }
  .header-right {
    margin-left: auto;
  }
  .site-title {
    font-size: 17px;
  }
}
</style>