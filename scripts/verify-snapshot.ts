/**
 * 快照独立校验 CLI（第三阶段 · 任务 1）
 * ------------------------------------------------------------
 * 用法：
 *   npm run verify-snapshot              # 校验注册表中全部版本
 *   npm run verify-snapshot -- 2025      # 校验指定版本
 * 校验完全独立于构建过程：重读文件、重算 SHA-256、重算统计、
 * 逐条模型校验、逐节点树比对、注册表与归档一致性。
 */
import {
  loadRegistry,
  verifySnapshot,
  listVersionDirs,
  PROJECT_ROOT,
} from './lib/snapshot-builder.ts';

function main(): void {
  const root = PROJECT_ROOT;
  const arg = process.argv[2];
  let targets: string[];
  if (arg && !arg.startsWith('--')) {
    targets = [arg];
  } else {
    const reg = loadRegistry(root);
    targets = reg ? reg.versions.map((v) => v.versionId) : listVersionDirs(root);
  }
  if (!targets.length) {
    console.log('没有可校验的版本。');
    return;
  }
  let allValid = true;
  for (const vid of targets) {
    const result = verifySnapshot(root, vid);
    const passed = result.checks.filter((c) => c.ok).length;
    console.log(
      `${result.valid ? '✔' : '✘'} 版本 ${vid}: ${passed}/${result.checks.length} 项检查通过` +
        (result.manifest ? `（${result.manifest.version}，${result.manifest.recordCount} 条记录）` : '')
    );
    for (const c of result.checks) {
      if (!c.ok) console.log(`    ✘ ${c.name}${c.detail ? ` :: ${c.detail}` : ''}`);
    }
    if (!result.valid) allValid = false;
  }
  if (!allValid) process.exit(1);
  console.log('全部版本校验通过 ✔');
}

main();