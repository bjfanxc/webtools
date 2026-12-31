<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { storeToRefs } from 'pinia';
import { useRegionStore } from '@/stores/region';
import { useVersionStore } from '@/stores/version';
import { buildRegionMapStats } from '@/utils/region-map-stats';
import {
  loadDefaultMapManifest,
  loadMapProblemList,
  loadMapValidationReport,
  type MapProblemItem,
} from '@/services/map-boundary-loader';
import { exportJson, sanitizeFilename } from '@/utils/export';
import type { MapVersionManifest } from '@/types/map-boundary';
import type { RegionNode } from '@/types/region';
import { ElMessage } from 'element-plus/es/components/message/index';

const PROBLEM_KIND_LABELS: Record<string, string> = {
  pending: '待人工核验',
  missing_boundary: '边界暂缺',
  unmatched_record: '无边界候选',
  unmatched_boundary: '无区划记录',
  conflict: '关联冲突',
};

const store = useRegionStore();
const version = useVersionStore();
const { provinces, meta, stats } = storeToRefs(store);
const { initializing, initError } = storeToRefs(version);

const mapManifest = shallowRef<MapVersionManifest | null>(null);
const mapProblems = shallowRef<MapProblemItem[]>([]);
const mapReport = shallowRef<Awaited<ReturnType<typeof loadMapValidationReport>> | null>(null);
const mapError = ref('');
const mapLoading = ref(true);

const mapTreeStats = computed(() => buildRegionMapStats(provinces.value));

/** 实时计算当前版本行政区划质量指标（不硬编码静态数字） */
const quality = computed(() => {
  const codeCount = new Map<string, number>();
  const lenDist: Record<string, number> = {};
  const missingNodes: Array<{ node: RegionNode; path: string }> = [];
  const leafCounties: Array<{ node: RegionNode; path: string }> = [];
  let directMunicipalCounties = 0;
  let provinceDirectCounties = 0;
  let directCityTowns = 0;
  let totalNodes = 0;

  const walk = (node: RegionNode, parent: RegionNode | null, trail: string[]) => {
    totalNodes++;
    const here = [...trail, node.name];
    const lenKey = String(node.code.length);
    lenDist[lenKey] = (lenDist[lenKey] ?? 0) + 1;

    if (!node.code) {
      missingNodes.push({ node, path: here.join(' / ') });
    } else {
      codeCount.set(node.code, (codeCount.get(node.code) ?? 0) + 1);
    }

    if (parent) {
      const isProvDirect = node.level === 3 && node.code.length === 6 && node.code.slice(2, 4) === '90';
      if (isProvDirect) {
        provinceDirectCounties++;
      } else if (parent.level === 1 && node.level === 3) {
        directMunicipalCounties++;
      }
      if (parent.level === 2 && node.level === 4) directCityTowns++;
    }

    if (node.level === 3 && node.children.length === 0) {
      leafCounties.push({ node, path: here.join(' / ') });
    }

    for (const c of node.children) walk(c, node, here);
  };

  for (const p of provinces.value) walk(p, null, []);

  let duplicateCodes = 0;
  for (const count of codeCount.values()) {
    if (count > 1) duplicateCodes++;
  }

  return {
    totalNodes,
    duplicateCodes,
    lenDist,
    missingNodes,
    leafCounties,
    directMunicipalCounties,
    provinceDirectCounties,
    directCityTowns,
  };
});

const ringWarnings = computed(() =>
  (mapReport.value?.issues ?? []).filter((i) => i.code === 'ZERO_AREA_RING_DROPPED')
);

function openNodeDetail(node: RegionNode): void {
  store.openDetail(node);
}

function exportQualityReport(): void {
  const base = sanitizeFilename(`quality_report_${meta.value?.version ?? 'current'}`);
  exportJson(
    base,
    {
      title: '行政区划与地图边界只读质量报告',
      source: meta.value?.source,
      version: meta.value?.version,
      dataAsOf: meta.value?.dataAsOf,
      codeStandard: 'mca',
      note: '指标由当前加载的官方快照与独立地图版本资产实时汇总，不含任何编造数据',
    },
    {
      officialStats: stats.value,
      displayTreeSums: {
        province: mapTreeStats.value.provinces.length,
        city: mapTreeStats.value.provinces.reduce((s, p) => s + p.cityCount, 0),
        county: mapTreeStats.value.provinces.reduce((s, p) => s + p.countyCount, 0),
        town: mapTreeStats.value.provinces.reduce((s, p) => s + p.townCount, 0),
      },
      checks: {
        totalNodes: quality.value.totalNodes,
        duplicateCodes: quality.value.duplicateCodes,
        codeLengthDistribution: quality.value.lenDist,
        missingNodes: quality.value.missingNodes.map((m) => ({
          name: m.node.name,
          level: m.node.level,
          status: m.node.status,
          path: m.path,
        })),
        leafCounties: quality.value.leafCounties.map((x) => ({
          code: x.node.code,
          name: x.node.name,
          type: x.node.type,
          path: x.path,
        })),
        specialStructures: {
          directMunicipalCounties: quality.value.directMunicipalCounties,
          provinceDirectCounties: quality.value.provinceDirectCounties,
          directCityTowns: quality.value.directCityTowns,
        },
      },
      mapVersion: mapManifest.value
        ? {
            versionId: mapManifest.value.versionId,
            coordinateSystem: mapManifest.value.coordinateSystem,
            boundaryCount: mapManifest.value.boundaryCount,
            errorCount: mapManifest.value.errorCount,
            warningCount: mapManifest.value.warningCount,
            problemList: mapProblems.value,
          }
        : null,
    }
  );
  ElMessage.success('已导出质量报告（JSON）');
}

async function loadMapQuality(): Promise<void> {
  mapLoading.value = true;
  mapError.value = '';
  try {
    const manifest = await loadDefaultMapManifest();
    mapManifest.value = manifest;
    const [problems, report] = await Promise.all([
      loadMapProblemList(manifest),
      loadMapValidationReport(manifest),
    ]);
    mapProblems.value = problems;
    mapReport.value = report;
  } catch (err) {
    mapError.value = err instanceof Error ? err.message : String(err);
  } finally {
    mapLoading.value = false;
  }
}

onMounted(() => {
  version.init(null);
  void loadMapQuality();
});
</script>

<template>
  <div class="quality-page">
    <header class="q-head">
      <div>
        <h2 class="q-title">数据说明与质量报告</h2>
        <p class="q-sub">
          基于当前加载版本实时汇总 · 只读透明展示数据口径、特殊建制与地图边界缺口，绝不臆造或隐瞒缺失项。
        </p>
      </div>
      <el-button v-if="provinces.length" size="small" plain @click="exportQualityReport">
        导出报告 JSON
      </el-button>
    </header>

    <div v-if="initializing && !provinces.length" class="state-wrap">
      <el-skeleton animated :rows="8" />
    </div>
    <div v-else-if="initError" class="state-wrap">
      <el-empty :description="initError">
        <el-button type="primary" @click="version.retry()">重新加载</el-button>
      </el-empty>
    </div>

    <template v-else>
      <section class="q-card">
        <div class="card-head">
          <h3>数据来源与代码标准</h3>
          <el-tag size="small" type="success" effect="plain">官方数据 · 严禁混用代码</el-tag>
        </div>
        <div class="info-grid">
          <div class="info-item">
            <span class="info-label">数据来源</span>
            <a :href="meta?.sourceUrl ?? '#'" target="_blank" rel="noopener noreferrer" class="info-link">
              {{ meta?.source ?? '中华人民共和国民政部 · 国家地名信息库' }}
            </a>
          </div>
          <div class="info-item">
            <span class="info-label">当前版本</span>
            <span class="info-val mono">{{ meta?.version ?? '—' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">数据截至 / 发布</span>
            <span class="info-val">{{ meta?.dataAsOf ?? '—' }} / {{ meta?.publishedAt ?? '—' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">采用标准</span>
            <span class="info-val">{{ meta?.standard ?? '民政部 6/9 位行政区划建制代码（不含统计局 12 位码）' }}</span>
          </div>
        </div>
      </section>

      <section class="q-card">
        <div class="card-head">
          <h3>统计口径对照</h3>
          <span class="card-note">直辖市辖区直挂省级、省直辖县级、不设区市会导致展示树与官方层级计数不同，二者不混用</span>
        </div>
        <div class="compare-table-wrap">
          <table class="q-table">
            <thead>
              <tr>
                <th>层级</th>
                <th>民政部官方口径（按 node.level）</th>
                <th>展示树层级口径（按父子深度）</th>
                <th>差异说明</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>省级</td>
                <td class="mono">{{ stats.province.toLocaleString() }}</td>
                <td class="mono">{{ mapTreeStats.provinces.length.toLocaleString() }}</td>
                <td>一致（含资料暂缺的台湾省）</td>
              </tr>
              <tr>
                <td>地级</td>
                <td class="mono">{{ stats.city.toLocaleString() }}</td>
                <td class="mono">{{ mapTreeStats.provinces.reduce((s, p) => s + p.cityCount, 0).toLocaleString() }}</td>
                <td>展示树将直辖市区县（{{ quality.directMunicipalCounties }}）与省直辖县级（{{ quality.provinceDirectCounties }}）直接挂在省级卡片下</td>
              </tr>
              <tr>
                <td>县级</td>
                <td class="mono">{{ stats.county.toLocaleString() }}</td>
                <td class="mono">{{ mapTreeStats.provinces.reduce((s, p) => s + p.countyCount, 0).toLocaleString() }}</td>
                <td>展示树含不设区地级市直挂的乡级节点（{{ quality.directCityTowns }}）等投影</td>
              </tr>
              <tr>
                <td>乡级</td>
                <td class="mono">{{ stats.town.toLocaleString() }}</td>
                <td class="mono">{{ mapTreeStats.provinces.reduce((s, p) => s + p.townCount, 0).toLocaleString() }}</td>
                <td>总节点合计 <span class="mono">{{ quality.totalNodes.toLocaleString() }}</span> 个</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="q-grid-2">
        <div class="q-card">
          <div class="card-head">
            <h3>实时结构与代码检查</h3>
            <el-tag size="small" :type="quality.duplicateCodes === 0 ? 'success' : 'danger'" effect="plain">
              重复代码 {{ quality.duplicateCodes }}
            </el-tag>
          </div>
          <div class="metric-chips">
            <div v-for="(cnt, len) in quality.lenDist" :key="len" class="chip">
              <span class="chip-k">{{ len === '0' ? '空代码（资料暂缺）' : `${len} 位代码` }}</span>
              <b class="mono">{{ cnt.toLocaleString() }}</b>
            </div>
          </div>
          <div class="special-list">
            <div><span>直辖市区县直挂省级</span><b class="mono">{{ quality.directMunicipalCounties }}</b></div>
            <div><span>省直辖县级（第 3-4 位 = 90）</span><b class="mono">{{ quality.provinceDirectCounties }}</b></div>
            <div><span>不设区地级市乡级直挂地级</span><b class="mono">{{ quality.directCityTowns }}</b></div>
          </div>
          <div v-if="quality.missingNodes.length" class="missing-box">
            <div class="box-title">空代码节点（资料暂缺，不臆造代码）</div>
            <div v-for="m in quality.missingNodes" :key="m.path" class="missing-row">
              <span>{{ m.path }}（status={{ m.node.status }}）</span>
              <el-button link type="primary" size="small" @click="openNodeDetail(m.node)">查看详情</el-button>
            </div>
          </div>
        </div>

        <div class="q-card">
          <div class="card-head">
            <h3>无乡级数据的县级单位（{{ quality.leafCounties.length }}）</h3>
            <span class="card-note">官方真实特殊建制（直管村/社区等），非抓取缺失</span>
          </div>
          <ul class="leaf-list">
            <li v-for="item in quality.leafCounties" :key="item.node.code">
              <button type="button" class="leaf-btn" @click="openNodeDetail(item.node)">
                <div>
                  <span class="leaf-name">{{ item.node.name }}</span>
                  <span class="leaf-type">{{ item.node.type }}</span>
                  <div class="leaf-path">{{ item.path }}</div>
                </div>
                <span class="leaf-code mono">{{ item.node.code }}</span>
              </button>
            </li>
          </ul>
          <p v-if="!quality.leafCounties.length" class="empty-note">当前版本无此类节点。</p>
        </div>
      </section>

      <section class="q-card">
        <div class="card-head">
          <h3>地图边界版本与问题清单</h3>
          <el-tag v-if="mapManifest" size="small" :type="mapManifest.errorCount === 0 ? 'warning' : 'danger'" effect="plain">
            error {{ mapManifest.errorCount }} / warning {{ mapManifest.warningCount }}
          </el-tag>
        </div>
        <div v-if="mapLoading" class="empty-note">加载地图版本校验报告…</div>
        <el-alert v-else-if="mapError" type="warning" show-icon :closable="false" :title="`无法读取地图质量报告：${mapError}`" />
        <template v-else-if="mapManifest">
          <div class="info-grid">
            <div class="info-item">
              <span class="info-label">地图版本</span>
              <span class="info-val mono">{{ mapManifest.versionId }}</span>
            </div>
            <div class="info-item">
              <span class="info-label">坐标系 / 边界数</span>
              <span class="info-val">{{ mapManifest.coordinateSystem }} · {{ mapManifest.boundaryCount.toLocaleString() }} 个</span>
            </div>
            <div class="info-item">
              <span class="info-label">兼容区划版本</span>
              <span class="info-val mono">{{ mapManifest.compatibleRegionVersions.join(', ') }}</span>
            </div>
            <div class="info-item">
              <span class="info-label">合规与用途说明</span>
              <span class="info-val">{{ mapManifest.licenseNote }}</span>
            </div>
          </div>

          <div v-if="mapProblems.length" class="problem-wrap">
            <div class="box-title">边界与关联问题清单（{{ mapProblems.length }} 条）</div>
            <table class="q-table">
              <thead>
                <tr>
                  <th>类型</th>
                  <th>代码</th>
                  <th>名称</th>
                  <th>说明</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(p, idx) in mapProblems" :key="`${p.kind}-${p.code}-${idx}`">
                  <td>
                    <el-tag size="small" :type="p.kind === 'pending' ? 'warning' : 'info'" effect="plain">
                      {{ PROBLEM_KIND_LABELS[p.kind] ?? p.kind }}
                    </el-tag>
                  </td>
                  <td class="mono">{{ p.code || '—' }}</td>
                  <td>{{ p.name || '—' }}</td>
                  <td>{{ p.detail }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <p v-if="ringWarnings.length" class="empty-note">
            另含 {{ ringWarnings.length }} 条 <code>ZERO_AREA_RING_DROPPED</code> 警告（规范化时已显式剔除服务商零面积退化环，未影响有效疆域）。
          </p>
        </template>
      </section>
    </template>
  </div>
</template>

<style scoped lang="scss">
.quality-page {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 20px var(--page-pad) 32px;
  max-width: 1440px;
  width: 100%;
  margin: 0 auto;
}
.q-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.q-title {
  margin: 0;
  font-size: 20px;
  font-weight: 650;
  color: var(--text-title);
}
.q-sub {
  margin: 5px 0 0;
  font-size: 12.5px;
  color: var(--text-muted);
  line-height: 1.6;
}
.state-wrap {
  padding: 40px 20px;
}
.q-card {
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
  padding: 16px 18px;
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
  h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: var(--text-title);
  }
}
.card-note {
  font-size: 11.5px;
  color: var(--text-muted);
}
.info-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 20px;
}
.info-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.info-label {
  font-size: 11.5px;
  color: var(--text-muted);
}
.info-val,
.info-link {
  font-size: 13px;
  color: var(--text-body);
  line-height: 1.5;
}
.info-link {
  color: var(--brand);
  text-decoration: none;
  &:hover {
    text-decoration: underline;
  }
}
.q-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}
.metric-chips {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 12px;
}
.chip {
  background: var(--page-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  .chip-k {
    font-size: 11px;
    color: var(--text-muted);
  }
  b {
    font-size: 16px;
    color: var(--text-title);
    font-variant-numeric: tabular-nums;
  }
}
.special-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  div {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 7px 0;
    border-bottom: 1px solid var(--border);
    font-size: 12.5px;
    color: var(--text-body);
  }
}
.missing-box,
.problem-wrap {
  margin-top: 14px;
}
.box-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-body);
  margin-bottom: 8px;
}
.missing-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  background: #fffbeb;
  border: 1px solid #fde68a;
  border-radius: var(--radius-sm);
  font-size: 12.5px;
  color: #92400e;
}
.leaf-list {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 290px;
  overflow-y: auto;
  li {
    border-bottom: 1px solid var(--border);
    &:last-child { border-bottom: 0; }
  }
}
.leaf-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 6px;
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background 0.14s;
  &:hover {
    background: var(--hover-bg);
    .leaf-name { color: var(--brand); }
  }
}
.leaf-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-title);
}
.leaf-type {
  margin-left: 8px;
  font-size: 11px;
  color: var(--text-muted);
}
.leaf-path {
  font-size: 11.5px;
  color: var(--text-muted);
  margin-top: 2px;
}
.leaf-code {
  font-size: 11.5px;
  color: var(--brand);
  background: var(--brand-soft);
  padding: 2px 7px;
  border-radius: 4px;
  flex: none;
}
.compare-table-wrap {
  overflow-x: auto;
}
.q-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
  th,
  td {
    padding: 9px 10px;
    border-bottom: 1px solid var(--border);
    text-align: left;
    vertical-align: top;
    color: var(--text-body);
  }
  th {
    background: var(--page-bg);
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
    white-space: nowrap;
  }
}
.empty-note {
  margin: 12px 0 0;
  font-size: 12px;
  color: var(--text-muted);
  code {
    background: var(--surface-subtle);
    padding: 1px 5px;
    border-radius: 4px;
  }
}
@media (max-width: 960px) {
  .info-grid,
  .q-grid-2 {
    grid-template-columns: 1fr;
  }
  .metric-chips {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
