/**
 * RegionRecordAdapter —— NormalizedRawNode[] → RegionRecord[]（第二阶段 · 任务 2）
 * ------------------------------------------------------------
 * 职责：
 *  1. 为每条记录分配跨版本稳定 id（委托 identity.ts 的 RegionIdentityRegistry）。
 *  2. 建立 parentId（递归传入父记录 id；省级为 null）。
 *  3. 映射来源/版本/标准/生效日期：source、sourceVersion、codeStandard、
 *     effectiveDate 全部来自调用方提供的官方元信息，不臆造。
 *  4. 状态两维映射：
 *       status       —— 原始快照内区划均为 active（资料暂缺 ≠ 撤销）
 *       completeness —— missing（官方资料暂缺）/ partial（无乡级真实建制、
 *                       乡级缓存缺失）/ complete（其余）
 *  5. 原始字段（rawCode/rawLevel/rawType/origin/codePadded 等）保留到 metadata。
 *  6. 每条记录经 validateRegionRecord 运行时校验，失败产生 error 问题。
 *  7. 显式身份映射处于 pending 时，写入 metadata.identityMapping 并入告警，
 *     标记待人工核验。
 */
import { CodeStandard } from '../../types/region-standard.ts';
import type { RegionLevel, RegionStats } from '../../types/region.ts';
import type {
  DataCompleteness,
  RegionRecord,
  RegionRecordMetadata,
} from '../../types/region-record.ts';
import { validateRegionRecord } from '../../utils/model-validation.ts';
import { RegionIdentityRegistry } from './identity.ts';
import type { IdentityResolution } from './identity-types.ts';
import type {
  AdapterIssue,
  IdentityMappingMetadata,
  NormalizedRawNode,
  RegionRecordSummary,
} from './types.ts';

export interface RegionRecordAdapterOptions {
  /** 数据来源机构（写入每条记录的 source） */
  source: string;
  /** 来源数据版本（如 Xzqh20251231） */
  sourceVersion: string;
  /** 生效日期（YYYY-MM-DD，通常取数据截止日期） */
  effectiveDate: string;
  /** 代码标准，原始官方树固定为 mca（默认） */
  codeStandard?: CodeStandard;
  /** 用于判断显式映射生效的当前版本，默认等于 sourceVersion */
  version?: string;
  /** 可传入既有注册表以复用跨版本身份；缺省创建新注册表 */
  registry?: RegionIdentityRegistry;
}

export interface RegionRecordAdapterResult {
  records: RegionRecord[];
  issues: AdapterIssue[];
  registry: RegionIdentityRegistry;
  summary: RegionRecordSummary;
}

function resolveCompleteness(node: NormalizedRawNode): DataCompleteness {
  if (node.status === 'missing' || node.metadata.missingCode) return 'missing';
  if (node.metadata.noTownshipData) return 'partial';
  if (
    node.metadata.townshipCacheStatus === 'missing' ||
    node.metadata.townshipCacheStatus === 'invalid'
  ) {
    return 'partial';
  }
  // 不设区地级市若最终无任何乡级下级（异常数据）：标记部分缺失而非静默完整
  if (node.level === 2 && node.children.length === 0) return 'partial';
  return 'complete';
}

function buildRecordMetadata(
  node: NormalizedRawNode,
  resolution: IdentityResolution
): RegionRecordMetadata {
  const notes: string[] = [];
  const metadata: RegionRecordMetadata = {
    rawCode: node.metadata.rawCode,
    rawLevel: node.metadata.rawLevel,
    rawType: node.metadata.rawType,
    origin: node.metadata.origin,
    codePadded: node.metadata.codePadded,
  };

  if (node.metadata.typeMissing) {
    metadata.typeMissing = true;
    notes.push('官方数据未提供该节点建制类型');
  }
  if (node.metadata.noTownshipData) {
    metadata.noTownshipData = true;
    notes.push('官方数据中该县级单位无乡级下级（真实建制，非抓取缺失）');
  }
  if (node.metadata.townshipCacheStatus) {
    metadata.townshipCacheStatus = node.metadata.townshipCacheStatus;
  }
  if (node.status === 'missing' || node.metadata.missingCode) {
    metadata.missingCode = true;
    notes.push('官方数据标注「资料暂缺」，代码为空');
  }

  // 仅显式身份映射需要留痕；普通哈希/已有绑定属实现细节，不写入记录以保证重复导入结果一致
  if (resolution.strategy === 'explicit-mapping' && resolution.mapping) {
    const m = resolution.mapping;
    const idMeta: IdentityMappingMetadata = {
      strategy: resolution.strategy,
      fromCode: m.oldCode,
      toCode: m.newCode,
      effectiveVersion: m.effectiveVersion,
      verificationStatus: m.verificationStatus,
      relationConfidence: m.relationConfidence,
      reason: m.reason,
    };
    metadata.identityMapping = idMeta;
    notes.push(
      `身份通过显式映射沿用：${m.oldCode} → ${m.newCode}（审核状态：${m.verificationStatus}，生效版本：${m.effectiveVersion}）`
    );
  }

  if (notes.length) metadata.notes = notes;
  return metadata;
}

/**
 * 主入口：规范化原始树 → 统一 RegionRecord[]（扁平、先序、保留官方顺序）。
 */
export function adaptRawToRecords(
  provinces: readonly NormalizedRawNode[],
  options: RegionRecordAdapterOptions
): RegionRecordAdapterResult {
  const codeStandard = options.codeStandard ?? CodeStandard.MCA;
  const version = options.version ?? options.sourceVersion;
  const registry = options.registry ?? new RegionIdentityRegistry(codeStandard);
  if (registry.codeStandard !== codeStandard) {
    throw new Error(
      `身份注册表代码标准（${registry.codeStandard}）与转换代码标准（${codeStandard}）不一致，禁止混用`
    );
  }

  const issues: AdapterIssue[] = [];
  const records: RegionRecord[] = [];
  const byLevel: RegionStats = { province: 0, city: 0, county: 0, town: 0 };
  let missingCompleteness = 0;
  let partialCompleteness = 0;
  let explicitMappingResolved = 0;
  let pendingVerification = 0;
  let validationFailures = 0;

  const walk = (
    nodes: readonly NormalizedRawNode[],
    parentId: string | null,
    parentPath: string[]
  ): void => {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const path = [...parentPath, node.name.trim() ? node.name : '(未命名)'];

      const resolution = registry.resolve({
        code: node.code,
        name: node.name,
        level: node.level as RegionLevel,
        parentCode: node.parentCode,
        codeStandard,
        siblingIndex: i,
        version,
      });

      const completeness = resolveCompleteness(node);
      const record: RegionRecord = {
        id: resolution.id,
        code: node.code,
        name: node.name,
        level: node.level,
        parentCode: node.parentCode,
        parentId,
        source: options.source,
        sourceVersion: options.sourceVersion,
        codeStandard,
        effectiveDate: options.effectiveDate,
        status: 'active',
        completeness,
        type: node.type,
        metadata: buildRecordMetadata(node, resolution),
      };

      // 单条记录运行时校验（与任务 1 的模型校验器同一套规则）
      const validation = validateRegionRecord(record);
      if (!validation.valid) {
        validationFailures++;
        issues.push({
          severity: 'error',
          code: 'RECORD_VALIDATION_FAILED',
          message: `记录未通过 RegionRecord 校验：${validation.errors.join('；')}`,
          path: path.join(' / '),
          stage: 'record',
          rawCode: node.rawCode,
          recordId: record.id,
          context: { errors: validation.errors },
        });
      }

      if (resolution.strategy === 'explicit-mapping') {
        explicitMappingResolved++;
        if (resolution.needsReview) {
          pendingVerification++;
          issues.push({
            severity: 'warning',
            code: 'IDENTITY_MAPPING_PENDING_REVIEW',
            message: `记录通过未核验的显式身份映射（${resolution.mapping?.oldCode} → ${resolution.mapping?.newCode}）沿用旧 id，须人工核验`,
            path: path.join(' / '),
            stage: 'identity',
            rawCode: node.rawCode,
            recordId: record.id,
            context: {
              mappingId: resolution.id,
              oldCode: resolution.mapping?.oldCode,
              newCode: resolution.mapping?.newCode,
              effectiveVersion: resolution.mapping?.effectiveVersion,
              verificationStatus: resolution.mapping?.verificationStatus,
              relationConfidence: resolution.mapping?.relationConfidence,
            },
          });
        }
      }

      records.push(record);
      if (record.level === 1) byLevel.province++;
      else if (record.level === 2) byLevel.city++;
      else if (record.level === 3) byLevel.county++;
      else byLevel.town++;
      if (completeness === 'missing') missingCompleteness++;
      if (completeness === 'partial') partialCompleteness++;

      walk(node.children, record.id, path);
    }
  };

  walk(provinces, null, []);

  return {
    records,
    issues,
    registry,
    summary: {
      total: records.length,
      byLevel,
      missingCompleteness,
      partialCompleteness,
      explicitMappingResolved,
      pendingVerification,
      validationFailures,
    },
  };
}
