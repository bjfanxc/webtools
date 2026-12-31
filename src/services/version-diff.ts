/**
 * 版本差异比较服务（第四阶段 · IO 编排层）
 * ------------------------------------------------------------
 * 职责：按需下载两版本 records 与身份注册表快照，完成与加载链路同级的
 * 完整性校验后，交给纯函数引擎 diffRegionVersions 生成差异报告。
 *
 * 校验链路（任一环节失败即抛 VersionLoadError，绝不把未校验数据用于比对）：
 *   manifest：SHA-256 == 注册表 manifestChecksum；结构/跨文件一致性/构建期 passed
 *   records：字节数 + SHA-256 == manifest.files[records]（且 == 注册表 checksum）
 *            → validateSnapshotRecords 逐条模型/唯一性/父子/数量/四级统计
 *   identity-map：RegionIdentityRegistry.fromSnapshot 结构 + 键冲突校验
 *
 * 缓存：records 与 identity 各自内存缓存（键含 manifestChecksum），
 * 失败结果不缓存；clearDiffCache 供测试与强制刷新。
 * 本服务只读：不写注册表/数据文件；不触碰页面当前数据源（region store）。
 * 可测试性：HttpBufferClient 可注入，Node 磁盘客户端可复现全链路。
 */
import type { RegionRecord } from '../types/region-record.ts';
import type {
  SnapshotManifest,
  VersionRegistryEntry,
} from '../types/region-snapshot.ts';
import type { IdentityRegistrySnapshot } from '../adapters/region/identity-types.ts';
import { RegionIdentityRegistry } from '../adapters/region/identity.ts';
import type { DeclaredChange, RegionDiffReport } from '../types/region-diff.ts';
import { diffRegionVersions } from '../utils/region-diff.ts';
import {
  validateSnapshotManifest,
  validateSnapshotRecords,
} from '../utils/snapshot-validation.ts';
import {
  joinUrl,
  sha256Hex,
  VersionLoadError,
  type HttpBufferClient,
} from './version-loader.ts';
import { IDENTITY_MAP_PATH } from './version-inspect.ts';
import {
  DECLARED_CHANGES_PATH,
  filterDeclaredChangesForPair,
  validateDeclaredChangesRegistry,
  type DeclaredChangesRegistry,
} from '../utils/governance.ts';

export interface LoadedRecords {
  entry: VersionRegistryEntry;
  manifest: SnapshotManifest;
  records: RegionRecord[];
  /** 运行时复核通过的 records SHA-256 */
  recordsSha256: string;
  verifiedAt: string;
  fromCache: boolean;
  /** 本次实际下载字节数（缓存命中为 0） */
  bytesDownloaded: number;
}

const recordsCache = new Map<string, LoadedRecords>();
const identityCache = new Map<string, { snapshot: IdentityRegistrySnapshot; loadedAt: string }>();
const declaredCache = new Map<string, DeclaredChangesRegistry | null>();

export function clearDiffCache(): void {
  recordsCache.clear();
  identityCache.clear();
  declaredCache.clear();
}

function parseJson(buf: ArrayBuffer, label: string): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8').decode(buf));
  } catch {
    throw new VersionLoadError('RECORDS_INVALID', `${label} 不是合法 JSON`);
  }
}

/** 按需加载并校验单版本 records（21.6MB 级，仅差异比较/深度审计时下载） */
export async function loadVersionRecords(
  entry: VersionRegistryEntry,
  client: HttpBufferClient,
  baseUrl: string
): Promise<LoadedRecords> {
  if (entry.status !== 'published' && entry.status !== 'archived') {
    throw new VersionLoadError(
      'VERSION_NOT_LOADABLE',
      `版本 ${entry.versionId} 状态为 ${entry.status}，仅 published/archived 可参与比较`
    );
  }
  const cacheKey = `${entry.versionId}@${entry.manifestChecksum}`;
  const hit = recordsCache.get(cacheKey);
  if (hit) return { ...hit, fromCache: true, bytesDownloaded: 0 };

  let bytes = 0;
  // 1. manifest（与页面加载链路同级校验）
  let manifestBuf: ArrayBuffer;
  try {
    manifestBuf = await client.getBuffer(joinUrl(baseUrl, entry.manifestPath));
  } catch (err) {
    throw new VersionLoadError(
      'MANIFEST_FETCH_FAILED',
      `manifest 读取失败：${err instanceof Error ? err.message : String(err)}`
    );
  }
  bytes += manifestBuf.byteLength;
  const manifestSha = await sha256Hex(manifestBuf);
  if (manifestSha !== entry.manifestChecksum) {
    throw new VersionLoadError(
      'MANIFEST_CHECKSUM_MISMATCH',
      `manifest SHA-256 与注册表不一致（${entry.versionId}）：疑似篡改或注册表过期，拒绝比较`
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
      `版本 ${entry.versionId} 构建期校验结论为 ${manifest.validationStatus}，拒绝比较`
    );
  }

  // 2. records 文件：字节数 + SHA-256 双重钉住
  const recFile = manifest.files.find((f) => f.role === 'records');
  if (!recFile) {
    throw new VersionLoadError('MANIFEST_INVALID', 'manifest.files 缺少 role=records 条目');
  }
  const dir = entry.manifestPath.slice(0, entry.manifestPath.lastIndexOf('/'));
  let recBuf: ArrayBuffer;
  try {
    recBuf = await client.getBuffer(joinUrl(baseUrl, `${dir}/${recFile.file}`));
  } catch (err) {
    throw new VersionLoadError(
      'FILE_FETCH_FAILED',
      `records 读取失败：${err instanceof Error ? err.message : String(err)}`
    );
  }
  bytes += recBuf.byteLength;
  if (recBuf.byteLength !== recFile.bytes) {
    throw new VersionLoadError(
      'FILE_SIZE_MISMATCH',
      `records 字节数 ${recBuf.byteLength} 与 manifest ${recFile.bytes} 不一致`
    );
  }
  const recSha = await sha256Hex(recBuf);
  if (recSha !== recFile.sha256 || recSha !== entry.checksum) {
    throw new VersionLoadError(
      'FILE_CHECKSUM_MISMATCH',
      `records SHA-256 与 manifest/注册表不一致（${entry.versionId}）：疑似篡改，拒绝比较`
    );
  }

  // 3. 逐条模型校验 + 数量/统计与 manifest 一致
  const recordsRaw = parseJson(recBuf, 'records');
  const rv = validateSnapshotRecords(recordsRaw);
  const errs = [...rv.validation.errors];
  if (rv.total !== manifest.recordCount) {
    errs.push(`记录数 ${rv.total} ≠ manifest.recordCount ${manifest.recordCount}`);
  }
  for (const k of ['province', 'city', 'county', 'town'] as const) {
    if (rv.levelStats[k] !== manifest.levelStats[k]) {
      errs.push(`levelStats.${k} records=${rv.levelStats[k]} manifest=${manifest.levelStats[k]}`);
    }
  }
  if (errs.length > 0) {
    throw new VersionLoadError('RECORDS_INVALID', `records 校验失败：${errs.slice(0, 5).join('；')}`);
  }

  const loaded: LoadedRecords = {
    entry,
    manifest,
    records: recordsRaw as RegionRecord[],
    recordsSha256: recSha,
    verifiedAt: new Date().toISOString(),
    fromCache: false,
    bytesDownloaded: bytes,
  };
  recordsCache.set(cacheKey, loaded);
  return loaded;
}

/** 按需加载身份注册表快照（约 11MB）；结构/键冲突校验复用第二阶段 fromSnapshot */
export async function loadIdentitySnapshot(
  client: HttpBufferClient,
  baseUrl: string
): Promise<{ snapshot: IdentityRegistrySnapshot; loadedAt: string; fromCache: boolean }> {
  const url = joinUrl(baseUrl, IDENTITY_MAP_PATH);
  const hit = identityCache.get(url);
  if (hit) return { snapshot: hit.snapshot, loadedAt: hit.loadedAt, fromCache: true };
  let raw: unknown;
  try {
    const buf = await client.getBuffer(url);
    raw = JSON.parse(new TextDecoder('utf-8').decode(buf));
  } catch (err) {
    throw new VersionLoadError(
      'IDENTITY_FETCH_FAILED',
      `身份映射读取失败：${err instanceof Error ? err.message : String(err)}`
    );
  }
  let snapshot: IdentityRegistrySnapshot;
  try {
    // fromSnapshot 完成结构 + 键冲突校验；返回的注册表再导出规范化快照
    snapshot = RegionIdentityRegistry.fromSnapshot(raw as IdentityRegistrySnapshot).toSnapshot();
  } catch (err) {
    throw new VersionLoadError(
      'IDENTITY_INVALID',
      `身份映射校验失败：${err instanceof Error ? err.message : String(err)}`
    );
  }
  const loadedAt = new Date().toISOString();
  identityCache.set(url, { snapshot, loadedAt });
  return { snapshot, loadedAt, fromCache: false };
}

// ============ 比较编排 ============

export type CompareStage =
  | 'loading-old'
  | 'loading-new'
  | 'loading-identity'
  | 'diffing'
  | 'done';

export const COMPARE_STAGE_LABELS: Record<CompareStage, string> = {
  'loading-old': '正在下载并校验旧版本 records…',
  'loading-new': '正在下载并校验新版本 records…',
  'loading-identity': '正在加载身份注册表（约 11MB）…',
  diffing: '正在逐节点比对…',
  done: '比对完成',
};

export interface CompareOptions {
  /** 官方声明变更（合并/拆分等，须附依据；由 CLI/人工登记提供） */
  declaredChanges?: readonly DeclaredChange[];
  /** 进度回调（UI 展示阶段文案） */
  onProgress?: (stage: CompareStage) => void;
}

export interface CompareResult {
  report: RegionDiffReport;
  old: LoadedRecords;
  new: LoadedRecords;
  identityBindingCount: number;
  identityMappingCount: number;
  identityFromCache: boolean;
  /** 本次比较实际应用的官方声明变更候选数（来自 declared-changes.json 或显式传入） */
  declaredCount: number;
  /** 本次比较实际下载字节数（缓存命中部分为 0） */
  bytesDownloaded: number;
  startedAt: string;
  finishedAt: string;
}

/** 按需读取官方声明变更注册表（只读；缺失返回空数组，存在但非法时显式报错） */
export async function loadDeclaredChanges(
  client: HttpBufferClient,
  baseUrl: string,
  oldVersionId?: string,
  newVersionId?: string
): Promise<DeclaredChange[]> {
  const url = joinUrl(baseUrl, DECLARED_CHANGES_PATH);
  let registry: DeclaredChangesRegistry | null;
  if (declaredCache.has(url)) {
    registry = declaredCache.get(url) ?? null;
  } else {
    let buf: ArrayBuffer;
    try {
      buf = await client.getBuffer(url);
    } catch {
      declaredCache.set(url, null);
      return [];
    }
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder('utf-8').decode(buf));
    } catch {
      throw new VersionLoadError('IDENTITY_INVALID', 'declared-changes.json 不是合法 JSON');
    }
    const errs = validateDeclaredChangesRegistry(raw);
    if (errs.length) {
      throw new VersionLoadError('IDENTITY_INVALID', `declared-changes.json 校验失败：${errs.slice(0, 5).join('；')}`);
    }
    registry = raw as DeclaredChangesRegistry;
    declaredCache.set(url, registry);
  }
  if (!registry) return [];
  if (oldVersionId && newVersionId) {
    return filterDeclaredChangesForPair(registry, oldVersionId, newVersionId);
  }
  return registry.entries;
}

/**
 * 双版本差异比较：下载校验两版本 records + 身份快照 → 纯函数引擎。
 * 同版本比较直接拒绝（无意义且浪费带宽）；失败抛出，不污染页面数据源。
 */
export async function compareVersions(
  oldEntry: VersionRegistryEntry,
  newEntry: VersionRegistryEntry,
  client: HttpBufferClient,
  baseUrl: string,
  opts: CompareOptions = {}
): Promise<CompareResult> {
  if (oldEntry.versionId === newEntry.versionId) {
    throw new VersionLoadError(
      'DIFF_SAME_VERSION',
      `同一版本（${oldEntry.versionId}）无需与自身比较，请选择两个不同年度`
    );
  }
  const startedAt = new Date().toISOString();
  opts.onProgress?.('loading-old');
  const oldPromise = loadVersionRecords(oldEntry, client, baseUrl);
  opts.onProgress?.('loading-new');
  const newPromise = loadVersionRecords(newEntry, client, baseUrl);
  const [oldLoaded, newLoaded] = await Promise.all([oldPromise, newPromise]);

  opts.onProgress?.('loading-identity');
  const identity = await loadIdentitySnapshot(client, baseUrl);
  const declared =
    opts.declaredChanges !== undefined
      ? opts.declaredChanges
      : await loadDeclaredChanges(client, baseUrl, oldEntry.versionId, newEntry.versionId);

  opts.onProgress?.('diffing');
  const report = diffRegionVersions({
    oldVersion: oldLoaded.manifest.version,
    newVersion: newLoaded.manifest.version,
    oldRecords: oldLoaded.records,
    newRecords: newLoaded.records,
    identity: identity.snapshot,
    declaredChanges: declared,
  });
  opts.onProgress?.('done');

  return {
    report,
    old: oldLoaded,
    new: newLoaded,
    identityBindingCount: identity.snapshot.bindings.length,
    identityMappingCount: identity.snapshot.mappings.length,
    identityFromCache: identity.fromCache,
    declaredCount: declared.length,
    bytesDownloaded: oldLoaded.bytesDownloaded + newLoaded.bytesDownloaded,
    startedAt,
    finishedAt: new Date().toISOString(),
  };
}