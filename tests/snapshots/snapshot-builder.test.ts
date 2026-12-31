/**
 * SnapshotBuilder 集成测试（第三阶段 · 任务 1）
 * ------------------------------------------------------------
 * 全部在系统临时目录沙箱中进行（复制真实官方文件），绝不触碰真实
 * public/data。覆盖任务书 12 项测试要求：
 *  正常创建 / 重复拒绝 / 已发布禁改 / SHA-256 / 文件缺失 / 文件篡改 /
 *  manifest 结构（见 snapshot-validation.test.ts）/ 记录数量 /
 *  失败不注册 / 临时目录恢复 / 身份映射完整性 / 历史版本不可覆盖
 *
 * 注：跨版本流程测试（2026/2027）复用真实 2025 数据作为沙箱夹具，
 * 仅用于验证机制，不是真实 2026 官方数据，也不会进入真实目录。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createSuite } from '../adapters/_harness.ts';
import { createSandbox, disposeSandbox, sha256 } from './_sandbox.ts';
import {
  buildSnapshot,
  cleanupStaging,
  listVersionDirs,
  loadIdentityRegistry,
  loadRegistry,
  mergeIdentitySnapshots,
  repairRegistry,
  updateVersionStatus,
  verifySnapshot,
  versionDir,
  registryPath,
  identityMapPath,
  archiveDir,
  MANIFEST_FILE,
  RECORDS_FILE,
  TREE_FILE,
} from '../../scripts/lib/snapshot-builder.ts';
import { RegionIdentityRegistry } from '../../src/adapters/region/index.ts';
import type { IdentityRegistrySnapshot } from '../../src/adapters/region/identity-types.ts';
import type { SnapshotManifest, VersionRegistry } from '../../src/types/region-snapshot.ts';
import type { RawOfficialTreeFile, TownshipCache } from '../../src/adapters/region/index.ts';
import type { RegionMeta } from '../../src/types/region.ts';

const suite = createSuite('SnapshotBuilder 集成测试');
const sandbox = createSandbox();
const sandbox2 = createSandbox();
const sandbox3 = createSandbox();

const readJson = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
const existingDataPath = path.join(sandbox, 'public', 'data', 'region-data.json');
const existingShaBefore = sha256(fs.readFileSync(existingDataPath));
const realMeta = readJson<{ meta: RegionMeta }>(existingDataPath).meta;
const realRawTree = readJson<RawOfficialTreeFile>(path.join(sandbox, 'scripts', 'xzqh_level3_raw.json'));
const realTownships = readJson<TownshipCache>(path.join(sandbox, 'scripts', 'townships-cache.json'));

// ── A. 正常创建 ──
suite.section('A. 快照正常创建（真实 2025 官方数据）');
const built = buildSnapshot({ rootDir: sandbox });
suite.equal('versionId 取 dataAsOf 年份', built.versionId, '2025');
suite.equal('记录数', built.recordCount, 41911);
suite.deepEqual('四级统计', built.levelStats, { province: 34, city: 333, county: 2845, town: 38699 });
suite.equal('校验结论 passed', built.manifest.validationStatus, 'passed');
suite.equal('版本状态 published', built.manifest.status, 'published');
suite.equal('官方版本', built.manifest.version, 'Xzqh20251231');
suite.equal('数据截止日期', built.manifest.dataAsOf, '2025-12-31');
suite.equal('官方发布日期', built.manifest.publishedAt, '2026-01');
suite.check('导入时间为 ISO 且晚于数据截止', Date.parse(built.manifest.importedAt) > Date.parse('2025-12-31'));
suite.deepEqual('正式版本目录列表', listVersionDirs(sandbox), ['2025']);
for (const f of [MANIFEST_FILE, RECORDS_FILE, TREE_FILE]) {
  suite.check(`版本文件存在 ${f}`, fs.existsSync(path.join(versionDir(sandbox, '2025'), f)));
}
suite.check('无构建标记残留', !fs.existsSync(path.join(versionDir(sandbox, '2025'), '.staging.json')));
suite.check('无临时目录残留', cleanupStaging(sandbox).length === 0);
{
  const reg = loadRegistry(sandbox)!;
  suite.equal('注册表默认版本', reg.defaultVersionId, '2025');
  suite.equal('注册表条目数', reg.versions.length, 1);
  suite.equal('manifestPath（相对 public）', reg.versions[0].manifestPath, 'data/versions/2025/manifest.json');
}
{
  const identity = loadIdentityRegistry(sandbox)!;
  suite.equal('身份绑定数 = 记录数', identity.bindingCount, 41911);
}
{
  const adir = archiveDir(sandbox, '2025');
  suite.check('原始归档存在（public 之外）', fs.existsSync(path.join(adir, 'xzqh_level3_raw.json')) && fs.existsSync(path.join(adir, 'townships-cache.json')) && fs.existsSync(path.join(adir, 'source-info.json')));
  suite.equal('归档与原始文件校验和一致', sha256(fs.readFileSync(path.join(adir, 'xzqh_level3_raw.json'))), sha256(fs.readFileSync(path.join(sandbox, 'scripts', 'xzqh_level3_raw.json'))));
  suite.check('归档不在 public 下', !adir.includes(`${path.sep}public${path.sep}`));
}
suite.equal('现有 region-data.json 未被修改', sha256(fs.readFileSync(existingDataPath)), existingShaBefore);
{
  const v = verifySnapshot(sandbox, '2025');
  suite.check('独立校验全部通过', v.valid, v.errors.slice(0, 3));
}

// ── B. 重复版本拒绝 ──
suite.section('B. 重复版本拒绝创建');
{
  const regBytes = fs.readFileSync(registryPath(sandbox));
  const recordsSha = sha256(fs.readFileSync(path.join(versionDir(sandbox, '2025'), RECORDS_FILE)));
  suite.throws('同 versionId 再次构建被拒绝', () => buildSnapshot({ rootDir: sandbox }), /VERSION_EXISTS|不可覆盖|已存在/);
  suite.throws('显式 versionId=2025 被拒绝', () => buildSnapshot({ rootDir: sandbox, versionId: '2025' }), /已存在/);
  suite.throws('同官方版本号换目录也被拒绝', () => buildSnapshot({ rootDir: sandbox, versionId: '2099' }), /已导入/);
  suite.deepEqual('注册表未被改动', fs.readFileSync(registryPath(sandbox)), regBytes);
  suite.equal('2025 数据文件未被改动', sha256(fs.readFileSync(path.join(versionDir(sandbox, '2025'), RECORDS_FILE))), recordsSha);
}

// ── C. 已发布版本禁止修改 ──
suite.section('C. 已发布版本禁止修改 / 状态迁移规则');
{
  const recordsSha = sha256(fs.readFileSync(path.join(versionDir(sandbox, '2025'), RECORDS_FILE)));
  suite.throws('published → draft 被禁止', () => updateVersionStatus(sandbox, '2025', 'draft'), /不允许/);
  const archived = updateVersionStatus(sandbox, '2025', 'archived');
  suite.equal('published → archived 允许', archived.status, 'archived');
  suite.equal('无 published 时默认为 null', loadRegistry(sandbox)!.defaultVersionId, null);
  suite.throws('archived 状态下重建仍被拒绝', () => buildSnapshot({ rootDir: sandbox, versionId: '2025' }), /已存在/);
  updateVersionStatus(sandbox, '2025', 'published');
  suite.equal('archived → published 恢复默认', loadRegistry(sandbox)!.defaultVersionId, '2025');
  suite.equal('状态迁移不触碰数据文件', sha256(fs.readFileSync(path.join(versionDir(sandbox, '2025'), RECORDS_FILE))), recordsSha);
}

// ── D. SHA-256 独立交叉验证 ──
suite.section('D. SHA-256 校验正确（独立重算）');
{
  const dir = versionDir(sandbox, '2025');
  const manifest = readJson<SnapshotManifest>(path.join(dir, MANIFEST_FILE));
  for (const f of manifest.files) {
    suite.equal(`独立重算 ${f.file}`, sha256(fs.readFileSync(path.join(dir, f.file))), f.sha256);
    suite.equal(`${f.file} 字节数`, fs.statSync(path.join(dir, f.file)).size, f.bytes);
  }
  suite.equal('manifest.checksum = records 文件 sha', manifest.checksum, manifest.files.find((f) => f.role === 'records')!.sha256);
  const reg = loadRegistry(sandbox)!;
  suite.equal('注册表 manifestChecksum 一致', reg.versions[0].manifestChecksum, sha256(fs.readFileSync(path.join(dir, MANIFEST_FILE))));
}

// ── E/F. 文件缺失 / 篡改 ──
suite.section('E/F. 文件缺失与篡改校验失败');
{
  const dir = versionDir(sandbox, '2025');
  const treePath = path.join(dir, TREE_FILE);
  const treeBytes = fs.readFileSync(treePath);
  fs.rmSync(treePath);
  let v = verifySnapshot(sandbox, '2025');
  suite.check('文件缺失 → 校验失败', !v.valid && v.errors.some((e) => e.includes('文件缺失')));
  fs.writeFileSync(treePath, treeBytes);
  suite.check('恢复后校验通过', verifySnapshot(sandbox, '2025').valid);

  const recordsPath = path.join(dir, RECORDS_FILE);
  const recordsBytes = fs.readFileSync(recordsPath);
  fs.writeFileSync(recordsPath, Buffer.concat([recordsBytes, Buffer.from(' ')]));
  v = verifySnapshot(sandbox, '2025');
  suite.check('记录文件被修改 → SHA-256 校验失败', !v.valid && v.errors.some((e) => e.includes('SHA-256')));
  fs.writeFileSync(recordsPath, recordsBytes);
  suite.check('恢复后校验通过（2）', verifySnapshot(sandbox, '2025').valid);
}
{
  // manifest 篡改（记录数量）：即使同步更新注册表防篡改校验和，数量校验仍失败
  const dir = versionDir(sandbox, '2025');
  const manifestPath = path.join(dir, MANIFEST_FILE);
  const manifestBytes = fs.readFileSync(manifestPath);
  const regPath = registryPath(sandbox);
  const regBytes = fs.readFileSync(regPath);
  const manifest = readJson<SnapshotManifest>(manifestPath);
  manifest.recordCount += 1;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  let v = verifySnapshot(sandbox, '2025');
  suite.check('manifest 篡改 → 防篡改校验和失败', !v.valid && v.errors.some((e) => e.includes('防篡改')));
  const reg = readJson<VersionRegistry>(regPath);
  reg.versions[0].manifestChecksum = sha256(fs.readFileSync(manifestPath));
  fs.writeFileSync(regPath, JSON.stringify(reg, null, 2));
  v = verifySnapshot(sandbox, '2025');
  suite.check('记录数量声明与实际不符 → 校验失败', !v.valid && v.errors.some((e) => e.includes('记录数量')));
  fs.writeFileSync(manifestPath, manifestBytes);
  fs.writeFileSync(regPath, regBytes);
  suite.check('恢复后校验通过（3）', verifySnapshot(sandbox, '2025').valid);
}

// ── I. 生成失败不注册 ──
suite.section('I. 生成失败不注册版本、不留半成品');
{
  const badTree = JSON.parse(JSON.stringify(realRawTree)) as RawOfficialTreeFile;
  (badTree.data!.children![0] as { children: unknown[] }).children.push({
    code: '110199',
    name: '沙箱异常注入节点',
    level: 99,
    type: '',
    children: [],
  });
  suite.throws(
    '非法原始数据 → VALIDATION_FAILED',
    () => buildSnapshot({ rootDir: sandbox2, rawTree: badTree, townshipCache: realTownships, source: realMeta }),
    /VALIDATION_FAILED|error/
  );
  suite.deepEqual('失败后无版本目录', listVersionDirs(sandbox2), []);
  suite.check('失败后无注册表', !fs.existsSync(registryPath(sandbox2)));
  suite.check('失败后无身份映射', !fs.existsSync(identityMapPath(sandbox2)));
  suite.check('失败后无归档', !fs.existsSync(archiveDir(sandbox2, '2025')));
  suite.check('失败后无临时目录残留', cleanupStaging(sandbox2).length === 0);
}

// ── J. 临时目录异常恢复 ──
suite.section('J. 临时目录异常恢复 / 注册表修复');
{
  const fakeStaging = path.join(sandbox3, 'public', 'data', 'versions', '.staging-2025-interrupted');
  fs.mkdirSync(fakeStaging, { recursive: true });
  fs.writeFileSync(path.join(fakeStaging, '.staging.json'), JSON.stringify({ versionId: '2025', stage: 'building' }));
  fs.writeFileSync(path.join(fakeStaging, 'half-written.json'), '{broken');
  suite.deepEqual('遗留临时目录不被当作版本', listVersionDirs(sandbox3), []);
  const removed = cleanupStaging(sandbox3);
  suite.equal('cleanupStaging 清理遗留目录', removed.length, 1);
  suite.check('临时目录已删除', !fs.existsSync(fakeStaging));
  const r = buildSnapshot({ rootDir: sandbox3 });
  suite.equal('清理后正常构建', r.versionId, '2025');

  // 模拟"目录已原子发布但注册表写入前中断"
  fs.rmSync(registryPath(sandbox3));
  suite.deepEqual('中断后目录存在但注册表缺失', listVersionDirs(sandbox3), ['2025']);
  const repaired = repairRegistry(sandbox3);
  suite.deepEqual('repairRegistry 重新登记', repaired, ['2025']);
  suite.equal('修复后默认版本', loadRegistry(sandbox3)!.defaultVersionId, '2025');
  suite.check('修复后独立校验通过', verifySnapshot(sandbox3, '2025').valid);
}

// ── K. 历史身份映射完整性 ──
suite.section('K. 历史身份映射完整性（跨版本只增不改）');
{
  // 在 2025 已发布的基础上登记一条显式代码变更映射（沙箱夹具，pending）
  const snap = readJson<IdentityRegistrySnapshot>(identityMapPath(sandbox));
  const reg = RegionIdentityRegistry.fromSnapshot(snap);
  const mapping = reg.registerIdentityMapping({
    fromCode: '110101',
    toCode: '110199',
    effectiveVersion: 'Xzqh20261231',
    reason: '沙箱测试夹具：模拟显式代码变更关联（非真实官方变更）',
    relationConfidence: 'probable',
    verificationStatus: 'pending',
  });
  fs.writeFileSync(identityMapPath(sandbox), JSON.stringify(reg.toSnapshot()));

  // 构建第二个版本（复用真实 2025 数据的沙箱夹具，仅验证机制）
  const source2026 = { ...realMeta, version: 'Xzqh20261231', dataAsOf: '2026-12-31', publishedAt: '2027-01' };
  const r2 = buildSnapshot({
    rootDir: sandbox,
    versionId: '2026',
    rawTree: realRawTree,
    townshipCache: realTownships,
    source: source2026,
    description: '沙箱测试夹具：复用真实 2025 数据模拟新年份导入流程（非真实 2026 官方数据）',
  });
  suite.equal('第二版本创建成功', r2.versionId, '2026');
  suite.equal('默认版本指向最新 published', loadRegistry(sandbox)!.defaultVersionId, '2026');

  const snap2 = readJson<IdentityRegistrySnapshot>(identityMapPath(sandbox));
  const kept = snap2.mappings.find((m) => m.newKey === mapping.newKey && m.effectiveVersion === mapping.effectiveVersion);
  suite.deepEqual('历史显式映射原样保留', kept, mapping);
  suite.equal('未审核映射不得自动 verified', kept!.verificationStatus, 'pending');
  const binding = snap2.bindings.find((b) => b.id === mapping.id)!;
  suite.equal('firstSeenVersion 保留历史', binding.firstSeenVersion, 'Xzqh20251231');
  suite.equal('lastSeenVersion 更新到新版本', binding.lastSeenVersion, 'Xzqh20261231');
  suite.equal('绑定总数不重复膨胀', snap2.bindings.length, 41911);
  suite.check('两个版本独立校验均通过', verifySnapshot(sandbox, '2025').valid && verifySnapshot(sandbox, '2026').valid);
}
{
  // mergeIdentitySnapshots 冲突防护（直接单元测试）
  const base = readJson<IdentityRegistrySnapshot>(identityMapPath(sandbox));
  const incoming = JSON.parse(JSON.stringify(base)) as IdentityRegistrySnapshot;
  incoming.bindings[0].identityKey = 'mca:L1:code:tampered';
  suite.throws('同 id 不同 identityKey → 拒绝合并', () => mergeIdentitySnapshots(base, incoming), /IDENTITY_CONFLICT|identityKey/);

  const incoming2 = JSON.parse(JSON.stringify(base)) as IdentityRegistrySnapshot;
  const m0 = incoming2.mappings[0];
  m0.id = 'rgn_0000000000000000';
  suite.throws('历史映射指向被篡改 → 拒绝合并', () => mergeIdentitySnapshots(base, incoming2), /拒绝覆盖历史映射/);

  const incoming3 = JSON.parse(JSON.stringify(base)) as IdentityRegistrySnapshot;
  incoming3.mappings[0].verificationStatus = 'verified';
  const merged = mergeIdentitySnapshots(base, incoming3);
  suite.equal('合并不得把历史 pending 升级为 verified', merged.mappings[0].verificationStatus, 'pending');
}
{
  // 身份文件损坏 → 构建拒绝（sandbox3 已有 2025）
  const snap = readJson<IdentityRegistrySnapshot>(identityMapPath(sandbox3));
  snap.bindings[1].keys.push(snap.bindings[0].keys[0]); // 制造身份键冲突
  fs.writeFileSync(identityMapPath(sandbox3), JSON.stringify(snap));
  suite.throws('身份映射损坏 → 拒绝构建', () => buildSnapshot({ rootDir: sandbox3, versionId: '2026' }), /身份映射|IDENTITY/);
}

// ── L. 历史版本不可覆盖（终检） ──
suite.section('L. 历史版本不可覆盖（终检）');
{
  const v = verifySnapshot(sandbox, '2025');
  suite.check('经历全部操作后 2025 仍完整', v.valid, v.errors.slice(0, 3));
  suite.equal('2025 记录数不变', v.manifest!.recordCount, 41911);
  suite.equal('现有页面数据源始终未被修改', sha256(fs.readFileSync(existingDataPath)), existingShaBefore);
  suite.deepEqual('正式版本目录仅 2025/2026', listVersionDirs(sandbox), ['2025', '2026']);
}

disposeSandbox(sandbox);
disposeSandbox(sandbox2);
disposeSandbox(sandbox3);
suite.finish();