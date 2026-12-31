<script setup lang="ts">
import { computed } from 'vue';
import { storeToRefs } from 'pinia';
import { useRoute, useRouter } from 'vue-router';
import { ArrowDown, Check, Loading, RefreshRight } from '@element-plus/icons-vue';
import { useVersionStore } from '@/stores/version';

/**
 * 最小版本切换入口（第三阶段 · 任务 2）：
 * 头部年度选择器 —— 列出注册表中可加载版本（published/archived），
 * 切换经加载服务 SHA-256 校验后注入 store；失败保留旧版本并提示。
 * 完整版本管理 UI（清单详情/发布流程/差异入口）留待下一步。
 */
const version = useVersionStore();
const {
  currentVersionId,
  dataSource,
  availableVersions,
  busy,
  switching,
  verifiedAt,
  initError,
  fallbackWarning,
} = storeToRefs(version);

const route = useRoute();
const router = useRouter();

const label = computed(() => {
  if (dataSource.value === 'snapshot') return `${currentVersionId.value} 年版`;
  if (dataSource.value === 'legacy') return 'legacy 数据源';
  return '—';
});

const isCurrent = (id: string) =>
  dataSource.value === 'snapshot' && id === currentVersionId.value;

const verifiedTime = computed(() =>
  verifiedAt.value
    ? new Date(verifiedAt.value).toLocaleTimeString('zh-CN', { hour12: false })
    : ''
);

async function choose(id: string) {
  const ok = await version.switchVersion(id);
  if (ok && route.query.version !== id) {
    router.replace({ query: { ...route.query, version: id } });
  }
}

function retry() {
  version.retry();
}
</script>

<template>
  <el-popover
    placement="bottom-end"
    :width="320"
    trigger="click"
    popper-class="version-pop"
    :disabled="!!initError && availableVersions.length === 0"
  >
    <template #reference>
      <button
        class="version-btn"
        :class="{ fallback: dataSource === 'legacy' }"
        :title="`数据版本：${label}（点击切换）`"
        aria-label="切换数据版本"
      >
        <span class="dot" :class="dataSource || 'none'" />
        <span class="vb-label">{{ label }}</span>
        <el-icon v-if="busy" class="is-loading vb-icon"><Loading /></el-icon>
        <el-icon v-else class="vb-icon"><ArrowDown /></el-icon>
      </button>
    </template>

    <div class="version-panel">
      <div class="vp-title">数据版本切换</div>

      <div v-if="availableVersions.length" class="vp-list">
        <button
          v-for="v in availableVersions"
          :key="v.versionId"
          class="version-option"
          :class="{ active: isCurrent(v.versionId) }"
          :disabled="switching"
          @click="choose(v.versionId)"
        >
          <span class="vo-main">
            <span class="vo-year">{{ v.versionId }} 年版</span>
            <span class="vo-status" :class="v.status">
              {{ v.status === 'published' ? '已发布' : '已归档' }}
            </span>
          </span>
          <span class="vo-sub">
            <span class="vo-asof">数据截至 {{ v.dataAsOf }}</span>
            <el-icon v-if="isCurrent(v.versionId)" class="vo-check"><Check /></el-icon>
          </span>
        </button>
      </div>
      <el-empty v-else description="暂无可加载版本" :image-size="60" />

      <div v-if="dataSource === 'legacy'" class="vp-fallback">
        <p class="vp-fallback-text">{{ fallbackWarning }}</p>
        <el-button size="small" type="primary" plain :loading="switching" @click="retry">
          <el-icon v-if="!switching"><RefreshRight /></el-icon>
          重试快照加载
        </el-button>
      </div>

      <p class="version-pop-foot">
        <template v-if="dataSource === 'snapshot'">
          快照 SHA-256 校验通过{{ verifiedTime ? ` · ${verifiedTime}` : '' }}
        </template>
        <template v-else>加载时校验 manifest 与投影树 SHA-256</template>
        <router-link class="vp-admin-link" to="/versions">版本管理 →</router-link>
        <router-link class="vp-admin-link" to="/compare">历史版本比较 →</router-link>
      </p>
    </div>
  </el-popover>
</template>

<style scoped lang="scss">
.version-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--card-bg);
  color: var(--text-body);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: all 0.15s;

  &:hover {
    border-color: var(--border-strong);
    background: var(--hover-bg);
    color: var(--brand);
  }

  &.fallback {
    border-color: #f0d9b5;
    background: #fdf8ef;
    color: #b45309;
  }

  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--text-faint);

    &.snapshot {
      background: #22c55e;
    }
    &.legacy {
      background: #d97706;
    }
  }

  .vb-icon {
    color: var(--text-muted);
  }
}

.version-panel {
  padding: 2px;
}

.vp-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-title);
  margin-bottom: 10px;
}

.vp-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.version-option {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--card-bg);
  text-align: left;
  cursor: pointer;
  transition: all 0.15s;

  &:hover:not(:disabled) {
    border-color: var(--border-strong);
    background: var(--hover-bg);
  }

  &:disabled {
    opacity: 0.6;
    cursor: wait;
  }

  &.active {
    border-color: var(--brand);
    background: var(--brand-soft);
  }

  .vo-main {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .vo-year {
    font-size: 13px;
    font-weight: 600;
    color: var(--text-title);
    font-variant-numeric: tabular-nums;
  }

  .vo-status {
    font-size: 10.5px;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--surface-subtle);
    color: var(--text-muted);

    &.published {
      background: #ecfdf5;
      color: #047857;
    }
  }

  .vo-sub {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .vo-asof {
    font-size: 11px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }

  .vo-check {
    color: var(--brand);
  }
}

.vp-fallback {
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid #f0d9b5;
  border-radius: var(--radius-sm);
  background: #fdf8ef;

  .vp-fallback-text {
    margin: 0 0 8px;
    font-size: 11.5px;
    line-height: 1.55;
    color: #b45309;
  }
}

.version-pop-foot {
  margin: 10px 0 0;
  font-size: 11px;
  color: var(--text-muted);
  line-height: 1.6;

  .vp-next {
    display: block;
    color: var(--text-faint);
  }

  .vp-admin-link {
    display: block;
    margin-top: 2px;
    color: var(--brand);
    text-decoration: none;
    font-weight: 600;

    &:hover {
      text-decoration: underline;
    }
  }
}
</style>