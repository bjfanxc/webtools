<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { storeToRefs } from 'pinia';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus/es/components/message/index';
import { Check, Close, Minus, Refresh } from '@element-plus/icons-vue';
import { useVersionStore } from '@/stores/version';
import {
  createFetchClient,
  fetchVersionRegistry,
  joinUrl,
  sha256Hex,
} from '@/services/version-loader';
import {
  fetchIdentitySummary,
  runIntegrityCheck,
  type IdentitySummary,
  type IntegrityCheckReport,
} from '@/services/version-inspect';
import type { SnapshotManifest, VersionRegistryEntry } from '@/types/region-snapshot';
import { copyText } from '@/utils/region';

/**
 * 版本管理页（第三阶段 · 任务 3，只读）：
 * 注册表清单 / 版本详情（manifest、文件校验和、归档溯源、身份概览按需加载）/
 * 运行时完整性自检（快速=manifest+tree；深度=+records 逐条校验）。
 * 不写注册表与数据文件：发布、归档、状态迁移走 CLI（build-snapshot 等）。
 */
const version = useVersionStore();
const { registry, currentVersionId, dataSource, switching, availableVersions } = storeToRefs(version);
const router = useRouter();

const baseUrl = import.meta.env.BASE_URL ?? '/';
const client = createFetchClient();

const refreshing = ref(false);
const refreshError = ref('');

const detailVisible = ref(false);
const detailEntry = shallowRef<VersionRegistryEntry | null>(null);
const detailManifest = shallowRef<SnapshotManifest | null>(null);
const manifestLoading = ref(false);
const manifestError = ref('');
const manifestShaOk = ref<boolean | null>(null);
const activeTab = ref('overview');

const checkMode = ref<'quick' | 'deep'>('quick');
const checking = ref(false);
const report = shallowRef<IntegrityCheckReport | null>(null);

const identityLoading = ref(false);
const identity = shallowRef<IdentitySummary | null>(null);
const identityError = ref('');
const identityLoadedAt = ref('');
const identityFromCache = ref(false);

const rows = computed(() =>
  (registry.value?.versions ?? [])
    .slice()
    .sort((a, b) => (a.dataAsOf < b.dataAsOf ? 1 : a.dataAsOf > b.dataAsOf ? -1 : 0))
);

const statusLabel = (s: string): string =>
  s === 'published' ? '已发布' : s === 'archived' ? '已归档' : '草稿';

const fmtBytes = (n: number): string =>
  n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`;

const shortSha = (s: string): string => `${s.slice(0, 12)}…`;

const checkDuration = computed(() => {
  if (!report.value) return 0;
  return Date.parse(report.value.finishedAt) - Date.parse(report.value.startedAt);
});

onMounted(async () => {
  // 直接落地 /versions 时也要保证注册表与头部数据就绪
  if (!registry.value && !version.busy) await version.init(null);
});

async function refreshRegistry() {
  refreshing.value = true;
  refreshError.value = '';
  try {
    version.registry = await fetchVersionRegistry(client, baseUrl);
  } catch (err) {
    refreshError.value = err instanceof Error ? err.message : String(err);
  } finally {
    refreshing.value = false;
  }
}

async function openDetail(entry: VersionRegistryEntry, tab = 'overview') {
  detailEntry.value = entry;
  detailManifest.value = null;
  manifestError.value = '';
  manifestShaOk.value = null;
  report.value = null;
  activeTab.value = tab;
  detailVisible.value = true;
  manifestLoading.value = true;
  try {
    const buf = await client.getBuffer(joinUrl(baseUrl, entry.manifestPath));
    const sha = await sha256Hex(buf);
    manifestShaOk.value = sha === entry.manifestChecksum;
    detailManifest.value = JSON.parse(new TextDecoder('utf-8').decode(buf)) as SnapshotManifest;
  } catch (err) {
    manifestError.value = err instanceof Error ? err.message : String(err);
  } finally {
    manifestLoading.value = false;
  }
}

async function runCheck() {
  if (!detailEntry.value || checking.value) return;
  checking.value = true;
  report.value = null;
  try {
    report.value = await runIntegrityCheck(detailEntry.value, client, baseUrl, checkMode.value);
    if (report.value.pass) ElMessage.success(`${detailEntry.value.versionId} 自检通过（${report.value.items.length} 项）`);
    else ElMessage.warning('自检存在失败项，请查看逐项结论');
  } finally {
    checking.value = false;
  }
}

async function loadIdentity() {
  if (identityLoading.value) return;
  identityLoading.value = true;
  identityError.value = '';
  const res = await fetchIdentitySummary(client, baseUrl);
  identityLoading.value = false;
  if (res.summary) {
    identity.value = res.summary;
    identityLoadedAt.value = res.loadedAt;
    identityFromCache.value = res.fromCache;
  } else {
    identityError.value = res.validation.errors.join('；');
  }
}

async function switchAndView(entry: VersionRegistryEntry) {
  const ok = await version.switchVersion(entry.versionId);
  if (ok) {
    ElMessage.success(`已切换至 ${entry.versionId} 年版`);
    router.push('/');
  } else {
    ElMessage.error(version.switchError || '切换失败');
  }
}

async function copySha(sha: string) {
  const ok = await copyText(sha);
  if (ok) ElMessage.success('已复制 SHA-256');
  else ElMessage.error('复制失败，请手动复制');
}

/** 第四阶段：差异比较入口（只读跳转，比较页按需下载 records） */
const canCompare = computed(() => availableVersions.value.length >= 2);

function goCompare(entry?: VersionRegistryEntry | null) {
  const old = entry?.versionId ?? '';
  const newId = old && old !== currentVersionId.value ? currentVersionId.value : '';
  router.push({ path: '/compare', query: old ? { old, ...(newId ? { new: newId } : {}) } : {} });
}
</script>

<template>
  <div class="admin">
    <div class="admin-head">
      <div class="admin-title-block">
        <h2 class="admin-title">版本管理</h2>
        <p class="admin-sub">
          只读管理页：清单 / 详情 / 完整性自检 / 历史差异比较入口。发布、归档与状态迁移由 CLI 完成
          （build-snapshot 等），本页不写注册表与数据文件。
        </p>
      </div>
      <div class="admin-head-right">
        <span class="reg-updated">注册表更新 {{ registry?.updatedAt ?? '—' }}</span>
        <el-button size="small" type="primary" plain :disabled="!canCompare" @click="goCompare()">
          版本比较
        </el-button>
        <el-button size="small" :loading="refreshing" @click="refreshRegistry">
          <el-icon v-if="!refreshing"><Refresh /></el-icon>
          刷新注册表
        </el-button>
      </div>
    </div>

    <el-alert
      v-if="dataSource === 'legacy'"
      class="admin-alert"
      type="warning"
      show-icon
      :closable="false"
      title="当前页面数据来自 legacy 兜底数据源（无版本清单）。以下清单仍来自注册表只读读取。"
    />
    <el-alert
      v-if="refreshError"
      class="admin-alert"
      type="error"
      show-icon
      :title="`注册表刷新失败：${refreshError}`"
      @close="refreshError = ''"
    />

    <div v-if="!registry" class="admin-empty">
      <el-empty :description="refreshError || '注册表不可用'" />
    </div>

    <div v-else class="version-table">
      <div class="vrow vhead">
        <span>年度 / 当前</span>
        <span>官方版本号</span>
        <span>状态</span>
        <span>数据截止 / 官方发布 / 导入</span>
        <span>记录数</span>
        <span>records 校验和</span>
        <span class="vactions-head">操作</span>
      </div>

      <div
        v-for="v in rows"
        :key="v.versionId"
        class="vrow"
        :class="{ current: v.versionId === currentVersionId && dataSource === 'snapshot' }"
      >
        <span class="vyear">
          {{ v.versionId }}
          <el-tag v-if="v.versionId === currentVersionId && dataSource === 'snapshot'" size="small" type="primary" effect="light">当前</el-tag>
        </span>
        <span class="vofficial mono">{{ v.version }}</span>
        <span>
          <el-tag size="small" :type="v.status === 'published' ? 'success' : v.status === 'archived' ? 'info' : 'warning'" effect="light">
            {{ statusLabel(v.status) }}
          </el-tag>
        </span>
        <span class="vtimes">
          <span>{{ v.dataAsOf }}</span>
          <span>{{ v.publishedAt }}</span>
          <span class="muted">{{ v.importedAt.replace('T', ' ').slice(0, 19) }}</span>
        </span>
        <span class="vcounts mono">{{ v.totalNodes.toLocaleString() }}</span>
        <span class="vsha mono" :title="v.checksum">{{ shortSha(v.checksum) }}</span>
        <span class="vactions">
          <el-button size="small" @click="openDetail(v)">详情</el-button>
          <el-button size="small" @click="openDetail(v, 'check')">自检</el-button>
          <el-button
            size="small"
            type="primary"
            plain
            :disabled="v.status === 'draft' || switching"
            @click="switchAndView(v)"
          >
            切换查看
          </el-button>
        </span>
      </div>

      <p class="table-note">
        默认版本：{{ registry.defaultVersionId ?? '无' }}（仅指向已发布版本）。
        草稿版本不可加载；已发布版本数据不可修改，状态迁移仅改注册表元数据。
      </p>
    </div>

    <el-drawer
      v-model="detailVisible"
      :title="`版本详情 · ${detailEntry?.versionId ?? ''}`"
      size="560px"
      direction="rtl"
      :z-index="300"
    >
      <div v-if="detailEntry" class="admin-detail">
        <el-alert
          v-if="manifestShaOk === false"
          class="admin-alert"
          type="error"
          show-icon
          :closable="false"
          title="manifest SHA-256 与注册表钉住值不一致：以下内容不可信，请勿用于决策。"
        />
        <el-tabs v-model="activeTab">
          <el-tab-pane label="概览" name="overview">
            <div v-if="manifestLoading" class="tab-loading"><el-skeleton animated :rows="6" /></div>
            <el-alert v-else-if="manifestError" type="error" show-icon :closable="false" :title="manifestError" />
            <template v-else-if="detailManifest">
              <el-descriptions :column="1" border size="small">
                <el-descriptions-item label="内部 id">{{ detailManifest.id }}</el-descriptions-item>
                <el-descriptions-item label="年度 / 官方版本">{{ detailManifest.versionId }} / {{ detailManifest.version }}</el-descriptions-item>
                <el-descriptions-item label="来源">
                  <a :href="detailManifest.sourceUrl" target="_blank" rel="noopener noreferrer">{{ detailManifest.source }}</a>
                </el-descriptions-item>
                <el-descriptions-item label="官方发布 / 数据截止 / 本地导入">
                  {{ detailManifest.publishedAt }} / {{ detailManifest.dataAsOf }} / {{ detailManifest.importedAt }}
                </el-descriptions-item>
                <el-descriptions-item label="状态 / 构建期校验">
                  {{ statusLabel(detailManifest.status) }} / {{ detailManifest.validationStatus }}
                </el-descriptions-item>
                <el-descriptions-item label="记录数 / 节点数">
                  {{ detailManifest.recordCount.toLocaleString() }} / {{ detailManifest.totalNodes.toLocaleString() }}
                </el-descriptions-item>
                <el-descriptions-item label="四级统计">
                  省 {{ detailManifest.levelStats.province }} · 地 {{ detailManifest.levelStats.city }} ·
                  县 {{ detailManifest.levelStats.county }} · 乡 {{ detailManifest.levelStats.town }}
                </el-descriptions-item>
                <el-descriptions-item label="适配器 / 结构版本">{{ detailManifest.adapterVersion }} / schema {{ detailManifest.schemaVersion }}</el-descriptions-item>
                <el-descriptions-item label="说明">{{ detailManifest.description }}</el-descriptions-item>
              </el-descriptions>
              <el-button
                class="diff-placeholder"
                type="primary"
                plain
                :disabled="!canCompare"
                :title="canCompare ? '打开历史差异比较（按需下载两版本 records）' : '需要至少两个可加载版本'"
                @click="goCompare(detailEntry)"
              >
                与当前版本比较
              </el-button>
            </template>
          </el-tab-pane>

          <el-tab-pane label="文件与校验和" name="files">
            <template v-if="detailManifest">
              <div v-for="f in detailManifest.files" :key="f.file" class="file-card">
                <div class="file-head">
                  <span class="mono">{{ f.file }}</span>
                  <el-tag size="small" effect="plain">{{ f.role }}</el-tag>
                  <span class="muted">{{ fmtBytes(f.bytes) }}</span>
                </div>
                <div class="file-sha">
                  <code class="mono">{{ f.sha256 }}</code>
                  <el-button size="small" text @click="copySha(f.sha256)">复制</el-button>
                </div>
              </div>
              <p class="tab-note">
                加载链路运行时复核 manifest 与投影树校验和；records 校验和由构建期与
                verify-snapshot 独立复现，深度自检可在浏览器内复核。
              </p>
            </template>
            <el-empty v-else description="manifest 未加载" :image-size="60" />
          </el-tab-pane>

          <el-tab-pane label="归档溯源" name="archive">
            <template v-if="detailManifest">
              <div v-for="a in detailManifest.archiveFiles" :key="a.path" class="file-card">
                <div class="file-head">
                  <span class="mono">{{ a.path }}</span>
                  <span class="muted">{{ fmtBytes(a.bytes) }}</span>
                </div>
                <div class="file-sub muted">原始来源：{{ a.originalPath }}</div>
                <div class="file-sha">
                  <code class="mono">{{ a.sha256 }}</code>
                  <el-button size="small" text @click="copySha(a.sha256)">复制</el-button>
                </div>
              </div>
              <el-empty v-if="!detailManifest.archiveFiles.length" description="该版本暂无归档登记" :image-size="60" />
              <p class="tab-note">
                原始归档位于 data-archive/（public 之外，不对外公开），随 Git 仓库保存；
                此处仅展示登记的路径与校验和，供独立校验溯源。
              </p>
            </template>
            <el-empty v-else description="manifest 未加载" :image-size="60" />
          </el-tab-pane>

          <el-tab-pane label="身份映射" name="identity">
            <div v-if="identityLoading" class="tab-loading"><el-skeleton animated :rows="4" /></div>
            <template v-else-if="identity">
              <div class="id-grid">
                <div class="id-cell"><span class="id-num mono">{{ identity.bindingCount.toLocaleString() }}</span><span class="id-label">稳定身份绑定</span></div>
                <div class="id-cell"><span class="id-num mono">{{ identity.mappingCount }}</span><span class="id-label">显式代码变更映射</span></div>
                <div class="id-cell"><span class="id-num mono">{{ identity.multiKeyBindings }}</span><span class="id-label">多身份键（历经代码变更）</span></div>
                <div class="id-cell"><span class="id-num mono">{{ identity.codeStandard }}</span><span class="id-label">代码标准</span></div>
              </div>
              <div class="id-line">
                审核状态：pending {{ identity.verification.pending }} · verified {{ identity.verification.verified }} · rejected {{ identity.verification.rejected }}
              </div>
              <div class="id-line">
                置信度：confirmed {{ identity.confidence.confirmed }} · probable {{ identity.confidence.probable }} · uncertain {{ identity.confidence.uncertain }}
              </div>
              <p class="tab-note">
                按需加载 identity-map.json（约 11MB，结果缓存）。pending 绝不自动升级 verified；
                本页只读，映射登记走 CLI / 适配器注册接口。
                <template v-if="identityLoadedAt">加载于 {{ identityLoadedAt.replace('T', ' ').slice(0, 19) }}{{ identityFromCache ? '（缓存）' : '' }}。</template>
              </p>
            </template>
            <template v-else>
              <el-alert v-if="identityError" type="error" show-icon :closable="false" :title="identityError" class="admin-alert" />
              <el-button type="primary" plain @click="loadIdentity">加载身份映射概览（约 11MB，按需）</el-button>
              <p class="tab-note">身份映射含全量稳定 ID 绑定与显式代码变更关联，体积较大，默认不加载。</p>
            </template>
          </el-tab-pane>

          <el-tab-pane label="完整性自检" name="check">
            <div class="check-bar">
              <el-radio-group v-model="checkMode" :disabled="checking">
                <el-radio-button value="quick">快速（manifest + 投影树）</el-radio-button>
                <el-radio-button value="deep">深度（+ records 21.6MB）</el-radio-button>
              </el-radio-group>
              <el-button type="primary" :loading="checking" @click="runCheck">运行自检</el-button>
            </div>
            <p class="tab-note">
              快速模式复核注册表钉住的 manifest 校验和与投影树校验和/统计；深度模式额外下载
              records 并逐条模型校验、与投影树逐节点比对（等同 verify-snapshot 的浏览器复现，不含归档）。
            </p>
            <div v-if="report" class="check-report">
              <div class="check-summary" :class="report.pass ? 'ok' : 'bad'">
                {{ report.pass ? '全部通过' : '存在失败项' }} · {{ report.items.length }} 项 ·
                下载 {{ fmtBytes(report.bytesDownloaded) }} · 耗时 {{ checkDuration }} ms
              </div>
              <div v-for="item in report.items" :key="item.id" class="check-item" :class="item.status">
                <el-icon v-if="item.status === 'pass'" class="ci-icon"><Check /></el-icon>
                <el-icon v-else-if="item.status === 'fail'" class="ci-icon"><Close /></el-icon>
                <el-icon v-else class="ci-icon"><Minus /></el-icon>
                <div class="ci-body">
                  <div class="ci-label">{{ item.label }}</div>
                  <div class="ci-detail mono">{{ item.detail }}</div>
                </div>
              </div>
            </div>
          </el-tab-pane>
        </el-tabs>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped lang="scss">
.admin {
  min-height: 100%;
  padding: 20px var(--page-pad) 32px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.admin-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.admin-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--text-title);
}

.admin-sub {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.6;
  max-width: 640px;
}

.admin-head-right {
  display: flex;
  align-items: center;
  gap: 12px;
}

.reg-updated {
  font-size: 11.5px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.admin-alert {
  flex: none;
}

.admin-empty {
  padding: 40px 0;
}

.version-table {
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
  overflow: hidden;
}

.vrow {
  display: grid;
  grid-template-columns: 110px minmax(140px, 1.1fr) 76px minmax(160px, 1fr) minmax(150px, 1fr) 110px 210px;
  gap: 12px;
  align-items: center;
  padding: 12px 16px;
  border-top: 1px solid var(--border);
  font-size: 12.5px;
  color: var(--text-body);

  &:first-child {
    border-top: none;
  }

  &.current {
    background: var(--brand-softer);
  }
}

.vhead {
  background: var(--surface-subtle);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-muted);
  padding: 9px 16px;
}

.vyear {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-title);
  font-variant-numeric: tabular-nums;
}

.mono {
  font-family: 'SF Mono', ui-monospace, Consolas, monospace;
  font-size: 11.5px;
}

.vtimes {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-variant-numeric: tabular-nums;

  .muted {
    color: var(--text-muted);
    font-size: 11px;
  }
}

.muted {
  color: var(--text-muted);
}

.vcounts {
  font-variant-numeric: tabular-nums;
}

.vsha {
  color: var(--text-muted);
}

.vactions {
  display: flex;
  gap: 6px;
  justify-content: flex-end;
}

.table-note {
  margin: 0;
  padding: 10px 16px;
  border-top: 1px solid var(--border);
  background: var(--surface-subtle);
  font-size: 11.5px;
  color: var(--text-muted);
  line-height: 1.6;
}

.admin-detail {
  padding: 0 4px;
}

.tab-loading {
  padding: 12px 0;
}

.tab-note {
  margin: 12px 0 0;
  font-size: 11.5px;
  color: var(--text-muted);
  line-height: 1.65;
}

.diff-placeholder {
  margin-top: 14px;
}

.file-card {
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 10px 12px;
  margin-bottom: 10px;
}

.file-head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-title);
}

.file-sub {
  margin-top: 4px;
  font-size: 11px;
}

.file-sha {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;

  code {
    word-break: break-all;
    color: var(--text-body);
  }
}

.id-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
}

.id-cell {
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.id-num {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-title);
}

.id-label {
  font-size: 11px;
  color: var(--text-muted);
}

.id-line {
  margin-top: 10px;
  font-size: 12px;
  color: var(--text-body);
  font-variant-numeric: tabular-nums;
}

.check-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.check-report {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.check-summary {
  font-size: 12.5px;
  font-weight: 600;
  padding: 8px 12px;
  border-radius: var(--radius-sm);

  &.ok {
    background: #ecfdf5;
    color: #047857;
  }
  &.bad {
    background: #fef2f2;
    color: #b91c1c;
  }
}

.check-item {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 8px 10px;

  .ci-icon {
    margin-top: 2px;
  }
  &.pass .ci-icon {
    color: #059669;
  }
  &.fail {
    border-color: #fecaca;
    background: #fef2f2;
    .ci-icon {
      color: #b91c1c;
    }
  }
  &.skip {
    opacity: 0.7;
    .ci-icon {
      color: var(--text-muted);
    }
  }
}

.ci-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-title);
}

.ci-detail {
  margin-top: 3px;
  color: var(--text-muted);
  word-break: break-all;
}

@media (max-width: 1200px) {
  .vrow {
    grid-template-columns: 96px minmax(120px, 1fr) 70px minmax(140px, 1fr) 190px;
  }
  .vcounts,
  .vsha,
  .vhead span:nth-child(5),
  .vhead span:nth-child(6) {
    display: none;
  }
}

@media (max-width: 860px) {
  .vrow {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 14px;
  }
  .vhead {
    display: none;
  }
  .vactions {
    width: 100%;
    justify-content: flex-start;
  }
}
</style>