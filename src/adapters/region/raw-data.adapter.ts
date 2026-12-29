/**
 * RawDataAdapter —— 官方原始数据 → NormalizedRawNode[]（第二阶段 · 任务 2）
 * ------------------------------------------------------------
 * 职责：
 *  1. 解析官方三级树（省/地/县）+ 乡级缓存，拼装完整四级结构。
 *  2. 保留原始代码/名称/类型/级别；代码补零（省 2→6、地 4→6、乡级不足 9 位左补 0）。
 *  3. 识别「资料暂缺」/空代码节点（code=''、status='missing'、metadata.missingCode）。
 *  4. 建立 parentCode 关联（省级指向全国根 100000），校验代码前缀与层级关系。
 *  5. 挂接乡级：全部 L3 节点 + 不设区地级市（L2 无下级）；官方空数组记为
 *     noTownshipData（真实建制），缓存缺失/非法/孤立均显式告警或报错。
 *  6. 重复代码节点显式报错并跳过（不静默保留重复身份）。
 *  7. 所有无法识别的数据都产生 AdapterIssue，不静默丢弃。
 *
 * 输出 NormalizedRawNode 不依赖 Vue，供 region-record.adapter.ts 继续转换。
 */
import { NATIONAL_ROOT_CODE } from '../../types/region-record.ts';
import type { RegionLevel, RegionStats } from '../../types/region.ts';
import type {
  AdapterIssue,
  NormalizedRawNode,
  RawDataAdapterOptions,
  RawDataAdapterResult,
  RawOfficialNode,
  RawOfficialTreeInput,
  RawSourceInfo,
} from './types.ts';

const ROOT_PATH = '(raw-tree)';
const UNNAMED = '(未命名)';

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asDisplayName(name: string): string {
  return name.trim() ? name : UNNAMED;
}

function pathLabel(path: readonly string[]): string {
  return path.length ? path.join(' / ') : ROOT_PATH;
}

/** 子级代码应共享的父级前缀（考虑代码补零与省直辖县级 90 段） */
export function expectedChildCodePrefix(
  parentLevel: RegionLevel,
  parentCode: string,
  childLevel: RegionLevel
): string {
  if (!parentCode) return '';
  if (childLevel === 4) return parentCode.slice(0, 6);
  if (childLevel === 3 && parentLevel === 2) return parentCode.slice(0, 4);
  return parentCode.slice(0, 2);
}

type CodeNormalizeResult = { code: string; padded: boolean } | { error: string };

/**
 * 官方树代码补零：
 *  - 省（L1）/ 地（L2）官方 trimCode 形式为 2/4 位，右侧补 0 至 6 位；
 *  - 县（L3）必须为 6 位；乡（L4）必须为 9 位（不做臆测性补位，避免伪造代码）。
 */
export function normalizeOfficialCode(rawCode: string, level: RegionLevel): CodeNormalizeResult {
  if (!/^\d+$/.test(rawCode)) return { error: '代码不是纯数字' };
  if (level === 1 || level === 2) {
    if (rawCode.length > 6) return { error: '省/地代码超过 6 位' };
    return { code: rawCode.padEnd(6, '0'), padded: rawCode.length < 6 };
  }
  if (level === 3) {
    if (rawCode.length !== 6) return { error: '县级代码必须为 6 位' };
    return { code: rawCode, padded: false };
  }
  if (rawCode.length !== 9) return { error: '乡级代码必须为 9 位' };
  return { code: rawCode, padded: false };
}

/** 收集需要挂接乡级的目标：全部县级节点 + 不设区地级市（L2 无下级） */
interface TownshipTarget {
  node: NormalizedRawNode;
  path: string[];
}

function collectTownshipTargets(
  nodes: NormalizedRawNode[],
  parentPath: string[],
  out: TownshipTarget[]
): void {
  for (const n of nodes) {
    const path = [...parentPath, asDisplayName(n.name)];
    if (n.children.length === 0 && (n.level === 3 || n.level === 2)) {
      out.push({ node: n, path });
    }
    collectTownshipTargets(n.children, path, out);
  }
}

function countStats(nodes: NormalizedRawNode[]): { stats: RegionStats; total: number } {
  const stats: RegionStats = { province: 0, city: 0, county: 0, town: 0 };
  let total = 0;
  const walk = (list: NormalizedRawNode[]) => {
    for (const n of list) {
      total++;
      if (n.level === 1) stats.province++;
      else if (n.level === 2) stats.city++;
      else if (n.level === 3) stats.county++;
      else stats.town++;
      walk(n.children);
    }
  };
  walk(nodes);
  return { stats, total };
}

/**
 * 主入口：官方原始数据 → 规范化四级原始树。
 * 纯函数（不修改入参对象；返回新构造的树）。
 */
export function adaptRawData(
  input: RawOfficialTreeInput,
  options: RawDataAdapterOptions
): RawDataAdapterResult {
  const issues: AdapterIssue[] = [];
  const source: RawSourceInfo = options.source;

  // ---------- 1. 解析输入根 ----------
  let rawProvinces: RawOfficialNode[] = [];
  if (Array.isArray(input)) {
    rawProvinces = input;
  } else if (
    isPlainObject(input) &&
    isPlainObject(input.data) &&
    Array.isArray(input.data.children)
  ) {
    rawProvinces = input.data.children;
  } else {
    issues.push({
      severity: 'error',
      code: 'RAW_TREE_INVALID',
      message: '官方原始树结构无法识别：缺少 data.children 数组',
      path: ROOT_PATH,
      stage: 'raw-data',
    });
  }

  // ---------- 2. 递归规范化官方树 ----------
  const normalizeNode = (
    raw: unknown,
    parent: NormalizedRawNode | null,
    parentPath: string[]
  ): NormalizedRawNode | null => {
    if (!isPlainObject(raw)) {
      issues.push({
        severity: 'error',
        code: 'RAW_NODE_INVALID',
        message: '原始节点不是对象，无法映射',
        path: pathLabel(parentPath),
        stage: 'raw-data',
        context: { valueType: raw === null ? 'null' : typeof raw },
      });
      return null;
    }

    const rawNode = raw as RawOfficialNode;
    const name = typeof rawNode.name === 'string'
      ? rawNode.name
      : rawNode.name == null
        ? ''
        : String(rawNode.name);
    const currentPath = [...parentPath, asDisplayName(name)];

    if (!name.trim()) {
      issues.push({
        severity: 'error',
        code: 'RAW_NAME_MISSING',
        message: '原始节点缺少名称（保留空名称继续转换，不编造名称）',
        path: pathLabel(currentPath),
        stage: 'raw-data',
        rawCode: rawNode.code == null ? undefined : String(rawNode.code),
      });
    }

    const rawLevel = rawNode.level;
    if (!(rawLevel === 1 || rawLevel === 2 || rawLevel === 3 || rawLevel === 4)) {
      issues.push({
        severity: 'error',
        code: 'RAW_LEVEL_INVALID',
        message: `原始节点级别非法（${String(rawLevel)}），无法映射该节点及其子树`,
        path: pathLabel(currentPath),
        stage: 'raw-data',
        rawCode: rawNode.code == null ? undefined : String(rawNode.code),
        context: { rawLevel, rawName: rawNode.name, rawType: rawNode.type },
      });
      return null;
    }
    const level: RegionLevel = rawLevel;

    if (parent === null && level !== 1) {
      issues.push({
        severity: 'error',
        code: 'RAW_ROOT_LEVEL_UNEXPECTED',
        message: `根节点级别应为 1（省级），实际为 ${level}`,
        path: pathLabel(currentPath),
        stage: 'raw-data',
        rawCode: rawNode.code == null ? undefined : String(rawNode.code),
      });
    }

    const rawCode = rawNode.code == null ? '' : String(rawNode.code).trim();
    const isMissingCode = rawCode === '' || rawCode === '资料暂缺';
    let code = '';
    let codePadded = false;

    if (isMissingCode) {
      issues.push({
        severity: 'info',
        code: 'RAW_CODE_MISSING',
        message:
          rawCode === '资料暂缺'
            ? '官方数据标注「资料暂缺」，代码置空并按 missing 完整性记录'
            : '官方代码为空，按资料暂缺处理',
        path: pathLabel(currentPath),
        stage: 'raw-data',
        rawCode,
      });
    } else {
      const normalized = normalizeOfficialCode(rawCode, level);
      if ('error' in normalized) {
        issues.push({
          severity: 'error',
          code: 'RAW_CODE_INVALID',
          message: `行政区划代码 "${rawCode}" 非法（${normalized.error}），无法映射该节点及其子树`,
          path: pathLabel(currentPath),
          stage: 'raw-data',
          rawCode,
          context: { level },
        });
        return null;
      }
      code = normalized.code;
      codePadded = normalized.padded;
    }

    const rawType = typeof rawNode.type === 'string'
      ? rawNode.type
      : rawNode.type == null
        ? ''
        : String(rawNode.type);
    const typeMissing = rawType === '';
    if (typeMissing && level < 4) {
      issues.push({
        severity: 'warning',
        code: 'RAW_TYPE_MISSING',
        message: `省/地/县节点缺少建制类型（type）`,
        path: pathLabel(currentPath),
        stage: 'raw-data',
        rawCode,
      });
    }

    const parentCode = parent ? parent.code : NATIONAL_ROOT_CODE;

    // 代码前缀一致性（父级代码为空/资料暂缺时无法校验，跳过）
    if (parent && code && parent.code) {
      const expected = expectedChildCodePrefix(parent.level, parent.code, level);
      if (!code.startsWith(expected)) {
        issues.push({
          severity: 'error',
          code: 'RAW_CODE_PREFIX_MISMATCH',
          message: `代码 ${code} 与父级 ${parent.code}（${parent.name}）的层级前缀不一致，期望前缀 ${expected}`,
          path: pathLabel(currentPath),
          stage: 'raw-data',
          rawCode,
          context: { parentCode: parent.code, parentLevel: parent.level, expectedPrefix: expected },
        });
      }
    }

    const node: NormalizedRawNode = {
      code,
      rawCode,
      name,
      level,
      parentCode,
      type: rawType,
      status: isMissingCode ? 'missing' : 'active',
      children: [],
      origin: 'official-tree',
      metadata: {
        rawCode,
        rawLevel,
        rawType,
        origin: 'official-tree',
        codePadded,
        ...(typeMissing ? { typeMissing: true } : {}),
        ...(isMissingCode ? { missingCode: true } : {}),
      },
    };

    const childrenRaw = rawNode.children;
    if (childrenRaw != null && !Array.isArray(childrenRaw)) {
      issues.push({
        severity: 'error',
        code: 'RAW_CHILDREN_INVALID',
        message: '原始节点的 children 不是数组，已按无下级处理',
        path: pathLabel(currentPath),
        stage: 'raw-data',
        rawCode,
        context: { childrenType: typeof childrenRaw },
      });
    } else if (Array.isArray(childrenRaw)) {
      for (const childRaw of childrenRaw) {
        const child = normalizeNode(childRaw, node, currentPath);
        if (child) node.children.push(child);
      }
    }
    return node;
  };

  let provinces: NormalizedRawNode[] = [];
  for (const rawProvince of rawProvinces) {
    const node = normalizeNode(rawProvince, null, []);
    if (node) provinces.push(node);
  }

  // ---------- 3. 去重（非空代码全局唯一；空代码节点不参与代码去重） ----------
  const dedupeByCode = (
    nodes: NormalizedRawNode[],
    parentPath: string[],
    seen: Map<string, string>
  ): NormalizedRawNode[] => {
    const out: NormalizedRawNode[] = [];
    for (const n of nodes) {
      const path = [...parentPath, asDisplayName(n.name)];
      if (n.code !== '') {
        const firstPath = seen.get(n.code);
        if (firstPath !== undefined) {
          issues.push({
            severity: 'error',
            code: 'RAW_DUPLICATE_CODE',
            message: `行政区划代码 ${n.code} 重复（首次出现在 ${firstPath}），已跳过该重复节点及其子树`,
            path: pathLabel(path),
            stage: 'raw-data',
            rawCode: n.rawCode,
            context: { code: n.code, firstPath },
          });
          continue;
        }
        seen.set(n.code, pathLabel(path));
      }
      n.children = dedupeByCode(n.children, path, seen);
      out.push(n);
    }
    return out;
  };
  provinces = dedupeByCode(provinces, [], new Map());

  // ---------- 4. 挂接乡级缓存 ----------
  const rawCache = options.townships;
  let cache: Record<string, unknown> = {};
  if (rawCache == null) {
    cache = {};
  } else if (isPlainObject(rawCache)) {
    cache = rawCache;
  } else {
    issues.push({
      severity: 'error',
      code: 'RAW_TOWNSHIP_CACHE_INVALID',
      message: '乡级缓存不是对象，视为空缓存',
      path: 'townships',
      stage: 'raw-data',
    });
  }

  const targets: TownshipTarget[] = [];
  collectTownshipTargets(provinces, [], targets);
  const targetCodes = new Set<string>(targets.map((t) => t.node.code).filter(Boolean));
  const emptyKeys: string[] = [];
  const missingKeys: string[] = [];
  const orphanKeys: string[] = [];
  let matchedKeys = 0;

  for (const target of targets) {
    const node = target.node;
    const key = node.code;
    if (!key) {
      issues.push({
        severity: 'warning',
        code: 'TOWNSHIP_TARGET_NO_CODE',
        message: '目标父级代码为空，无法查询乡级数据',
        path: pathLabel(target.path),
        stage: 'raw-data',
      });
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(cache, key)) {
      missingKeys.push(key);
      node.metadata.townshipCacheStatus = 'missing';
      issues.push({
        severity: 'warning',
        code: 'TOWNSHIP_CACHE_MISSING',
        message: `乡级缓存缺少键 ${key}，无法区分「官方无乡级」与「抓取缺失」，已标记待复核`,
        path: pathLabel(target.path),
        stage: 'raw-data',
        rawCode: key,
        context: { cacheKey: key },
      });
      continue;
    }

    const entries = cache[key];
    if (!Array.isArray(entries)) {
      node.metadata.townshipCacheStatus = 'invalid';
      issues.push({
        severity: 'error',
        code: 'TOWNSHIP_CACHE_VALUE_INVALID',
        message: `乡级缓存键 ${key} 的值不是数组，无法挂接`,
        path: pathLabel(target.path),
        stage: 'raw-data',
        rawCode: key,
        context: { valueType: entries === null ? 'null' : typeof entries },
      });
      continue;
    }

    matchedKeys++;
    if (entries.length === 0) {
      emptyKeys.push(key);
      node.metadata.townshipCacheStatus = 'empty';
      if (node.level === 3) {
        // 官方返回空数组：无乡级下级的真实建制（如龙港市、三亚各区）
        node.metadata.noTownshipData = true;
      } else {
        issues.push({
          severity: 'warning',
          code: 'TOWNSHIP_EMPTY_FOR_CHILDLESS_CITY',
          message: '不设区地级市的乡级缓存为空数组，该地级节点将无任何下级',
          path: pathLabel(target.path),
          stage: 'raw-data',
          rawCode: key,
        });
      }
      continue;
    }

    node.metadata.townshipCacheStatus = 'present';
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const entryPath = `townships[${key}][${i}]`;
      if (!isPlainObject(entry)) {
        issues.push({
          severity: 'error',
          code: 'TOWNSHIP_ENTRY_INVALID',
          message: `乡级缓存条目不是对象，已跳过`,
          path: `${pathLabel(target.path)} → ${entryPath}`,
          stage: 'raw-data',
          rawCode: key,
        });
        continue;
      }
      const name = typeof entry.name === 'string'
        ? entry.name
        : entry.name == null
          ? ''
          : String(entry.name);
      if (!name.trim()) {
        issues.push({
          severity: 'error',
          code: 'TOWNSHIP_NAME_MISSING',
          message: '乡级条目缺少名称，已跳过（不编造名称）',
          path: `${pathLabel(target.path)} → ${entryPath}`,
          stage: 'raw-data',
          context: { key, index: i },
        });
        continue;
      }
      const rawCode = entry.code == null ? '' : String(entry.code).trim();
      const normalized = normalizeOfficialCode(rawCode, 4);
      if ('error' in normalized) {
        issues.push({
          severity: 'error',
          code: 'TOWNSHIP_CODE_INVALID',
          message: `乡级代码 "${rawCode}" 非法（${normalized.error}），已跳过`,
          path: `${pathLabel(target.path)} → ${entryPath}`,
          stage: 'raw-data',
          rawCode,
          context: { name, key, index: i },
        });
        continue;
      }
      const townCode = normalized.code;
      if (!townCode.startsWith(key)) {
        issues.push({
          severity: 'error',
          code: 'TOWNSHIP_PARENT_MISMATCH',
          message: `乡级代码 ${townCode}（${name}）不以父级代码 ${key} 开头，仍按缓存键挂接但标记错误`,
          path: `${pathLabel(target.path)} → ${name}`,
          stage: 'raw-data',
          rawCode,
          context: { parentCode: key, name, index: i },
        });
      }
      const town: NormalizedRawNode = {
        code: townCode,
        rawCode,
        name,
        level: 4,
        parentCode: key,
        type: '',
        status: 'active',
        children: [],
        origin: 'township-cache',
        metadata: {
          rawCode,
          rawLevel: 4,
          rawType: '',
          origin: 'township-cache',
          codePadded: normalized.padded,
          typeMissing: true,
        },
      };
      node.children.push(town);
    }
  }

  // 缓存中存在但没有任何目标父级使用 → 显式告警（不静默丢弃）
  for (const key of Object.keys(cache)) {
    if (!targetCodes.has(key)) {
      orphanKeys.push(key);
      issues.push({
        severity: 'warning',
        code: 'TOWNSHIP_CACHE_ORPHAN_KEY',
        message: `乡级缓存键 ${key} 未匹配到任何县级/不设区地级市目标，未挂接`,
        path: `townships[${key}]`,
        stage: 'raw-data',
        rawCode: key,
        context: { cacheKey: key },
      });
    }
  }

  // 挂接后再次去重（防止乡级缓存内部或与树中已有节点代码重复）
  provinces = dedupeByCode(provinces, [], new Map());

  // ---------- 5. 汇总 ----------
  const { stats, total } = countStats(provinces);
  const missingCodeNodes: Array<{ name: string; level: RegionLevel }> = [];
  const noTownshipCounties: Array<{ code: string; name: string }> = [];
  let townshipAttached = 0;
  const walkSummary = (nodes: NormalizedRawNode[]) => {
    for (const n of nodes) {
      if (n.status === 'missing' || n.metadata.missingCode) {
        missingCodeNodes.push({ name: n.name, level: n.level });
      }
      if (n.metadata.noTownshipData) {
        noTownshipCounties.push({ code: n.code, name: n.name });
      }
      if (n.level === 4 && n.origin === 'township-cache') townshipAttached++;
      walkSummary(n.children);
    }
  };
  walkSummary(provinces);

  return {
    provinces,
    issues,
    source,
    summary: {
      totalNodes: total,
      stats,
      missingCodeNodes,
      noTownshipCounties,
      townshipTargets: targets.length,
      townshipMatchedKeys: matchedKeys,
      townshipEmptyKeys: [...emptyKeys].sort(),
      townshipMissingKeys: [...missingKeys].sort(),
      townshipOrphanKeys: [...orphanKeys].sort(),
      townshipAttached,
    },
  };
}
