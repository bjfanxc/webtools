/**
 * 快照测试沙箱：在系统临时目录复制真实官方文件，
 * 所有构建/篡改/恢复测试都在沙箱内进行，绝不触碰真实 public/data。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { PROJECT_ROOT } from '../../scripts/lib/region-data-adapter.ts';

const REAL_FILES = [
  path.join('scripts', 'xzqh_level3_raw.json'),
  path.join('scripts', 'townships-cache.json'),
  path.join('public', 'data', 'region-data.json'),
];

export function createSandbox(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'region-snapshot-test-'));
  for (const rel of REAL_FILES) {
    const dst = path.join(dir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(PROJECT_ROOT, rel), dst);
  }
  return dir;
}

export function disposeSandbox(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

export function sha256(buf: Buffer | string): string {
  // 独立实现（node:crypto），用于交叉验证构建器的校验和
  return crypto.createHash('sha256').update(buf).digest('hex');
}