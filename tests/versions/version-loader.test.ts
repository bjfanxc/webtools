/**
 * 版本加载服务测试（第三阶段 · 任务 2）
 * 正例：真实 public/data 的 2025 快照全链路（注册表 → manifest SHA-256 → tree SHA-256 → 树校验）
 * 负例：真实数据受控变异（篡改/缺失/状态拒绝）+ 沙箱夹具版本（明确标注非真实年度数据）
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  createAsyncSuite,
  createDiskClient,
  createVersionSandbox,
  flipByte,
  sha256,
  ROOT,
} from './_helpers.ts';
import {
  buildDatasetFromSnapshot,
  clearVersionCache,
  createFetchClient,
  fetchVersionRegistry,
  joinUrl,
  loadLegacyDataset,
  loadVersionSnapshot,
  resolveDefaultEntry,
  resolveLoadableVersions,
  sha256Hex,
} from '../../src/services/version-loader.ts';
import { validateTreeAgainstManifest } from '../../src/utils/snapshot-validation.ts';
import type { RegionNode } from '../../src/types/region.ts';
import type { VersionRegistry, VersionRegistryEntry } from '../../src/types/region-snapshot.ts';

const suite = createAsyncSuite('版本加载服务测试');
const PUBLIC_ROOT = path.join(ROOT, 'public');
const BASE = '/';

function walkSignature(provinces: readonly RegionNode[]): string[] {
  const out: string[] = [];
  const walk = (n: RegionNode): void => {
    out.push(`${n.code}|${n.name}|L${n.level}|${n.parentCode}`);
    n.children.forEach(walk);
  };
  provinces.forEach(walk);
  return out;
}

// ---------- A. 注册表与工具 ----------
suite.section('A 注册表 / 默认版本 / 工具');
{
  const client = createDiskClient(PUBLIC_ROOT);
  const reg = await fetchVersionRegistry(client, BASE);
  await suite.equal('注册表默认版本为 2025', reg.defaultVersionId, '2025');
  await suite.equal('注册表条目数（真实）', reg.versions.length, 1);
  const def = resolveDefaultEntry(reg);
  await suite.check('默认条目存在且 published', !!def && def.status === 'published');

  const memReg: VersionRegistry = {
    ...reg,
    versions: [
      { ...reg.versions[0], versionId: '2024', id: 'v24', dataAsOf: '2024-12-31' },
      { ...reg.versions[0] },
      { ...reg.versions[0], versionId: '2026', id: 'v26', dataAsOf: '2026-12-31', status: 'draft' },
    ],
    defaultVersionId: '2025',
  };
  const loadable = resolveLoadableVersions(memReg);
  await suite.deepEqual(
    '可加载列表排除 draft 且按 dataAsOf 降序',
    loadable.map((v) => v.versionId),
    ['2025', '2024']
  );

  await suite.equal('joinUrl 根 base', joinUrl('/', 'data/registry/versions.json'), '/data/registry/versions.json');
  await suite.equal('joinUrl 子路径 base', joinUrl('/sub/', '/data/x.json'), '/sub/data/x.json');

  const sample = Buffer.from('中国行政区划 sha256 交叉验证 ' + Date.now());
  await suite.equal(
    'sha256Hex 与 node:crypto 独立实现一致',
    await sha256Hex(sample.buffer.slice(sample.byteOffset, sample.byteOffset + sample.byteLength) as ArrayBuffer),
    sha256(sample)
  );
  await suite.check('createFetchClient 可构造', typeof createFetchClient().getBuffer === 'function');
}

// ---------- B. 真实 2025 全链路 ----------
suite.section('B 真实 2025 快照加载与缓存');
let realProvinces: RegionNode[] = [];
{
  clearVersionCache();
  const client = createDiskClient(PUBLIC_ROOT);
  const reg = await fetchVersionRegistry(client, BASE);
  const entry = resolveDefaultEntry(reg)!;
  const loaded = await loadVersionSnapshot(entry, client, BASE);
  realProvinces = loaded.provinces;
  await suite.equal('投影树省级数量', loaded.provinces.length, 34);
  await suite.equal('投影树节点总数', walkSignature(loaded.provinces).length, 41911);
  const treeFile = loaded.manifest.files.find((f) => f.role === 'tree')!;
  await suite.equal('运行时复核 tree SHA-256 与 manifest 一致', loaded.treeSha256, treeFile.sha256);
  await suite.equal('首次加载非缓存', loaded.fromCache, false);
  await suite.check('verifiedAt 可解析', !Number.isNaN(Date.parse(loaded.verifiedAt)));

  const callsBefore = client.calls.length;
  const again = await loadVersionSnapshot(entry, client, BASE);
  await suite.equal('二次加载命中缓存', again.fromCache, true);
  await suite.equal('缓存命中零网络请求', client.calls.length, callsBefore);

  clearVersionCache();
  const third = await loadVersionSnapshot(entry, client, BASE);
  await suite.equal('清缓存后重新走网络', third.fromCache, false);
  await suite.check('清缓存后请求数增加', client.calls.length > callsBefore);

  const ds = buildDatasetFromSnapshot(loaded);
  await suite.equal('投影 meta.version', ds.meta.version, 'Xzqh20251231');
  await suite.equal('投影 meta.dataAsOf', ds.meta.dataAsOf, '2025-12-31');
  await suite.equal('投影 meta.publishedAt（官方发布）', ds.meta.publishedAt, '2026-01');
  await suite.equal('投影 meta.fetchedAt 映射 importedAt', ds.meta.fetchedAt, loaded.manifest.importedAt);
  await suite.deepEqual('投影 stats 重算', ds.stats, { province: 34, city: 333, county: 2845, town: 38699 });
  await suite.check('notes 标注运行时 SHA-256 校验', ds.meta.notes.some((n) => n.includes('SHA-256')));

  const legacy = await loadLegacyDataset(client, BASE);
  await suite.deepEqual(
    '快照投影树与 legacy provinces 逐节点同构（code/name/level/parentCode）',
    walkSignature(loaded.provinces),
    walkSignature(legacy.provinces)
  );
}

// ---------- C. 篡改 / 缺失拒绝 ----------
suite.section('C 篡改与缺失（真实数据受控变异，失败不缓存）');
{
  const reg = await fetchVersionRegistry(createDiskClient(PUBLIC_ROOT), BASE);
  const entry = resolveDefaultEntry(reg)!;

  const cases: Array<{ label: string; opts: Parameters<typeof createDiskClient>[1]; code: string }> = [
    {
      label: 'tree 同长度篡改 → SHA-256 拒绝',
      opts: { tamper: new Map([['region-tree.json', flipByte]]) },
      code: 'FILE_CHECKSUM_MISMATCH',
    },
    {
      label: 'tree 追加字节 → 字节数拒绝',
      opts: { tamper: new Map([['region-tree.json', (b) => Buffer.concat([b, Buffer.from(' ')])]]) },
      code: 'FILE_SIZE_MISMATCH',
    },
    {
      label: 'manifest 篡改 → 注册表钉住校验和拒绝',
      opts: { tamper: new Map([['manifest.json', flipByte]]) },
      code: 'MANIFEST_CHECKSUM_MISMATCH',
    },
    { label: 'manifest 缺失 → 读取失败', opts: { block: new Set(['manifest.json']) }, code: 'MANIFEST_FETCH_FAILED' },
    { label: 'tree 缺失 → 读取失败', opts: { block: new Set(['region-tree.json']) }, code: 'FILE_FETCH_FAILED' },
  ];
  for (const c of cases) {
    clearVersionCache();
    const client = createDiskClient(PUBLIC_ROOT, c.opts);
    await suite.rejectsCode(c.label, () => loadVersionSnapshot(entry, client, BASE), c.code);
  }

  clearVersionCache();
  await suite.rejectsCode(
    '注册表缺失 → REGISTRY_FETCH_FAILED',
    () => fetchVersionRegistry(createDiskClient(PUBLIC_ROOT, { block: new Set(['registry/versions.json']) }), BASE),
    'REGISTRY_FETCH_FAILED'
  );
  await suite.rejectsCode(
    '注册表非法 JSON → REGISTRY_INVALID',
    () =>
      fetchVersionRegistry(
        createDiskClient(PUBLIC_ROOT, { tamper: new Map([['registry/versions.json', () => Buffer.from('{bad')]]) }),
        BASE
      ),
    'REGISTRY_INVALID'
  );
  await suite.rejectsCode(
    '注册表 defaultVersionId 指向不存在版本 → REGISTRY_INVALID',
    () =>
      fetchVersionRegistry(
        createDiskClient(PUBLIC_ROOT, {
          tamper: new Map([
            ['registry/versions.json', (b) => Buffer.from(b.toString('utf-8').replace('"defaultVersionId": "2025"', '"defaultVersionId": "9999"'))],
          ]),
        }),
        BASE
      ),
    'REGISTRY_INVALID'
  );

  clearVersionCache();
  const draftEntry: VersionRegistryEntry = { ...entry, status: 'draft' };
  await suite.rejectsCode(
    'draft 版本拒绝加载',
    () => loadVersionSnapshot(draftEntry, createDiskClient(PUBLIC_ROOT), BASE),
    'VERSION_NOT_LOADABLE'
  );

  clearVersionCache();
  await suite.rejectsCode(
    'legacy 缺失 → LEGACY_FETCH_FAILED',
    () => loadLegacyDataset(createDiskClient(PUBLIC_ROOT, { block: new Set(['region-data.json']) }), BASE),
    'LEGACY_FETCH_FAILED'
  );
}

// ---------- D. 沙箱夹具版本 ----------
suite.section('D 沙箱夹具（明确标注非真实年度数据）');
{
  const sandbox = createVersionSandbox();
  try {
    const client = createDiskClient(sandbox.publicRoot);
    const reg = await fetchVersionRegistry(client, BASE);
    await suite.equal('沙箱注册表条目数（2025 真实 + 3 夹具）', reg.versions.length, 4);
    await suite.equal('沙箱默认版本仍为 2025', reg.defaultVersionId, '2025');

    const e2024 = reg.versions.find((v) => v.versionId === '2024')!;
    await suite.check('夹具 description 明确标注非真实数据', e2024.description.includes('非真实'));
    const manifestBytes = fs.readFileSync(path.join(sandbox.publicRoot, e2024.manifestPath));
    await suite.equal('夹具 manifestChecksum 独立重算一致', sha256(manifestBytes), e2024.manifestChecksum);

    clearVersionCache();
    const ok = await loadVersionSnapshot(e2024, client, BASE);
    await suite.equal('正常夹具可加载（省级 34）', ok.provinces.length, 34);

    clearVersionCache();
    const e2023 = reg.versions.find((v) => v.versionId === '2023')!;
    await suite.rejectsCode(
      '构建期校验 failed 的版本拒绝加载',
      () => loadVersionSnapshot(e2023, client, BASE),
      'SNAPSHOT_VALIDATION_FAILED'
    );

    clearVersionCache();
    const e2022 = reg.versions.find((v) => v.versionId === '2022')!;
    await suite.rejectsCode(
      'levelStats 与投影树不符 → TREE_INVALID',
      () => loadVersionSnapshot(e2022, client, BASE),
      'TREE_INVALID'
    );
  } finally {
    sandbox.dispose();
  }
}

// ---------- E. 投影树纯校验负例 ----------
suite.section('E validateTreeAgainstManifest 负例');
{
  const sandbox = createVersionSandbox();
  try {
    const client = createDiskClient(sandbox.publicRoot);
    const reg = await fetchVersionRegistry(client, BASE);
    clearVersionCache();
    const loaded = await loadVersionSnapshot(resolveDefaultEntry(reg)!, client, BASE);
    const m = loaded.manifest;
    const good = loaded.provinces;

    await suite.check('正例通过', validateTreeAgainstManifest(good, m).valid);

    const dup = JSON.parse(JSON.stringify(good)) as RegionNode[];
    dup[0].children.push(JSON.parse(JSON.stringify(dup[0].children[0])));
    await suite.check('重复节点拒绝', !validateTreeAgainstManifest(dup, m).valid);

    const badRoot = JSON.parse(JSON.stringify(good)) as RegionNode[];
    badRoot[0].level = 2;
    await suite.check('根节点非省级拒绝', !validateTreeAgainstManifest(badRoot, m).valid);

    const short = good.slice(1);
    await suite.check('节点总数不符拒绝', !validateTreeAgainstManifest(short, m).valid);

    const badParent = JSON.parse(JSON.stringify(good)) as RegionNode[];
    badParent[0].children[0].parentCode = '999999';
    await suite.check('树内父子不一致拒绝', !validateTreeAgainstManifest(badParent, m).valid);

    const badStats = { ...m, levelStats: { ...m.levelStats, town: m.levelStats.town + 1 } };
    await suite.check('levelStats 不符拒绝', !validateTreeAgainstManifest(good, badStats).valid);
  } finally {
    sandbox.dispose();
  }
}

suite.finish();