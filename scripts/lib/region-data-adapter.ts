/**
 * 行政区划数据适配器管线（脚本/测试共用，只读原始文件）
 * ------------------------------------------------------------
 * 读取：
 *   - scripts/xzqh_level3_raw.json（官方省/地/县三级树，只读）
 *   - scripts/townships-cache.json（官方乡级缓存，只读）
 *   - public/data/region-data.json（仅取其 meta 作为官方来源信息，及作往返对照，只读）
 * 运行：
 *   官方原始数据 → adaptRawData → adaptRawToRecords → adaptRecordsToTree
 * 本库不会写入/修改任何文件；正式快照归档在第三阶段实现。
 *
 * 直接运行查看摘要：
 *   node --experimental-strip-types scripts/lib/region-data-adapter.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  adaptRawData,
  adaptRawToRecords,
  adaptRecordsToTree,
  RegionIdentityRegistry,
} from '../../src/adapters/region/index.ts';
import type {
  AdapterIssue,
  RawDataAdapterResult,
  RawOfficialTreeFile,
  RawSourceInfo,
  RegionRecordAdapterResult,
  RegionTreeAdapterResult,
  TownshipCache,
} from '../../src/adapters/region/index.ts';
import type { RegionDataset, RegionMeta } from '../../src/types/region.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(HERE, '..', '..');

export const RAW_FILE_PATHS = {
  rawTree: path.join(PROJECT_ROOT, 'scripts', 'xzqh_level3_raw.json'),
  townshipCache: path.join(PROJECT_ROOT, 'scripts', 'townships-cache.json'),
  normalizedData: path.join(PROJECT_ROOT, 'public', 'data', 'region-data.json'),
} as const;

export interface LoadedOfficialFiles {
  rawTree: RawOfficialTreeFile;
  townshipCache: TownshipCache;
  /** 现有规范化数据集（只读；用于取 meta 与往返比对） */
  existingDataset: RegionDataset;
  meta: RegionMeta;
}

function readJson(filePath: string): unknown {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

/** 读取官方原始文件与现有数据集（只读） */
export function loadOfficialRawFiles(rootDir: string = PROJECT_ROOT): LoadedOfficialFiles {
  const paths = {
    rawTree: path.join(rootDir, 'scripts', 'xzqh_level3_raw.json'),
    townshipCache: path.join(rootDir, 'scripts', 'townships-cache.json'),
    normalizedData: path.join(rootDir, 'public', 'data', 'region-data.json'),
  };
  const rawTree = readJson(paths.rawTree) as RawOfficialTreeFile;
  const townshipCache = readJson(paths.townshipCache) as TownshipCache;
  const existingDataset = readJson(paths.normalizedData) as RegionDataset;
  return {
    rawTree,
    townshipCache,
    existingDataset,
    meta: existingDataset.meta,
  };
}

export interface AdapterPipelineResult {
  raw: RawDataAdapterResult;
  recordResult: RegionRecordAdapterResult;
  tree: RegionTreeAdapterResult;
  /** 官方来源元信息（RegionMeta，可赋给 RawSourceInfo） */
  meta: RegionMeta;
  /** 三阶段全部问题合并 */
  issues: AdapterIssue[];
}

export interface AdapterPipelineOptions {
  rootDir?: string;
  /** 覆盖原始树（缺省读文件） */
  rawTree?: RawOfficialTreeFile;
  /** 覆盖乡级缓存（缺省读文件） */
  townshipCache?: TownshipCache;
  /** 覆盖官方来源信息（缺省取现有数据集 meta） */
  source?: RawSourceInfo;
  /** 复用既有身份注册表（跨版本导入场景） */
  registry?: RegionIdentityRegistry;
}

/**
 * 运行完整适配管线：原始数据 → RegionRecord[] → RegionNode[]。
 * 纯读取，不修改任何输入文件或对象（只读外部文件 JSON）。
 */
export function runAdapterPipeline(options: AdapterPipelineOptions = {}): AdapterPipelineResult {
  const loaded = options.rawTree && options.townshipCache && options.source
    ? null
    : loadOfficialRawFiles(options.rootDir ?? PROJECT_ROOT);
  const rawTree = options.rawTree ?? loaded!.rawTree;
  const townshipCache = options.townshipCache ?? loaded!.townshipCache;
  const meta = (options.source ?? loaded!.meta) as RawSourceInfo;
  const datasetMeta = loaded?.meta ?? (meta as RegionMeta);

  const raw = adaptRawData(rawTree, { townships: townshipCache, source: meta });
  const registry = options.registry ?? new RegionIdentityRegistry();
  const recordResult = adaptRawToRecords(raw.provinces, {
    source: meta.source,
    sourceVersion: meta.version,
    effectiveDate: meta.dataAsOf,
    version: meta.version,
    registry,
  });
  const tree = adaptRecordsToTree(recordResult.records);
  const issues = [...raw.issues, ...recordResult.issues, ...tree.issues];

  return { raw, recordResult, tree, meta: datasetMeta, issues };
}

/** CLI：输出管线摘要（不写文件） */
function main(): void {
  const started = Date.now();
  const result = runAdapterPipeline();
  const elapsed = Date.now() - started;
  const { raw, recordResult, tree, issues } = result;
  const summary = {
    version: result.meta.version,
    raw: {
      stats: raw.summary.stats,
      totalNodes: raw.summary.totalNodes,
      missingCodeNodes: raw.summary.missingCodeNodes,
      noTownshipCounties: raw.summary.noTownshipCounties.length,
      townshipTargets: raw.summary.townshipTargets,
      townshipMatchedKeys: raw.summary.townshipMatchedKeys,
      townshipEmptyKeys: raw.summary.townshipEmptyKeys.length,
      townshipMissingKeys: raw.summary.townshipMissingKeys.length,
      townshipOrphanKeys: raw.summary.townshipOrphanKeys.length,
      townshipAttached: raw.summary.townshipAttached,
    },
    records: {
      total: recordResult.summary.total,
      byLevel: recordResult.summary.byLevel,
      missingCompleteness: recordResult.summary.missingCompleteness,
      partialCompleteness: recordResult.summary.partialCompleteness,
      validationFailures: recordResult.summary.validationFailures,
      registryBindings: recordResult.registry.bindingCount,
      explicitMappingResolved: recordResult.summary.explicitMappingResolved,
    },
    tree: tree.summary,
    issues: {
      total: issues.length,
      errors: issues.filter((i) => i.severity === 'error').length,
      warnings: issues.filter((i) => i.severity === 'warning').length,
      infos: issues.filter((i) => i.severity === 'info').length,
      details: issues.slice(0, 20),
    },
    elapsedMs: elapsed,
  };
  console.log(JSON.stringify(summary, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
