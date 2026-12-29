<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { useRegionStore } from '@/stores/region';

const store = useRegionStore();
const { meta } = storeToRefs(store);
</script>

<template>
  <footer class="app-footer">
    <div class="footer-inner">
      <span class="item">
        数据来源：
        <a :href="meta?.sourceUrl ?? '#'" target="_blank" rel="noopener noreferrer">
          {{ meta?.source ?? '中华人民共和国民政部 · 国家地名信息库' }}
        </a>
      </span>
      <span class="sep">|</span>
      <span class="item">数据版本 {{ meta?.version ?? '—' }}</span>
      <span class="sep">|</span>
      <span class="item">数据截至 {{ meta?.dataAsOf ?? '—' }}</span>
      <span class="sep">|</span>
      <span class="item">官方发布 {{ meta?.publishedAt ?? '—' }}</span>
      <span class="sep">|</span>
      <span class="item copyright">© 2026 中国行政区划查询 · 数据仅供参考，以官方发布为准</span>
    </div>
  </footer>
</template>

<style scoped lang="scss">
.app-footer {
  flex: none;
  min-height: var(--footer-h);
  display: flex;
  align-items: center;
  background: var(--card-bg);
  border-top: 1px solid var(--border);
  padding: 6px var(--page-pad);
  position: relative;
  z-index: 10;
}

.footer-inner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  width: 100%;
  font-size: 12px;
  color: var(--text-muted);
}

.item a {
  color: var(--brand);
  text-decoration: none;
  &:hover {
    text-decoration: underline;
  }
}

.sep {
  color: var(--border-strong);
}

.copyright {
  margin-left: auto;
}

@media (max-width: 1000px) {
  .sep {
    display: none;
  }
  .copyright {
    margin-left: 0;
    flex-basis: 100%;
  }
}
</style>