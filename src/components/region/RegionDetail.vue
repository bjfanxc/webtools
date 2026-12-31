<script setup lang="ts">
import { computed, nextTick } from 'vue';
import { storeToRefs } from 'pinia';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus/es/components/message/index';
import { useRegionStore } from '@/stores/region';
import { LEVEL_DESCRIPTIONS, levelLabel, copyText } from '@/utils/region';
import { exportCsv, exportJson, sanitizeFilename } from '@/utils/export';
import type { RegionNode } from '@/types/region';

const store = useRegionStore();
const route = useRoute();
const router = useRouter();
const { detailVisible, detailNode, meta } = storeToRefs(store);

const node = computed(() => detailNode.value);
const parent = computed(() => (node.value ? store.parentOf(node.value.code) : null));
const path = computed(() => (node.value ? store.pathOf(node.value.code) : []));
const fullPathText = computed(() => `全国 / ${path.value.join(' / ')}`);
const levelDesc = computed(() =>
  node.value ? LEVEL_DESCRIPTIONS[node.value.level] : ''
);
const previewChildren = computed(() => node.value?.children.slice(0, 60) ?? []);
const extraChildrenCount = computed(() =>
  Math.max(0, (node.value?.children.length ?? 0) - previewChildren.value.length)
);

async function copyCode() {
  if (!node.value?.code) return;
  const ok = await copyText(node.value.code);
  if (ok) ElMessage.success(`已复制代码 ${node.value.code}`);
  else ElMessage.error('复制失败，请手动复制');
}

async function copyPath() {
  if (!node.value) return;
  const ok = await copyText(fullPathText.value);
  if (ok) ElMessage.success('已复制完整路径');
  else ElMessage.error('复制失败，请手动复制');
}

async function copyNodeJson() {
  if (!node.value) return;
  const n = node.value;
  const payload = {
    code: n.code,
    name: n.name,
    level: n.level,
    type: n.type,
    status: n.status,
    parentCode: n.parentCode,
    path: path.value,
    childrenCount: n.children.length,
    source: meta.value?.source ?? '',
    version: meta.value?.version ?? '',
    dataAsOf: meta.value?.dataAsOf ?? '',
    codeStandard: 'mca',
  };
  const ok = await copyText(JSON.stringify(payload, null, 2));
  if (ok) ElMessage.success('已复制节点 JSON');
  else ElMessage.error('复制失败，请手动复制');
}

function jumpToNode(target: RegionNode) {
  store.openDetail(target);
}

async function locateInOverview() {
  if (!node.value?.code) return;
  const code = node.value.code;
  detailVisible.value = false;
  if (route.path !== '/') {
    await router.push('/');
    await nextTick();
  }
  await store.locate(code);
}

function exportChildrenCsv() {
  if (!node.value || !node.value.children.length) return;
  const n = node.value;
  const base = sanitizeFilename(`region_${n.code || n.name}_${meta.value?.version ?? 'current'}`);
  exportCsv(
    `${base}_children`,
    ['行政区划代码', '名称', '级别', '建制类型', '状态', '上级代码', '下级数量', '代码标准', '数据版本'],
    n.children.map((c) => [
      c.code,
      c.name,
      c.level,
      c.type,
      c.status,
      c.parentCode,
      c.children.length,
      'mca',
      meta.value?.version ?? '',
    ])
  );
  ElMessage.success(`已导出 ${n.children.length} 条下级记录（CSV）`);
}

function exportChildrenJson() {
  if (!node.value || !node.value.children.length) return;
  const n = node.value;
  const base = sanitizeFilename(`region_${n.code || n.name}_${meta.value?.version ?? 'current'}`);
  exportJson(
    `${base}_children`,
    {
      title: `${n.name} 下级行政区划清单`,
      source: meta.value?.source,
      version: meta.value?.version,
      dataAsOf: meta.value?.dataAsOf,
      codeStandard: 'mca',
      note: '民政部 6/9 位行政区划代码，不含国家统计局 12 位统计用代码',
    },
    n.children.map((c) => ({
      code: c.code,
      name: c.name,
      level: c.level,
      type: c.type,
      status: c.status,
      parentCode: c.parentCode,
      childrenCount: c.children.length,
    }))
  );
  ElMessage.success(`已导出 ${n.children.length} 条下级记录（JSON）`);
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
          <button v-if="parent" type="button" class="link-btn" @click="jumpToNode(parent)">
            {{ parent.name }}（{{ parent.code || '资料暂缺' }}）
          </button>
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
        <div class="path-head">
          <span class="path-label">完整路径</span>
          <button type="button" class="mini-action" @click="copyPath">复制路径</button>
        </div>
        <div class="path-value">{{ fullPathText }}</div>
      </div>

      <div class="drawer-actions">
        <el-button size="small" @click="copyNodeJson">复制 JSON</el-button>
        <el-button v-if="node.code" size="small" type="primary" plain @click="locateInOverview">
          在总览中定位
        </el-button>
      </div>

      <div v-if="node.children.length" class="children-block">
        <div class="children-head">
          <span>直接下级（{{ node.children.length }}）</span>
          <span class="children-export">
            <button type="button" class="mini-action" @click="exportChildrenCsv">导出 CSV</button>
            <button type="button" class="mini-action" @click="exportChildrenJson">JSON</button>
          </span>
        </div>
        <ul class="children-list">
          <li v-for="c in previewChildren" :key="c.code || c.name">
            <button type="button" class="child-btn" @click="jumpToNode(c)">
              <span class="child-name">{{ c.name }}</span>
              <span class="child-code mono">{{ c.code || '暂缺' }}</span>
            </button>
          </li>
        </ul>
        <p v-if="extraChildrenCount > 0" class="children-more">
          仅预览前 60 项，其余 {{ extraChildrenCount }} 项可通过上方 CSV/JSON 导出查看。
        </p>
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

.path-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
}

.path-label {
  font-size: 11.5px;
  color: var(--text-muted);
}

.mini-action {
  border: 0;
  background: transparent;
  padding: 0;
  font-size: 11.5px;
  color: var(--brand);
  cursor: pointer;
  &:hover {
    text-decoration: underline;
  }
}

.link-btn {
  border: 0;
  background: transparent;
  padding: 0;
  font: inherit;
  color: var(--brand);
  cursor: pointer;
  text-align: left;
  &:hover {
    text-decoration: underline;
  }
}

.drawer-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.children-block {
  background: var(--page-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 10px 12px;
}

.children-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-body);
  margin-bottom: 6px;
}

.children-export {
  display: inline-flex;
  gap: 10px;
}

.children-list {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 220px;
  overflow-y: auto;
  li {
    border-bottom: 1px solid var(--border);
    &:last-child {
      border-bottom: 0;
    }
  }
}

.child-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 4px;
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  font: inherit;
  font-size: 12.5px;
  color: var(--text-body);
  cursor: pointer;
  text-align: left;
  &:hover {
    background: var(--hover-bg);
    .child-name {
      color: var(--brand);
    }
  }
}

.child-code {
  font-size: 11px;
  color: var(--text-muted);
  flex: none;
}

.children-more {
  margin: 6px 0 0;
  font-size: 11px;
  color: var(--text-muted);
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