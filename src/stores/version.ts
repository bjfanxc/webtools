import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import type { VersionRegistry, VersionRegistryEntry } from '../types/region-snapshot.ts';
import {
  buildDatasetFromSnapshot,
  createFetchClient,
  fetchVersionRegistry,
  loadLegacyDataset,
  loadVersionSnapshot,
  resolveDefaultEntry,
  resolveLoadableVersions,
  VersionLoadError,
  type HttpBufferClient,
  type LoadedVersion,
} from '../services/version-loader.ts';
import { useRegionStore } from './region.ts';

/** 页面数据源：snapshot = 经校验的年度快照；legacy = 显式标注的无清单兜底 */
export type RegionDataSource = 'snapshot' | 'legacy' | '';

function errMessage(err: unknown): string {
  if (err instanceof VersionLoadError) return `[${err.code}] ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

/**
 * 版本加载与切换（第三阶段 · 任务 2）：
 * - init：注册表 → 默认（或 URL 指定）已发布版本 → 校验加载 → 注入 region store；
 *   快照链路整体不可用时回退 legacy region-data.json 并**显式标注**（同源官方数据）；
 * - switchVersion：加载目标版本，失败保留当前数据并给出 switchError（不污染现视图）；
 * - 年度更新零前端改动：新年快照 + 注册表条目发布后自动出现在可切换列表。
 * 本 store 不 import router：URL ?version= 同步由视图/切换器组件负责。
 */
export const useVersionStore = defineStore('version', () => {
  const region = useRegionStore();

  const registry = shallowRef<VersionRegistry | null>(null);
  const currentEntry = shallowRef<VersionRegistryEntry | null>(null);
  const currentVersionId = ref('');
  const dataSource = ref<RegionDataSource>('');
  const initializing = ref(false);
  const switching = ref(false);
  /** 致命错误：没有任何数据可展示（快照与 legacy 均失败） */
  const initError = ref('');
  /** 非致命错误：切换失败，保留旧版本数据 */
  const switchError = ref('');
  /** 显式标注：回退 legacy / 请求版本不存在改用默认 等 */
  const fallbackWarning = ref('');
  /** 最近一次快照校验通过时间 */
  const verifiedAt = ref('');
  const lastLoaded = shallowRef<LoadedVersion | null>(null);

  /** 可切换版本（published/archived，dataAsOf 降序） */
  const availableVersions = computed<VersionRegistryEntry[]>(() =>
    registry.value ? resolveLoadableVersions(registry.value) : []
  );
  const isFallback = computed(() => dataSource.value === 'legacy');
  const busy = computed(() => initializing.value || switching.value);

  // baseUrl 兼容 Node 测试环境（无 import.meta.env）
  const baseUrl = import.meta.env?.BASE_URL ?? '/';
  const defaultClient = createFetchClient();

  /**
   * 初始化加载。preferVersionId 来自 URL ?version=；
   * force=true 用于失败重试（忽略"已有数据"短路）。
   */
  async function init(
    preferVersionId?: string | null,
    client: HttpBufferClient = defaultClient,
    force = false
  ): Promise<void> {
    if (initializing.value) return;
    if (region.dataset && !force) return;
    initializing.value = true;
    initError.value = '';
    switchError.value = '';
    fallbackWarning.value = '';
    try {
      const reg = await fetchVersionRegistry(client, baseUrl);
      registry.value = reg;
      const loadable = resolveLoadableVersions(reg);
      let entry: VersionRegistryEntry | null = null;
      if (preferVersionId) {
        entry = loadable.find((v) => v.versionId === preferVersionId) ?? null;
        if (!entry) {
          fallbackWarning.value = `请求的版本 ${preferVersionId} 不在可加载注册表中，已改用默认版本。`;
        }
      }
      if (!entry) entry = resolveDefaultEntry(reg);
      if (!entry) {
        throw new VersionLoadError('NO_PUBLISHED_VERSION', '注册表中没有可加载的已发布版本');
      }
      const loaded = await loadVersionSnapshot(entry, client, baseUrl);
      region.applyDataset(buildDatasetFromSnapshot(loaded));
      currentEntry.value = entry;
      currentVersionId.value = entry.versionId;
      dataSource.value = 'snapshot';
      verifiedAt.value = loaded.verifiedAt;
      lastLoaded.value = loaded;
    } catch (err) {
      // 快照链路不可用 → 显式标注回退 legacy（同为民政部官方数据，但无版本清单/运行时校验）
      const reason = errMessage(err);
      try {
        const legacy = await loadLegacyDataset(client, baseUrl);
        region.applyDataset(legacy);
        registry.value = registry.value ?? null;
        currentEntry.value = null;
        currentVersionId.value = '';
        dataSource.value = 'legacy';
        verifiedAt.value = '';
        lastLoaded.value = null;
        fallbackWarning.value =
          `年度快照加载失败（${reason}）。已回退至无版本清单的 legacy 数据源 region-data.json` +
          '（同为民政部官方数据，未经运行时 SHA-256 校验），恢复后请重试。';
      } catch (legacyErr) {
        initError.value = `数据加载失败：${reason}；legacy 兜底亦失败：${errMessage(legacyErr)}`;
      }
    } finally {
      initializing.value = false;
    }
  }

  /** 切换版本：失败保留当前数据与全部交互状态 */
  async function switchVersion(
    versionId: string,
    client: HttpBufferClient = defaultClient
  ): Promise<boolean> {
    if (switching.value || initializing.value) return false;
    if (versionId === currentVersionId.value && dataSource.value === 'snapshot') {
      switchError.value = '';
      return true;
    }
    const entry = availableVersions.value.find((v) => v.versionId === versionId);
    if (!entry) {
      switchError.value = `版本 ${versionId} 不在可加载注册表中`;
      return false;
    }
    switching.value = true;
    switchError.value = '';
    try {
      const loaded = await loadVersionSnapshot(entry, client, baseUrl);
      region.applyDataset(buildDatasetFromSnapshot(loaded));
      currentEntry.value = entry;
      currentVersionId.value = entry.versionId;
      dataSource.value = 'snapshot';
      verifiedAt.value = loaded.verifiedAt;
      lastLoaded.value = loaded;
      fallbackWarning.value = '';
      return true;
    } catch (err) {
      switchError.value = `切换至 ${versionId} 失败：${errMessage(err)}。已保留当前版本数据。`;
      return false;
    } finally {
      switching.value = false;
    }
  }

  /** 失败重试：回到初始化链路（保留当前选择的版本意图） */
  async function retry(client: HttpBufferClient = defaultClient): Promise<void> {
    region.resetDataset();
    await init(currentVersionId.value || null, client, true);
  }

  function clearSwitchError(): void {
    switchError.value = '';
  }

  return {
    registry,
    currentEntry,
    currentVersionId,
    dataSource,
    initializing,
    switching,
    busy,
    initError,
    switchError,
    fallbackWarning,
    verifiedAt,
    lastLoaded,
    availableVersions,
    isFallback,
    init,
    switchVersion,
    retry,
    clearSwitchError,
  };
});