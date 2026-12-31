/**
 * 官方声明变更登记 CLI（第四阶段 · 历史数据闭环）
 * ------------------------------------------------------------
 * 维护 public/data/registry/declared-changes.json（合并/拆分/代码变更等官方声明依据）。
 * 浏览器端 /compare 只读加载该注册表，所有写入必须经本 CLI 校验后原子落盘。
 *
 * 用法：
 *   npm run register-change -- --verify
 *   npm run register-change -- --list [--old=2024 --new=2025]
 *   npm run register-change -- --add path/to/changes.json [--by=登记人]
 * 可选覆盖文件路径（供测试沙箱使用）：
 *   --file=path/to/declared-changes.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DECLARED_CHANGES_SCHEMA_VERSION,
  appendDeclaredChange,
  filterDeclaredChangesForPair,
  validateDeclaredChangesRegistry,
  type DeclaredChangeInput,
  type DeclaredChangesRegistry,
} from '../src/utils/governance.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_FILE = path.join(ROOT, 'public', 'data', 'registry', 'declared-changes.json');

function getArg(flag: string): string | undefined {
  const prefix = `${flag}=`;
  const hit = process.argv.slice(2).find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

function getPositionalAfter(flag: string): string | undefined {
  const args = process.argv.slice(2);
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length && !args[idx + 1].startsWith('--')) {
    return args[idx + 1];
  }
  return undefined;
}

function hasFlag(flag: string): boolean {
  return process.argv.slice(2).includes(flag);
}

function readRegistry(file: string): DeclaredChangesRegistry {
  if (!fs.existsSync(file)) {
    return {
      schemaVersion: DECLARED_CHANGES_SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      entries: [],
    };
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as DeclaredChangesRegistry;
  const errs = validateDeclaredChangesRegistry(raw);
  if (errs.length) {
    throw new Error(`声明注册表非法（${file}）：\n  - ${errs.join('\n  - ')}`);
  }
  return raw;
}

function writeAtomic(file: string, obj: DeclaredChangesRegistry): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmp, file);
}

function main(): void {
  const file = path.resolve(getArg('--file') ?? DEFAULT_FILE);

  if (hasFlag('--verify')) {
    const reg = readRegistry(file);
    console.log(`✔ 声明注册表校验通过：${reg.entries.length} 条记录（${file}）`);
    return;
  }

  if (hasFlag('--list')) {
    const reg = readRegistry(file);
    const oldVer = getArg('--old');
    const newVer = getArg('--new');
    const items =
      oldVer && newVer ? filterDeclaredChangesForPair(reg, oldVer, newVer) : reg.entries;
    if (!items.length) {
      console.log('暂无符合条件的官方声明变更记录。');
      return;
    }
    for (const e of items) {
      console.log(
        `[${e.id}] ${e.oldVersionId}->${e.newVersionId} ${e.changeType} ` +
          `old=[${e.oldCodes.join(',')}] new=[${e.newCodes.join(',')}] ` +
          `conf=${e.relationConfidence ?? 'confirmed'} status=${e.verificationStatus ?? 'pending'} ` +
          `ev=${e.evidence.length}`
      );
    }
    return;
  }

  const addFile = getArg('--add') ?? getPositionalAfter('--add');
  if (addFile) {
    const srcPath = path.resolve(addFile);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`找不到输入文件：${srcPath}`);
    }
    const payload = JSON.parse(fs.readFileSync(srcPath, 'utf-8')) as unknown;
    const list = (Array.isArray(payload) ? payload : [payload]) as DeclaredChangeInput[];
    const by = getArg('--by');
    let reg = readRegistry(file);
    const addedIds: string[] = [];
    for (const rawItem of list) {
      const item: DeclaredChangeInput = by && !rawItem.registeredBy ? { ...rawItem, registeredBy: by } : rawItem;
      const res = appendDeclaredChange(reg, item);
      reg = res.registry;
      addedIds.push(res.entry.id);
    }
    writeAtomic(file, reg);
    console.log(`✔ 已登记 ${addedIds.length} 条官方声明变更：${addedIds.join(', ')}`);
    console.log(`  文件：${file}`);
    return;
  }

  console.log(`用法：
  npm run register-change -- --verify
  npm run register-change -- --list [--old=2024 --new=2025]
  npm run register-change -- --add path/to/changes.json [--by=登记人]
  可选：--file=path/to/declared-changes.json`);
}

try {
  main();
} catch (err) {
  console.error(`✘ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
