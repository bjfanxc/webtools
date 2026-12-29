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

  await ctx.close();
}

ok('无控制台/运行时错误', results.consoleErrors.length === 0, results.consoleErrors.slice(0, 5).join(' | '));

await browser.close();
fs.writeFileSync(path.join(ROOT, 'reports', 'ui-regression.json'), JSON.stringify(results, null, 2));
const failed = results.regression.filter((r) => !r.pass);
console.log(`\n=== 回归 ${results.regression.length} 项，失败 ${failed.length} 项 ===`);
console.log('截图目录:', SHOT_DIR);
process.exit(failed.length ? 1 : 0);