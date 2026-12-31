/**
 * 地图边界轻量加载器测试
 * 运行：node --experimental-strip-types tests/maps/geo-map-loader.test.ts
 * 使用真实 public/data/maps 静态资产（2025 年高德 GCJ-02 简化边界），
 * 通过磁盘客户端模拟浏览器 fetch 链路；合成用例仅用于错误路径验证。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  clearGeoMapCache,
  findFeatureByName,
  loadCityGeo,
  loadCountyGeo,
  loadMapMeta,
  loadProvinceGeo,
  type GeoMapClient,
} from '../../src/services/geo-map-loader.ts';
import { createAsyncSuite, ROOT } from '../versions/_helpers.ts';

const suite = createAsyncSuite('地图边界加载（geo-map-loader）');
const PUBLIC_ROOT = path.join(ROOT, 'public');
const BASE = 'http://test.local/';

interface DiskGeoClient {
  calls: string[];
  client: GeoMapClient;
}
function diskClient(): DiskGeoClient {
  const calls: string[] = [];
  const client: GeoMapClient = async (url) => {
    calls.push(url);
    const rel = url.replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '');
    const file = path.join(PUBLIC_ROOT, rel);
    if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => null };
    const text = fs.readFileSync(file, 'utf-8');
    return { ok: true, status: 200, json: async () => JSON.parse(text) };
  };
  return { calls, client };
}

clearGeoMapCache();

// ---- 省级 ----
{
  const { calls, client } = diskClient();
  const geo = await loadProvinceGeo(client, BASE);
  await suite.equal('省级要素 34 个', geo.features.length, 34);
  const names = geo.features.map((f) => f.properties.name);
  await suite.equal('省级名称唯一', new Set(names).size, 34);
  await suite.check('名称均非空', names.every((n) => typeof n === 'string' && n.length > 0), 'ok');
  await suite.check(
    '每省都有行政中心 cp',
    geo.features.every((f) => Array.isArray(f.properties.cp) && f.properties.cp.length === 2),
    'ok'
  );
  const tw = findFeatureByName(geo, '台湾省');
  await suite.check('台湾省存在且不补造代码', Boolean(tw && tw.properties.regionCode === undefined), String(tw?.properties.regionCode));
  const gd = findFeatureByName(geo, '广东省');
  await suite.equal('广东省民政部代码 440000', gd?.properties.regionCode, '440000');
  await suite.equal('首次读取省级请求 1 次', calls.length, 1);
  await suite.check('请求路径为 data/maps/provinces.json', calls[0].includes('/data/maps/provinces.json'), calls[0]);

  const again = await loadProvinceGeo(client, BASE);
  await suite.check('二次读取命中缓存（同一对象、无新增请求）', again === geo && calls.length === 1, `${calls.length} 次请求`);
}

// ---- 地级 ----
{
  const { calls, client } = diskClient();
  const gdCities = await loadCityGeo('440000', client, BASE);
  await suite.equal('广东地级边界 21 个', gdCities?.features.length, 21);
  const names = (gdCities?.features ?? []).map((f) => f.properties.name);
  await suite.equal('同一省地级名称唯一', new Set(names).size, names.length);
  await suite.check('地级要素带民政部代码', (gdCities?.features ?? []).every((f) => /^\d{6}$/.test(f.properties.regionCode ?? '')), 'ok');
  const firstCallCount = calls.length;

  const bjCities = await loadCityGeo('110000', client, BASE);
  await suite.equal('直辖市无地级边界文件返回 null', bjCities, null);
  const twCities = await loadCityGeo('710000', client, BASE);
  await suite.equal('无地级文件的代码（台湾）返回 null', twCities, null);
  await suite.equal('非法省级代码直接返回 null', await loadCityGeo('abc', client, BASE), null);

  const callsAfter = calls.length;
  const gdCitiesAgain = await loadCityGeo('440000', client, BASE);
  await suite.check('地级二次读取命中缓存', gdCitiesAgain === gdCities && calls.length === callsAfter, `${firstCallCount}→${callsAfter}`);
  await suite.check('空结果同样缓存（404 不重复请求）', (await loadCityGeo('110000', client, BASE)) === null && calls.length === callsAfter, 'ok');
}

// ---- 县级 ----
{
  const { client } = diskClient();
  const bjCounties = await loadCountyGeo('110000', client, BASE);
  await suite.equal('北京县级（区）边界 16 个', bjCounties?.features.length, 16);
  await suite.check(
    '直辖市区县 parentCode 为省级代码',
    (bjCounties?.features ?? []).every((f) => f.properties.parentCode === '110000'),
    'ok'
  );

  const gdCounties = await loadCountyGeo('440000', client, BASE);
  await suite.check('广东县级要素存在', Boolean(gdCounties && gdCounties.features.length > 100), String(gdCounties?.features.length));
  const gz = (gdCounties?.features ?? []).filter((f) => f.properties.parentCode === '440100');
  await suite.equal('广州县级要素 11 个', gz.length, 11);
  const hubei = await loadCountyGeo('420000', client, BASE);
  const direct = (hubei?.features ?? []).filter((f) => f.properties.parentCode === '420000');
  await suite.check(
    '湖北省直辖县级（仙桃/潜江/天门/神农架）parentCode 为 420000',
    direct.length === 4 && direct.some((f) => f.properties.name === '仙桃市'),
    `${direct.length} 个`
  );
  await suite.equal('港澳台无县级边界文件返回 null', await loadCountyGeo('810000', client, BASE), null);
}

// ---- 元数据 ----
{
  const { client } = diskClient();
  const meta = await loadMapMeta(client, BASE);
  await suite.check('边界来源为高德', meta.provider.includes('高德'), meta.provider);
  await suite.equal('坐标系 GCJ-02', meta.coordinateSystem, 'GCJ-02');
  await suite.equal('元数据省级数量 34', meta.counts.provinces, 34);
  await suite.equal('元数据地级数量 333', meta.counts.cities, 333);
  await suite.equal('元数据县级数量 2843', meta.counts.counties, 2843);
  await suite.check('含合规用途说明', meta.licenseNote.includes('标准地图'), meta.licenseNote.slice(0, 20));
}

// ---- 错误路径与失败不缓存 ----
{
  clearGeoMapCache();
  let calls = 0;
  let mode: 'bad-json' | 'bad-shape' | 'server-error' | 'ok' = 'bad-json';
  const client: GeoMapClient = async () => {
    calls++;
    if (mode === 'server-error') return { ok: false, status: 500, json: async () => null };
    if (mode === 'bad-json') {
      return {
        ok: true,
        status: 200,
        json: async () => {
          throw new Error('Unexpected token');
        },
      };
    }
    if (mode === 'bad-shape') return { ok: true, status: 200, json: async () => ({ type: 'FeatureCollection', features: [] }) };
    return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(path.join(PUBLIC_ROOT, 'data', 'maps', 'provinces.json'), 'utf-8')) };
  };

  let failed = '';
  try {
    await loadProvinceGeo(client, 'http://err.local/');
  } catch (e) {
    failed = e instanceof Error ? e.message : String(e);
  }
  await suite.check('非法 JSON 抛出可读错误', failed.includes('不是合法 JSON'), failed);

  mode = 'bad-shape';
  failed = '';
  try {
    await loadProvinceGeo(client, 'http://err.local/');
  } catch (e) {
    failed = e instanceof Error ? e.message : String(e);
  }
  await suite.check('空 FeatureCollection 结构不合法', failed.includes('结构不合法'), failed);

  mode = 'server-error';
  failed = '';
  try {
    await loadMetaError(client);
  } catch (e) {
    failed = e instanceof Error ? e.message : String(e);
  }
  await suite.check('HTTP 500 抛错并含状态码', failed.includes('HTTP 500'), failed);

  const beforeOk = calls;
  mode = 'ok';
  const recovered = await loadProvinceGeo(client, 'http://err.local/');
  await suite.equal('失败结果不缓存，重试可恢复', recovered.features.length, 34);
  await suite.check('重试确实重新请求', calls > beforeOk, `${beforeOk}→${calls}`);
}

async function loadMetaError(client: GeoMapClient): Promise<void> {
  await loadMapMeta(client, 'http://err.local/');
}

// ---- 静态服务器把 404 回退为 HTML（200 非 JSON）时，地级 / 县级文件按不存在处理 ----
{
  const html: GeoMapClient = async (url) => ({
    ok: true,
    status: 200,
    json: async () => {
      throw new Error(`Unexpected token '<' (${url})`);
    },
  });
  const base = 'http://html-fallback.local/';
  await suite.equal('HTML 回退的直辖市地级文件返回 null', await loadCityGeo('110000', html, base), null);
  await suite.equal('HTML 回退的县级文件返回 null', await loadCountyGeo('710000', html, base), null);

  let failed = '';
  try {
    await loadCityGeo(
      '440000',
      async () => ({ ok: false, status: 503, json: async () => null }),
      'http://html-err.local/'
    );
  } catch (e) {
    failed = e instanceof Error ? e.message : String(e);
  }
  await suite.check('地级文件 5xx 仍抛错并含状态码', failed.includes('HTTP 503'), failed);
}

suite.finish();
