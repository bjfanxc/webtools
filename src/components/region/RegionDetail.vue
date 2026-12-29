<script setup lang="ts">
import { computed } from 'vue';
import { storeToRefs } from 'pinia';
import { ElMessage } from 'element-plus';
import { useRegionStore } from '@/stores/region';
import { LEVEL_DESCRIPTIONS, levelLabel, copyText } from '@/utils/region';

const store = useRegionStore();
const { detailVisible, detailNode, meta } = storeToRefs(store);

const node = computed(() => detailNode.value);
const parent = computed(() => (node.value ? store.parentOf(node.value.code) : null));
const path = computed(() => (node.value ? store.pathOf(node.value.code) : []));
const levelDesc = computed(() =>
  node.value ? LEVEL_DESCRIPTIONS[node.value.level] : ''
);

async function copyCode() {
  if (!node.value?.code) return;
  const ok = await copyText(node.value.code);
  if (ok) ElMessage.success(`已复制代码 ${node.value.code}`);
  else ElMessage.error('复制失败，请手动复制');
}
</script>

<template>
  <el-drawer
    v-model="detailVisible"
    title="行政区划详情"
    size="380px"
    direction="rtl"
    :z-index="300"
  >
    <div v-if="node" class="detail-body">
      <div class="detail-hero">
        <span class="lv-tag" :class="`lv${node.level}`">{{ levelLabel(node.level) }}</span>
        <h2 class="detail-name">{{ node.name }}</h2>
        <p class="detail-type">{{ node.type || levelDesc }}</p>
      </div>

      <el-descriptions :column="1" border size="default">
        <el-descriptions-item label="行政区划代码">
          <span class="code-line">
            <code class="code">{{ node.code || '资料暂缺' }}</code>
            <button v-if="node.code" class="copy-btn" title="复制代码" @click="copyCode">
              <svg viewBox="0 0 16 16" width="13" height="13" fill="none">
                <rect x="5" y="5" width="8" height="8" rx="1.5" stroke="currentColor" stroke-width="1.4" />
                <path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" stroke="currentColor" stroke-width="1.4" />
              </svg>
            </button>
          </span>
        </el-descriptions-item>
        <el-descriptions-item label="行政区划级别">
          {{ levelLabel(node.level) }}（level {{ node.level }}）
        </el-descriptions-item>
        <el-descriptions-item label="上级行政区划">
          <template v-if="parent">{{ parent.name }}（{{ parent.code }}）</template>
          <template v-else>全国</template>
        </el-descriptions-item>
        <el-descriptions-item label="下级行政区划数量">
          {{ node.children.length }} 个
        </el-descriptions-item>
        <el-descriptions-item label="有效状态">
          <el-tag v-if="node.status === 'active'" type="success" size="small">正常</el-tag>
          <el-tag v-else type="info" size="small">数据暂缺</el-tag>
        </el-descriptions-item>
      </el-descriptions>

      <div class="path-block">
        <div class="path-label">完整路径</div>
        <div class="path-value">全国 / {{ path.join(' / ') }}</div>
      </div>

      <p class="level-desc">{{ levelDesc }}</p>

      <div class="source-note">
        数据来源：{{ meta?.source ?? '民政部 · 国家地名信息库' }}<br />
        数据截至 {{ meta?.dataAsOf ?? '—' }} · 版本 {{ meta?.version ?? '—' }}
      </div>
    </div>
  </el-drawer>
</template>

<style scoped lang="scss">
.detail-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.detail-hero {
  padding: 4px 2px 0;
}

.lv-tag {
  display: inline-block;
  font-size: 11px;
  font-weight: 600;
  padding: 3px 8px;
  border-radius: var(--radius-xs);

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

.detail-name {
  margin: 8px 0 4px;
  font-size: 22px;
  font-weight: 650;
  color: var(--text-title);
}

.detail-type {
  margin: 0;
  font-size: 12.5px;
  color: var(--text-muted);
}

.code {
  font-family: 'SFMono-Regular', Consolas, 'Courier New', monospace;
  font-size: 13px;
  background: var(--surface-subtle);
  padding: 2px 8px;
  border-radius: var(--radius-xs);
  color: var(--text-title);
}

.code-line {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.copy-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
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

.path-block {
  background: var(--page-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 10px 12px;
}

.path-label {
  font-size: 11.5px;
  color: var(--text-muted);
  margin-bottom: 4px;
}

.path-value {
  font-size: 13px;
  color: var(--text-body);
  line-height: 1.6;
  word-break: break-all;
}

.level-desc {
  margin: 0;
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.6;
}

.source-note {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px dashed var(--border);
  font-size: 11.5px;
  color: var(--text-muted);
  line-height: 1.7;
}
</style>