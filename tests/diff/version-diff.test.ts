/**
 * 版本差异比较服务测试（第四阶段 · IO 编排层）
 * 运行：node --experimental-strip-types tests/diff/version-diff.test.ts
 * 沙箱复制真实 2025 records / identity-map；2024 夹具由真实 records 复制
 * 并更名一个县级记录（明确标注非真实年度数据），绝不触碰真实 public/data。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  clearDiffCache,
  compareVersions,
  loadIdentitySnapshot,
  loadVersionRecords,
  type CompareStage,
} from '../../src/services/version-diff.ts';
import { VersionLoadError } from '../../src/services/version-loader.ts';
import type { SnapshotManifest, VersionRegistry, VersionRegistryEntry } from '../../src/types/region-snapshot.ts';
import {
  createAsyncSuite,
  createDiskClient,
  flipByte,
  ROOT,
  sha256,
} from '../versions/_helpers.ts';

const suite = createAsyncSuite('差异比较服务（version-diff）');
const BASE = '/';

interface DiffSandbox {
  root: string;
  publicRoot: string;
  registry: VersionRegistry;
  entry2025: VersionRegistryEntry;
  entry2024: VersionRegistryEntry;
  renamedCode: string;
  originalName: string;
  dispose(): void;
}

function createDiffSandbox(): DiffSandbox {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'region-diff-test-'));
  const publicRoot = path.join(root, 'public');
  const copy = (rel: string): void => {
    const dst = path.join(publicRoot, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'public', rel), dst);
  };
  copy(path.join('data', 'registry', 'versions.json'));
  copy(path.join('data', 'registry', 'identity-map.json'));
  copy(path.join('data', 'versions', '2025', 'manifest.json'));
  copy(path.join('data', 'versions', '2025', 'region-tree.json'));
  copy(path.join('data', 'versions', '2025', 'region-records.json'));

  const registry: VersionRegistry = JSON.parse(
    fs.readFileSync(path.join(publicRoot, 'data', 'registry', 'versions.json'), 'utf-8')
  );
  const baseManifest: SnapshotManifest = JSON.parse(
    fs.readFileSync(path.join(publicRoot, 'data', 'versions', '2025', 'manifest.json'), 'utf-8')
  );
  const entry2025 = registry.versions.find((v) => v.versionId === '2025')!;

  // 2024 夹具：复制真实 records，更名首个县级记录（非真实 2024 年度数据）
  const records = JSON.parse(
    fs.readFileSync(path.join(publicRoot, 'data', 'versions', '2025', 'region-records.json'), 'utf-8')
  );
  const target = records.find((r: { level: number; code: string }) => r.level === 3 && r.code !== '');
  const originalName: string = target.name;
  const renamedCode: string = target.code;
  target.name = `${originalName}（夹具更名）`;

  const dir = path.join(publicRoot, 'data', 'versions', '2024');
  fs.mkdirSync(dir, { recursive: true });
  const recBytes = Buffer.from(JSON.stringify(records));
  fs.writeFileSync(path.join(dir, 'region-records.json'), recBytes);
  fs.copyFileSync(
    path.join(publicRoot, 'data', 'versions', '2025', 'region-tree.json'),
    path.join(dir, 'region-tree.json')
  );
  const recSha = sha256(recBytes);
  const m: SnapshotManifest = {
    ...baseManifest,
    versionId: '2024',
    id: 'ver_fixture2024',
    version: 'Xzqh20241231-FIXTURE',
    dataAsOf: '2024-12-31',
    publishedAt: '2025-01',
    description: '沙箱测试夹具：由真实 2025 records 复制并更名一个县级记录，非真实 2024 年度数据',
    checksum: recSha,
    files: baseManifest.files.map((f) =>
      f.role === 'records' ? { ...f, sha256: recSha, bytes: recBytes.length } : { ...f }
    ),
  };
  const manifestBytes = Buffer.from(JSON.stringify(m, null, 2));
  fs.writeFileSync(path.join(dir, 'manifest.json'), manifestBytes);
  const entry2024: VersionRegistryEntry = {
    ...entry2025,
    id: m.id,
    version: m.version,
    dataAsOf: m.dataAsOf,
    publishedAt: m.publishedAt,
    checksum: recSha,
    description: m.description,
    versionId: '2024',
    manifestPath: 'data/versions/2024/manifest.json',
    manifestChecksum: sha256(manifestBytes),
  };
  registry.versions.push(entry2024);
  registry.updatedAt = new Date().toISOString();
  fs.writeFileSync(
    path.join(publicRoot, 'data', 'registry', 'versions.json'),
    JSON.stringify(registry, null, 2)
  );

  return {
    root,
    publicRoot,
    registry,
    entry2025,
    entry2024,
    renamedCode,
    originalName,
    dispose(): void {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

const sandbox = createDiffSandbox();

suite.section('records 按需加载与校验');
{
  clearDiffCache();
  const client = createDiskClient(sandbox.publicRoot);
  const loaded = await loadVersionRecords(sandbox.entry2025, client, BASE);
  await suite.equal('真实 records 条数', loaded.records.length, 41911);
  await suite.equal('records SHA 与 manifest 一致', loaded.recordsSha256, sandbox.entry2025.checksum);
  await suite.equal('首次加载非缓存', loaded.fromCache, false);
  await suite.check('首次下载字节数 > 20MB', loaded.bytesDownloaded > 20 * 1048576, loaded.bytesDownloaded);
  const callsBefore = client.calls.length;
  const again = await loadVersionRecords(sandbox.entry2025, client, BASE);
  await suite.equal('二次加载命中缓存', again.fromCache, true);
  await suite.equal('缓存命中零下载', again.bytesDownloaded, 0);
  await suite.equal('缓存命中零请求', client.calls.length, callsBefore);
}

suite.section('篡改 / 缺失 / 状态拒绝（失败不缓存）');
{
  const cases: Array<{ label: string; opts: Parameters<typeof createDiskClient>[1]; code: string }> = [
    { label: 'records 同长度篡改', opts: { tamper: new Map([['region-records.json', flipByte]]) }, code: 'FILE_CHECKSUM_MISMATCH' },
    {
      label: 'records 追加字节',
      opts: { tamper: new Map([['region-records.json', (b) => Buffer.concat([b, Buffer.from(' ')])]]) },
      code: 'FILE_SIZE_MISMATCH',
    },
    { label: 'records 缺失', opts: { block: new Set(['region-records.json']) }, code: 'FILE_FETCH_FAILED' },
    { label: 'manifest 篡改', opts: { tamper: new Map([['manifest.json', flipByte]]) }, code: 'MANIFEST_CHECKSUM_MISMATCH' },
    { label: 'manifest 缺失', opts: { block: new Set(['manifest.json']) }, code: 'MANIFEST_FETCH_FAILED' },
  ];
  for (const c of cases) {
    clearDiffCache();
    const client = createDiskClient(sandbox.publicRoot, c.opts);
    await suite.rejectsCode(c.label, () => loadVersionRecords(sandbox.entry2025, client, BASE), c.code);
    // 失败后正常客户端仍可加载（失败结果未缓存）
    clearDiffCache();
    const ok = await loadVersionRecords(sandbox.entry2025, createDiskClient(sandbox.publicRoot), BASE);
    await suite.equal(`${c.label} → 失败不缓存`, ok.records.length, 41911);
  }
  clearDiffCache();
  const draft: VersionRegistryEntry = { ...sandbox.entry2025, status: 'draft' };
  await suite.rejectsCode(
    'draft 版本拒绝参与比较',
    () => loadVersionRecords(draft, createDiskClient(sandbox.publicRoot), BASE),
    'VERSION_NOT_LOADABLE'
  );
}

suite.section('records 内容非法（校验和一致但模型非法）');
{
  const bad = createDiffSandbox();
  const recPath = path.join(bad.publicRoot, 'data', 'versions', '2025', 'region-records.json');
  const records = JSON.parse(fs.readFileSync(recPath, 'utf-8'));
  records[0].id = records[0].code; // id 不得等于 code
  const recBytes = Buffer.from(JSON.stringify(records));
  fs.writeFileSync(recPath, recBytes);
  const recSha = sha256(recBytes);
  const manifestPath = path.join(bad.publicRoot, 'data', 'versions', '2025', 'manifest.json');
  const m: SnapshotManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  m.checksum = recSha;
  m.files = m.files.map((f) => (f.role === 'records' ? { ...f, sha256: recSha, bytes: recBytes.length } : f));
  const manifestBytes = Buffer.from(JSON.stringify(m, null, 2));
  fs.writeFileSync(manifestPath, manifestBytes);
  const regPath = path.join(bad.publicRoot, 'data', 'registry', 'versions.json');
  const reg: VersionRegistry = JSON.parse(fs.readFileSync(regPath, 'utf-8'));
  const e = reg.versions.find((v) => v.versionId === '2025')!;
  e.checksum = recSha;
  e.manifestChecksum = sha256(manifestBytes);
  fs.writeFileSync(regPath, JSON.stringify(reg, null, 2));

  clearDiffCache();
  await suite.rejectsCode(
    'id=code 的 records 拒绝（RECORDS_INVALID）',
    () => loadVersionRecords(e, createDiskClient(bad.publicRoot), BASE),
    'RECORDS_INVALID'
  );
  bad.dispose();
}

suite.section('身份注册表加载');
{
  clearDiffCache();
  const client = createDiskClient(sandbox.publicRoot);
  const id1 = await loadIdentitySnapshot(client, BASE);
  await suite.equal('真实绑定数', id1.snapshot.bindings.length, 41911);
  await suite.equal('首次非缓存', id1.fromCache, false);
  const id2 = await loadIdentitySnapshot(client, BASE);
  await suite.equal('二次命中缓存', id2.fromCache, true);

  clearDiffCache();
  await suite.rejectsCode(
    'identity-map 缺失',
    () => loadIdentitySnapshot(createDiskClient(sandbox.publicRoot, { block: new Set(['identity-map.json']) }), BASE),
    'IDENTITY_FETCH_FAILED'
  );

  // 结构篡改：重复绑定 id（校验和无关，fromSnapshot 键冲突检查拒绝）
  const idPath = path.join(sandbox.publicRoot, 'data', 'registry', 'identity-map.json');
  const original = fs.readFileSync(idPath);
  const snap = JSON.parse(original.toString('utf-8'));
  snap.bindings.push({ ...snap.bindings[0] });
  fs.writeFileSync(idPath, JSON.stringify(snap));
  clearDiffCache();
  await suite.rejectsCode(
    'identity-map 重复绑定拒绝',
    () => loadIdentitySnapshot(createDiskClient(sandbox.publicRoot), BASE),
    'IDENTITY_INVALID'
  );
  fs.writeFileSync(idPath, original); // 还原沙箱
}

suite.section('双版本比较编排');
{
  clearDiffCache();
  await suite.rejectsCode(
    '同版本比较拒绝',
    () => compareVersions(sandbox.entry2025, sandbox.entry2025, createDiskClient(sandbox.publicRoot), BASE),
    'DIFF_SAME_VERSION'
  );

  clearDiffCache();
  const stages: CompareStage[] = [];
  const client = createDiskClient(sandbox.publicRoot);
  const res = await compareVersions(sandbox.entry2024, sandbox.entry2025, client, BASE, {
    onProgress: (s) => stages.push(s),
  });
  await suite.deepEqual('进度阶段顺序', stages, ['loading-old', 'loading-new', 'loading-identity', 'diffing', 'done']);
  await suite.equal('检出变更数（仅一处夹具更名）', res.report.changes.length, 1);
  const ch = res.report.changes[0];
  await suite.equal('变更类型', ch.changeType, 'renamed');
  await suite.equal('变更旧名（2024 夹具带更名后缀）', ch.oldName, `${sandbox.originalName}（夹具更名）`);
  await suite.equal('变更新名（2025 真实名称）', ch.newName, sandbox.originalName);
  await suite.equal('变更代码不变', ch.oldCode === ch.newCode && ch.oldCode === sandbox.renamedCode, true);
  await suite.equal('matched', res.report.stats.matched, 41911);
  await suite.equal('unchanged', res.report.stats.unchanged, 41910);
  await suite.equal('changedEntities', res.report.stats.changedEntities, 1);
  await suite.equal('pendingReview', res.report.stats.pendingReview, 1);
  await suite.equal('身份绑定数', res.identityBindingCount, 41911);
  await suite.check('下载字节数 > 40MB（两版本 records）', res.bytesDownloaded > 40 * 1048576, res.bytesDownloaded);
  await suite.equal('旧版本年份', res.report.oldVersion, 'Xzqh20241231-FIXTURE');
  await suite.equal('新版本年份', res.report.newVersion, 'Xzqh20251231');

  const callsBefore = client.calls.length;
  const res2 = await compareVersions(sandbox.entry2024, sandbox.entry2025, client, BASE);
  await suite.equal('二次比较零下载（records 缓存）', res2.bytesDownloaded, 0);
  await suite.equal('二次比较身份缓存', res2.identityFromCache, true);
  await suite.equal('二次比较零请求', client.calls.length, callsBefore);
  await suite.deepEqual('二次比较报告一致', res2.report, res.report);
}

sandbox.dispose();
suite.finish();