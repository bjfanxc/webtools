/**
 * 版本 store 测试（第三阶段 · 任务 2）
 * 沙箱内进行：初始化 / URL 偏好 / 切换 / 失败保留旧版 / 缓存 / legacy 兜底标注 / 重试。
 * 夹具版本（2024）由真实 2025 投影树复制改标，明确标注非真实年度数据。
 */
import fs from 'node:fs';
import path from 'node:path';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createAsyncSuite, createDiskClient, createVersionSandbox, flipByte, ROOT } from './_helpers.ts';
import { clearVersionCache } from '../../src/services/version-loader.ts';
import { useRegionStore } from '../../src/stores/region.ts';
import { useVersionStore } from '../../src/stores/version.ts';
import { useRegionSearch } from '../../src/composables/useRegionSearch.ts';

const suite = createAsyncSuite('版本 store 测试');
const BASE = '/';

function freshPinia(): void {
  setActivePinia(createPinia());
}

const sandbox = createVersionSandbox();

try {
  // ---------- S1 初始化 ----------
  suite.section('S1 初始化（默认版本）');
  freshPinia();
  clearVersionCache();
  {
    const client = createDiskClient(sandbox.publicRoot);
    const version = useVersionStore();
    const region = useRegionStore();
    await version.init(null, client);
    await suite.equal('数据源为快照', version.dataSource, 'snapshot');
    await suite.equal('当前版本 2025', version.currentVersionId, '2025');
    await suite.equal('省级卡片 34', region.provinces.length, 34);
    await suite.equal('节点索引 41911', region.nodeMap.size, 41911);
    await suite.check('搜索索引已重建（>40000）', region.searchIndex.length > 40000);
    await suite.check('默认展开含全部省级', region.expanded.size >= 34);
    await suite.check('校验时间已记录', version.verifiedAt.length > 0);
    await suite.equal('无兜底警告', version.fallbackWarning, '');
    await suite.equal('无致命错误', version.initError, '');
  }

  // ---------- S2 URL 偏好 ----------
  suite.section('S2 URL ?version= 偏好');
  freshPinia();
  clearVersionCache();
  {
    const client = createDiskClient(sandbox.publicRoot);
    const version = useVersionStore();
    await version.init('2024', client);
    await suite.equal('偏好夹具版本 2024 生效', version.currentVersionId, '2024');
  }
  freshPinia();
  clearVersionCache();
  {
    const client = createDiskClient(sandbox.publicRoot);
    const version = useVersionStore();
    await version.init('1999', client);
    await suite.equal('不存在版本回退默认 2025', version.currentVersionId, '2025');
    await suite.check('回退原因显式标注', version.fallbackWarning.includes('1999'));
    await suite.equal('数据源仍为快照', version.dataSource, 'snapshot');
  }

  // ---------- S3 切换与状态重置 ----------
  suite.section('S3 切换 / 索引重建 / 搜索清空 / 缓存');
  freshPinia();
  clearVersionCache();
  {
    const client = createDiskClient(sandbox.publicRoot);
    const version = useVersionStore();
    const region = useRegionStore();
    const search = useRegionSearch();
    await version.init(null, client);

    search.keyword.value = '海淀区';
    await nextTick();
    region.openDetail(region.provinces[0]);
    const revBefore = region.datasetRevision;
    const indexBefore = region.searchIndex;
    const datasetBefore = region.dataset;

    const ok = await version.switchVersion('2024', client);
    await nextTick();
    await nextTick();
    await suite.equal('切换成功', ok, true);
    await suite.equal('当前版本 2024', version.currentVersionId, '2024');
    await suite.equal('revision 递增', region.datasetRevision, revBefore + 1);
    await suite.check('搜索索引重建（新引用）', region.searchIndex !== indexBefore);
    await suite.check('数据集替换（新引用）', region.dataset !== datasetBefore);
    await suite.equal('搜索关键词随换数据清空', search.keyword.value, '');
    await suite.equal('详情抽屉关闭', region.detailVisible, false);
    await suite.check('展开状态恢复默认', region.expanded.size >= 34);

    const calls2025Before = client.calls.filter((u) => u.includes('2025/region-tree.json')).length;
    const back = await version.switchVersion('2025', client);
    await suite.equal('切回 2025 成功', back, true);
    await suite.equal(
      '切回命中缓存（2025 tree 零新增请求）',
      client.calls.filter((u) => u.includes('2025/region-tree.json')).length,
      calls2025Before
    );

    const revNow = region.datasetRevision;
    const same = await version.switchVersion('2025', client);
    await suite.equal('同版本切换为无操作', same, true);
    await suite.equal('同版本切换不重建索引', region.datasetRevision, revNow);

    const unknown = await version.switchVersion('1999', client);
    await suite.equal('未知版本切换失败', unknown, false);
    await suite.check('未知版本错误提示', version.switchError.includes('1999'));
    await suite.equal('未知版本不影响当前版本', version.currentVersionId, '2025');
  }

  // ---------- S4 切换失败保留旧数据 ----------
  suite.section('S4 篡改目标版本 → 失败保留旧版');
  freshPinia();
  clearVersionCache();
  {
    const client = createDiskClient(sandbox.publicRoot);
    const version = useVersionStore();
    const region = useRegionStore();
    await version.init(null, client);

    const treePath = path.join(sandbox.publicRoot, 'data', 'versions', '2024', 'region-tree.json');
    const orig = fs.readFileSync(treePath);
    fs.writeFileSync(treePath, flipByte(orig));
    clearVersionCache();

    const datasetBefore = region.dataset;
    const revBefore = region.datasetRevision;
    const ok = await version.switchVersion('2024', client);
    await suite.equal('篡改版本切换失败', ok, false);
    await suite.check('错误码为校验和不一致', version.switchError.includes('FILE_CHECKSUM_MISMATCH'));
    await suite.check('提示保留当前版本', version.switchError.includes('保留当前版本'));
    await suite.equal('当前版本仍 2025', version.currentVersionId, '2025');
    await suite.check('旧数据集引用不变', region.dataset === datasetBefore);
    await suite.equal('revision 不变', region.datasetRevision, revBefore);
    await suite.equal('数据源仍快照', version.dataSource, 'snapshot');

    fs.writeFileSync(treePath, orig);
    clearVersionCache();
    const recovered = await version.switchVersion('2024', client);
    await suite.equal('恢复文件后可切换', recovered, true);
    await suite.equal('切换错误清空', version.switchError, '');
  }

  // ---------- S5 legacy 兜底与重试 ----------
  suite.section('S5 快照链路不可用 → 显式标注兜底 / 重试');
  freshPinia();
  clearVersionCache();
  {
    const blocked = createDiskClient(sandbox.publicRoot, { block: new Set(['registry/versions.json']) });
    const version = useVersionStore();
    const region = useRegionStore();
    await version.init(null, blocked);
    await suite.equal('兜底数据源 legacy', version.dataSource, 'legacy');
    await suite.check('兜底原因显式标注', version.fallbackWarning.includes('legacy'));
    await suite.equal('兜底仍展示官方数据（34 省）', region.provinces.length, 34);
    await suite.equal('兜底无当前版本号', version.currentVersionId, '');
    await suite.equal('兜底无致命错误', version.initError, '');

    const good = createDiskClient(sandbox.publicRoot);
    await version.retry(good);
    await suite.equal('重试恢复快照 2025', version.currentVersionId, '2025');
    await suite.equal('重试后数据源快照', version.dataSource, 'snapshot');
    await suite.equal('重试后兜底警告清空', version.fallbackWarning, '');
  }
  freshPinia();
  clearVersionCache();
  {
    const blocked = createDiskClient(sandbox.publicRoot, {
      block: new Set(['registry/versions.json', 'region-data.json']),
    });
    const version = useVersionStore();
    const region = useRegionStore();
    await version.init(null, blocked);
    await suite.check('双失败给出致命错误', version.initError.length > 0);
    await suite.equal('双失败无数据', region.provinces.length, 0);
    await suite.equal('双失败数据源为空', version.dataSource, '');
  }

  // ---------- S6 真实数据源同构 ----------
  suite.section('S6 真实 public 数据初始化（非沙箱）');
  freshPinia();
  clearVersionCache();
  {
    const client = createDiskClient(path.join(ROOT, 'public'));
    const version = useVersionStore();
    const region = useRegionStore();
    await version.init(null, client);
    await suite.equal('真实注册表默认 2025', version.currentVersionId, '2025');
    await suite.deepEqual('真实统计', region.stats, { province: 34, city: 333, county: 2845, town: 38699 });
    await suite.equal('meta 版本', region.meta?.version, 'Xzqh20251231');
    await suite.check('可切换列表含 2025', version.availableVersions.some((v) => v.versionId === '2025'));
  }
} finally {
  sandbox.dispose();
  clearVersionCache();
}

suite.finish();