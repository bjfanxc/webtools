/**
 * 版本管理自检服务测试（第三阶段 · 任务 3）
 * 正例：真实 public/data（快速/深度自检、身份概览）；负例：受控篡改/缺失/非法结构。
 */
import path from 'node:path';
import { createAsyncSuite, createDiskClient, flipByte, ROOT } from './_helpers.ts';
import {
  clearIdentityCache,
  fetchIdentitySummary,
  runIntegrityCheck,
  summarizeIdentityMap,
} from '../../src/services/version-inspect.ts';
import { fetchVersionRegistry, resolveDefaultEntry } from '../../src/services/version-loader.ts';

const suite = createAsyncSuite('版本管理自检服务测试');
const PUBLIC_ROOT = path.join(ROOT, 'public');
const BASE = '/';

const reg = await fetchVersionRegistry(createDiskClient(PUBLIC_ROOT), BASE);
const entry = resolveDefaultEntry(reg)!;

// ---------- A 快速自检 ----------
suite.section('A 快速自检（真实 2025）');
{
  const client = createDiskClient(PUBLIC_ROOT);
  const report = await runIntegrityCheck(entry, client, BASE, 'quick');
  await suite.equal('快速自检通过', report.pass, true);
  await suite.equal('快速自检 6 项', report.items.length, 6);
  await suite.check('逐项全 pass', report.items.every((i) => i.status === 'pass'));
  await suite.check('下载字节 = manifest + tree（>4.8MB）', report.bytesDownloaded > 4800000);
  await suite.equal('模式标记', report.mode, 'quick');
}

// ---------- B 快速自检负例 ----------
suite.section('B 篡改 / 缺失 → 逐项 fail/skip');
{
  const r1 = await runIntegrityCheck(
    entry,
    createDiskClient(PUBLIC_ROOT, { tamper: new Map([['region-tree.json', flipByte]]) }),
    BASE,
    'quick'
  );
  await suite.equal('tree 篡改 → 报告失败', r1.pass, false);
  await suite.equal('tree-sha 项 fail', r1.items.find((i) => i.id === 'tree-sha')?.status, 'fail');
  await suite.equal('tree 结构项仍独立判定 pass', r1.items.find((i) => i.id === 'tree-struct')?.status, 'pass');

  const r2 = await runIntegrityCheck(
    entry,
    createDiskClient(PUBLIC_ROOT, { block: new Set(['region-tree.json']) }),
    BASE,
    'quick'
  );
  await suite.equal('tree 缺失 → 报告失败', r2.pass, false);
  await suite.equal('tree-bytes fail', r2.items.find((i) => i.id === 'tree-bytes')?.status, 'fail');
  await suite.equal('tree-sha skip', r2.items.find((i) => i.id === 'tree-sha')?.status, 'skip');
  await suite.equal('tree-struct skip', r2.items.find((i) => i.id === 'tree-struct')?.status, 'skip');

  const r3 = await runIntegrityCheck(
    entry,
    createDiskClient(PUBLIC_ROOT, { tamper: new Map([['manifest.json', flipByte]]) }),
    BASE,
    'quick'
  );
  await suite.equal('manifest 篡改 → 报告失败', r3.pass, false);
  await suite.equal('manifest-sha fail', r3.items.find((i) => i.id === 'manifest-sha')?.status, 'fail');
  await suite.equal('manifest-struct skip', r3.items.find((i) => i.id === 'manifest-struct')?.status, 'skip');
  await suite.equal('tree 全链 skip', r3.items.filter((i) => i.id.startsWith('tree-')).every((i) => i.status === 'skip'), true);
}

// ---------- C 深度自检 ----------
suite.section('C 深度自检（+ records 21.6MB）');
{
  const client = createDiskClient(PUBLIC_ROOT);
  const report = await runIntegrityCheck(entry, client, BASE, 'deep');
  await suite.equal('深度自检通过', report.pass, true);
  await suite.equal('深度自检 10 项', report.items.length, 10);
  await suite.check('下载字节含 records（>26MB）', report.bytesDownloaded > 26000000);
  await suite.equal('records 逐条校验 pass', report.items.find((i) => i.id === 'records-model')?.status, 'pass');
  await suite.equal('树与 records 比对 pass', report.items.find((i) => i.id === 'tree-records')?.status, 'pass');

  const bad = await runIntegrityCheck(
    entry,
    createDiskClient(PUBLIC_ROOT, { tamper: new Map([['region-records.json', flipByte]]) }),
    BASE,
    'deep'
  );
  await suite.equal('records 篡改 → 报告失败', bad.pass, false);
  await suite.equal('records-sha fail', bad.items.find((i) => i.id === 'records-sha')?.status, 'fail');
  await suite.check('records 逐条校验独立运行（不被 sha 失败阻断）', bad.items.find((i) => i.id === 'records-model')?.status !== 'skip');
  await suite.check('树与篡改 records 比对不通过', bad.items.find((i) => i.id === 'tree-records')?.status !== 'pass');

  const badTree = await runIntegrityCheck(
    entry,
    createDiskClient(PUBLIC_ROOT, { tamper: new Map([['region-tree.json', flipByte]]) }),
    BASE,
    'deep'
  );
  await suite.equal('快速部分失败 → records 全 skip', badTree.items.filter((i) => i.id.startsWith('records-') || i.id === 'tree-records').every((i) => i.status === 'skip'), true);
}

// ---------- D 身份概览 ----------
suite.section('D 身份映射概览（按需加载 + 缓存）');
{
  clearIdentityCache();
  const client = createDiskClient(PUBLIC_ROOT);
  const res = await fetchIdentitySummary(client, BASE);
  await suite.check('身份概览校验通过', res.validation.valid);
  await suite.equal('绑定数 41911', res.summary?.bindingCount, 41911);
  await suite.equal('显式映射数 0（单版本尚无代码变更）', res.summary?.mappingCount, 0);
  await suite.equal('代码标准 mca', res.summary?.codeStandard, 'mca');
  await suite.equal('首次非缓存', res.fromCache, false);
  const again = await fetchIdentitySummary(client, BASE);
  await suite.equal('二次命中缓存', again.fromCache, true);
  clearIdentityCache();
  const third = await fetchIdentitySummary(client, BASE);
  await suite.equal('清缓存后重读', third.fromCache, false);

  const bad1 = summarizeIdentityMap({});
  await suite.equal('空对象拒绝', bad1.validation.valid, false);
  const bad2 = summarizeIdentityMap({
    schemaVersion: 1,
    codeStandard: 'mca',
    bindings: [{ id: 'rgn_x', identityKey: 'k', codeStandard: 'mca', level: 1, code: '110000', name: '北京市', parentCode: '100000', firstSeenVersion: 'X', lastSeenVersion: 'X', keys: [] }],
    mappings: [],
  });
  await suite.equal('keys 为空的绑定拒绝（复用 fromSnapshot 校验）', bad2.validation.valid, false);
  const bad3 = summarizeIdentityMap({ schemaVersion: 2, codeStandard: 'mca', bindings: [], mappings: [] });
  await suite.equal('schemaVersion 非法拒绝', bad3.validation.valid, false);
}

suite.finish();