/**
 * 版本加载服务（第三阶段 · 任务 2：版本加载与切换）
 * ------------------------------------------------------------
 * 只读 fetch 链路（与 docs/snapshot-design.md §8 预留接口一致）：
 *   registry/versions.json            注册表（validateVersionRegistry 校验）
 *     → <entry.manifestPath>          manifest（SHA-256 必须等于 entry.manifestChecksum）
 *     → versions/<id>/region-tree.json 投影树（SHA-256 + 字节数必须等于 manifest.files[tree]）
 *     → validateTreeAgainstManifest   结构/数量/四级统计校验
 *
 * 安全语义：
 *  - 任一环节校验失败即抛 VersionLoadError，绝不把未通过校验的数据交给页面；
 *  - records 文件（21.6MB）运行时不下载：其 SHA-256 由 manifest 钉住，
 *    逐条模型校验由构建期与 `npm run verify-snapshot` 独立复现；
 *    第四阶段差异引擎再按需加载 records；
 *  - 仅 published / archived 版本可加载（draft 拒绝），manifest.validationStatus 必须 passed；
 *  - 校验通过的结果进入内存缓存（键含 manifestChecksum），切回旧版本零网络请求；
 *  - SHA-256 使用 Web Crypto（crypto.subtle）；不支持的环境（非安全上下文）明确报错，
 *    不做"跳过校验"的降级。
 *
 * 可测试性：http 客户端可注入（HttpBufferClient），Node 测试用磁盘客户端复现全链路；
 * 本模块不依赖 Vue / Node 专属 API，浏览器与 Node 均可运行。
 */
import type { RegionDataset, RegionMeta, RegionNode, RegionStats } from '../types/region.ts';
import type {
  SnapshotManifest,
  VersionRegistry,
  VersionRegistryEntry,
} from '../types/region-snapshot.ts';
import {
  validateSnapshotManifest,
  validateTreeAgainstManifest,
  validateVersionRegistry,
} from '../utils/snapshot-validation.ts';
import {
  REGION_CODE_RULE,
  REGION_CODE_STANDARD,
  REGION_STRUCTURE_NOTES,
} from '../utils/region-meta.ts';

/** 加载失败错误码（供 store / UI 区分展示与测试断言） */
export const VERSION_LOAD_ERROR_CODES = [
  'REGISTRY_FETCH_FAILED',
  'REGISTRY_INVALID',
  'NO_PUBLISHED_VERSION',
  'VERSION_NOT_LOADABLE',
  'MANIFEST_FETCH_FAILED',
  'MANIFEST_CHECKSUM_MISMATCH',
  'MANIFEST_INVALID',
  'SNAPSHOT_VALIDATION_FAILED',
  'FILE_FETCH_FAILED',
  'FILE_SIZE_MISMATCH',
  'FILE_CHECKSUM_MISMATCH',
  'TREE_INVALID',
  'LEGACY_FETCH_FAILED',
  'CRYPTO_UNAVAILABLE',
  // 第四阶段差异引擎按需加载 records / identity-map 新增（仅追加，不改既有语义）
  'RECORDS_INVALID',
  'IDENTITY_FETCH_FAILED',
  'IDENTITY_INVALID',
  'DIFF_SAME_VERSION',
  // 地图边界独立版本加载新增（仅追加，不改既有语义）
  'MAP_REGISTRY_FETCH_FAILED',
  'MAP_MANIFEST_FETCH_FAILED',
  'MAP_FILE_FETCH_FAILED',
  'MAP_FILE_NOT_FOUND',
  'MAP_INVALID_JSON',
  'MAP_GEOJSON_INVALID',
  'MAP_VERSION_NOT_FOUND',
] as const;
export type VersionLoadErrorCode = (typeof VERSION_LOAD_ERROR_CODES)[number];

export class VersionLoadError extends Error {
  readonly code: VersionLoadErrorCode;
  constructor(code: VersionLoadErrorCode, message: string) {
    super(message);
    this.name = 'VersionLoadError';
    this.code = code;
  }
}

/** HTTP 非 2xx / 网络失败（客户端层错误，与校验错误区分） */
export class HttpFetchError extends Error {
  readonly status: number;
  constructor(url: string, status: number) {
    super(`请求失败 ${url}（HTTP ${status || '网络错误'}）`);
    this.name = 'HttpFetchError';
    this.status = status;
  }
}

/** 可注入的字节级 GET 客户端：返回原始字节供 SHA-256 与 JSON 解析共用 */
export interface HttpBufferClient {
  getBuffer(url: string): Promise<ArrayBuffer>;
}

/** 浏览器默认客户端（fetch，非 2xx 抛 HttpFetchError） */
export function createFetchClient(): HttpBufferClient {
  return {
    async getBuffer(url: string): Promise<ArrayBuffer> {
      let res: Response;
      try {
        res = await fetch(url, { cache: 'no-cache' });
      } catch (err) {
        throw new HttpFetchError(url, 0);
      }
      if (!res.ok) throw new HttpFetchError(url, res.status);
      return res.arrayBuffer();
    },
  };
}

/** 拼接 base 与相对路径（base 形如 '/' 或 '/sub/'，path 形如 'data/registry/versions.json'） */
export function joinUrl(base: string, rel: string): string {
  const b = base.endsWith('/') ? base : `${base}/`;
  const r = rel.startsWith('/') ? rel.slice(1) : rel;
  return `${b}${r}`;
}

/** SHA-256（64 位十六进制小写）；环境不支持时拒绝加载而非跳过校验 */
export async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new VersionLoadError(
      'CRYPTO_UNAVAILABLE',
      '当前环境不支持 SHA-256 校验（crypto.subtle 缺失，需 HTTPS 或 localhost），已拒绝加载未校验数据'
    );
  }
  const digest = await subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function parseJson(buf: ArrayBuffer, label: string): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8').decode(buf));
  } catch {
    throw new VersionLoadError('MANIFEST_INVALID', `${label} 不是合法 JSON`);
  }
}

// ============ 注册表 ============

export const REGISTRY_PATH = 'data/registry/versions.json';
export const LEGACY_DATASET_PATH = 'data/region-data.json';

export async function fetchVersionRegistry(
  client: HttpBufferClient,
  baseUrl: string
): Promise<VersionRegistry> {
  let buf: ArrayBuffer;
  try {
    buf = await client.getBuffer(joinUrl(baseUrl, REGISTRY_PATH));
  } catch (err) {
    throw new VersionLoadError(
      'REGISTRY_FETCH_FAILED',
      `版本注册表读取失败：${err instanceof Error ? err.message : String(err)}`
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8').decode(buf));
  } catch {
    throw new VersionLoadError('REGISTRY_INVALID', '版本注册表不是合法 JSON');
  }
  const v = validateVersionRegistry(raw);
  if (!v.valid) {
    throw new VersionLoadError('REGISTRY_INVALID', `版本注册表校验失败：${v.errors.join('；')}`);
  }
  return raw as VersionRegistry;
}

/** 可加载版本：published / archived（draft 不可加载），按 dataAsOf 降序 */
export function resolveLoadableVersions(reg: VersionRegistry): VersionRegistryEntry[] {
  return reg.versions
    .filter((e) => e.status === 'published' || e.status === 'archived')
    .slice()
    .sort((a, b) => (a.dataAsOf < b.dataAsOf ? 1 : a.dataAsOf > b.dataAsOf ? -1 : 0));
}

/** 默认版本：注册表 defaultVersionId（校验器已保证指向 published） */
export function resolveDefaultEntry(reg: VersionRegistry): VersionRegistryEntry | null {
  if (!reg.defaultVersionId) return null;
  return reg.versions.find((e) => e.versionId === reg.defaultVersionId) ?? null;
}

// ============ 快照加载 ============

export interface LoadedVersion {
  entry: VersionRegistryEntry;
  manifest: SnapshotManifest;
  /** 投影树（与 legacy region-data.json 的 provinces 完全同构） */
  provinces: RegionNode[];
  /** 运行时实际复核通过的 tree 文件 SHA-256 */
  treeSha256: string;
  /** 本次校验完成时间（ISO 8601） */
  verifiedAt: string;
  /** 是否命中内存缓存（未发生网络请求） */
  fromCache: boolean;
}

/** 内存缓存：键含 manifestChecksum，注册表更新后不会误用旧校验结果 */
const cache = new Map<string, LoadedVersion>();

export function clearVersionCache(): void {
  cache.clear();
}

export async function loadVersionSnapshot(
  entry: VersionRegistryEntry,
  client: HttpBufferClient,
  baseUrl: string
): Promise<LoadedVersion> {
  if (entry.status !== 'published' && entry.status !== 'archived') {
    throw new VersionLoadError(
      'VERSION_NOT_LOADABLE',
      `版本 ${entry.versionId} 状态为 ${entry.status}，仅 published/archived 可加载`
    );
  }
  const cacheKey = `${entry.versionId}@${entry.manifestChecksum}`;
  const hit = cache.get(cacheKey);
  if (hit) return { ...hit, fromCache: true };

  // 1. manifest：字节级 SHA-256 必须等于注册表钉住的 manifestChecksum
  const manifestUrl = joinUrl(baseUrl, entry.manifestPath);
  let manifestBuf: ArrayBuffer;
  try {
    manifestBuf = await client.getBuffer(manifestUrl);
  } catch (err) {
    throw new VersionLoadError(
      'MANIFEST_FETCH_FAILED',
      `manifest 读取失败：${err instanceof Error ? err.message : String(err)}`
    );
  }
  const manifestSha = await sha256Hex(manifestBuf);
  if (manifestSha !== entry.manifestChecksum) {
    throw new VersionLoadError(
      'MANIFEST_CHECKSUM_MISMATCH',
      `manifest SHA-256 与注册表不一致（${entry.versionId}）：疑似篡改或注册表过期，拒绝加载`
    );
  }
  const manifestRaw = parseJson(manifestBuf, 'manifest');
  const mv = validateSnapshotManifest(manifestRaw);
  if (!mv.valid) {
    throw new VersionLoadError('MANIFEST_INVALID', `manifest 校验失败：${mv.errors.join('；')}`);
  }
  const manifest = manifestRaw as SnapshotManifest;
  if (manifest.versionId !== entry.versionId || manifest.id !== entry.id) {
    throw new VersionLoadError('MANIFEST_INVALID', 'manifest 与注册表条目的 versionId/id 不一致');
  }
  if (manifest.checksum !== entry.checksum) {
    throw new VersionLoadError('MANIFEST_INVALID', 'manifest.checksum 与注册表 checksum 不一致');
  }
  if (manifest.validationStatus !== 'passed') {
    throw new VersionLoadError(
      'SNAPSHOT_VALIDATION_FAILED',
      `版本 ${entry.versionId} 构建期校验结论为 ${manifest.validationStatus}，拒绝加载`
    );
  }

  // 2. 投影树：SHA-256 + 字节数必须等于 manifest 钉住值
  const treeFile = manifest.files.find((f) => f.role === 'tree');
  if (!treeFile) {
    throw new VersionLoadError('MANIFEST_INVALID', 'manifest.files 缺少 role=tree 条目');
  }
  const manifestDir = entry.manifestPath.slice(0, entry.manifestPath.lastIndexOf('/'));
  const treeUrl = joinUrl(baseUrl, `${manifestDir}/${treeFile.file}`);
  let treeBuf: ArrayBuffer;
  try {
    treeBuf = await client.getBuffer(treeUrl);
  } catch (err) {
    throw new VersionLoadError(
      'FILE_FETCH_FAILED',
      `投影树读取失败：${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (treeBuf.byteLength !== treeFile.bytes) {
    throw new VersionLoadError(
      'FILE_SIZE_MISMATCH',
      `投影树字节数 ${treeBuf.byteLength} 与 manifest ${treeFile.bytes} 不一致`
    );
  }
  const treeSha = await sha256Hex(treeBuf);
  if (treeSha !== treeFile.sha256) {
    throw new VersionLoadError(
      'FILE_CHECKSUM_MISMATCH',
      `投影树 SHA-256 与 manifest 不一致（${entry.versionId}）：疑似篡改，拒绝加载`
    );
  }
  let treeRaw: unknown;
  try {
    treeRaw = JSON.parse(new TextDecoder('utf-8').decode(treeBuf));
  } catch {
    throw new VersionLoadError('TREE_INVALID', '投影树不是合法 JSON');
  }
  const tv = validateTreeAgainstManifest(treeRaw, manifest);
  if (!tv.valid) {
    throw new VersionLoadError('TREE_INVALID', `投影树校验失败：${tv.errors.join('；')}`);
  }

  const loaded: LoadedVersion = {
    entry,
    manifest,
    provinces: treeRaw as RegionNode[],
    treeSha256: treeSha,
    verifiedAt: new Date().toISOString(),
    fromCache: false,
  };
  cache.set(cacheKey, loaded);
  return loaded;
}

// ============ 展示投影 ============

function walkStats(provinces: readonly RegionNode[]): RegionStats {
  const s: RegionStats = { province: 0, city: 0, county: 0, town: 0 };
  const walk = (n: RegionNode): void => {
    if (n.level === 1) s.province++;
    else if (n.level === 2) s.city++;
    else if (n.level === 3) s.county++;
    else if (n.level === 4) s.town++;
    n.children.forEach(walk);
  };
  provinces.forEach(walk);
  return s;
}

/**
 * 快照 → 现有 RegionDataset（provinces 与 legacy 完全同构，组件零改动）。
 * meta 三个时间语义保持区分：publishedAt 官方发布 / dataAsOf 数据截止 /
 * fetchedAt 映射为本地导入时间 importedAt（快照无"抓取"动作，notes 中说明）。
 */
export function buildDatasetFromSnapshot(loaded: LoadedVersion): RegionDataset {
  const m = loaded.manifest;
  const meta: RegionMeta = {
    source: m.source,
    sourceUrl: m.sourceUrl,
    standard: REGION_CODE_STANDARD,
    version: m.version,
    dataAsOf: m.dataAsOf,
    publishedAt: m.publishedAt,
    fetchedAt: m.importedAt,
    codeRule: REGION_CODE_RULE,
    notes: [
      ...REGION_STRUCTURE_NOTES,
      `年度快照 ${m.versionId}（适配器 ${m.adapterVersion}）：加载时已复核 manifest 与投影树 SHA-256（${loaded.treeSha256.slice(0, 12)}…），校验时间 ${loaded.verifiedAt}`,
      'fetchedAt 字段在快照数据源下表示本地导入时间（importedAt），非抓取时间',
    ],
  };
  return { meta, stats: walkStats(loaded.provinces), provinces: loaded.provinces };
}

/** legacy 兜底数据源（无版本清单的同源官方数据）；仅在快照链路不可用时显式标注使用 */
export async function loadLegacyDataset(
  client: HttpBufferClient,
  baseUrl: string
): Promise<RegionDataset> {
  let buf: ArrayBuffer;
  try {
    buf = await client.getBuffer(joinUrl(baseUrl, LEGACY_DATASET_PATH));
  } catch (err) {
    throw new VersionLoadError(
      'LEGACY_FETCH_FAILED',
      `legacy 数据源读取失败：${err instanceof Error ? err.message : String(err)}`
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8').decode(buf));
  } catch {
    throw new VersionLoadError('LEGACY_FETCH_FAILED', 'legacy 数据源不是合法 JSON');
  }
  const d = raw as RegionDataset;
  if (!d || !Array.isArray(d.provinces) || !d.meta) {
    throw new VersionLoadError('LEGACY_FETCH_FAILED', 'legacy 数据源结构非法');
  }
  return d;
}