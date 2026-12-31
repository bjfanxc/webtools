/**
 * 身份映射登记与人工核验回写 CLI（第四阶段 · 历史数据闭环）
 * ------------------------------------------------------------
 * 管理 public/data/registry/identity-map.json 中的跨版本显式映射（代码变更等），
 * 并在 data-archive/identity-review-log.jsonl 追加不可变核验审计日志。
 *
 * 红线：
 *  - 新增映射默认 verificationStatus='pending'，绝不自动 verified；
 *  - 核验回写必须提供 --reviewer 与 --evidence；
 *  - uncertain 置信度禁止改为 verified。
 *
 * 用法：
 *   npm run review-identity -- --list [--status=pending|verified|rejected]
 *   npm run review-identity -- --register --from=旧码 --to=新码 --effective=Xzqh20261231 --reason=说明 [--evidence=依据] [--confidence=probable|confirmed|uncertain]
 *   npm run review-identity -- --review --old=旧码 --new=新码 --effective=Xzqh20261231 --status=verified|rejected --reviewer=审核人 --evidence=依据 [--confidence=confirmed|probable] [--note=备注]
 * 可选覆盖路径（供测试沙箱使用）：
 *   --identity=path/to/identity-map.json --log=path/to/review-log.jsonl
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RegionIdentityRegistry } from '../src/adapters/region/identity.ts';
import type { IdentityRegistrySnapshot } from '../src/adapters/region/identity-types.ts';
import { applyIdentityReview } from '../src/utils/governance.ts';
import type { RegionLevel as LevelType } from '../src/types/region.ts';
import type { RelationConfidence as ConfidenceType } from '../src/types/region-change.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_IDENTITY = path.join(ROOT, 'public', 'data', 'registry', 'identity-map.json');
const DEFAULT_LOG = path.join(ROOT, 'data-archive', 'identity-review-log.jsonl');

function getArg(flag: string): string | undefined {
  const prefix = `${flag}=`;
  const hit = process.argv.slice(2).find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

function hasFlag(flag: string): boolean {
  return process.argv.slice(2).includes(flag);
}

function readSnapshot(file: string): IdentityRegistrySnapshot {
  if (!fs.existsSync(file)) {
    throw new Error(`找不到身份注册表文件：${file}`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf-8')) as IdentityRegistrySnapshot;
}

function writeAtomic(file: string, snapshot: IdentityRegistrySnapshot): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(snapshot), 'utf-8');
  fs.renameSync(tmp, file);
}

function appendAudit(logFile: string, record: unknown): void {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.appendFileSync(logFile, JSON.stringify(record) + '\n', 'utf-8');
}

function parseLevel(v: string | undefined): LevelType | undefined {
  if (!v) return undefined;
  const n = Number(v);
  if (n === 1 || n === 2 || n === 3 || n === 4) return n;
  throw new Error(`级别非法：${v}（仅允许 1-4）`);
}

function main(): void {
  const identityFile = path.resolve(getArg('--identity') ?? DEFAULT_IDENTITY);
  const logFile = path.resolve(getArg('--log') ?? DEFAULT_LOG);

  if (hasFlag('--list')) {
    const snap = readSnapshot(identityFile);
    const registry = RegionIdentityRegistry.fromSnapshot(snap);
    const statusFilter = getArg('--status');
    const items = registry
      .listMappings()
      .filter((m) => !statusFilter || m.verificationStatus === statusFilter);
    console.log(`身份绑定 ${registry.bindingCount} 条，显式映射 ${registry.mappingCount} 条（当前筛选 ${items.length} 条）`);
    for (const m of items) {
      console.log(
        `  ${m.oldCode} → ${m.newCode} (eff=${m.effectiveVersion}, id=${m.id}, ` +
          `conf=${m.relationConfidence}, status=${m.verificationStatus}) · ${m.reason}` +
          (m.officialEvidence ? ` [依据: ${m.officialEvidence}]` : '')
      );
    }
    return;
  }

  if (hasFlag('--register')) {
    const fromCode = getArg('--from') ?? '';
    const toCode = getArg('--to') ?? '';
    const effectiveVersion = getArg('--effective') ?? '';
    const reason = getArg('--reason') ?? '';
    const officialEvidence = getArg('--evidence');
    const relationConfidence = getArg('--confidence') as ConfidenceType | undefined;
    const fromLevel = parseLevel(getArg('--from-level'));
    const toLevel = parseLevel(getArg('--to-level'));

    const snap = readSnapshot(identityFile);
    const registry = RegionIdentityRegistry.fromSnapshot(snap);
    // 严格守住红线：CLI 新增映射一律默认 pending，必须经人工 --review 才可升为 verified
    const created = registry.registerIdentityMapping({
      fromCode,
      toCode,
      effectiveVersion,
      reason,
      officialEvidence,
      relationConfidence,
      verificationStatus: 'pending',
      fromLevel,
      toLevel,
    });
    const nextSnap = registry.toSnapshot();
    writeAtomic(identityFile, nextSnap);
    appendAudit(logFile, {
      action: 'register',
      at: new Date().toISOString(),
      mapping: created,
    });
    console.log(`✔ 已登记待核验映射：${created.oldCode} → ${created.newCode}（id=${created.id}, status=pending）`);
    return;
  }

  if (hasFlag('--review')) {
    const oldCode = getArg('--old') ?? '';
    const newCode = getArg('--new') ?? '';
    const effectiveVersion = getArg('--effective') ?? '';
    const status = getArg('--status') as 'verified' | 'rejected';
    const reviewer = getArg('--reviewer') ?? '';
    const officialEvidence = getArg('--evidence') ?? '';
    const relationConfidence = getArg('--confidence') as ConfidenceType | undefined;
    const note = getArg('--note');

    const snap = readSnapshot(identityFile);
    const res = applyIdentityReview(snap, {
      oldCode,
      newCode,
      effectiveVersion,
      verificationStatus: status,
      reviewer,
      officialEvidence,
      relationConfidence,
      note,
    });
    writeAtomic(identityFile, res.snapshot);
    appendAudit(logFile, {
      action: 'review',
      ...res.auditRecord,
    });
    console.log(
      `✔ 核验完成：${res.updated.oldCode} → ${res.updated.newCode} ` +
        `(${res.previous.verificationStatus} → ${res.updated.verificationStatus}, ` +
        `conf=${res.updated.relationConfidence})`
    );
    console.log(`  审计日志已追加：${logFile}`);
    return;
  }

  console.log(`用法：
  npm run review-identity -- --list [--status=pending|verified|rejected]
  npm run review-identity -- --register --from=旧码 --to=新码 --effective=Xzqh20261231 --reason=说明 [--evidence=依据] [--confidence=probable|confirmed|uncertain]
  npm run review-identity -- --review --old=旧码 --new=新码 --effective=Xzqh20261231 --status=verified|rejected --reviewer=审核人 --evidence=依据 [--confidence=confirmed|probable] [--note=备注]`);
}

try {
  main();
} catch (err) {
  console.error(`✘ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
