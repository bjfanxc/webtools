<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus/es/components/message/index';
import { ArrowRight, Refresh, Sort } from '@element-plus/icons-vue';
import { useVersionStore } from '@/stores/version';
import { createFetchClient, VersionLoadError } from '@/services/version-loader';
import {
  compareVersions,
  COMPARE_STAGE_LABELS,
  type CompareResult,
  type CompareStage,
} from '@/services/version-diff';
import { buildProvinceLookup } from '@/utils/region-diff';
import { buildSpatialDiff } from '@/utils/diff-spatial';
import { exportCsv, exportJson, sanitizeFilename } from '@/utils/export';
import { LEVEL_LABELS, refText, type ChangeView } from '@/utils/change-view';
import DiffSpatialMap from '@/components/region/DiffSpatialMap.vue';
import CompareStatCards from '@/components/compare/CompareStatCards.vue';
import CompareFilterBar from '@/components/compare/CompareFilterBar.vue';
import ChangeRow from '@/components/compare/ChangeRow.vue';
import ProvinceRankCard from '@/components/compare/ProvinceRankCard.vue';
import {
  CHANGE_TYPE_LABELS,
  type ChangeType,
  type RecordRef,
} from '@/types/region-change';
import type { RegionLevel } from '@/types/region';

/**
 * 历史版本比较页（第四阶段 · 只读）：
 * 双版本选择 → 按需下载并校验两版本 records + 身份注册表 → 差异引擎报告。
 * 变更清单支持类型/级别/省份/关键词筛选与分页；逐条展示旧→新对照、
 * 关联置信度、审核状态与变更依据。不写注册表与数据文件；
 * 合并/拆分等官方声明变更由 CLI 登记，本页只读展示。
 */
const version = useVersionStore();
const { registry, availableVersions, currentVersionId, busy } = storeToRefs(version);
const route = useRoute();
const router = useRouter();

const baseUrl = import.meta.env.BASE_URL ?? '/';
const client = createFetchClient();

const oldId = ref('');
const newId = ref('');
const loading = ref(false);
const stage = ref<CompareStage>('loading-old');
const error = ref('');
const result = shallowRef<CompareResult | null>(null);
let lastComparedKey = '';

const typeFilter = ref<ChangeType | ''>('');
const levelFilter = ref<RegionLevel | ''>('');
const provinceFilter = ref('');
const keyword = ref('');
const page = ref(1);
const pageSize = 50;
const expanded = ref<Record<string, boolean>>({});
const showAllWarnings = ref(false);
const viewMode = ref<'list' | 'map'>('list');

// 空间分布（第五阶段）：由差异报告 + 两版本 records 确定性聚合
const spatial = computed(() => {
  const res = result.value;
  if (!res) return null;
  return buildSpatialDiff({
    report: res.report,
    oldRecords: res.old.records,
    newRecords: res.new.records,
  });
});

// 省份排名（仅有变更的省份，按变更数降序、代码升序 tie-break）
const provinceRanking = computed(() =>
  (spatial.value?.provinces ?? [])
    .filter((p) => p.total > 0)
    .sort((a, b) => b.total - a.total || (a.provinceCode < b.provinceCode ? -1 : a.provinceCode > b.provinceCode ? 1 : 0))
);

function onMapSelect(provinceName: string): void {
  provinceFilter.value = provinceName;
  viewMode.value = 'list';
  page.value = 1;
}

// 当前省份筛选名 → 代码（供地图高亮）
const provinceFilterCode = computed(() => {
  if (!provinceFilter.value) return '';
  return spatial.value?.provinces.find((p) => p.provinceName === provinceFilter.value)?.provinceCode ?? '';
});

const canCompare = computed(() => availableVersions.value.length >= 2);
const sameVersion = computed(() => !!oldId.value && oldId.value === newId.value);
const stageLabel = computed(() => COMPARE_STAGE_LABELS[stage.value]);

const duration = computed(() => {
  if (!result.value) return 0;
  return Date.parse(result.value.finishedAt) - Date.parse(result.value.startedAt);
});

const fmtBytes = (n: number): string =>
  n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`;

const views = computed<ChangeView[]>(() => {
  const res = result.value;
  if (!res) return [];
  // 新版本记录优先（同名省份以最新归属展示）
  const lookup = buildProvinceLookup([...res.old.records, ...res.new.records]);
  const byId = new Map(res.new.records.map((r) => [r.id, r]));
  const oldById = new Map(res.old.records.map((r) => [r.id, r]));
  const firstId = (r: RecordRef | null): string => (Array.isArray(r) ? r[0] : r) ?? '';
  return res.report.changes.map((c) => {
    const nid = firstId(c.newRecordId);
    const oid = firstId(c.oldRecordId);
    const rec = (nid ? byId.get(nid) : undefined) ?? (oid ? oldById.get(oid) : undefined);
    const level = rec?.level ?? 1;
    const province = lookup.get(nid || oid) ?? '（未知）';
    const oldName = refText(c.oldName);
    const newName = refText(c.newName);
    const oldCode = refText(c.oldCode);
    const newCode = refText(c.newCode);
    return {
      change: c,
      level,
      province,
      oldName,
      newName,
      oldCode,
      newCode,
      search: `${oldName} ${newName} ${oldCode} ${newCode}`.toLowerCase(),
    };
  });
});

const provinceOptions = computed(() =>
  [...new Set(views.value.map((v) => v.province))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
);

const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return views.value.filter(
    (v) =>
      (!typeFilter.value || v.change.changeType === typeFilter.value) &&
      (!levelFilter.value || v.level === levelFilter.value) &&
      (!provinceFilter.value || v.province === provinceFilter.value) &&
      (!kw || v.search.includes(kw))
  );
});

const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize));

function exportDiffCsv(): void {
  const res = result.value;
  if (!res || !filtered.value.length) return;
  const base = sanitizeFilename(`diff_${res.old.entry.versionId}_to_${res.new.entry.versionId}`);
  exportCsv(
    base,
    ['变更类型', '级别', '所属省份', '旧名称', '新名称', '旧代码', '新代码', '关联置信度', '审核状态', '变更ID', '说明依据数'],
    filtered.value.map((v) => [
      CHANGE_TYPE_LABELS[v.change.changeType],
      LEVEL_LABELS[v.level],
      v.province,
      v.oldName,
      v.newName,
      v.oldCode,
      v.newCode,
      v.change.relationConfidence,
      v.change.verificationStatus,
      v.change.id,
      v.change.evidence.length,
    ])
  );
  ElMessage.success(`已导出 ${filtered.value.length} 条变更（CSV）`);
}

function exportDiffJson(): void {
  const res = result.value;
  if (!res || !filtered.value.length) return;
  const base = sanitizeFilename(`diff_${res.old.entry.versionId}_to_${res.new.entry.versionId}`);
  exportJson(
    base,
    {
      title: `行政区划历史变更 ${res.old.entry.versionId} → ${res.new.entry.versionId}`,
      version: `${res.report.oldVersion} -> ${res.report.newVersion}`,
      codeStandard: 'mca',
      note: '仅包含当前筛选命中的变更明细；pending 项待人工核验',
    },
    filtered.value.map((v) => ({
      ...v.change,
      level: v.level,
      province: v.province,
    }))
  );
  ElMessage.success(`已导出 ${filtered.value.length} 条变更（JSON）`);
}

const visibleWarnings = computed(() => {
  const w = result.value?.report.warnings ?? [];
  return showAllWarnings.value ? w : w.slice(0, 3);
});

watch([typeFilter, levelFilter, provinceFilter, keyword], () => {
  page.value = 1;
});

function defaultSelection(): void {
  const list = availableVersions.value;
  if (!list.length) return;
  const qOld = typeof route.query.old === 'string' ? route.query.old : '';
  const qNew = typeof route.query.new === 'string' ? route.query.new : '';
  const valid = (id: string) => list.some((v) => v.versionId === id);
  // new 默认当前版本或最新；old 默认与 new 不同的最新年度
  newId.value = qNew && valid(qNew) ? qNew : currentVersionId.value && valid(currentVersionId.value) ? currentVersionId.value : list[0].versionId;
  oldId.value =
    qOld && valid(qOld) && qOld !== newId.value
      ? qOld
      : (list.find((v) => v.versionId !== newId.value)?.versionId ?? '');
}

async function run(): Promise<void> {
  if (loading.value || !canCompare.value || sameVersion.value || !oldId.value || !newId.value) return;
  const oldEntry = availableVersions.value.find((v) => v.versionId === oldId.value);
  const newEntry = availableVersions.value.find((v) => v.versionId === newId.value);
  if (!oldEntry || !newEntry) return;
  loading.value = true;
  error.value = '';
  result.value = null;
  expanded.value = {};
  page.value = 1;
  try {
    const res = await compareVersions(oldEntry, newEntry, client, baseUrl, {
      onProgress: (s) => {
        stage.value = s;
      },
    });
    lastComparedKey = `${oldId.value}|${newId.value}`;
    result.value = res;
    if (route.query.old !== oldId.value || route.query.new !== newId.value) {
      router.replace({ query: { ...route.query, old: oldId.value, new: newId.value } });
    }
    const n = res.report.changes.length;
    if (n === 0) ElMessage.success('两版本数据完全一致，未检出任何变更');
    else ElMessage.success(`检出 ${n} 条变更（${res.report.stats.pendingReview} 条待人工核验）`);
  } catch (err) {
    error.value =
      err instanceof VersionLoadError
        ? `[${err.code}] ${err.message}`
        : err instanceof Error
          ? err.message
          : String(err);
  } finally {
    loading.value = false;
  }
}

function swap(): void {
  const t = oldId.value;
  oldId.value = newId.value;
  newId.value = t;
}

function toggleType(t: ChangeType): void {
  typeFilter.value = typeFilter.value === t ? '' : t;
}

function resetFilters(): void {
  typeFilter.value = '';
  levelFilter.value = '';
  provinceFilter.value = '';
  keyword.value = '';
}

function toggleExpand(id: string): void {
  expanded.value = { ...expanded.value, [id]: !expanded.value[id] };
}

onMounted(async () => {
  if (!registry.value && !busy.value) await version.init(null);
  defaultSelection();
  const qOld = typeof route.query.old === 'string' ? route.query.old : '';
  const qNew = typeof route.query.new === 'string' ? route.query.new : '';
  if (qOld && qNew && qOld !== qNew && canCompare.value) await run();
});

watch(
  () => [route.query.old, route.query.new],
  async ([qOld, qNew]) => {
    if (typeof qOld !== 'string' || typeof qNew !== 'string') return;
    const key = `${qOld}|${qNew}`;
    if (key === lastComparedKey || qOld === qNew || !canCompare.value) return;
    defaultSelection();
    await run();
  }
);
</script>

<template>
  <div class="compare">
    <div class="cmp-head">
      <div>
        <h2 class="cmp-title">历史版本比较</h2>
        <p class="cmp-sub">
          差异引擎基于两版本 records 与稳定身份映射逐节点比对：代码变更须有显式映射或官方依据，
          无法确认的关联标记「待人工核验」，绝不自动认定为新增+撤销。本页只读，不写注册表与数据文件。
        </p>
      </div>
      <router-link class="cmp-back" to="/versions">← 返回版本管理</router-link>
    </div>

    <div class="cmp-picker">
      <div class="picker-field">
        <span class="picker-label">旧版本</span>
        <el-select v-model="oldId" :disabled="loading || !canCompare" placeholder="选择旧版本" class="picker-select">
          <el-option
            v-for="v in availableVersions"
            :key="v.versionId"
            :value="v.versionId"
            :label="`${v.versionId} 年版（截至 ${v.dataAsOf}）`"
          />
        </el-select>
      </div>
      <el-button class="swap-btn" :disabled="loading || !canCompare" circle title="交换新旧版本" @click="swap">
        <el-icon><Sort /></el-icon>
      </el-button>
      <div class="picker-field">
        <span class="picker-label">新版本</span>
        <el-select v-model="newId" :disabled="loading || !canCompare" placeholder="选择新版本" class="picker-select">
          <el-option
            v-for="v in availableVersions"
            :key="v.versionId"
            :value="v.versionId"
            :label="`${v.versionId} 年版（截至 ${v.dataAsOf}）`"
          />
        </el-select>
      </div>
      <el-button
        type="primary"
        :loading="loading"
        :disabled="!canCompare || sameVersion || !oldId || !newId"
        @click="run"
      >
        开始比较
      </el-button>
      <span v-if="sameVersion" class="picker-hint warn">同一版本无需比较，请选择两个不同年度</span>
    </div>

    <div v-if="!canCompare" class="cmp-empty">
      <el-empty description="需要至少两个可加载版本（published / archived）才能进行历史比较">
        <p class="empty-note">
          当前注册表仅有 {{ availableVersions.length }} 个可加载版本。新年快照经
          build-snapshot 发布后会自动进入比较列表；历史年度数据只能来自民政部官方发布，绝不编造。
        </p>
      </el-empty>
    </div>

    <div v-else-if="loading" class="cmp-loading">
      <el-skeleton animated :rows="6" />
      <p class="loading-stage">{{ stageLabel }}</p>
      <p class="loading-note">首次比较需下载两版本 records（各约 21.6MB）与身份注册表（约 11MB），校验通过后才会用于比对；结果缓存，再次比较零下载。</p>
    </div>

    <el-alert
      v-else-if="error"
      class="cmp-alert"
      type="error"
      show-icon
      :title="`比较失败：${error}`"
    >
      <el-button size="small" type="primary" plain @click="run">
        <el-icon><Refresh /></el-icon>
        重试
      </el-button>
    </el-alert>

    <template v-else-if="result">
      <div class="cmp-summary">
        <div class="sum-versions">
          <span class="sum-chip old">{{ result.old.entry.versionId }}</span>
          <el-icon class="sum-arrow"><ArrowRight /></el-icon>
          <span class="sum-chip new">{{ result.new.entry.versionId }}</span>
          <span class="sum-official mono">{{ result.report.oldVersion }} → {{ result.report.newVersion }}</span>
        </div>
        <div class="sum-metrics">
          <span>记录 {{ result.report.stats.oldTotal.toLocaleString() }} → {{ result.report.stats.newTotal.toLocaleString() }}</span>
          <span>同身份 {{ result.report.stats.matched.toLocaleString() }}</span>
          <span>无变化 {{ result.report.stats.unchanged.toLocaleString() }}</span>
          <span>有变化 {{ result.report.stats.changedEntities.toLocaleString() }}</span>
          <span v-if="result.report.stats.cascadedParentCode">父码级联 {{ result.report.stats.cascadedParentCode }}</span>
          <span>身份绑定 {{ result.identityBindingCount.toLocaleString() }}</span>
          <span v-if="result.declaredCount">官方声明 {{ result.declaredCount }}</span>
          <span>下载 {{ fmtBytes(result.bytesDownloaded) }}{{ result.old.fromCache && result.new.fromCache ? '（缓存）' : '' }}</span>
          <span>耗时 {{ duration }} ms</span>
        </div>
      </div>

      <CompareStatCards
        :by-type="result.report.stats.byType"
        :active-type="typeFilter"
        @toggle="toggleType"
      />

      <el-alert
        v-if="result.report.stats.pendingReview"
        class="cmp-alert"
        type="warning"
        show-icon
        :closable="false"
        :title="`${result.report.stats.pendingReview} 条变更待人工核验（其中关联不确定 ${result.report.stats.uncertain} 条）。pending 不会自动升级为 verified；核验与官方声明登记走 CLI / 适配器注册接口。`"
      />

      <div v-if="result.report.warnings.length" class="warn-box">
        <div class="warn-head">
          引擎警告 {{ result.report.warnings.length }} 条
          <el-button v-if="result.report.warnings.length > 3" size="small" text @click="showAllWarnings = !showAllWarnings">
            {{ showAllWarnings ? '收起' : '展开全部' }}
          </el-button>
        </div>
        <p v-for="(w, i) in visibleWarnings" :key="i" class="warn-line">{{ w }}</p>
      </div>

      <div class="view-toggle">
        <button :class="{ active: viewMode === 'list' }" @click="viewMode = 'list'">变更清单</button>
        <button :class="{ active: viewMode === 'map' }" @click="viewMode = 'map'">空间分布</button>
        <span class="vt-hint">空间分布按省份聚合变更数；点击省份可跳转筛选清单</span>
      </div>

      <template v-if="viewMode === 'list'">
      <CompareFilterBar
        v-model:type-filter="typeFilter"
        v-model:level-filter="levelFilter"
        v-model:province-filter="provinceFilter"
        v-model:keyword="keyword"
        :province-options="provinceOptions"
        :by-type="result.report.stats.byType"
        :by-level="result.report.stats.byLevel"
        :filtered-count="filtered.length"
        @reset="resetFilters"
        @export-csv="exportDiffCsv"
        @export-json="exportDiffJson"
      />

      <div v-if="!filtered.length" class="cmp-empty">
        <el-empty :description="result.report.changes.length ? '当前筛选无匹配变更' : '两版本数据完全一致，未检出任何变更'" :image-size="80" />
      </div>

      <div v-else class="change-list">
        <ChangeRow
          v-for="v in paged"
          :key="v.change.id"
          :view="v"
          :expanded="!!expanded[v.change.id]"
          @toggle="toggleExpand(v.change.id)"
        />
      </div>

      <el-pagination
        v-if="filtered.length > pageSize"
        class="cmp-pager"
        layout="total, prev, pager, next"
        :total="filtered.length"
        :page-size="pageSize"
        v-model:current-page="page"
      />
      </template>

      <div v-else class="map-view">
        <DiffSpatialMap
          :spatial="spatial"
          :active-province-code="provinceFilterCode"
          :active-province-name="provinceFilter"
          @select="onMapSelect"
        />
        <ProvinceRankCard
          :ranking="provinceRanking"
          :affected-provinces="spatial?.affectedProvinces ?? 0"
          :mapped-changes="spatial?.mappedChanges ?? 0"
          :unmapped-changes="spatial?.unmappedChanges ?? 0"
          :max-province-total="spatial?.maxProvinceTotal ?? 1"
          @select="onMapSelect"
        />
      </div>

      <p class="cmp-foot">
        判定规则：同稳定 id 逐维度比对（名称/代码/级别/隶属）；父级身份不变的 parentCode 变化计为级联而非隶属调整；
        同名候选仅标记 uncertain 待核验；合并/拆分只能来自附官方依据的声明变更（CLI 登记）。
        置信度描述新旧记录关联：confirmed 关联确认 / probable 集合差异推断 / uncertain 须人工核验。
      </p>
    </template>
  </div>
</template>

<style scoped lang="scss">
.compare {
  min-height: 100%;
  padding: 20px var(--page-pad) 32px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.cmp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.cmp-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--text-title);
}

.cmp-sub {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.6;
  max-width: 720px;
}

.cmp-back {
  font-size: 12px;
  color: var(--brand);
  text-decoration: none;
  font-weight: 600;
  white-space: nowrap;

  &:hover {
    text-decoration: underline;
  }
}

.cmp-picker {
  display: flex;
  align-items: flex-end;
  gap: 12px;
  flex-wrap: wrap;
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
  padding: 14px 16px;
}

.picker-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.picker-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-muted);
}

.picker-select {
  width: 240px;
}

.swap-btn {
  margin-bottom: 1px;
}

.picker-hint {
  font-size: 11.5px;
  color: var(--text-muted);

  &.warn {
    color: #b45309;
  }
}

.cmp-empty {
  padding: 24px 0;
}

.empty-note {
  margin: 0 auto;
  max-width: 520px;
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.7;
}

.cmp-loading {
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  padding: 20px;
}

.loading-stage {
  margin: 14px 0 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--brand);
}

.loading-note {
  margin: 6px 0 0;
  font-size: 11.5px;
  color: var(--text-muted);
  line-height: 1.6;
}

.cmp-alert {
  flex: none;
}

.cmp-summary {
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sum-versions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.sum-chip {
  font-size: 15px;
  font-weight: 700;
  padding: 3px 12px;
  border-radius: 999px;
  font-variant-numeric: tabular-nums;

  &.old {
    background: var(--surface-subtle);
    color: var(--text-body);
  }
  &.new {
    background: var(--brand-soft);
    color: var(--brand);
  }
}

.sum-arrow {
  color: var(--text-muted);
}

.sum-official {
  font-size: 11.5px;
  color: var(--text-muted);
}

.sum-metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  font-size: 12px;
  color: var(--text-body);
  font-variant-numeric: tabular-nums;
}

.warn-box {
  border: 1px solid #f0d9b5;
  background: #fdf8ef;
  border-radius: var(--radius-sm);
  padding: 10px 12px;
}

.warn-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
  color: #b45309;
}

.warn-line {
  margin: 6px 0 0;
  font-size: 11.5px;
  color: #92600a;
  line-height: 1.6;
}

.cmp-pager {
  justify-content: center;
}

.cmp-foot {
  margin: 0;
  font-size: 11.5px;
  color: var(--text-muted);
  line-height: 1.7;
}

.map-view {
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) minmax(260px, 1fr);
  gap: 16px;
  align-items: start;
}
@media (max-width: 860px) {
  .picker-select {
    width: 200px;
  }
  .map-view {
    grid-template-columns: 1fr;
  }
  .vt-hint {
    display: none;
  }
}
</style>