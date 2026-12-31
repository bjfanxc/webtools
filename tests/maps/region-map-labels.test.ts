/**
 * 地图省名/地名简写测试（纯函数）
 * 运行：node --experimental-strip-types tests/maps/region-map-labels.test.ts
 * 真实名称来自 public/data/maps/provinces.json（2025 年高德边界，GCJ-02）。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  PROVINCE_SHORT_NAMES,
  shortProvinceName,
  shortDivisionName,
} from '../../src/utils/region-map-labels.ts';
import { createAsyncSuite, ROOT } from '../versions/_helpers.ts';

const suite = createAsyncSuite('地图省名标签（region-map-labels）');

const geo = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'public', 'data', 'maps', 'provinces.json'), 'utf-8')
) as { features: Array<{ properties: { name: string; cp?: [number, number] } }> };

await suite.equal('边界资产覆盖 34 省', geo.features.length, 34);
await suite.equal('显式简称表覆盖 34 省', Object.keys(PROVINCE_SHORT_NAMES).length, 34);

const shorts = new Set<string>();
for (const f of geo.features) {
  const short = shortProvinceName(f.properties.name);
  await suite.check(
    `${f.properties.name} → ${short}`,
    Boolean(short) && !/(省|市|自治区|特别行政区)$/.test(short),
    short
  );
  shorts.add(short);
  await suite.check(`${f.properties.name} 有中心点 cp`, Boolean(f.properties.cp), String(f.properties.cp));
}
await suite.equal('34 省简称互不重复', shorts.size, 34);
await suite.equal('内蒙古简称正确', shortProvinceName('内蒙古自治区'), '内蒙古');
await suite.equal('新疆简称正确', shortProvinceName('新疆维吾尔自治区'), '新疆');
await suite.equal('香港简称正确', shortProvinceName('香港特别行政区'), '香港');
await suite.equal('台湾简称正确', shortProvinceName('台湾省'), '台湾');
await suite.equal('未知全称仅去通用后缀', shortProvinceName('某示例省'), '某示例');
await suite.equal('空字符串不崩溃', shortProvinceName(''), '');

await suite.equal('地级市去「市」', shortDivisionName('广州市'), '广州');
await suite.equal('自治州去「自治州」', shortDivisionName('恩施土家族苗族自治州'), '恩施土家族苗族');
await suite.equal('县去「县」', shortDivisionName('荔湾区'), '荔湾');
await suite.equal('自治县去后缀', shortDivisionName('白沙黎族自治县'), '白沙黎族');
await suite.equal('盟去「盟」', shortDivisionName('锡林郭勒盟'), '锡林郭勒');
await suite.equal('省直辖县级市保留简称', shortDivisionName('仙桃市'), '仙桃');
await suite.equal('未知县级简称仅去后缀', shortDivisionName('某示例县'), '某示例');
await suite.equal('空字符串不崩溃', shortDivisionName(''), '');

suite.finish();
