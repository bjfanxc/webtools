/**
 * ECharts 地图 option 构建与色阶测试
 * 运行：node --experimental-strip-types tests/maps/echarts-map-options.test.ts
 * 纯函数验证 option 结构 / tooltip 转义 / 色阶单调性；
 * 真实名称来自 public/data/maps/provinces.json，用于校验标签简称唯一映射。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  MAP_LABEL_DARK,
  MAP_LABEL_LIGHT,
  MAP_ZERO_FILL,
  buildLegendStops,
  lerpColor,
  mapFillColor,
  mapLabelColor,
  mapRatio,
} from '../../src/utils/map-colors.ts';
import {
  buildChoroplethOption,
  buildTooltipHtml,
  escapeHtmlText,
  type ChoroplethDatum,
} from '../../src/utils/echarts-map-options.ts';
import { shortDivisionName, shortProvinceName } from '../../src/utils/region-map-labels.ts';
import { createAsyncSuite, ROOT } from '../versions/_helpers.ts';

const suite = createAsyncSuite('ECharts 地图配置（echarts-map-options）');

// ---- HTML 转义与 tooltip ----
await suite.equal('转义 & < > " \'', escapeHtmlText(`<a href="x">A&B's</a>`), '&lt;a href=&quot;x&quot;&gt;A&amp;B&#39;s&lt;/a&gt;');
await suite.equal('普通文本原样', escapeHtmlText('广东省 440000'), '广东省 440000');

const tip = buildTooltipHtml({
  title: '<script>alert(1)</script>',
  code: '440000',
  rows: [
    { label: '地级', value: 21 },
    { label: '县级', value: 122 },
  ],
  warn: '提示 <b>',
  note: '说明',
});
await suite.check('tooltip 标题被转义', tip.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !tip.includes('<script>'), '已转义');
await suite.check('tooltip 含代码与行列数值', tip.includes('440000') && tip.includes('地级') && tip.includes('>21<') && tip.includes('>122<'), '含数据');
await suite.check('tooltip 含警示与备注并转义', tip.includes('提示 &lt;b&gt;') && tip.includes('说明'), '含提示');
await suite.check('无 code/rows 时不渲染空区块', !buildTooltipHtml({ title: '台湾省', warn: '资料暂缺' }).includes('440000'), 'ok');

// ---- 色阶 ----
await suite.equal('mapRatio 0 → 0', mapRatio(0, 100), 0);
await suite.equal('mapRatio 最大值 → 1', mapRatio(100, 100), 1);
await suite.equal('mapRatio 超出上限截断为 1', mapRatio(500, 100), 1);
await suite.equal('mapRatio 负值 → 0', mapRatio(-5, 100), 0);
await suite.equal('max 为 0 时按 1 处理不产生 NaN', mapRatio(1, 0), 1);
await suite.check('mapRatio 单调不减', mapRatio(10, 100) <= mapRatio(50, 100) && mapRatio(50, 100) <= mapRatio(100, 100), 'ok');
await suite.equal('0 值填色为中性浅灰', mapFillColor(0, 100), MAP_ZERO_FILL);
await suite.check('正值填色为 #rrggbb', /^#[0-9a-f]{6}$/.test(mapFillColor(50, 100)), mapFillColor(50, 100));
await suite.equal('lerpColor 端点一致', lerpColor([224, 236, 253], [37, 99, 235], 0).toLowerCase(), '#e0ecfd');
await suite.equal('lerpColor 终点一致', lerpColor([224, 236, 253], [37, 99, 235], 1).toLowerCase(), '#2563eb');
await suite.equal('lerpColor 超出范围截断', lerpColor([0, 0, 0], [255, 255, 255], 2), '#ffffff');
await suite.equal('小值用深蓝标签', mapLabelColor(1, 100), MAP_LABEL_LIGHT);
await suite.equal('大值用白色标签', mapLabelColor(100, 100), MAP_LABEL_DARK);
await suite.equal('0 值用深蓝标签', mapLabelColor(0, 100), MAP_LABEL_LIGHT);

const stops = buildLegendStops(100);
await suite.equal('图例 5 档', stops.length, 5);
await suite.deepEqual('图例数值刻度', stops.map((s) => s.n), [0, 25, 50, 75, 100]);
await suite.equal('图例 0 档为浅灰', stops[0].color, MAP_ZERO_FILL);
const stops0 = buildLegendStops(0);
await suite.check('max=0 时图例不除零', stops0.every((s) => Number.isFinite(s.n) && /^#[0-9a-f]{6}$/.test(s.color)), 'ok');

// ---- option 结构 ----
const data: ChoroplethDatum[] = [
  { name: '广东省', value: 1200, color: '#2563eb', labelColor: '#ffffff', tooltipHtml: tip },
  { name: '台湾省', value: 0, color: MAP_ZERO_FILL, labelColor: MAP_LABEL_LIGHT, tooltipHtml: '<b>tip</b>', borderColor: '#1d4ed8', borderWidth: 2 },
];
const opt = buildChoroplethOption({
  mapName: 'xzqh-china',
  data,
  showLabels: true,
  labelFormatter: shortProvinceName,
  inset: { mapName: 'xzqh-south-sea', label: '南海诸岛', size: 104, center: ['90%', '87%'] },
  roam: true,
  scaleLimit: { min: 1, max: 8 },
}) as {
  series: Array<Record<string, unknown>>;
  tooltip: { formatter: (p: { data?: { tip?: string }; name?: string }) => string };
  graphic: Array<Record<string, unknown>>;
};
const main = opt.series[0] as {
  id: string;
  type: string;
  map: string;
  roam: boolean;
  scaleLimit: { min: number; max: number };
  label: { show: boolean; formatter: (p: { name: string }) => string };
  data: Array<{ name: string; value: number; tip: string; itemStyle: Record<string, unknown>; label?: { color?: string } }>;
};
await suite.equal('主 series 为 map 且 id=main', `${main.id}/${main.type}/${main.map}`, 'main/map/xzqh-china');
await suite.equal('roam 与缩放范围透传', `${main.roam}/${main.scaleLimit.min}/${main.scaleLimit.max}`, 'true/1/8');
await suite.equal('series 数据数量与要素一致', main.data.length, 2);
await suite.equal('数据项保留名称与数值', `${main.data[0].name}/${main.data[0].value}/${main.data[0].tip}`, `广东省/1200/${tip}`);
await suite.equal('数据项携带填充色', main.data[0].itemStyle.areaColor, '#2563eb');
await suite.equal('数据项可覆盖选中边框', `${main.data[1].itemStyle.borderColor}/${main.data[1].itemStyle.borderWidth}`, '#1d4ed8/2');
await suite.equal('数据项标签颜色透传', main.data[0].label?.color, '#ffffff');
await suite.equal('标签开关为 true', main.label.show, true);
await suite.equal('标签格式化使用简称', main.label.formatter({ name: '内蒙古自治区' }), '内蒙古');
await suite.equal('tooltip 优先返回预构建 HTML', opt.tooltip.formatter({ data: { tip: '<b>tip</b>' }, name: 'x' }), '<b>tip</b>');
await suite.equal('tooltip 无预构建内容时转义名称', opt.tooltip.formatter({ name: '<x>' }), '&lt;x&gt;');

await suite.equal('有插图时生成第二个 map series', (opt.series[1] as { id: string; map: string; silent: boolean; layoutSize: number }).id + '/' + (opt.series[1] as { id: string; map: string }).map, 'inset/xzqh-south-sea');
await suite.equal('插图 series 静默且尺寸透传', `${(opt.series[1] as { silent: boolean; layoutSize: number }).silent}/${(opt.series[1] as { layoutSize: number }).layoutSize}`, 'true/104');
await suite.check('插图注明南海诸岛', (opt.graphic[0] as { style: { text: string } }).style.text === '南海诸岛', 'ok');

const noInset = buildChoroplethOption({ mapName: 'xzqh-prov-440000', data, showLabels: false }) as {
  series: Array<Record<string, unknown>>;
  graphic: unknown[];
};
await suite.equal('无插图时仅 1 个 series', noInset.series.length, 1);
await suite.equal('无插图时 graphic 为空', noInset.graphic.length, 0);
await suite.equal('标签关闭生效', (noInset.series[0] as { label: { show: boolean } }).label.show, false);
await suite.equal('默认不开启漫游', (noInset.series[0] as { roam: boolean }).roam, false);

// ---- 真实边界名称与标签映射 ----
const geo = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'public', 'data', 'maps', 'provinces.json'), 'utf-8')
) as { features: Array<{ properties: { name: string } }> };
const names = geo.features.map((f) => f.properties.name);
const shortNames = names.map((n) => shortProvinceName(n));
await suite.equal('34 省均有唯一简称（地图标签不碰撞）', new Set(shortNames).size, 34);
const realOpt = buildChoroplethOption({
  mapName: 'xzqh-china',
  data: geo.features.map((f) => ({ name: f.properties.name, value: 1, color: mapFillColor(1, 10) })),
  labelFormatter: shortProvinceName,
}) as { series: Array<{ data: Array<{ name: string }> }> };
await suite.equal('option 数据名称与地理要素一一对应', realOpt.series[0].data.every((d, i) => d.name === names[i]), true);
await suite.equal('地级简称示例（广州市→广州）', shortDivisionName('广州市'), '广州');

suite.finish();
