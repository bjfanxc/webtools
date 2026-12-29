/**
 * 全局搜索自动化验收测试
 * 运行：node --experimental-strip-types scripts/test-search.ts
 * 逐项验证：中文 / 全拼 / 首字母 / 代码 / 模糊搜索、多音字校正、定位上级链路、大数据量性能。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSearchIndex, searchEntries } from '../src/utils/search.ts';
import type { RegionNode } from '../src/types/region.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataFile = path.resolve(__dirname, '../public/data/region-data.json');
const dataset = JSON.parse(fs.readFileSync(dataFile, 'utf8')) as {
  provinces: RegionNode[];
};

let pass = 0;
let fail = 0;
const failures: string[] = [];

function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    failures.push(label + (detail ? ` (${detail})` : ''));
    console.log(`  ✗ ${label} ${detail}`);
  }
}

// ---- 构建索引（计时）----
console.log('\n[1] 构建搜索索引（含拼音，一次性预处理）');
const t0 = performance.now();
const index = buildSearchIndex(dataset.provinces);
const buildMs = performance.now() - t0;
console.log(`  索引条目: ${index.length}，耗时 ${buildMs.toFixed(1)}ms`);
check('索引条目数 > 40000', index.length > 40000, `实际 ${index.length}`);
check('索引构建耗时 < 3000ms', buildMs < 3000, `${buildMs.toFixed(1)}ms`);
const sample = index.find((e) => e.code === '110000');
check('北京市全拼 = beijingshi', sample?.py === 'beijingshi', sample?.py);
check('北京市首字母 = bjs', sample?.initials === 'bjs', sample?.initials);

// ---- 搜索能力 ----
const top = (q: string) => searchEntries(index, q, 50)[0];
const has = (q: string, name: string) =>
  searchEntries(index, q, 50).some((r) => r.name === name);
const topCode = (q: string, code: string) => top(q)?.code === code;
const topName = (q: string, name: string) => top(q)?.name === name;

console.log('\n[2] 中文名称搜索');
check('北京市 → 北京市', topName('北京市', '北京市'));
check('海淀区 → 海淀区(110108)', topCode('海淀区', '110108'));
check('朝阳 → 含北京朝阳区', has('朝阳', '朝阳区'));
check('朝阳 → 含辽宁朝阳市', has('朝阳', '朝阳市'));
check('部分关键词 "家庄" → 含石家庄市', has('家庄', '石家庄市'));

console.log('\n[3] 行政区划代码搜索');
check('110108 → 海淀区', topCode('110108', '110108') && topName('110108', '海淀区'));
check('110000 → 北京市', topCode('110000', '110000'));
check('前缀 11 → 北京市', topCode('11', '110000'));
check('前缀 1101 → 含东城区(110101)', has('1101', '东城区'));

console.log('\n[4] 全拼搜索');
check('beijing → 北京市', topCode('beijing', '110000'));
check('haidian → 海淀区', topCode('haidian', '110108'));
check('chongqing → 重庆市', topName('chongqing', '重庆市'));
check('xiamen → 厦门市', topName('xiamen', '厦门市'));
check('guangzhou → 广州市', topName('guangzhou', '广州市'));
check('zhangjiakou → 张家口市', topName('zhangjiakou', '张家口市'));
check('lvliang → 吕梁市(ü→v)', topName('lvliang', '吕梁市'));

console.log('\n[5] 拼音首字母搜索');
check('bj → 北京市', topCode('bj', '110000'));
check('hdq → 海淀区', topCode('hdq', '110108'));
check('cqs → 重庆市', topName('cqs', '重庆市'));
check('sz → 含深圳市', has('sz', '深圳市'));

console.log('\n[6] 部分模糊搜索');
check('aidian → 含海淀区', has('aidian', '海淀区'));
check('eijing → 含北京市', has('eijing', '北京市'));

console.log('\n[7] 多音字地名校正');
check('yueqing → 含乐清市', has('yueqing', '乐清市'));
check('yuxian → 含蔚县', has('yuxian', '蔚县'));
check('shanxian → 含单县', has('shanxian', '单县'));
check('hongtong → 含洪洞县', has('hongtong', '洪洞县'));
check('biyang → 含泌阳县', has('biyang', '泌阳县'));
check('laoting → 含乐亭县', has('laoting', '乐亭县'));
check('xiezhou → 含解州镇', has('xiezhou', '解州镇'));
check('xinzhuang → 含莘庄镇', has('xinzhuang', '莘庄镇'));
check('dabu → 含大埔县', has('dabu', '大埔县'));
check('luhe → 含六合区', has('luhe', '六合区'));
check('guoyang → 含涡阳县', has('guoyang', '涡阳县'));
check('huangpi → 含黄陂区', has('huangpi', '黄陂区'));
check('luan → 含六安市', has('luan', '六安市'));

// ---- 定位上级链路完整性（自动展开的前提）----
console.log('\n[8] 定位上级链路完整性');
const byCode = new Map<string, RegionNode>();
const walk = (n: RegionNode) => {
  if (n.code) byCode.set(n.code, n);
  n.children.forEach(walk);
};
dataset.provinces.forEach(walk);
function chainComplete(code: string): boolean {
  let cur = byCode.get(code);
  while (cur && cur.parentCode && cur.parentCode !== '100000') {
    const p = byCode.get(cur.parentCode);
    if (!p) return false;
    cur = p;
  }
  return !!cur;
}
check('海淀区(110108) 上级链路完整', chainComplete('110108'));
check('东华门街道(110101001) 上级链路完整', chainComplete('110101001'));
check('长安区(130102) 上级链路完整', chainComplete('130102'));
check('东莞市乡镇(441900003) 上级链路完整', chainComplete('441900003'));

// ---- 性能 ----
console.log('\n[9] 大数据量搜索性能');
const queries = [
  '北京市', '海淀区', '110108', 'beijing', 'bj', 'haidian', 'chongqing',
  'xiamen', 'guangzhou', 'sz', '朝阳', '家庄', 'aidian', 'yueqing', '11',
  'zhangjiakou', 'lvliang', 'hdq', 'cqs', '上海', 'pudong', '新区',
];
const N = 100;
const p0 = performance.now();
for (let i = 0; i < N; i++) for (const q of queries) searchEntries(index, q, 50);
const totalMs = performance.now() - p0;
const perQuery = totalMs / (N * queries.length);
console.log(`  ${N * queries.length} 次搜索总耗时 ${totalMs.toFixed(1)}ms，平均 ${perQuery.toFixed(2)}ms/次`);
check('平均单次搜索 < 10ms', perQuery < 10, `${perQuery.toFixed(2)}ms`);
check('结果数量上限 50', searchEntries(index, '市', 50).length <= 50);

// ---- 汇总 ----
console.log('\n========================================');
console.log(`通过 ${pass} 项，失败 ${fail} 项`);
if (failures.length) {
  console.log('失败明细:');
  failures.forEach((f) => console.log('  - ' + f));
  process.exit(1);
} else {
  console.log('全部验收项通过 ✔');
}