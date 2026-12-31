/**
 * 版本管理只读自检服务（第三阶段 · 任务 3：版本管理 UI）
 * ------------------------------------------------------------
 * - runIntegrityCheck：浏览器/Node 通用的运行时完整性自检，逐项给出 pass/fail/skip：
 *   快速模式 = 注册表条目结构 → manifest SHA-256（注册表钉住）→ manifest 结构/一致性
 *              → 投影树字节数 + SHA-256（manifest 钉住）→ 投影树 vs manifest 统计/结构
 *   深度模式 = 快速 + records 下载（21.6MB，按需）→ records SHA-256/字节数
 *              → 逐条模型校验/唯一性/父子/统计 → 投影树 vs records 逐节点比对
 *   全部复用既有纯校验器（model-validation / snapshot-validation），不重复实现规则；
 *   任何一步失败不抛断页面：后续依赖项记 skip，报告 pass=false。
 * - summarizeIdentityMap / fetchIdentitySummary：身份映射概览（按需加载 11MB 文件），
 *   结构校验复用第二阶段 RegionIdentityRegistry.fromSnapshot（含键冲突检查）。
 * 本服务只读：不写注册表/数据文件；发布与状态迁移仍走 CLI。
 */
import type { CodeStandard } from '../types/region-standard.ts';
import type { RegionRecord } from '../types/region-record.ts';
import type { RegionNode } from '../types/region.ts';
import type { VersionRegistryEntry, SnapshotManifest } from '../types/region-snapshot.ts';
import type {
  RelationConfidence,
  VerificationStatus,
} from '../types/region-change.ts';
import {
  RELATION_CONFIDENCES,
  VERIFICATION_STATUSES,
} from '../types/region-change.ts';
import type { IdentityRegistrySnapshot } from '../adapters/region/identity-types.ts';
import { RegionIdentityRegistry } from '../adapters/region/identity.ts';
import { validateRegionVersion, type ValidationResult } from '../utils/model-validation.ts';
import {
  validateSnapshotManifest,
  validateSnapshotRecords,
  validateSnapshotTree,
  validateTreeAgainstManifest,
} from '../utils/snapshot-validation.ts';
import {
  joinUrl,
  sha256Hex,
  type HttpBufferClient,
} from './version-loader.ts';

export const IDENTITY_MAP_PATH = 'data/registry/identity-map.json';

export type IntegrityItemStatus = 'pass' | 'fail' | 'skip';

export interface IntegrityCheckItem {
  id: string;
  label: string;
  status: IntegrityItemStatus;
  detail: string;
}

export interface IntegrityCheckReport {
  versionId: string;
  mode: 'quick' | 'deep';
  startedAt: string;
  finishedAt: string;
  /** 本次自检实际下载字节数（深度模式含 records） */
  bytesDownloaded: number;
  items: IntegrityCheckItem[];
  pass: boolean;
}

interface Ctx {
  client: HttpBufferClient;
  baseUrl: string;
  bytes: number;
  items: IntegrityCheckItem[];
  failed: boolean;
}

async function getBuf(ctx: Ctx, url: string): Promise<ArrayBuffer> {
  const buf = await ctx.client.getBuffer(url);
  ctx.bytes += buf.byteLength;
  return buf;
}

function push(ctx: Ctx, id: string, label: string, status: IntegrityItemStatus, detail: string): void {
  ctx.items.push({ id, label, status, detail });
  if (status === 'fail') ctx.failed = true;
}

function skipRest(ctx: Ctx, ids: Array<[string, string]>, reason: string): void {
  for (const [id, label] of ids) push(ctx, id, label, 'skip', `跳过：${reason}`);
}

const TREE_STEPS: Array<[string, string]> = [
  ['tree-bytes', '投影树字节数与 manifest 一致'],
  ['tree-sha', '投影树 SHA-256 与 manifest 一致'],
  ['tree-struct', '投影树结构/数量/四级统计与 manifest 一致'],
];
const RECORD_STEPS: Array<[string, string]> = [
  ['records-bytes', 'records 字节数与 manifest 一致'],
  ['records-sha', 'records SHA-256 与 manifest/注册表一致'],
  ['records-model', 'records 逐条模型校验/唯一性/父子/统计'],
  ['tree-records', '投影树与 records 逐节点比对'],
];

/** 运行时完整性自检（只读，逐项结论，失败不抛异常） */
export async function runIntegrityCheck(
  entry: VersionRegistryEntry,
  client: HttpBufferClient,
  baseUrl: string,
  mode: 'quick' | 'deep' = 'quick'
): Promise<IntegrityCheckReport> {
  const startedAt = new Date().toISOString();
  const ctx: Ctx = { client, baseUrl, bytes: 0, items: [], failed: false };

  // 1. 注册表条目结构
  const ev = validateRegionVersion(entry);
  const entryShaOk = typeof entry.manifestChecksum === 'string' && /^[0-9a-f]{64}$/.test(entry.manifestChecksum);
  if (ev.valid && entryShaOk) {
    push(ctx, 'entry', '注册表条目结构（RegionVersion + manifestChecksum）', 'pass', `${entry.versionId} / ${entry.version} / ${entry.status}`);
  } else {
    push(ctx, 'entry', '注册表条目结构（RegionVersion + manifestChecksum）', 'fail', [...ev.errors, entryShaOk ? '' : 'manifestChecksum 非法'].filter(Boolean).join('；'));
  }

  // 2. manifest 读取 + SHA-256
  let manifestBuf: ArrayBuffer | null = null;
  try {
    manifestBuf = await getBuf(ctx, joinUrl(baseUrl, entry.manifestPath));
    const sha = await sha256Hex(manifestBuf);
    if (sha === entry.manifestChecksum) {
      push(ctx, 'manifest-sha', 'manifest SHA-256 与注册表钉住值一致', 'pass', sha);
    } else {
      push(ctx, 'manifest-sha', 'manifest SHA-256 与注册表钉住值一致', 'fail', `实测 ${sha} ≠ 注册表 ${entry.manifestChecksum}`);
    }
  } catch (err) {
    push(ctx, 'manifest-sha', 'manifest SHA-256 与注册表钉住值一致', 'fail', err instanceof Error ? err.message : String(err));
  }

  // 3. manifest 结构与一致性
  let manifest: SnapshotManifest | null = null;
  if (manifestBuf && !ctx.failed) {
    try {
      const raw = JSON.parse(new TextDecoder('utf-8').decode(manifestBuf));
      const mv = validateSnapshotManifest(raw);
      const m = raw as SnapshotManifest;
      const cross =
        m.versionId === entry.versionId && m.id === entry.id && m.checksum === entry.checksum
          ? []
          : ['manifest 与注册表条目 versionId/id/checksum 不一致'];
      const statusErr = m.validationStatus === 'passed' ? [] : [`构建期校验结论为 ${String(m.validationStatus)}`];
      const errs = [...mv.errors, ...cross, ...statusErr];
      if (errs.length === 0) {
        manifest = m;
        push(ctx, 'manifest-struct', 'manifest 结构/跨文件一致性/构建期结论', 'pass', `recordCount=${m.recordCount}，adapter=${m.adapterVersion}`);
      } else {
        push(ctx, 'manifest-struct', 'manifest 结构/跨文件一致性/构建期结论', 'fail', errs.join('；'));
      }
    } catch (err) {
      push(ctx, 'manifest-struct', 'manifest 结构/跨文件一致性/构建期结论', 'fail', err instanceof Error ? err.message : String(err));
    }
  } else if (!manifestBuf) {
    push(ctx, 'manifest-struct', 'manifest 结构/跨文件一致性/构建期结论', 'skip', '跳过：manifest 读取失败');
  } else {
    push(ctx, 'manifest-struct', 'manifest 结构/跨文件一致性/构建期结论', 'skip', '跳过：manifest 校验和失败');
  }

  // 4. 投影树
  let provinces: RegionNode[] | null = null;
  if (manifest) {
    const treeFile = manifest.files.find((f) => f.role === 'tree');
    if (!treeFile) {
      push(ctx, 'tree-bytes', TREE_STEPS[0][1], 'fail', 'manifest.files 缺少 role=tree');
      skipRest(ctx, TREE_STEPS.slice(1), 'manifest 缺少 tree 条目');
    } else {
      const dir = entry.manifestPath.slice(0, entry.manifestPath.lastIndexOf('/'));
      let buf: ArrayBuffer | null = null;
      try {
        buf = await getBuf(ctx, joinUrl(baseUrl, `${dir}/${treeFile.file}`));
      } catch (err) {
        push(ctx, 'tree-bytes', TREE_STEPS[0][1], 'fail', err instanceof Error ? err.message : String(err));
        skipRest(ctx, TREE_STEPS.slice(1), '投影树读取失败');
      }
      if (buf) {
        if (buf.byteLength === treeFile.bytes) {
          push(ctx, 'tree-bytes', TREE_STEPS[0][1], 'pass', `${buf.byteLength} bytes`);
        } else {
          push(ctx, 'tree-bytes', TREE_STEPS[0][1], 'fail', `实测 ${buf.byteLength} ≠ manifest ${treeFile.bytes}`);
        }
        const sha = await sha256Hex(buf);
        if (sha === treeFile.sha256) {
          push(ctx, 'tree-sha', TREE_STEPS[1][1], 'pass', sha);
        } else {
          push(ctx, 'tree-sha', TREE_STEPS[1][1], 'fail', `实测 ${sha} ≠ manifest ${treeFile.sha256}`);
        }
        try {
          const raw = JSON.parse(new TextDecoder('utf-8').decode(buf));
          const tv = validateTreeAgainstManifest(raw, manifest);
          if (tv.valid) {
            provinces = raw as RegionNode[];
            push(ctx, 'tree-struct', TREE_STEPS[2][1], 'pass', `${manifest.totalNodes} 节点，四级统计一致`);
          } else {
            push(ctx, 'tree-struct', TREE_STEPS[2][1], 'fail', tv.errors.join('；'));
          }
        } catch (err) {
          push(ctx, 'tree-struct', TREE_STEPS[2][1], 'fail', err instanceof Error ? err.message : String(err));
        }
      }
    }
  } else {
    skipRest(ctx, TREE_STEPS, 'manifest 未通过校验');
  }

  // 5. 深度模式：records（快速部分任一失败则整体跳过，避免在不可信数据上做比对）
  if (mode === 'deep') {
    if (manifest && provinces && !ctx.failed) {
      const recFile = manifest.files.find((f) => f.role === 'records');
      if (!recFile) {
        push(ctx, 'records-bytes', RECORD_STEPS[0][1], 'fail', 'manifest.files 缺少 role=records');
        skipRest(ctx, RECORD_STEPS.slice(1), 'manifest 缺少 records 条目');
      } else {
        const dir = entry.manifestPath.slice(0, entry.manifestPath.lastIndexOf('/'));
        try {
          const buf = await getBuf(ctx, joinUrl(baseUrl, `${dir}/${recFile.file}`));
          if (buf.byteLength === recFile.bytes) {
            push(ctx, 'records-bytes', RECORD_STEPS[0][1], 'pass', `${buf.byteLength} bytes`);
          } else {
            push(ctx, 'records-bytes', RECORD_STEPS[0][1], 'fail', `实测 ${buf.byteLength} ≠ manifest ${recFile.bytes}`);
          }
          const sha = await sha256Hex(buf);
          if (sha === recFile.sha256 && sha === entry.checksum) {
            push(ctx, 'records-sha', RECORD_STEPS[1][1], 'pass', sha);
          } else {
            push(ctx, 'records-sha', RECORD_STEPS[1][1], 'fail', `实测 ${sha} ≠ manifest ${recFile.sha256} / 注册表 ${entry.checksum}`);
          }
          const records = JSON.parse(new TextDecoder('utf-8').decode(buf)) as RegionRecord[];
          const rv = validateSnapshotRecords(records);
          const countErr = rv.total === manifest.recordCount ? [] : [`记录数 ${rv.total} ≠ manifest ${manifest.recordCount}`];
          const errs = [...rv.validation.errors, ...countErr];
          if (errs.length === 0) {
            push(ctx, 'records-model', RECORD_STEPS[2][1], 'pass', `${rv.total} 条逐条校验通过`);
            const tv2 = validateSnapshotTree(provinces, records);
            if (tv2.valid) {
              push(ctx, 'tree-records', RECORD_STEPS[3][1], 'pass', '逐节点代码/名称/级别/父代码一致');
            } else {
              push(ctx, 'tree-records', RECORD_STEPS[3][1], 'fail', tv2.errors.join('；'));
            }
          } else {
            push(ctx, 'records-model', RECORD_STEPS[2][1], 'fail', errs.slice(0, 5).join('；'));
            push(ctx, 'tree-records', RECORD_STEPS[3][1], 'skip', '跳过：records 校验未通过');
          }
        } catch (err) {
          push(ctx, 'records-bytes', RECORD_STEPS[0][1], 'fail', err instanceof Error ? err.message : String(err));
          skipRest(ctx, RECORD_STEPS.slice(1), 'records 读取失败');
        }
      }
    } else {
      skipRest(ctx, RECORD_STEPS, ctx.failed ? '快速模式未通过' : 'manifest/投影树未就绪');
    }
  }

  const finishedAt = new Date().toISOString();
  return {
    versionId: entry.versionId,
    mode,
    startedAt,
    finishedAt,
    bytesDownloaded: ctx.bytes,
    items: ctx.items,
    pass: !ctx.failed && ctx.items.every((i) => i.status !== 'fail'),
  };
}

// ============ 身份映射概览（按需加载） ============

export interface IdentitySummary {
  codeStandard: CodeStandard;
  bindingCount: number;
  mappingCount: number;
  /** 含多个身份键的绑定数（经历过代码变更的身份） */
  multiKeyBindings: number;
  verification: Record<VerificationStatus, number>;
  confidence: Record<RelationConfidence, number>;
}

/** 纯函数：结构校验复用第二阶段 fromSnapshot（含键冲突），再统计概览 */
export function summarizeIdentityMap(input: unknown): {
  validation: ValidationResult;
  summary: IdentitySummary | null;
} {
  try {
    const snap = input as IdentityRegistrySnapshot;
    RegionIdentityRegistry.fromSnapshot(snap); // 结构 + 键冲突校验，失败抛错
    const verification = Object.fromEntries(VERIFICATION_STATUSES.map((s) => [s, 0])) as Record<VerificationStatus, number>;
    const confidence = Object.fromEntries(RELATION_CONFIDENCES.map((s) => [s, 0])) as Record<RelationConfidence, number>;
    let multiKey = 0;
    for (const b of snap.bindings) if (b.keys.length > 1) multiKey++;
    for (const m of snap.mappings) {
      verification[m.verificationStatus]++;
      confidence[m.relationConfidence]++;
    }
    return {
      validation: { valid: true, errors: [] },
      summary: {
        codeStandard: snap.codeStandard,
        bindingCount: snap.bindings.length,
        mappingCount: snap.mappings.length,
        multiKeyBindings: multiKey,
        verification,
        confidence,
      },
    };
  } catch (err) {
    return {
      validation: { valid: false, errors: [err instanceof Error ? err.message : String(err)] },
      summary: null,
    };
  }
}

const identityCache = new Map<string, { summary: IdentitySummary; loadedAt: string }>();

export function clearIdentityCache(): void {
  identityCache.clear();
}

/** 按需加载 identity-map.json（约 11MB）并缓存概览；失败返回 validation 错误 */
export async function fetchIdentitySummary(
  client: HttpBufferClient,
  baseUrl: string
): Promise<{ validation: ValidationResult; summary: IdentitySummary | null; loadedAt: string; fromCache: boolean }> {
  const url = joinUrl(baseUrl, IDENTITY_MAP_PATH);
  const hit = identityCache.get(url);
  if (hit) return { validation: { valid: true, errors: [] }, summary: hit.summary, loadedAt: hit.loadedAt, fromCache: true };
  let raw: unknown;
  try {
    const buf = await client.getBuffer(url);
    raw = JSON.parse(new TextDecoder('utf-8').decode(buf));
  } catch (err) {
    return {
      validation: { valid: false, errors: [`身份映射读取失败：${err instanceof Error ? err.message : String(err)}`] },
      summary: null,
      loadedAt: '',
      fromCache: false,
    };
  }
  const res = summarizeIdentityMap(raw);
  const loadedAt = new Date().toISOString();
  if (res.summary) identityCache.set(url, { summary: res.summary, loadedAt });
  return { ...res, loadedAt, fromCache: false };
}