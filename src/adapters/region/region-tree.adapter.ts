/**
 * RegionTreeAdapter —— RegionRecord[] → RegionNode[]（第二阶段 · 任务 2）
 * ------------------------------------------------------------
 * 职责（展示投影，不修改现有 RegionNode 模型）：
 *  1. 以 RegionRecord.id 为唯一键建立索引（空代码节点也能安全处理，绝不
 *     用 code 作为 Map 键，避免空代码/重复代码键冲突）。
 *  2. 严格按 parentId 重建 children；保持输入记录顺序（先序）即官方顺序。
 *  3. 输出完全符合现有 RegionNode 类型：{ code,name,level,parentCode,type,
 *     status,children }；status 由 completeness 投影回二值语义
 *     （missing → 'missing'，其余 → 'active'）。
 *  4. 防重复/孤立/循环：
 *       - 重复 id / 重复非空 code → error 并跳过后续重复项；
 *       - parentId 不存在 → error（孤立节点不输出）；
 *       - 非省级节点 parentId=null → error（不输出）；
 *       - 父子成环 → error（环上及环子树均不输出）；
 *       - parentCode 与父记录 code 不一致 → error（仍按 parentId 挂接并保留原字段）。
 *  5. 返回 issues 供调用方判定是否无损；真实 2025 官方数据 issues 为空。
 */
import type { RegionNode, RegionStats } from '../../types/region.ts';
import type { RegionRecord } from '../../types/region-record.ts';
import type {
  AdapterIssue,
  RegionTreeAdapterResult,
  RegionTreeSummary,
} from './types.ts';

interface TreeEntry {
  rec: RegionRecord;
  node: RegionNode;
  index: number;
}

function isRecordLike(v: unknown): v is RegionRecord {
  return typeof v === 'object' && v !== null;
}

/** 主入口：源记录数组 → 展示树（省级根节点数组） */
export function adaptRecordsToTree(records: readonly RegionRecord[]): RegionTreeAdapterResult {
  const issues: AdapterIssue[] = [];
  const byId = new Map<string, TreeEntry>();
  const seenIds = new Set<string>();
  const seenCodes = new Set<string>();

  // ---------- 1. 建立 id 索引与展示节点 ----------
  for (let i = 0; i < records.length; i++) {
    const rec = records[i] as unknown;
    if (!isRecordLike(rec)) {
      issues.push({
        severity: 'error',
        code: 'TREE_RECORD_INVALID',
        message: '记录不是对象，已跳过',
        path: `records[${i}]`,
        stage: 'tree',
        context: { index: i, valueType: rec === null ? 'null' : typeof rec },
      });
      continue;
    }
    const rawId = rec.id;
    if (typeof rawId !== 'string' || rawId === '') {
      issues.push({
        severity: 'error',
        code: 'TREE_RECORD_ID_MISSING',
        message: '记录缺少 id，已跳过',
        path: rec.name || `records[${i}]`,
        stage: 'tree',
        context: { index: i },
      });
      continue;
    }
    if (seenIds.has(rawId)) {
      issues.push({
        severity: 'error',
        code: 'TREE_DUPLICATE_ID',
        message: `记录 id "${rawId}" 重复，已跳过后出现的重复项`,
        path: rec.name || rawId,
        stage: 'tree',
        recordId: rawId,
        context: { index: i },
      });
      continue;
    }
    seenIds.add(rawId);

    if (typeof rec.code === 'string' && rec.code !== '') {
      if (seenCodes.has(rec.code)) {
        issues.push({
          severity: 'error',
          code: 'TREE_DUPLICATE_CODE',
          message: `行政区划代码 ${rec.code} 重复，已跳过后出现的重复项`,
          path: rec.name || rec.code,
          stage: 'tree',
          rawCode: rec.code,
          recordId: rawId,
          context: { index: i },
        });
        continue;
      }
      seenCodes.add(rec.code);
    }

    const node: RegionNode = {
      code: rec.code,
      name: rec.name,
      level: rec.level,
      parentCode: rec.parentCode,
      type: rec.type ?? '',
      status: rec.completeness === 'missing' ? 'missing' : 'active',
      children: [],
    };
    byId.set(rawId, { rec, node, index: i });
  }

  // ---------- 2. 按 parentId 挂接 ----------
  const roots: RegionNode[] = [];
  const rootIds: string[] = [];
  const childrenById = new Map<string, string[]>();
  for (const id of byId.keys()) childrenById.set(id, []);

  for (const [id, entry] of byId) {
    const { rec, node } = entry;
    if (rec.parentId === null) {
      if (rec.level !== 1) {
        issues.push({
          severity: 'error',
          code: 'TREE_NON_PROVINCE_ROOT',
          message: `非省级节点 ${rec.name}（L${rec.level}）的 parentId 为 null，无法作为根节点输出`,
          path: rec.name || id,
          stage: 'tree',
          recordId: id,
          context: { level: rec.level, code: rec.code },
        });
        continue;
      }
      roots.push(node);
      rootIds.push(id);
      continue;
    }

    const parent = byId.get(rec.parentId);
    if (!parent) {
      issues.push({
        severity: 'error',
        code: 'TREE_ORPHAN_NODE',
        message: `节点 ${rec.name} 的 parentId "${rec.parentId}" 不存在，作为孤立节点不输出`,
        path: rec.name || id,
        stage: 'tree',
        recordId: id,
        rawCode: rec.code,
        context: { parentId: rec.parentId, parentCode: rec.parentCode },
      });
      continue;
    }

    if (rec.parentCode !== parent.rec.code) {
      issues.push({
        severity: 'error',
        code: 'TREE_PARENT_CODE_MISMATCH',
        message: `节点 ${rec.name} 的 parentCode "${rec.parentCode}" 与父记录 ${parent.rec.name} 的 code "${parent.rec.code}" 不一致（仍按 parentId 挂接并保留原字段）`,
        path: `${parent.rec.name} / ${rec.name}`,
        stage: 'tree',
        recordId: id,
        rawCode: rec.code,
        context: { parentId: rec.parentId, parentCode: rec.parentCode, parentRecordCode: parent.rec.code },
      });
    }

    parent.node.children.push(node);
    childrenById.get(rec.parentId)!.push(id);
  }

  // ---------- 3. 可达性检查（识别环与环子树） ----------
  const reachable = new Set<string>();
  const stack = [...rootIds];
  while (stack.length) {
    const id = stack.pop()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const childId of childrenById.get(id) ?? []) stack.push(childId);
  }

  const isOnCycle = (startId: string): boolean => {
    let cur: string | null = startId;
    for (let step = 0; step <= byId.size; step++) {
      const rec: RegionRecord | undefined = cur ? byId.get(cur)?.rec : undefined;
      if (!rec || rec.parentId === null) return false;
      if (!byId.has(rec.parentId)) return false;
      cur = rec.parentId;
      if (cur === startId) return true;
    }
    return false;
  };

  for (const [id, entry] of byId) {
    if (reachable.has(id)) continue;
    if (isOnCycle(id)) {
      issues.push({
        severity: 'error',
        code: 'TREE_CYCLE_DETECTED',
        message: `节点 ${entry.rec.name} 处于循环父子关系中，未输出`,
        path: entry.rec.name || id,
        stage: 'tree',
        recordId: id,
        context: { parentId: entry.rec.parentId },
      });
    } else {
      issues.push({
        severity: 'error',
        code: 'TREE_UNREACHABLE_NODE',
        message: `节点 ${entry.rec.name} 位于循环子树中无法从根到达，未输出`,
        path: entry.rec.name || id,
        stage: 'tree',
        recordId: id,
        context: { parentId: entry.rec.parentId },
      });
    }
  }

  // ---------- 4. 汇总 ----------
  const stats: RegionStats = { province: 0, city: 0, county: 0, town: 0 };
  let outputNodes = 0;
  const count = (nodes: RegionNode[]) => {
    for (const n of nodes) {
      outputNodes++;
      if (n.level === 1) stats.province++;
      else if (n.level === 2) stats.city++;
      else if (n.level === 3) stats.county++;
      else stats.town++;
      count(n.children);
    }
  };
  count(roots);

  const summary: RegionTreeSummary = {
    inputRecords: records.length,
    outputNodes,
    provinces: roots.length,
    city: stats.city,
    county: stats.county,
    town: stats.town,
    skipped: records.length - outputNodes,
  };

  return { provinces: roots, issues, summary };
}
