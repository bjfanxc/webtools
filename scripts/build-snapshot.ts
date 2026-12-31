/**
 * 年度快照构建 CLI（第三阶段 · 任务 1）
 * ------------------------------------------------------------
 * 用法：
 *   npm run build-snapshot                     # 用真实官方原始数据构建（versionId 取 dataAsOf 年份）
 *   npm run build-snapshot -- --version-id 2025 --description "..."
 *   npm run build-snapshot -- --clean-staging  # 仅清理中断遗留的临时目录
 *   npm run build-snapshot -- --repair         # 修复"目录已发布但注册表缺失"的中断状态
 *
 * 安全：版本目录已存在 / 官方版本已导入 → 拒绝；失败不注册、不留半成品。
 * 现有 public/data/region-data.json 与抓取脚本只读，绝不修改。
 */
import {
  buildSnapshot,
  cleanupStaging,
  repairRegistry,
  PROJECT_ROOT,
} from './lib/snapshot-builder.ts';

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const args: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args[key] = next;
      i++;
    } else {
      args[key] = true;
    }
  }
  return args;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const root = typeof args.root === 'string' ? args.root : PROJECT_ROOT;

  if (args['clean-staging']) {
    const removed = cleanupStaging(root);
    console.log(JSON.stringify({ action: 'clean-staging', removed }, null, 2));
    return;
  }
  if (args.repair) {
    const repaired = repairRegistry(root);
    console.log(JSON.stringify({ action: 'repair', repaired }, null, 2));
    return;
  }

  const result = buildSnapshot({
    rootDir: root,
    versionId: typeof args['version-id'] === 'string' ? args['version-id'] : undefined,
    description: typeof args.description === 'string' ? args.description : undefined,
  });
  console.log(
    JSON.stringify(
      {
        action: 'build-snapshot',
        versionId: result.versionId,
        version: result.manifest.version,
        dataAsOf: result.manifest.dataAsOf,
        publishedAt: result.manifest.publishedAt,
        importedAt: result.manifest.importedAt,
        recordCount: result.recordCount,
        levelStats: result.levelStats,
        checksum: result.manifest.checksum,
        files: result.manifest.files,
        archiveFiles: result.manifest.archiveFiles.map((a) => a.path),
        issues: {
          errors: result.issues.filter((i) => i.severity === 'error').length,
          warnings: result.issues.filter((i) => i.severity === 'warning').length,
          infos: result.issues.filter((i) => i.severity === 'info').length,
        },
        elapsedMs: result.elapsedMs,
      },
      null,
      2
    )
  );
}

try {
  main();
} catch (err) {
  console.error(`构建失败: ${(err as Error).message}`);
  process.exit(1);
}