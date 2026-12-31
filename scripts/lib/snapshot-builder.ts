/**
 * SnapshotBuilder —— 年度行政区划数据快照构建器（第三阶段 · 任务 1）
 * ------------------------------------------------------------
 * 管线（全部复用第二阶段适配器，不重复实现）：
 *   官方原始数据 → runAdapterPipeline（RawDataAdapter → RegionRecord[]
 *   → RegionTreeAdapter → RegionNode[]）→ 完整性/模型/数量/父子校验
 *   → 临时目录构建 → SHA-256 → manifest → 原子发布 → 注册版本
 *
 * 数据安全 / 防覆盖机制：
 *  1. 版本目录已存在 → 默认拒绝覆盖（无论状态）；
 *  2. 注册表中同 versionId 或同官方版本号已存在 → 拒绝；
 *  3. 已发布版本的数据文件没有任何写入路径（构建器只新建目录）；
 *  4. 全部校验通过后才写注册表；任何一步失败 → 清理临时目录、不注册；
 *  5. 构建在 versions/.staging-* 临时目录进行，成功后 rename 原子发布；
 *     中断遗留的 .staging-* 不会被当作版本（listVersionDirs 忽略点前缀），
 *     可用 cleanupStaging() 清理；
 *  6. 注册表与身份映射文件均用 临时文件+rename 原子写；
 *  7. 身份映射合并：历史绑定与显式映射只增不改不删，冲突直接报错；
 *     未经审核的映射绝不自动升级为 verified；
 *  8. 原始归档写入 data-archive/（public 之外，不对外公开）；
 *     已存在的归档只允许校验和完全一致时复用，否则拒绝；
 *  9. 现有 public/data/region-data.json 与抓取脚本只读，绝不修改。
 *
 * 独立复现校验：verifySnapshot() 不依赖构建过程，重新读取文件、
 * 重算 SHA-256、重算统计、逐条模型校验、逐节点树比对。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  RegionIdentityRegistry,
  type AdapterIssue,
  type RawOfficialTreeFile,
  type RawSourceInfo,
  type TownshipCache,
} from '../../src/adapters/region/index.ts';
import type { IdentityRegistrySnapshot } from '../../src/adapters/region/identity-types.ts';
import type { RegionRecord } from '../../src/types/region-record.ts';
import type { RegionNode } from '../../src/types/region.ts';
import type {
  ArchiveFileEntry,
  SnapshotFileEntry,
  SnapshotManifest,
  VersionRegistry,
  VersionRegistryEntry,
} from '../../src/types/region-snapshot.ts';
import {
  ADAPTER_VERSION,
  SNAPSHOT_SCHEMA_VERSION,
  VERSION_STATUS_TRANSITIONS,
} from '../../src/types/region-snapshot.ts';
import type { VersionStatus } from '../../src/types/region-version.ts';
import {
  computeLevelStats,
  validateSnapshotData,
  validateSnapshotManifest,
  validateVersionRegistry,
} from '../../src/utils/snapshot-validation.ts';
import { validateRegionVersion } from '../../src/utils/model-validation.ts';
import {
  PROJECT_ROOT,
  runAdapterPipeline,
  type AdapterPipelineResult,
} from './region-data-adapter.ts';

export { PROJECT_ROOT };

// ============ 常量与错误 ============

export const VERSIONS_REL_DIR = path.join('public', 'data', 'versions');
export const REGISTRY_REL_DIR = path.join('public', 'data', 'registry');
export const ARCHIVE_REL_DIR = 'data-archive';
export const STAGING_PREFIX = '.staging-';
export const RECORDS_FILE = 'region-records.json';
export const TREE_FILE = 'region-tree.json';
export const MANIFEST_FILE = 'manifest.json';
export const REGISTRY_FILE = 'versions.json';
export const IDENTITY_MAP_FILE = 'identity-map.json';

export class SnapshotError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'SnapshotError';
  }
}

// ============ 基础 IO 工具 ============

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}
export function sha256File(filePath: string): string {
  return sha256Buffer(fs.readFileSync(filePath));
}
function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}
function readJsonIfExists<T>(filePath: string): T | null {
  return fs.existsSync(filePath) ? readJson<T>(filePath) : null;
}
/** 原子写 JSON：同目录临时文件 + rename */
function writeJsonAtomic(filePath: string, value: unknown, pretty = false): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value));
  fs.renameSync(tmp, filePath);
}
function removeDirIfExists(dir: string): void {
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
}

export const versionsDir = (root: string): string => path.join(root, VERSIONS_REL_DIR);
export const versionDir = (root: string, versionId: string): string =>
  path.join(versionsDir(root), versionId);
export const registryPath = (root: string): string => path.join(root, REGISTRY_REL_DIR, REGISTRY_FILE);
export const identityMapPath = (root: string): string =>
  path.join(root, REGISTRY_REL_DIR, IDENTITY_MAP_FILE);
export const archiveDir = (root: string, versionId: string): string =>
  path.join(root, ARCHIVE_REL_DIR, versionId);

/** 列出正式版本目录（忽略 .staging-* 等点前缀目录） */
export function listVersionDirs(root: string): string[] {
  const dir = versionsDir(root);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();
}

// ============ 注册表 / 身份映射读写 ============

export function loadRegistry(root: string): VersionRegistry | null {
  const reg = readJsonIfExists<VersionRegistry>(registryPath(root));
  if (!reg) return null;
  const v = validateVersionRegistry(reg);
  if (!v.valid) {
    throw new SnapshotError('REGISTRY_INVALID', `版本注册表结构非法: ${v.errors.join('；')}`);
  }
  return reg;
}

export function loadIdentityRegistry(root: string): RegionIdentityRegistry | null {
  const snap = readJsonIfExists<IdentityRegistrySnapshot>(identityMapPath(root));
  if (!snap) return null;
  try {
    return RegionIdentityRegistry.fromSnapshot(snap);
  } catch (err) {
    throw new SnapshotError('IDENTITY_MAP_INVALID', `身份映射文件损坏: ${(err as Error).message}`);
  }
}

/** 默认版本：published 中 dataAsOf 最新者；无 published 则 null */
function pickDefaultVersion(reg: VersionRegistry): string | null {
  const published = reg.versions.filter((v) => v.status === 'published');
  if (!published.length) return null;
  published.sort(
    (a, b) => b.dataAsOf.localeCompare(a.dataAsOf) || b.importedAt.localeCompare(a.importedAt)
  );
  return published[0].versionId;
}

/**
 * 合并身份注册表快照：历史只增不改不删。
 *  - 绑定：同 id 必须同 identityKey，否则冲突报错；keys 取并集；
 *    firstSeenVersion 保留历史值，lastSeenVersion 取较新者。
 *  - 显式映射：历史映射原样保留（含 reason/置信度/审核状态），
 *    仅追加新映射；同 newKey+effectiveVersion 指向不同 id → 冲突。
 *  - 绝不把 pending/rejected 自动改为 verified。
 */
export function mergeIdentitySnapshots(
  existing: IdentityRegistrySnapshot | null,
  incoming: IdentityRegistrySnapshot
): IdentityRegistrySnapshot {
  if (!existing) return incoming;
  if (existing.codeStandard !== incoming.codeStandard) {
    throw new SnapshotError('IDENTITY_CONFLICT', '身份映射代码标准不一致，拒绝合并');
  }
  const bindings = new Map(existing.bindings.map((b) => [b.id, { ...b, keys: [...b.keys] }]));
  const keyOwner = new Map<string, string>();
  for (const b of bindings.values()) for (const k of b.keys) keyOwner.set(k, b.id);

  for (const b of incoming.bindings) {
    const cur = bindings.get(b.id);
    if (cur) {
      if (cur.identityKey !== b.identityKey) {
        throw new SnapshotError('IDENTITY_CONFLICT', `绑定 ${b.id} 的 identityKey 与历史不一致，拒绝覆盖`);
      }
      for (const k of b.keys) {
        const owner = keyOwner.get(k);
        if (owner && owner !== b.id) {
          throw new SnapshotError('IDENTITY_CONFLICT', `身份键 ${k} 已属于 ${owner}，拒绝改绑到 ${b.id}`);
        }
        keyOwner.set(k, b.id);
        if (!cur.keys.includes(k)) cur.keys.push(k);
      }
      if (!cur.firstSeenVersion || (b.firstSeenVersion && b.firstSeenVersion < cur.firstSeenVersion)) {
        cur.firstSeenVersion = b.firstSeenVersion || cur.firstSeenVersion;
      }
      if (b.lastSeenVersion > cur.lastSeenVersion) {
        cur.lastSeenVersion = b.lastSeenVersion;
        cur.code = b.code;
        cur.name = b.name;
        cur.parentCode = b.parentCode;
        cur.level = b.level;
      }
    } else {
      for (const k of b.keys) {
        const owner = keyOwner.get(k);
        if (owner && owner !== b.id) {
          throw new SnapshotError('IDENTITY_CONFLICT', `身份键 ${k} 已属于 ${owner}，拒绝改绑到 ${b.id}`);
        }
        keyOwner.set(k, b.id);
      }
      bindings.set(b.id, { ...b, keys: [...b.keys] });
    }
  }

  const mappingKey = (m: { newKey: string; effectiveVersion: string }): string =>
    `${m.newKey}@${m.effectiveVersion}`;
  const mappings = existing.mappings.map((m) => ({ ...m }));
  const seen = new Map(mappings.map((m) => [mappingKey(m), m]));
  for (const m of incoming.mappings) {
    const cur = seen.get(mappingKey(m));
    if (cur) {
      if (cur.id !== m.id) {
        throw new SnapshotError('IDENTITY_CONFLICT', `映射 ${mappingKey(m)} 指向不同记录，拒绝覆盖历史映射`);
      }
      continue; // 历史映射原样保留，不改审核状态
    }
    mappings.push({ ...m });
    seen.set(mappingKey(m), m);
  }

  return {
    schemaVersion: incoming.schemaVersion,
    codeStandard: incoming.codeStandard,
    bindings: [...bindings.values()].sort((a, b) => a.id.localeCompare(b.id)),
    mappings: mappings.sort(
      (a, b) => a.newKey.localeCompare(b.newKey) || a.effectiveVersion.localeCompare(b.effectiveVersion)
    ),
  };
}

// ============ 构建 ============

export interface BuildSnapshotOptions {
  rootDir?: string;
  /** 版本目录标识（4 位年度）；缺省取 dataAsOf 的年份 */
  versionId?: string;
  description?: string;
  /** 覆盖原始输入（测试用）；缺省读 rootDir 下真实官方文件 */
  rawTree?: RawOfficialTreeFile;
  townshipCache?: TownshipCache;
  source?: RawSourceInfo;
  /** 注入时间（测试用） */
  now?: Date;
}

export interface BuildSnapshotResult {
  versionId: string;
  manifest: SnapshotManifest;
  entry: VersionRegistryEntry;
  recordCount: number;
  levelStats: SnapshotManifest['levelStats'];
  issues: AdapterIssue[];
  elapsedMs: number;
}

/** 构建期数据校验门槛（任何一项不过 → 拒绝生成） */
function assertPipelineValid(pipeline: AdapterPipelineResult): void {
  const errors = pipeline.issues.filter((i) => i.severity === 'error');
  if (errors.length) {
    throw new SnapshotError(
      'VALIDATION_FAILED',
      `适配管线存在 ${errors.length} 个 error：${errors.slice(0, 5).map((e) => `${e.code} ${e.message}`).join('；')}`
    );
  }
  const { records, summary } = pipeline.recordResult;
  if (summary.validationFailures > 0) {
    throw new SnapshotError('VALIDATION_FAILED', `${summary.validationFailures} 条记录未通过模型校验`);
  }
  if (pipeline.tree.summary.skipped !== 0 || pipeline.tree.summary.outputNodes !== records.length) {
    throw new SnapshotError(
      'VALIDATION_FAILED',
      `投影节点数 ${pipeline.tree.summary.outputNodes}（skipped=${pipeline.tree.summary.skipped}）与记录数 ${records.length} 不一致`
    );
  }
  const dataCheck = validateSnapshotData(records, pipeline.tree.provinces);
  if (!dataCheck.records.validation.valid) {
    throw new SnapshotError('VALIDATION_FAILED', `记录集合校验失败：${dataCheck.records.validation.errors.slice(0, 5).join('；')}`);
  }
  if (!dataCheck.tree.valid) {
    throw new SnapshotError('VALIDATION_FAILED', `投影树校验失败：${dataCheck.tree.errors.slice(0, 5).join('；')}`);
  }
  const stats = dataCheck.records.levelStats;
  const rawStats = pipeline.raw.summary.stats;
  for (const k of ['province', 'city', 'county', 'town'] as const) {
    if (stats[k] !== rawStats[k]) {
      throw new SnapshotError('VALIDATION_FAILED', `levelStats.${k} 记录=${stats[k]} 原始=${rawStats[k]} 不一致`);
    }
  }
}

/**
 * 构建并发布一个年度快照。
 * 失败时：清理临时目录、不写注册表、不触碰任何既有版本。
 */
export function buildSnapshot(options: BuildSnapshotOptions = {}): BuildSnapshotResult {
  const started = Date.now();
  const root = options.rootDir ?? PROJECT_ROOT;
  const now = options.now ?? new Date();

  // 1. 读取既有注册表（只读），先做显式 versionId 防覆盖检查
  const registry = loadRegistry(root);
  const guardVersion = (vid: string, officialVersion: string): void => {
    if (!/^\d{4}$/.test(vid)) {
      throw new SnapshotError('INVALID_VERSION_ID', `versionId 必须为 4 位年度，收到 "${vid}"`);
    }
    if (fs.existsSync(versionDir(root, vid))) {
      throw new SnapshotError('VERSION_EXISTS', `版本目录 ${vid} 已存在，历史版本不可覆盖（默认拒绝）`);
    }
    if (registry?.versions.some((v) => v.versionId === vid)) {
      throw new SnapshotError('VERSION_EXISTS', `注册表已存在 versionId=${vid}，拒绝重复导入`);
    }
    if (registry?.versions.some((v) => v.version === officialVersion)) {
      throw new SnapshotError('VERSION_EXISTS', `官方版本 ${officialVersion} 已导入（${registry.versions.find((v) => v.version === officialVersion)!.versionId}），拒绝重复`);
    }
  };
  if (options.versionId) guardVersion(options.versionId, '');

  // 2. 复用第二阶段适配管线（身份注册表复用历史 identity-map）
  const identityRegistry = loadIdentityRegistry(root) ?? new RegionIdentityRegistry();
  const pipeline = runAdapterPipeline({
    rootDir: root,
    rawTree: options.rawTree,
    townshipCache: options.townshipCache,
    source: options.source,
    registry: identityRegistry,
  });
  const meta = pipeline.meta;
  const versionId = options.versionId ?? meta.dataAsOf.slice(0, 4);
  guardVersion(versionId, meta.version);

  // 3. 数据校验门槛
  assertPipelineValid(pipeline);
  const records = pipeline.recordResult.records;
  const provinces = pipeline.tree.provinces;
  const levelStats = computeLevelStats(records);

  // 3b. 与现有页面数据源交叉核对（同官方版本时投影必须逐节点一致；只读）
  const existingPath = path.join(root, 'public', 'data', 'region-data.json');
  if (fs.existsSync(existingPath)) {
    const existing = readJson<{ meta: { version: string }; provinces: RegionNode[] }>(existingPath);
    if (existing.meta.version === meta.version) {
      if (JSON.stringify(existing.provinces) !== JSON.stringify(provinces)) {
        throw new SnapshotError('VALIDATION_FAILED', '投影树与现有 region-data.json 不一致（同官方版本必须逐节点一致）');
      }
    }
  }

  // 4. 临时目录构建（.staging-* 不会被当作正式版本）
  fs.mkdirSync(versionsDir(root), { recursive: true });
  const staging = fs.mkdtempSync(path.join(versionsDir(root), `${STAGING_PREFIX}${versionId}-`));
  const markerPath = path.join(staging, '.staging.json');
  try {
    fs.writeFileSync(
      markerPath,
      JSON.stringify({ versionId, startedAt: now.toISOString(), stage: 'building', pid: process.pid })
    );

    // 5. 写数据文件并计算 SHA-256
    const recordsPath = path.join(staging, RECORDS_FILE);
    const treePath = path.join(staging, TREE_FILE);
    fs.writeFileSync(recordsPath, JSON.stringify(records));
    fs.writeFileSync(treePath, JSON.stringify(provinces));
    const files: SnapshotFileEntry[] = [
      { file: RECORDS_FILE, role: 'records', sha256: sha256File(recordsPath), bytes: fs.statSync(recordsPath).size },
      { file: TREE_FILE, role: 'tree', sha256: sha256File(treePath), bytes: fs.statSync(treePath).size },
    ];

    // 6. 原始归档（data-archive/，不公开；已存在只允许校验和一致时复用）
    const archiveFiles = archiveRawFiles(root, versionId, now);

    // 7. manifest
    const importedAt = now.toISOString();
    const manifest: SnapshotManifest = {
      id: `ver_${meta.version.toLowerCase()}`,
      versionId,
      version: meta.version,
      source: meta.source,
      sourceUrl: meta.sourceUrl,
      publishedAt: meta.publishedAt,
      dataAsOf: meta.dataAsOf,
      importedAt,
      checksum: files.find((f) => f.role === 'records')!.sha256,
      recordCount: records.length,
      totalNodes: records.length,
      levelStats,
      adapterVersion: ADAPTER_VERSION,
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      validationStatus: 'passed',
      files,
      archiveFiles,
      status: 'published',
      description:
        options.description ??
        `${meta.source} ${meta.version} 年度快照（数据截至 ${meta.dataAsOf}，官方发布于 ${meta.publishedAt}）`,
    };
    const mv = validateSnapshotManifest(manifest);
    if (!mv.valid) throw new SnapshotError('MANIFEST_INVALID', `manifest 校验失败: ${mv.errors.join('；')}`);
    const rv = validateRegionVersion(manifest);
    if (!rv.valid) throw new SnapshotError('MANIFEST_INVALID', `manifest 不满足 RegionVersion: ${rv.errors.join('；')}`);
    fs.writeFileSync(path.join(staging, MANIFEST_FILE), JSON.stringify(manifest, null, 2));

    // 8. 身份映射合并写入（历史只增不改；在发布之前）
    const merged = mergeIdentitySnapshots(
      readJsonIfExists<IdentityRegistrySnapshot>(identityMapPath(root)),
      pipeline.recordResult.registry.toSnapshot()
    );
    writeJsonAtomic(identityMapPath(root), merged);

    // 9. 原子发布：移除构建标记 → rename 临时目录为正式版本目录
    fs.rmSync(markerPath);
    const target = versionDir(root, versionId);
    if (fs.existsSync(target)) {
      throw new SnapshotError('VERSION_EXISTS', `发布瞬间发现版本目录 ${versionId} 已存在，拒绝覆盖`);
    }
    fs.renameSync(staging, target);

    // 10. 注册版本（最后一步；此前任何失败都不会产生注册条目）
    const manifestChecksum = sha256File(path.join(target, MANIFEST_FILE));
    const entry: VersionRegistryEntry = {
      id: manifest.id,
      version: manifest.version,
      source: manifest.source,
      sourceUrl: manifest.sourceUrl,
      publishedAt: manifest.publishedAt,
      dataAsOf: manifest.dataAsOf,
      importedAt: manifest.importedAt,
      checksum: manifest.checksum,
      totalNodes: manifest.totalNodes,
      status: 'published',
      description: manifest.description,
      versionId,
      manifestPath: `data/versions/${versionId}/${MANIFEST_FILE}`,
      manifestChecksum,
    };
    const reg: VersionRegistry = registry ?? {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      updatedAt: importedAt,
      defaultVersionId: null,
      versions: [],
    };
    reg.versions.push(entry);
    reg.updatedAt = importedAt;
    reg.defaultVersionId = pickDefaultVersion(reg);
    const regCheck = validateVersionRegistry(reg);
    if (!regCheck.valid) {
      throw new SnapshotError('REGISTRY_INVALID', `注册表校验失败: ${regCheck.errors.join('；')}`);
    }
    writeJsonAtomic(registryPath(root), reg, true);

    return {
      versionId,
      manifest,
      entry,
      recordCount: records.length,
      levelStats,
      issues: pipeline.issues,
      elapsedMs: Date.now() - started,
    };
  } catch (err) {
    removeDirIfExists(staging);
    throw err;
  }
}

/** 原始文件归档：复制真实原始文件到 data-archive/<versionId>/（不公开） */
function archiveRawFiles(root: string, versionId: string, now: Date): ArchiveFileEntry[] {
  const sources = [
    { rel: path.join('scripts', 'xzqh_level3_raw.json'), name: 'xzqh_level3_raw.json' },
    { rel: path.join('scripts', 'townships-cache.json'), name: 'townships-cache.json' },
  ];
  const dir = archiveDir(root, versionId);
  const entries: ArchiveFileEntry[] = [];

  if (fs.existsSync(dir)) {
    // 已存在归档：逐文件校验和一致才允许复用，绝不覆盖
    for (const s of sources) {
      const src = path.join(root, s.rel);
      const dst = path.join(dir, s.name);
      if (!fs.existsSync(src) || !fs.existsSync(dst)) {
        throw new SnapshotError('ARCHIVE_CONFLICT', `归档 ${versionId} 不完整（缺 ${s.name}），请人工核查`);
      }
      if (sha256File(src) !== sha256File(dst)) {
        throw new SnapshotError('ARCHIVE_CONFLICT', `归档 ${versionId}/${s.name} 与当前原始文件校验和不同，拒绝覆盖历史归档`);
      }
      entries.push({
        path: path.posix.join(ARCHIVE_REL_DIR, versionId, s.name),
        originalPath: path.posix.join('scripts', s.name),
        sha256: sha256File(dst),
        bytes: fs.statSync(dst).size,
      });
    }
    return entries;
  }

  fs.mkdirSync(dir, { recursive: true });
  for (const s of sources) {
    const src = path.join(root, s.rel);
    if (!fs.existsSync(src)) {
      throw new SnapshotError('IO_ERROR', `原始文件缺失，无法归档: ${s.rel}`);
    }
    const dst = path.join(dir, s.name);
    fs.copyFileSync(src, dst);
    entries.push({
      path: path.posix.join(ARCHIVE_REL_DIR, versionId, s.name),
      originalPath: path.posix.join('scripts', s.name),
      sha256: sha256File(dst),
      bytes: fs.statSync(dst).size,
    });
  }
  const sourceInfo = {
    versionId,
    archivedAt: now.toISOString(),
    note: '官方原始接口响应归档（不对外公开）。来源与抓取时间见 source；校验和见 files。',
    source: readJsonIfExists<{ meta: unknown }>(path.join(root, 'public', 'data', 'region-data.json'))?.meta ?? null,
    files: entries,
  };
  fs.writeFileSync(path.join(dir, 'source-info.json'), JSON.stringify(sourceInfo, null, 2));
  return entries;
}

// ============ 独立复现校验 ============

export interface VerifyCheck {
  name: string;
  ok: boolean;
  detail?: string;
}
export interface VerifySnapshotResult {
  versionId: string;
  valid: boolean;
  errors: string[];
  checks: VerifyCheck[];
  manifest?: SnapshotManifest;
}

/**
 * 独立校验一个已发布快照：不依赖构建过程，全部从磁盘重新读取、
 * 重算 SHA-256、重算统计、逐条模型校验、逐节点树比对。
 */
export function verifySnapshot(root: string, versionId: string): VerifySnapshotResult {
  const checks: VerifyCheck[] = [];
  const errors: string[] = [];
  const add = (name: string, ok: boolean, detail?: string): void => {
    checks.push({ name, ok, ...(detail ? { detail } : {}) });
    if (!ok && detail) errors.push(`${name}: ${detail}`);
  };

  const dir = versionDir(root, versionId);
  const manifestPath = path.join(dir, MANIFEST_FILE);
  if (!fs.existsSync(manifestPath)) {
    add('manifest 存在', false, `${manifestPath} 不存在`);
    return { versionId, valid: false, errors, checks };
  }
  let manifest: SnapshotManifest;
  try {
    manifest = readJson<SnapshotManifest>(manifestPath);
  } catch (err) {
    add('manifest 可解析', false, (err as Error).message);
    return { versionId, valid: false, errors, checks };
  }
  const mv = validateSnapshotManifest(manifest);
  add('manifest 结构校验', mv.valid, mv.errors.join('；'));
  add('versionId 一致', manifest.versionId === versionId, `manifest=${manifest.versionId} 目录=${versionId}`);

  // 文件存在性 + SHA-256 + 字节数
  let records: RegionRecord[] | null = null;
  let provinces: RegionNode[] | null = null;
  for (const f of manifest.files ?? []) {
    const fp = path.join(dir, f.file);
    if (!fs.existsSync(fp)) {
      add(`文件存在 ${f.file}`, false, '文件缺失');
      continue;
    }
    const actual = sha256File(fp);
    add(`SHA-256 ${f.file}`, actual === f.sha256, `期望 ${f.sha256} 实际 ${actual}`);
    const size = fs.statSync(fp).size;
    add(`字节数 ${f.file}`, size === f.bytes, `期望 ${f.bytes} 实际 ${size}`);
    try {
      const parsed = readJson<unknown>(fp);
      if (f.role === 'records') records = parsed as RegionRecord[];
      if (f.role === 'tree') provinces = parsed as RegionNode[];
    } catch (err) {
      add(`文件可解析 ${f.file}`, false, (err as Error).message);
    }
  }

  // 记录数量 + 模型 + 父子 + 统计
  if (records) {
    const rc = validateSnapshotData(records, provinces ?? []);
    add('记录数量与 manifest 一致', rc.records.total === manifest.recordCount, `实际 ${rc.records.total} 声明 ${manifest.recordCount}`);
    add('逐条模型校验 + 唯一性 + 父子关系', rc.records.validation.valid, rc.records.validation.errors.slice(0, 5).join('；'));
    const statsOk = (['province', 'city', 'county', 'town'] as const).every(
      (k) => rc.records.levelStats[k] === manifest.levelStats?.[k]
    );
    add('levelStats 重算一致', statsOk, `重算 ${JSON.stringify(rc.records.levelStats)} 声明 ${JSON.stringify(manifest.levelStats)}`);
    if (provinces) {
      add('投影树逐节点比对', rc.tree.valid, rc.tree.errors.slice(0, 5).join('；'));
    }
  } else {
    add('记录文件可读', false, 'region-records.json 缺失或不可解析');
  }

  // 归档文件校验
  for (const a of manifest.archiveFiles ?? []) {
    const fp = path.join(root, a.path);
    if (!fs.existsSync(fp)) {
      add(`归档存在 ${a.path}`, false, '归档文件缺失');
      continue;
    }
    add(`归档 SHA-256 ${a.path}`, sha256File(fp) === a.sha256);
  }

  // 注册表一致性（含 manifest 防篡改校验和）
  let reg: VersionRegistry | null = null;
  try {
    reg = loadRegistry(root);
  } catch (err) {
    add('注册表可读', false, (err as Error).message);
  }
  const entry = reg?.versions.find((v) => v.versionId === versionId);
  if (!entry) {
    add('注册表条目存在', false, `注册表中无 versionId=${versionId}`);
  } else {
    add('注册表条目存在', true);
    add('注册表 checksum 一致', entry.checksum === manifest.checksum);
    add('manifest 防篡改校验和', entry.manifestChecksum === sha256File(manifestPath), 'manifest.json 内容与注册时不一致');
    add('注册表元信息一致', entry.version === manifest.version && entry.dataAsOf === manifest.dataAsOf && entry.totalNodes === manifest.recordCount);
  }

  // 身份映射覆盖所有记录 id
  let identity: RegionIdentityRegistry | null = null;
  try {
    identity = loadIdentityRegistry(root);
  } catch (err) {
    add('身份映射可读', false, (err as Error).message);
  }
  if (identity && records) {
    const missing = records.filter((r) => !identity.getBinding(r.id));
    add('身份映射覆盖全部记录', missing.length === 0, `${missing.length} 条记录缺少身份绑定`);
  }

  return { versionId, valid: errors.length === 0, errors, checks, manifest };
}

// ============ 恢复 / 清理 / 状态管理 ============

/** 清理中断遗留的 .staging-* 临时目录（绝不触碰正式版本目录） */
export function cleanupStaging(root: string): string[] {
  const removed: string[] = [];
  for (const base of [versionsDir(root), path.join(root, ARCHIVE_REL_DIR)]) {
    if (!fs.existsSync(base)) continue;
    for (const e of fs.readdirSync(base, { withFileTypes: true })) {
      if (e.isDirectory() && e.name.startsWith(STAGING_PREFIX)) {
        const p = path.join(base, e.name);
        fs.rmSync(p, { recursive: true, force: true });
        removed.push(p);
      }
    }
  }
  return removed;
}

/**
 * 修复"目录已发布但注册表缺失"的中断状态：
 * 仅接受独立校验完全通过的版本目录，重新登记（不修改任何数据文件）。
 */
export function repairRegistry(root: string): string[] {
  const reg = loadRegistry(root) ?? {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION as typeof SNAPSHOT_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    defaultVersionId: null,
    versions: [],
  };
  const repaired: string[] = [];
  for (const vid of listVersionDirs(root)) {
    if (reg.versions.some((v) => v.versionId === vid)) continue;
    const result = verifySnapshot(root, vid);
    // verifySnapshot 中"注册表条目存在"会失败，这里只要求数据本身全部通过
    const dataErrors = result.errors.filter((e) => !e.startsWith('注册表条目存在'));
    if (!result.manifest || dataErrors.length > 0) {
      throw new SnapshotError('REPAIR_FAILED', `版本 ${vid} 数据校验未通过，拒绝登记: ${dataErrors.join('；')}`);
    }
    const m = result.manifest;
    reg.versions.push({
      id: m.id,
      version: m.version,
      source: m.source,
      sourceUrl: m.sourceUrl,
      publishedAt: m.publishedAt,
      dataAsOf: m.dataAsOf,
      importedAt: m.importedAt,
      checksum: m.checksum,
      totalNodes: m.totalNodes,
      status: 'published',
      description: m.description,
      versionId: vid,
      manifestPath: `data/versions/${vid}/${MANIFEST_FILE}`,
      manifestChecksum: sha256File(path.join(versionDir(root, vid), MANIFEST_FILE)),
    });
    repaired.push(vid);
  }
  if (repaired.length) {
    reg.updatedAt = new Date().toISOString();
    reg.defaultVersionId = pickDefaultVersion(reg);
    const check = validateVersionRegistry(reg);
    if (!check.valid) throw new SnapshotError('REGISTRY_INVALID', check.errors.join('；'));
    writeJsonAtomic(registryPath(root), reg, true);
  }
  return repaired;
}

/**
 * 版本状态迁移（仅注册表元数据；绝不触碰数据文件）。
 * 允许：draft→published、published→archived、archived→published。
 * 禁止：published→draft（已发布不可退回草稿）。
 */
export function updateVersionStatus(root: string, versionId: string, next: VersionStatus): VersionRegistryEntry {
  const reg = loadRegistry(root);
  if (!reg) throw new SnapshotError('REGISTRY_INVALID', '注册表不存在');
  const entry = reg.versions.find((v) => v.versionId === versionId);
  if (!entry) throw new SnapshotError('VERSION_NOT_FOUND', `注册表中无 versionId=${versionId}`);
  const allowed = VERSION_STATUS_TRANSITIONS[entry.status];
  if (!allowed.includes(next)) {
    throw new SnapshotError('STATUS_TRANSITION_DENIED', `不允许 ${entry.status} → ${next}（已发布版本数据不可修改）`);
  }
  entry.status = next;
  reg.updatedAt = new Date().toISOString();
  reg.defaultVersionId = pickDefaultVersion(reg);
  const check = validateVersionRegistry(reg);
  if (!check.valid) throw new SnapshotError('REGISTRY_INVALID', check.errors.join('；'));
  writeJsonAtomic(registryPath(root), reg, true);
  return entry;
}