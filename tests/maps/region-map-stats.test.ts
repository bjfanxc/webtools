/**
 * 当前版本行政区划地图统计测试（纯函数）
 * 运行：node --experimental-strip-types tests/maps/region-map-stats.test.ts
 * 真实数据取自民政部 Xzqh20251231（public/data/region-data.json）；
 * 合成夹具明确标注「非真实数据」，仅用于边界规则验证。
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildDivisionMapStats, buildRegionMapStats } from '../../src/utils/region-map-stats.ts';
import type { RegionNode } from '../../src/types/region.ts';
import { createAsyncSuite, ROOT } from '../versions/_helpers.ts';

const suite = createAsyncSuite('当前版本地图统计（region-map-stats）');

const dataset = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'public', 'data', 'region-data.json'), 'utf-8')
) as { provinces: RegionNode[]; stats: { province: number; city: number; county: number; town: number } };

const stats = buildRegionMapStats(dataset.provinces);

// 直接遍历展示树求守恒（展示树对直辖市辖区/省直辖县级有层级投影，
// 与 dataset.stats 的官方口径统计不同，不可混用；顶部 StatsBar 展示官方口径）
let walkCity = 0, walkCounty = 0, walkTown = 0;
for (const p of dataset.provinces) {
  for (const c of p.children ?? []) {
    walkCity++;
    for (const county of c.children ?? []) {
      walkCounty++;
      walkTown += county.children?.length ?? 0;
    }
  }
}

await suite.equal('省级总数与官方数据一致', stats.provinces.length, dataset.stats.province);
await suite.equal('展示树地级计数守恒', stats.totalCities, walkCity);
await suite.equal('展示树县级计数守恒', stats.totalCounties, walkCounty);
await suite.equal('展示树乡级计数守恒', stats.totalTowns, walkTown);

const tw = stats.byName.get('台湾省');
await suite.check('台湾省存在且标注资料暂缺', Boolean(tw && tw.code === '' && tw.missingData), tw?.code);
await suite.equal('台湾省无臆造下级', tw?.cityCount ?? -1, 0);
await suite.deepEqual('资料暂缺省份清单', stats.missingProvinces, ['台湾省']);

await suite.check(
  '有代码省份均为 6 位民政部代码',
  stats.provinces.filter((p) => p.code !== '').every((p) => /^\d{6}$/.test(p.code)),
  `${stats.provinces.filter((p) => p.code !== '').length} 省`
);
await suite.check(
  'byCode/byName 索引完整',
  stats.provinces.every((p) => (p.code ? stats.byCode.get(p.code) === p : true) && stats.byName.get(p.name) === p),
  '索引一致'
);
await suite.deepEqual('确定性：同输入两次构建一致', buildRegionMapStats(dataset.provinces), stats);

const orderedCodes = stats.provinces.map((p) => p.code);
await suite.check(
  '确定性排序：有代码升序、无代码排最后',
  orderedCodes.every((c, i) => i === 0 || c !== '' || orderedCodes.slice(0, i).every((x) => x !== '')),
  `末位=${orderedCodes[orderedCodes.length - 1]}`
);
await suite.check(
  '每省 subTotal 等于三级下级之和',
  stats.provinces.every((p) => p.subTotal === p.cityCount + p.countyCount + p.townCount),
  '守恒'
);
await suite.check('maxSubTotal 大于 0', stats.maxSubTotal > 0, stats.maxSubTotal);

// ---- 合成夹具（明确标注非真实数据）----
const fake: RegionNode[] = [
  {
    code: '110000', name: '甲省（非真实夹具）', level: 1, parentCode: '100000', type: '', status: 'active',
    children: [
      {
        code: '110100', name: '甲市', level: 2, parentCode: '110000', type: '', status: 'active',
        children: [
          { code: '110101', name: '甲县', level: 3, parentCode: '110100', type: '', status: 'active', children: [] },
        ],
      },
    ],
  },
  {
    code: '', name: '乙省（非真实夹具·资料暂缺）', level: 1, parentCode: '100000', type: '', status: 'missing',
    children: [],
  },
];
const fakeStats = buildRegionMapStats(fake);
await suite.equal('夹具：总量不含资料暂缺省', fakeStats.totalCities, 1);
await suite.equal('夹具：县级计数', fakeStats.totalCounties, 1);
await suite.deepEqual('夹具：资料暂缺清单', fakeStats.missingProvinces, ['乙省（非真实夹具·资料暂缺）']);
await suite.equal('夹具：maxSubTotal 只取有资料省份', fakeStats.maxSubTotal, 2);
await suite.equal('夹具：空输入返回空统计', buildRegionMapStats([]).provinces.length, 0);
await suite.equal('夹具：空输入 maxSubTotal 下限为 1', buildRegionMapStats([]).maxSubTotal, 1);

// ---- 下钻分级统计（与真实展示树一致）----
const gdNode = dataset.provinces.find((p) => p.code === '440000')!;
const gzNode = gdNode.children.find((c) => c.code === '440100')!;
const gdLv2 = buildDivisionMapStats(dataset.provinces, 2, '440000');
await suite.equal('地级视图统计项等于省下辖地级/直辖县级数', gdLv2.items.length, gdNode.children.length);
await suite.equal('地级视图按代码可检索广州市', gdLv2.byCode.get('440100')?.name, '广州市');
await suite.check(
  '地级统计 subTotal = childCount + grandChildCount',
  gdLv2.items.every((i) => i.subTotal === i.childCount + i.grandChildCount),
  '守恒'
);
const gzLv3 = buildDivisionMapStats(dataset.provinces, 3, '440000', '440100');
await suite.equal('县级视图统计项等于广州市下辖区县数', gzLv3.items.length, gzNode.children.length);
await suite.check('县级视图含荔湾区且代码正确', gzLv3.byCode.get('440103')?.name === '荔湾区', '荔湾区');
await suite.equal('县级视图图例指标为乡级数（grandChildCount 不累计孙级以下）', gzLv3.items.every((i) => i.grandChildCount === 0), true);

const bjNode = dataset.provinces.find((p) => p.code === '110000')!;
const bjDistricts = buildDivisionMapStats(dataset.provinces, 3, '110000', '');
await suite.equal('直辖市县级视图（不传地级代码）回退到省级下辖县级节点', bjDistricts.items.length, bjNode.children.length);
await suite.check('北京县级视图含东城区', bjDistricts.byName.has('东城区'), '东城区');

suite.finish();
