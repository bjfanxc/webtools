/**
 * 导出工具测试（CSV 转义 / 公式注入防护 / UTF-8 BOM / JSON 元数据）
 * 运行：node --experimental-strip-types tests/utils/export.test.ts
 */
import { createAsyncSuite } from '../versions/_helpers.ts';
import {
  csvCell,
  rowsToCsv,
  sanitizeFilename,
  buildJsonPayload,
  stringifyJsonExport,
} from '../../src/utils/export.ts';

const suite = createAsyncSuite('导出工具（CSV / JSON 溯源）');

suite.section('CSV 单元格转义');
await suite.equal('普通文本原样输出', csvCell('北京市'), '北京市');
await suite.equal('null → 空串', csvCell(null), '');
await suite.equal('undefined → 空串', csvCell(undefined), '');
await suite.equal('数字转字符串', csvCell(110108), '110108');
await suite.equal('含逗号加引号', csvCell('海淀区,北京市'), '"海淀区,北京市"');
await suite.equal('含双引号翻倍并加引号', csvCell('A"B'), '"A""B"');
await suite.equal('含换行加引号', csvCell('第一行\n第二行'), '"第一行\n第二行"');
await suite.equal('含回车加引号', csvCell('a\rb'), '"a\rb"');

suite.section('公式注入防护');
for (const pat of ['=1+1', '+SUM(A1:A2)', '-2+3', '@cmd', '\tfoo', '\rbar']) {
  const raw = pat.replace('\t', 'TAB').replace('\r', 'CR');
  const out = csvCell(pat);
  const protectedOk = out.startsWith(`'`) || out.startsWith(`"'`);
  await suite.check(`以 ${raw} 开头被前置单引号保护`, protectedOk, `实际输出 ${JSON.stringify(out)}`);
}
await suite.equal('=1+1 防护结果', csvCell('=1+1'), "'=1+1");
await suite.equal('=1+1 含逗号时先防护再转义', csvCell('=1,2'), `"'=1,2"`);
await suite.equal('数字类型不当作公式', csvCell(-12), '-12');
await suite.equal('中间含 = 不误伤', csvCell('a=b'), 'a=b');

suite.section('rowsToCsv（BOM 与行分隔）');
const csv = rowsToCsv(['名称', '代码'], [['北京市', '110000'], ['海淀区,市辖区', '110108']]);
await suite.equal('以 UTF-8 BOM 开头', csv.charCodeAt(0), 0xfeff);
await suite.equal('行间使用 CRLF', csv.split('\r\n').length, 3);
await suite.equal(
  '表头与数据行正确',
  csv.slice(1),
  '名称,代码\r\n北京市,110000\r\n"海淀区,市辖区",110108'
);
await suite.equal('空数据仅输出表头', rowsToCsv(['a', 'b'], []).slice(1), 'a,b');

suite.section('文件名清理');
await suite.equal('路径分隔符与空白替换为下划线', sanitizeFilename('diff/2024:2025 v1'), 'diff_2024_2025_v1');
await suite.equal('去除首尾下划线', sanitizeFilename('  报告  '), '报告');
await suite.equal('空名回退 export', sanitizeFilename(''), 'export');

suite.section('JSON 导出元数据');
const payload = buildJsonPayload(
  { title: '行政区划变更', source: '民政部', version: '2025', dataAsOf: '2025-12-31', codeStandard: 'mca' },
  [{ id: 'c1' }]
);
await suite.check('自动补充 exportedAt', typeof payload.meta.exportedAt === 'string' && !Number.isNaN(Date.parse(payload.meta.exportedAt)));
await suite.equal('保留全部传入元数据', payload.meta.source, '民政部');
await suite.equal('数据原样承载', Array.isArray(payload.data) && payload.data.length, 1);
const fixed = buildJsonPayload({ title: 't', exportedAt: '2024-01-01T00:00:00.000Z' }, null);
await suite.equal('显式 exportedAt 不被覆盖', fixed.meta.exportedAt, '2024-01-01T00:00:00.000Z');
const text = stringifyJsonExport({ title: 't', exportedAt: '2024-01-01T00:00:00.000Z' }, { n: 1 });
await suite.check('JSON 文本使用 2 空格缩进', text.includes('\n  "meta"'));
const parsed = JSON.parse(text) as { meta: { title: string; exportedAt: string }; data: { n: number } };
await suite.equal('序列化后可还原 meta.title', parsed.meta.title, 't');
await suite.equal('序列化后可还原 data', parsed.data.n, 1);

suite.finish();
