/**
 * 地图省名标签测试（纯函数）
 * 运行：node --experimental-strip-types tests/maps/region-map-labels.test.ts
 * 真实边界资产取自 public/data/geo/provinces.json（高德一次性采集，GCJ-02）；
 * 合成用例仅用于通用简称与避让规则验证，非真实行政区划数据。
 */
import fs from 'node:fs';
import path from 'node:path';
import { shortProvinceName, placeProvinceLabel, PROVINCE_SHORT_NAMES, LABEL_OFFSETS } from '../../src/utils/region-map-labels.ts';
import { createAsyncSuite, ROOT } from '../versions/_helpers.ts';

const suite = createAsyncSuite('地图省名标签（region-map-labels）');

const geo = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo', 'provinces.json'), 'utf-8')
) as {
  features: Array<{ properties: { adcode: string; mcaCode?: string; fullname: string; center: [number, number] | null } }>;
};

// 1. 34 省全称 → 简称均有确定映射，且不含行政级别后缀
await suite.equal('边界资产覆盖 34 省', geo.features.length, 34);
await suite.equal('显式简称表覆盖 34 省', Object.keys(PROVINCE_SHORT_NAMES).length, 34);
for (const f of geo.features) {
  const short = shortProvinceName(f.properties.fullname);
  await suite.equal(
    `${f.properties.fullname} → ${short}`,
    shortProvinceName(f.properties.fullname) === short && !/(省|市|自治区|特别行政区)$/.test(short),
    true
  );
}
await suite.equal('内蒙古简称正确', shortProvinceName('内蒙古自治区'), '内蒙古');
await suite.equal('新疆简称正确', shortProvinceName('新疆维吾尔自治区'), '新疆');
await suite.equal('香港简称正确', shortProvinceName('香港特别行政区'), '香港');
await suite.equal('台湾简称正确', shortProvinceName('台湾省'), '台湾');
await suite.equal('未知全称仅去通用后缀', shortProvinceName('某示例省'), '某示例');
await suite.equal('空字符串不崩溃', shortProvinceName(''), '');

// 2. 密集区域避让：引线启用且偏移非零；其余省份原位标注
await suite.equal('避让表仅覆盖密集区域', Object.keys(LABEL_OFFSETS).length, 5);
for (const f of geo.features) {
  const center = f.properties.center;
  await suite.equal(`${f.properties.fullname} 有中心点`, Boolean(center), true);
  if (!center) continue;
  const p = placeProvinceLabel(f.properties.fullname, center);
  const expectedLeader = f.properties.fullname in LABEL_OFFSETS;
  await suite.equal(`${f.properties.fullname} 引线标记`, p.leader, expectedLeader);
  await suite.equal(`${f.properties.fullname} 锚点为真实中心`, p.anchor[0] === center[0] && p.anchor[1] === center[1], true);
  if (!expectedLeader) {
    await suite.equal(`${f.properties.fullname} 无偏移`, p.pos[0] === center[0] && p.pos[1] === center[1], true);
  }
}

// 3. 避让偏移后的标签在 viewBox 内，且港澳、京沪津互相分离
const VB_W = 1000, VB_H = 736, CENTER_LNG = 104.5, CENTER_LAT = 36, LAT_SPAN = 38;
const KX = Math.cos((35 * Math.PI) / 180), SCALE = VB_H / LAT_SPAN;
const project = ([lng, lat]: [number, number]): [number, number] => [
  (lng - CENTER_LNG) * KX * SCALE + VB_W / 2,
  (CENTER_LAT - lat) * SCALE + VB_H / 2,
];
const placed = geo.features.map((f) => ({
  name: f.properties.fullname,
  ...placeProvinceLabel(f.properties.fullname, project(f.properties.center!)),
}));
for (const p of placed) {
  await suite.equal(`${p.name} 标签在画布内`, p.pos[0] > 0 && p.pos[0] < VB_W && p.pos[1] > 0 && p.pos[1] < VB_H, true);
}
const dense = ['北京市', '天津市', '上海市', '香港特别行政区', '澳门特别行政区'];
for (let i = 0; i < dense.length; i++) {
  for (let j = i + 1; j < dense.length; j++) {
    const a = placed.find((p) => p.name === dense[i])!;
    const b = placed.find((p) => p.name === dense[j])!;
    const dist = Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1]);
    await suite.equal(`${a.text} 与 ${b.text} 标签分离 (>30)`, dist > 30, true);
  }
}

suite.finish();
