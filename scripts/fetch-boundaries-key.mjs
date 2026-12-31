/**
 * 个人 key 一次性边界采集（第五阶段 · 地图可视化 · 合规白名单服务商）
 * ------------------------------------------------------------
 * 用用户自备的免费个人 Web服务 key（高德 / 腾讯，均属合规白名单）一次性
 * 采集全国 34 省级行政区边界（GCJ-02），落盘 .capture-key.json，再由
 * process-geo.mjs 规范化为静态资产 public/data/geo/provinces.json。
 * 采集完成后运行时零 key；key 仅经环境变量传入，绝不写入前端代码或仓库。
 *
 * 用法（Git Bash）：
 *   AMAP_KEY=你的高德Web服务key node scripts/fetch-boundaries-key.mjs amap
 *   TENCENT_KEY=你的腾讯key        node scripts/fetch-boundaries-key.mjs tencent
 * 然后：
 *   node scripts/process-geo.mjs data-archive/geo-raw/.capture-key.json
 *
 * 高德申请：https://console.amap.com → 应用管理 → 创建应用 → 添加 Key（服务平台选「Web服务」）
 * 腾讯申请：https://lbs.qq.com → 控制台 → 应用管理 → 创建应用 → 添加 Key（启用 WebServiceAPI）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW_DIR = path.join(ROOT, 'data-archive', 'geo-raw');
const OUT = path.join(RAW_DIR, '.capture-key.json');
fs.mkdirSync(RAW_DIR, { recursive: true });

const provider = (process.argv[2] || 'amap').toLowerCase();
const KEY = provider === 'tencent' ? process.env.TENCENT_KEY : process.env.AMAP_KEY;
if (!KEY) {
  console.error(`✘ 缺少 key：请设置 ${provider === 'tencent' ? 'TENCENT_KEY' : 'AMAP_KEY'} 环境变量`);
  process.exit(1);
}

const regionData = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'region-data.json'), 'utf-8'));
const provinces = regionData.provinces.map((p) => ({ code: p.code, name: p.name }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round6 = (n) => Math.round(n * 1e6) / 1e6;

function closeRing(ring) {
  if (ring.length > 2) {
    const a = ring[0], b = ring[ring.length - 1];
    if (a[0] !== b[0] || a[1] !== b[1]) ring.push([a[0], a[1]]);
  }
  return ring;
}

/** 高德 polyline："lng,lat;lng,lat|lng,lat;..."（| 分隔多块，; 分隔点） */
function amapToMultiPolygon(polyline) {
  return polyline
    .split('|')
    .filter(Boolean)
    .map((seg) => [
      closeRing(
        seg
          .split(';')
          .filter(Boolean)
          .map((pt) => {
            const [lng, lat] = pt.split(',').map(Number);
            return [round6(lng), round6(lat)];
          })
      ),
    ]);
}

/** 腾讯 WebService polygon：[ ["lat,lng", ...], ... ]（每块一个环） */
function tencentToMultiPolygon(polygon) {
  return polygon.map((ring) => [
    closeRing(
      ring.map((s) => {
        const [lat, lng] = String(s).split(',').map(Number);
        return [round6(lng), round6(lat)];
      })
    ),
  ]);
}

async function fetchAmap(code) {
  const url = `https://restapi.amap.com/v3/config/district?key=${KEY}&keywords=${code}&subdistrict=0&extensions=all&output=json`;
  const res = await fetch(url);
  const j = await res.json();
  if (j.status !== '1' || !j.districts || !j.districts.length) {
    throw new Error(`amap status=${j.status} info=${j.info}`);
  }
  const d = j.districts[0];
  if (!d.polyline) throw new Error('amap 无 polyline');
  const center = d.center ? d.center.split(',').map(Number) : null;
  return {
    adcode: String(d.adcode),
    name: d.name,
    fullname: d.name,
    center: center ? [round6(center[0]), round6(center[1])] : null,
    coordinates: amapToMultiPolygon(d.polyline),
  };
}

async function fetchTencent(code) {
  const url = `https://apis.map.qq.com/ws/district/v1/search?key=${KEY}&keyword=${code}&get_polygon=1`;
  const res = await fetch(url);
  const j = await res.json();
  if (j.status !== 0 || !j.result || !j.result[0] || !j.result[0][0]) {
    throw new Error(`tencent status=${j.status} message=${j.message}`);
  }
  const d = j.result[0][0];
  if (!d.polygon || !d.polygon.length) throw new Error('tencent 无 polygon');
  const center = d.location ? [round6(d.location.lng), round6(d.location.lat)] : null;
  return {
    adcode: String(d.id),
    name: d.name,
    fullname: d.fullname,
    center,
    coordinates: tencentToMultiPolygon(d.polygon),
  };
}

const fetchOne = provider === 'tencent' ? fetchTencent : fetchAmap;
const features = [];
const failures = [];
console.log(`服务商：${provider}，待采 ${provinces.length} 省`);

for (let i = 0; i < provinces.length; i++) {
  const p = provinces[i];
  // 台湾省在民政部数据中无代码（p.code === ''），按名称请求；绝不自造民政部代码
  const keyword = p.code || p.name;
  let item = null;
  for (let attempt = 0; attempt < 6 && !item; attempt++) {
    try {
      item = await fetchOne(keyword);
    } catch (e) {
      const limited = /EXCEED|LIMIT|QPS/i.test(e.message);
      console.log(`  WARN ${p.name} ${e.message}（重试 ${attempt + 1}）`);
      await sleep((limited ? 1800 : 800) * Math.pow(2, attempt));
    }
  }
  if (!item) {
    failures.push(p.name);
    console.log(`  FAIL ${p.name}`);
    continue;
  }
  features.push({
    type: 'Feature',
    properties: {
      adcode: item.adcode,
      mcaCode: p.code,
      name: item.name,
      fullname: item.fullname,
      center: item.center,
    },
    geometry: { type: 'MultiPolygon', coordinates: item.coordinates },
  });
  if ((i + 1) % 5 === 0) console.log(`  进度 ${i + 1}/${provinces.length}`);
  await sleep(700); // 保守 pacing，避免 QPS 限流
}

const provenance = {
  source: provider === 'tencent' ? '腾讯位置服务 WebServiceAPI district/v1/search' : '高德开放平台 Web服务 行政区域查询 district',
  provider: provider === 'tencent' ? 'Tencent Maps' : 'AMap (Gaode)',
  providerUrl: provider === 'tencent' ? 'https://lbs.qq.com/service/webService/webServiceGuide/webServiceDistrict' : 'https://lbs.amap.com/api/webservice/guide/api/district',
  coordinateSystem: 'GCJ-02',
  polygonNote: provider === 'tencent' ? 'get_polygon=1 含海域' : 'extensions=all 行政区域边界',
  adcodeNote: 'properties.adcode 为地图服务商边界标识；properties.mcaCode 为民政部省级代码（台湾省在民政部数据中无代码，为空字符串），二者不得混用',
  fetchedAt: new Date().toISOString(),
  provinceCount: features.length,
  failures,
  keyUsage: '一次性采集脚本（环境变量传入），运行时不使用 key',
};

fs.mkdirSync(GEO_DIR, { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ geojson: { type: 'FeatureCollection', features }, provenance }), 'utf-8');
console.log(`✔ 采集完成 ${features.length}/${provinces.length} 省，失败 ${failures.length}（${failures.join('、')}）`);
console.log(`  已写入 ${path.relative(ROOT, OUT)}`);
console.log('  下一步：node scripts/process-geo.mjs data-archive/geo-raw/.capture-key.json');