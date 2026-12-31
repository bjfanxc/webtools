/**
 * 多分辨率截图 + 业务功能回归脚本（视觉重构验收）
 * 用法：node scripts/screenshot.mjs  （需先 npm run dev，且已 npx playwright install chromium）
 * 输出：reports/screenshots/*.png + reports/ui-regression.json
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHOT_DIR = path.join(ROOT, 'reports', 'screenshots');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173';
fs.mkdirSync(SHOT_DIR, { recursive: true });

const VIEWPORTS = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '390x844', width: 390, height: 844 },
];

const results = { base: BASE, generatedAt: new Date().toISOString(), resolutions: [], regression: [], consoleErrors: [] };
const ok = (name, pass, detail = '') => {
  results.regression.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

// 优先使用系统 Chrome（免下载），失败回退 Edge，再回退内置 chromium
async function launchBrowser() {
  for (const channel of ['chrome', 'msedge', undefined]) {
    try {
      return await chromium.launch(channel ? { channel } : {});
    } catch (e) {
      console.log(`启动 ${channel || 'chromium'} 失败：${e.message.split('\n')[0]}`);
    }
  }
  throw new Error('无可用浏览器');
}
const browser = await launchBrowser();

async function newPage(vp) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => results.consoleErrors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') results.consoleErrors.push(`console: ${m.text()}`); });
  await page.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector('.province-card', { timeout: 30000 });
  await page.waitForTimeout(500);
  return { ctx, page };
}

const gridCols = (page) =>
  page.evaluate(() => getComputedStyle(document.querySelector('.province-grid')).gridTemplateColumns.split(' ').filter(Boolean).length);

// 等待防抖后的新结果首条名称匹配预期，避免读到上一关键词的旧列表
const waitResult = (page, text) =>
  page.waitForFunction(
    (t) => document.querySelector('.result-item .result-name')?.textContent?.includes(t),
    text,
    { timeout: 5000 }
  );

// ---------- 1. 各分辨率截图 ----------
for (const vp of VIEWPORTS) {
  const { ctx, page } = await newPage(vp);
  const cols = await gridCols(page);
  const pageHeight = await page.evaluate(() => document.querySelector('.app-main').scrollHeight);
  await page.screenshot({ path: path.join(SHOT_DIR, `${vp.name}.png`) });
  let fullShot = '';
  if (pageHeight <= 15000) {
    fullShot = `${vp.name}-full.png`;
    await page.screenshot({ path: path.join(SHOT_DIR, fullShot), fullPage: true });
  }
  results.resolutions.push({ ...vp, columns: cols, pageHeight, fullShot });
  console.log(`截图 ${vp.name}: ${cols} 列, 页高 ${pageHeight}px${fullShot ? ' (含整页)' : ''}`);
  await ctx.close();
}

// ---------- 2. 功能回归（1440x900） ----------
{
  const { ctx, page } = await newPage({ width: 1440, height: 900 });

  // 统计数字
  const metricTexts = await page.$$eval('.metric-value', (els) => els.map((e) => e.textContent.replace(/[^\d]/g, '')));
  ok('数据统计动态计算', JSON.stringify(metricTexts) === JSON.stringify(['34', '333', '2845', '38699']), metricTexts.join('/'));

  // 回到顶部悬浮按钮：滚动后出现 → 点击回顶 → 隐藏
  await page.evaluate(() => document.querySelector('.app-main').scrollTo({ top: 1200, behavior: 'instant' }));
  await page.waitForSelector('.back-top', { timeout: 5000 });
  const backTopInfo = await page.evaluate(() => {
    const btn = document.querySelector('.back-top');
    const footer = document.querySelector('.app-footer');
    const r = btn.getBoundingClientRect();
    return {
      visible: r.width > 0 && r.height > 0,
      aboveFooter: r.bottom <= footer.getBoundingClientRect().top + 1,
      label: btn.getAttribute('aria-label'),
    };
  });
  ok(
    '滚动后出现回到顶部按钮',
    backTopInfo.visible && backTopInfo.label === '回到页面顶部' && backTopInfo.aboveFooter,
    `位于页脚上方=${backTopInfo.aboveFooter}`
  );
  await page.click('.back-top');
  await page.waitForFunction(() => document.querySelector('.app-main').scrollTop === 0, { timeout: 8000 });
  await page.waitForTimeout(350);
  ok('点击回到顶部并隐藏按钮', (await page.$$('.back-top')).length === 0);

  // 默认列数（1440 → 5）
  ok('1440px 自动 5 列', (await gridCols(page)) === 5);

  // 中文搜索
  await page.fill('.search-input', '海淀区');
  await waitResult(page, '海淀区');
  const cnName = await page.$eval('.result-item .result-name', (e) => e.textContent);
  ok('中文搜索 海淀区', cnName.includes('海淀区'), cnName);

  // 拼音搜索
  await page.fill('.search-input', 'haidian');
  await waitResult(page, '海淀区');
  const pyName = await page.$eval('.result-item .result-name', (e) => e.textContent);
  ok('拼音搜索 haidian', pyName.includes('海淀区'), pyName);

  // 首字母搜索
  await page.fill('.search-input', 'bj');
  await waitResult(page, '北京市');
  const initialsNames = await page.$$eval('.result-item .result-name', (els) => els.map((e) => e.textContent));
  ok('首字母搜索 bj', initialsNames.some((n) => n.includes('北京市')), initialsNames.slice(0, 3).join(','));

  // 代码搜索 + 定位高亮 + 自动展开
  await page.fill('.search-input', '110108');
  await waitResult(page, '海淀区');
  await page.screenshot({ path: path.join(SHOT_DIR, 'search-panel.png') });
  await page.click('.result-item');
  await page.waitForTimeout(700);
  const highlighted = await page.$('#node-110108 > .node-row.highlighted');
  ok('代码搜索定位高亮', !!highlighted);
  const ancestorExpanded = await page.evaluate(() => {
    const el = document.getElementById('node-110108');
    return !!el && !!el.closest('.province-card');
  });
  ok('定位目标渲染于卡片', ancestorExpanded);
  await page.screenshot({ path: path.join(SHOT_DIR, 'locate-highlight.png') });

  // 详情面板 + 代码复制按钮
  await page.click('#node-110108 > .node-row');
  await page.waitForSelector('.el-drawer .detail-name', { timeout: 5000 });
  const detailName = await page.$eval('.el-drawer .detail-name', (e) => e.textContent);
  const hasCopy = await page.$('.el-drawer .copy-btn');
  ok('详情面板打开', detailName.includes('海淀区'), detailName);
  ok('详情代码复制按钮', !!hasCopy);
  await page.screenshot({ path: path.join(SHOT_DIR, 'detail-drawer.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  // 全部展开 / 折叠
  const expandedBefore = await page.evaluate(() => document.querySelectorAll('.children').length);
  await page.getByRole('button', { name: '全部展开' }).click();
  await page.waitForTimeout(500);
  const expandedAfter = await page.evaluate(() => document.querySelectorAll('.children').length);
  ok('全部展开生效', expandedAfter >= expandedBefore, `${expandedBefore}→${expandedAfter}`);
  await page.screenshot({ path: path.join(SHOT_DIR, 'expand-all.png') });
  await page.getByRole('button', { name: '全部折叠' }).click();
  await page.waitForTimeout(500);
  const collapsed = await page.evaluate(() => document.querySelectorAll('.children').length);
  ok('全部折叠生效', collapsed < expandedAfter, `${expandedAfter}→${collapsed}`);

  // 手动列数控制（设置 → 3 列）
  await page.click('.icon-btn');
  await page.waitForSelector('.col-option', { timeout: 5000 });
  await page.getByRole('button', { name: '3 列' }).click();
  await page.waitForTimeout(400);
  ok('手动设置 3 列', (await gridCols(page)) === 3);
  await page.screenshot({ path: path.join(SHOT_DIR, 'manual-3col.png') });
  // 恢复自动
  await page.click('.icon-btn');
  await page.waitForSelector('.col-option', { timeout: 5000 });
  await page.getByRole('button', { name: '自动' }).click();
  await page.waitForTimeout(300);

  // 版本切换入口（第三阶段任务 2）
  await page.click('.version-btn');
  await page.waitForSelector('.version-option', { timeout: 5000 });
  const voYears = await page.$$eval('.version-option .vo-year', (els) => els.map((e) => e.textContent.trim()));
  ok('版本切换器列出已发布版本', voYears.some((t) => t.includes('2025')), voYears.join(','));
  ok('当前版本勾选标记', !!(await page.$('.version-option.active .vo-check')));
  const footText = await page.$eval('.version-pop-foot', (e) => e.textContent);
  ok('快照 SHA-256 校验标识', footText.includes('SHA-256'), footText.trim().slice(0, 40));
  ok('切换器历史比较入口', !!(await page.$('.version-pop-foot a[href="/compare"]')));
  await page.screenshot({ path: path.join(SHOT_DIR, 'version-switcher.png') });
  await page.click('.version-option.active');
  await page.waitForTimeout(400);
  ok('版本查询参数同步', page.url().includes('version=2025'), page.url());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // 版本管理页（第三阶段任务 3）
  await page.goto(BASE + '/versions', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector('.version-table .vrow', { timeout: 30000 });
  const yearCells = await page.$$eval('.vrow .vyear', (els) => els.map((e) => e.textContent.trim()));
  ok('管理页列出 2025 版本', yearCells.some((t) => t.includes('2025')), yearCells.join(','));
  ok('管理页当前版本高亮', !!(await page.$('.vrow.current')));
  await page.click('.vrow:not(.vhead) .vactions button:nth-child(2)');
  await page.waitForSelector('.el-drawer .check-bar', { timeout: 5000 });
  await page.getByRole('button', { name: '运行自检' }).click();
  await page.waitForSelector('.check-summary.ok', { timeout: 30000 });
  const sumText = await page.$eval('.check-summary', (e) => e.textContent);
  ok('快速自检全部通过', sumText.includes('全部通过'), sumText.trim());
  await page.screenshot({ path: path.join(SHOT_DIR, 'version-admin.png') });
  await page.click('#tab-identity');
  await page.getByRole('button', { name: /加载身份映射概览/ }).click();
  await page.waitForSelector('.id-grid', { timeout: 30000 });
  const bindNum = await page.$eval('.id-cell .id-num', (e) => e.textContent);
  ok('身份概览绑定数 41911', bindNum.replace(/[^\d]/g, '') === '41911', bindNum);
  await page.screenshot({ path: path.join(SHOT_DIR, 'version-admin-identity.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // 历史差异比较（第四阶段）：单版本时入口禁用 + 比较页空态说明
  ok('管理页版本比较入口（单版本禁用）', await page.getByRole('button', { name: '版本比较', exact: true }).isDisabled());
  await page.click('.vrow:not(.vhead) .vactions button:nth-child(1)');
  await page.waitForSelector('.el-drawer .diff-placeholder', { timeout: 10000 });
  ok('详情比较按钮（单版本禁用）', await page.$eval('.diff-placeholder', (b) => b.disabled));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.goto(BASE + '/compare', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector('.cmp-empty', { timeout: 30000 });
  const cmpEmptyText = await page.$eval('.cmp-empty', (e) => e.textContent);
  ok('比较页单版本空态说明', cmpEmptyText.includes('至少两个可加载版本'), cmpEmptyText.trim().slice(0, 40));
  ok('比较页选择器禁用', await page.$eval('.picker-select input', (i) => i.disabled));
  await page.screenshot({ path: path.join(SHOT_DIR, 'version-compare.png') });

  // 空间分布边界资产（第五阶段）：静态合规边界数据可访问且结构合法
  const geo = await page.evaluate(async () => {
    const res = await fetch('/data/geo/provinces.json');
    if (!res.ok) return { ok: false };
    const j = await res.json();
    return {
      ok: true,
      features: j.features?.length ?? 0,
      provider: j.provenance?.provider ?? '',
      cs: j.provenance?.coordinateSystem ?? '',
      firstType: j.features?.[0]?.geometry?.type ?? '',
      complete: j.provenance?.complete ?? false,
      expected: j.provenance?.expectedProvinceCount ?? 0,
    };
  });
  ok('空间边界资产可访问', geo.ok && geo.features > 0, `${geo.features} 省`);
  ok('边界来源合规标注', /Tencent|AMap/.test(geo.provider), geo.provider);
  ok('边界坐标系 GCJ-02', geo.cs === 'GCJ-02', geo.cs);
  ok('边界几何 MultiPolygon', geo.firstType === 'MultiPolygon', geo.firstType);
  ok('34 省边界完整覆盖', geo.complete && geo.features === 34 && geo.expected === 34, `${geo.features}/${geo.expected} complete=${geo.complete}`);

  // 当前版本行政区划地图（/map）：真实数据渲染 + 点击下钻
  await page.goto(`${BASE}/map`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector('.map-svg path', { timeout: 30000 });
  await page.waitForTimeout(400);
  const mapInfo = await page.evaluate(() => ({
    title: document.querySelector('.map-title-main')?.textContent?.trim() ?? '',
    paths: document.querySelectorAll('.map-svg > g > path').length,
    inset: !!document.querySelector('.inset-land'),
    metricSwitch: document.querySelectorAll('.metric-switch').length,
    note: document.querySelector('.panel-foot')?.textContent ?? '',
  }));
  ok('当前版本地图渲染 34 省', mapInfo.title.includes('全国行政区划地图') && mapInfo.paths === 35 && mapInfo.inset, `${mapInfo.paths - 1} 省 + 插图`);
  ok('已移除填色口径切换按钮', mapInfo.metricSwitch === 0, `${mapInfo.metricSwitch} 个`);
  ok('地图页隐藏无效树操作栏', (await page.$$('.stats-overview .toolbar')).length === 0, '已隐藏');

  // 点击广东省（adcode 升序第 19 个）→ 右侧展示下级地级清单
  await page.locator('.map-svg > g > path').nth(18).evaluate((el) =>
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  );
  await page.waitForTimeout(200);
  const panel = await page.evaluate(() => ({
    title: document.querySelector('.panel-title')?.textContent?.trim() ?? '',
    code: document.querySelector('.panel-code')?.textContent?.trim() ?? '',
    cities: document.querySelectorAll('.city-list li').length,
    note: document.querySelector('.panel-foot')?.textContent ?? '',
  }));
  ok('地图点击省份联动下级清单', panel.title === '广东省' && panel.code === '440000' && panel.cities > 0, `${panel.title} ${panel.cities} 地级`);
  ok('地图标注统计口径不混用', panel.note.includes('展示树') && panel.note.includes('官方口径'), '口径说明');
  await page.locator('.map-layout').screenshot({ path: path.join(SHOT_DIR, 'region-map.png') });

  // 独立地图版本下钻（若版本化资产可用）：省 → 地 → 县三级多边形
  const versioned = (await page.$$('.meta-ver')).length > 0;
  if (versioned) {
    ok('地图版本 SHA-256 校验标识', (await page.$eval('.meta-ver', (e) => e.textContent)).includes('SHA-256 校验通过'), '已校验');
    await page.waitForSelector('.map-breadcrumb', { timeout: 10000 });
    await page.waitForTimeout(400);
    const cityLvl = await page.evaluate(() => ({
      crumb: document.querySelector('.map-breadcrumb')?.textContent?.trim() ?? '',
      paths: document.querySelectorAll('.map-svg > g > path').length,
    }));
    ok('下钻地级多边形着色', cityLvl.crumb.includes('广东省') && cityLvl.paths === 21, `${cityLvl.paths} 地级`);
    await page.locator('.map-layout').screenshot({ path: path.join(SHOT_DIR, 'region-map-drill-city.png') });

    // 右侧清单点击联动下钻（广州市）
    await page.locator('.city-list .city-btn').first().click();
    await page.waitForTimeout(500);
    const countyLvl = await page.evaluate(() => ({
      crumb: document.querySelector('.map-breadcrumb')?.textContent?.trim() ?? '',
      paths: document.querySelectorAll('.map-svg > g > path').length,
      panelTitle: document.querySelector('.panel-title')?.textContent?.trim() ?? '',
    }));
    ok('清单点击联动下钻县级多边形', countyLvl.crumb.split('/').length >= 3 && countyLvl.paths > 0, `${countyLvl.panelTitle} ${countyLvl.paths} 县级`);
    ok('县级视图图例标题为乡级单位', (await page.$eval('.legend-title', (e) => e.textContent.trim())) === '乡级单位', '乡级单位');
    await page.locator('.map-layout').screenshot({ path: path.join(SHOT_DIR, 'region-map-drill-county.png') });

    await page.getByRole('button', { name: '全国', exact: true }).click();
    await page.waitForTimeout(300);
    ok('面包屑返回全国视图', (await page.$$('.map-svg > g > path')).length === 35, '34 省 + 插图');

    // 跨省切换验证（江苏省 adcode 升序第 10 个，应为 13 个地级，不残留广东省缓存）
    await page.locator('.map-svg > g > path').nth(9).evaluate((el) =>
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    );
    await page.waitForTimeout(500);
    const jsLvl = await page.evaluate(() => ({
      crumb: document.querySelector('.map-breadcrumb')?.textContent?.trim() ?? '',
      paths: document.querySelectorAll('.map-svg > g > path').length,
    }));
    ok('跨省下钻不残留旧省缓存', jsLvl.crumb.includes('江苏省') && jsLvl.paths === 13, `${jsLvl.crumb} ${jsLvl.paths} 地级`);
    await page.getByRole('button', { name: '全国', exact: true }).click();
    await page.waitForTimeout(300);
  }

  ok(
    '全国视图图例固定为下级总数',
    (await page.$eval('.legend-title', (e) => e.textContent.trim())) === '下级总数',
    '下级总数'
  );

  const labels = await page.evaluate(() => ({
    texts: Array.from(document.querySelectorAll('.map-labels text')).map((e) => e.textContent.trim()),
    leaders: document.querySelectorAll('.map-labels .label-leader').length,
  }));
  ok(
    '地图显示 34 省名称标签',
    labels.texts.length === 34 && ['广东', '台湾', '香港', '澳门', '内蒙古'].every((n) => labels.texts.includes(n)),
    `${labels.texts.length} 个标签`
  );
  ok('密集省份引线避让', labels.leaders === 5, `${labels.leaders} 条引线`);
  await page.getByRole('button', { name: '省名' }).click();
  await page.waitForTimeout(120);
  ok('省名开关可关闭标签', (await page.$$('.map-labels text')).length === 0, '已隐藏');
  await page.getByRole('button', { name: '省名' }).click();
  await page.waitForTimeout(120);
  ok('省名开关可恢复标签', (await page.$$('.map-labels text')).length === 34, '已恢复');

  // 非首页全局搜索应跳回总览并高亮定位
  await page.fill('.search-input', '110108');
  await waitResult(page, '海淀区');
  await page.click('.result-item');
  await page.waitForSelector('.province-card', { timeout: 10000 });
  await page.waitForTimeout(700);
  ok('非首页搜索跳转总览并高亮', (await page.evaluate(() => location.pathname)) === '/' && !!(await page.$('#node-110108 > .node-row.highlighted')), '海淀区 110108');

  // 地图页「在总览中查看 →」应先跳转再高亮
  await page.goto(`${BASE}/map`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector('.map-svg > g > path', { timeout: 30000 });
  // 缩放按钮与复位
  await page.getByRole('button', { name: '放大' }).click();
  await page.waitForTimeout(100);
  const zoomedBadge = await page.$eval('.zoom-badge', (e) => e.textContent.trim()).catch(() => '');
  ok('地图缩放控制生效', zoomedBadge === '130%', zoomedBadge);
  await page.getByRole('button', { name: '复位视角' }).click();
  await page.waitForTimeout(100);
  ok('地图复位视角生效', (await page.$$('.zoom-badge')).length === 0, '已复位');

  await page.locator('.map-svg > g > path').nth(18).evaluate((el) =>
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  );
  await page.waitForSelector('.panel-actions', { timeout: 5000 });
  await page.getByRole('button', { name: '在总览中查看 →' }).click();
  await page.waitForSelector('.province-card', { timeout: 10000 });
  await page.waitForTimeout(700);
  ok('地图跳转总览后高亮目标省', (await page.evaluate(() => location.pathname)) === '/' && !!(await page.$('#card-440000.located')), '广东省 440000');

  // 详情抽屉上下级跳转 + 导出按钮存在
  await page.click('#node-110108 > .node-row .node-name');
  await page.waitForSelector('.children-block', { timeout: 5000 });
  const hasDrawerExport = (await page.$$('.children-export button')).length === 2;
  ok('详情抽屉展示直接下级与导出按钮', hasDrawerExport, 'CSV/JSON');
  await page.click('.child-btn');
  await page.waitForTimeout(150);
  const jumpedTitle = await page.$eval('.detail-name', (e) => e.textContent.trim());
  ok('详情抽屉下级点击跳转生效', jumpedTitle.length > 0 && jumpedTitle !== '海淀区', jumpedTitle);

  // 数据说明与质量报告页（/quality）
  await page.goto(`${BASE}/quality`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector('.q-table', { timeout: 15000 });
  await page.waitForTimeout(500);
  const qualityInfo = await page.evaluate(() => ({
    title: document.querySelector('.q-title')?.textContent?.trim() ?? '',
    leafCount: document.querySelectorAll('.leaf-list li').length,
    problemRows: document.querySelectorAll('.problem-wrap tbody tr').length,
    text: document.body.textContent ?? '',
  }));
  ok('质量报告页渲染官方与展示树对照', qualityInfo.title.includes('质量报告') && qualityInfo.text.includes('450') && qualityInfo.text.includes('333'), qualityInfo.title);
  ok('质量报告页实时列出 8 个无乡级县级单位', qualityInfo.leafCount === 8, `${qualityInfo.leafCount} 个`);
  ok('质量报告页读取地图问题清单', qualityInfo.problemRows >= 3 && qualityInfo.text.includes('和康县'), `${qualityInfo.problemRows} 条`);
  await page.screenshot({ path: path.join(SHOT_DIR, 'data-quality.png'), fullPage: true });

  await ctx.close();
}

ok('无控制台/运行时错误', results.consoleErrors.length === 0, results.consoleErrors.slice(0, 5).join(' | '));

await browser.close();
fs.writeFileSync(path.join(ROOT, 'reports', 'ui-regression.json'), JSON.stringify(results, null, 2));
const failed = results.regression.filter((r) => !r.pass);
console.log(`\n=== 回归 ${results.regression.length} 项，失败 ${failed.length} 项 ===`);
console.log('截图目录:', SHOT_DIR);
process.exit(failed.length ? 1 : 0);