/**
 * 版本加载测试基础设施（第三阶段 · 任务 2）
 * - 磁盘字节客户端：复现浏览器 fetch 链路（含 404 / 篡改注入），Node 可跑全链路校验
 * - 沙箱：系统临时目录复制真实 2025 快照 + 注册表 + legacy 数据；
 *   另建明确标注的"测试夹具版本"（由真实 2025 投影树复制改标，非真实历史年度数据），
 *   仅用于切换/失败路径 mechanics 测试，绝不触碰真实 public/data。
 * - 异步断言套件：与 tests/adapters/_harness.ts 输出风格一致
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { HttpFetchError, VersionLoadError, type HttpBufferClient } from '../../src/services/version-loader.ts';
import type { SnapshotManifest, VersionRegistry, VersionRegistryEntry } from '../../src/types/region-snapshot.ts';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function sha256(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export interface DiskClientOptions {
  /** url 包含 key 时对返回字节做篡改（模拟传输/磁盘篡改） */
  tamper?: Map<string, (buf: Buffer) => Buffer>;
  /** url 包含任一 key 时模拟 404 */
  block?: Set<string>;
}

export interface DiskClient extends HttpBufferClient {
  calls: string[];
}

export function createDiskClient(publicRoot: string, opts: DiskClientOptions = {}): DiskClient {
  const calls: string[] = [];
  return {
    calls,
    async getBuffer(url: string): Promise<ArrayBuffer> {
      calls.push(url);
      for (const key of opts.block ?? []) {
        if (url.includes(key)) throw new HttpFetchError(url, 404);
      }
      const rel = url.replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '');
      const file = path.join(publicRoot, rel);
      if (!fs.existsSync(file)) throw new HttpFetchError(url, 404);
      let buf = fs.readFileSync(file);
      for (const [key, fn] of opts.tamper ?? []) {
        if (url.includes(key)) buf = fn(buf);
      }
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    },
  };
}

/** 同长度单字节翻转：字节数不变、SHA-256 必变 */
export function flipByte(buf: Buffer): Buffer {
  const out = Buffer.from(buf);
  out[Math.floor(out.length / 2)] ^= 0xff;
  return out;
}

export interface VersionSandbox {
  root: string;
  publicRoot: string;
  registry: VersionRegistry;
  dispose(): void;
}

/**
 * 夹具版本：复制真实 2025 投影树字节，manifest 改标年度/版本号并按需变异，
 * 注册表条目 checksum / manifestChecksum 全部重算。description 明确标注非真实年度数据。
 */
function addFixture(
  publicRoot: string,
  registry: VersionRegistry,
  baseManifest: SnapshotManifest,
  versionId: string,
  mutate: (m: SnapshotManifest) => void
): void {
  const dir = path.join(publicRoot, 'data', 'versions', versionId);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(
    path.join(publicRoot, 'data', 'versions', '2025', 'region-tree.json'),
    path.join(dir, 'region-tree.json')
  );
  const m: SnapshotManifest = JSON.parse(JSON.stringify(baseManifest));
  m.versionId = versionId;
  m.id = `ver_fixture${versionId}`;
  m.version = `Xzqh${versionId}1231-FIXTURE`;
  m.dataAsOf = `${versionId}-12-31`;
  m.publishedAt = `${Number(versionId) + 1}-01`;
  m.description = `沙箱测试夹具：由真实 2025 快照投影树复制改标为 ${versionId}，非真实 ${versionId} 年度数据`;
  mutate(m);
  const manifestBytes = Buffer.from(JSON.stringify(m, null, 2));
  fs.writeFileSync(path.join(dir, 'manifest.json'), manifestBytes);
  const entry: VersionRegistryEntry = {
    id: m.id,
    version: m.version,
    source: m.source,
    sourceUrl: m.sourceUrl,
    publishedAt: m.publishedAt,
    dataAsOf: m.dataAsOf,
    importedAt: m.importedAt,
    checksum: m.checksum,
    totalNodes: m.totalNodes,
    status: 'published',
    description: m.description,
    versionId,
    manifestPath: `data/versions/${versionId}/manifest.json`,
    manifestChecksum: sha256(manifestBytes),
  };
  registry.versions.push(entry);
}

export function createVersionSandbox(): VersionSandbox {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'region-version-test-'));
  const publicRoot = path.join(root, 'public');
  const copy = (rel: string): void => {
    const dst = path.join(publicRoot, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'public', rel), dst);
  };
  copy(path.join('data', 'registry', 'versions.json'));
  copy(path.join('data', 'versions', '2025', 'manifest.json'));
  copy(path.join('data', 'versions', '2025', 'region-tree.json'));
  copy(path.join('data', 'region-data.json'));

  const registry: VersionRegistry = JSON.parse(
    fs.readFileSync(path.join(publicRoot, 'data', 'registry', 'versions.json'), 'utf-8')
  );
  const baseManifest: SnapshotManifest = JSON.parse(
    fs.readFileSync(path.join(publicRoot, 'data', 'versions', '2025', 'manifest.json'), 'utf-8')
  );

  // 2024：正常夹具（切换 mechanics）
  addFixture(publicRoot, registry, baseManifest, '2024', () => {});
  // 2023：构建期校验结论 failed（拒绝加载）
  addFixture(publicRoot, registry, baseManifest, '2023', (m) => {
    m.validationStatus = 'failed';
  });
  // 2022：levelStats 与投影树不符（运行时树校验拒绝）
  addFixture(publicRoot, registry, baseManifest, '2022', (m) => {
    m.levelStats = { ...m.levelStats, province: m.levelStats.province + 1 };
  });

  registry.updatedAt = new Date().toISOString();
  fs.writeFileSync(
    path.join(publicRoot, 'data', 'registry', 'versions.json'),
    JSON.stringify(registry, null, 2)
  );
  return {
    root,
    publicRoot,
    registry,
    dispose(): void {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

// ============ 异步断言套件 ============

export interface AsyncSuite {
  section(title: string): void;
  check(label: string, condition: unknown, detail?: unknown): Promise<void>;
  equal<T>(label: string, actual: T, expected: T): Promise<void>;
  deepEqual(label: string, actual: unknown, expected: unknown): Promise<void>;
  rejects(label: string, fn: () => Promise<unknown>, pattern?: RegExp): Promise<void>;
  rejectsCode(label: string, fn: () => Promise<unknown>, code: string): Promise<void>;
  finish(): void;
}

export function createAsyncSuite(name: string): AsyncSuite {
  let pass = 0;
  let fail = 0;
  const failures: string[] = [];
  const run = async (label: string, fn: () => void | Promise<void>): Promise<void> => {
    try {
      await fn();
      pass++;
      console.log(`  ✔ ${label}`);
    } catch (err) {
      fail++;
      const message = err instanceof Error ? err.message : String(err);
      failures.push(`${label} :: ${message.split('\n')[0]}`);
      console.log(`  ✘ ${label}\n      ${message.split('\n').slice(0, 10).join('\n      ')}`);
    }
  };
  return {
    section(title: string): void {
      console.log(`\n── ${title} ──`);
    },
    check(label, condition, detail): Promise<void> {
      return run(label, () => {
        assert.ok(condition, detail === undefined ? '条件不成立' : String(detail));
      });
    },
    equal<T>(label: string, actual: T, expected: T): Promise<void> {
      return run(label, () => {
        assert.strictEqual(actual, expected);
      });
    },
    deepEqual(label, actual, expected): Promise<void> {
      return run(label, () => {
        assert.deepStrictEqual(actual, expected);
      });
    },
    rejects(label, fn, pattern): Promise<void> {
      return run(label, async () => {
        await assert.rejects(fn, (err: unknown) => {
          if (pattern) {
            const msg = err instanceof Error ? err.message : String(err);
            assert.match(msg, pattern);
          }
          return true;
        });
      });
    },
    rejectsCode(label, fn, code): Promise<void> {
      return run(label, async () => {
        await assert.rejects(fn, (err: unknown) => {
          assert.ok(err instanceof VersionLoadError, `期望 VersionLoadError，实际 ${String(err)}`);
          assert.strictEqual(err.code, code);
          return true;
        });
      });
    },
    finish(): void {
      console.log(`\n========================================`);
      console.log(`${name}: ${pass} 通过 / ${fail} 失败`);
      if (fail > 0) {
        console.log('失败项:');
        failures.forEach((f) => console.log(`  - ${f}`));
        process.exit(1);
      }
      console.log('全部通过 ✔');
    },
  };
}