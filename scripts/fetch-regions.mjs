/**
 * 行政区划数据抓取与清洗脚本
 * 数据来源：民政部 国家地名信息库（https://dmfw.mca.gov.cn/XzqhVersionPublish.html）
 * 数据版本：Xzqh20251231（截至 2025-12-31 的全国省、地、县、乡四级行政区划建制代码）
 *
 * 用法：node scripts/fetch-regions.mjs
 * 输出：public/data/region-data.json
 *
 * 说明：
 * - 省/地/县三级来自官方树形接口 xzqh/getList（maxLevel=3）
 * - 乡级来自官方接口 xzqh/getCodeList2（按县级代码逐个查询，带本地缓存可断点续抓）
 * - 代码规范：省/地/县为 6 位代码，乡级为 9 位代码（民政部行政区划代码标准）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const RAW_TREE = path.join(__dirname, 'xzqh_level3_raw.json');
const TOWN_CACHE = path.join(__dirname, 'townships-cache.json');
const OUT_DIR = path.join(ROOT, 'public', 'data');
const OUT_FILE = path.join(OUT_DIR, 'region-data.json');

const BASE = 'https://dmfw.mca.gov.cn';
const TABLE = 'Xzqh20251231';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CONCURRENCY = 4;
const HEADERS = {
  'User-Agent': UA,
  Referer: `${BASE}/XzqhVersionPublish.html`,
  'Content-Type': 'application/x-www-form-urlencoded',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchTownships(code6, attempt = 1) {
  try {
    const res = await fetch(`${BASE}/xzqh/getCodeList2`, {
      method: 'POST',
      headers: HEADERS,
      body: new URLSearchParams({
        parentCode: code6,
        placeCode: '',
        title: '',
        tableName: TABLE,
        type: '3',
      }).toString(),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.status !== 200 || !Array.isArray(json.data)) {
      throw new Error(`bad response: ${JSON.stringify(json).slice(0, 120)}`);
    }
    // 只保留属于该父级代码的乡级（level=4）节点
    return json.data
      .filter((it) => it.level === 4 && String(it.code).startsWith(code6))
      .map((it) => ({ code: String(it.code), name: it.name }));
  } catch (err) {
    if (attempt < 7) {
      // 指数退避 + 抖动，应对官方接口间歇性 502 限流
      await sleep(1000 * 2 ** (attempt - 1) + Math.random() * 600);
      return fetchTownships(code6, attempt + 1);
    }
    throw new Error(`fetch ${code6} failed: ${err.message}`);
  }
}

/** 将官方树（trimCode 形式）规范化为标准结构 */
function normalizeTree(raw) {
  const pad = (code, level) => {
    const c = String(code);
    if (level === 1) return c.padEnd(6, '0'); // 11 -> 110000
    if (level === 2) return c.padEnd(6, '0'); // 4419 -> 441900
    return c; // 县级已是 6 位
  };
  const walk = (node, parentCode) => {
    const isMissing = node.code === '资料暂缺';
    const code = isMissing ? '' : pad(node.code, node.level);
    const out = {
      code,
      name: node.name,
      level: node.level,
      parentCode,
      type: node.type || '',
      status: isMissing ? 'missing' : 'active',
      children: [],
    };
    for (const ch of node.children || []) {
      out.children.push(walk(ch, code));
    }
    return out;
  };
  return raw.data.children.map((p) => walk(p, '100000'));
}

async function main() {
  // 1. 读取省/地/县三级树
  if (!fs.existsSync(RAW_TREE)) {
    console.log('下载三级树...');
    const res = await fetch(
      `${BASE}/xzqh/getList?code=0&trimCode=true&maxLevel=3`,
      { headers: { 'User-Agent': UA, Referer: `${BASE}/XzqhVersionPublish.html` }, signal: AbortSignal.timeout(60000) }
    );
    fs.writeFileSync(RAW_TREE, await res.text());
  }
  const raw = JSON.parse(fs.readFileSync(RAW_TREE, 'utf8'));
  const provinces = normalizeTree(raw);

  // 2. 收集需要查询乡级的目标：全部县级节点 + 不设区的地级市（东莞/中山/儋州/嘉峪关等）
  const targets = [];
  const indexByCode = new Map();
  const walk = (n) => {
    indexByCode.set(n.code, n);
    if (n.level === 3) targets.push(n);
    if (n.level === 2 && (!n.children || n.children.length === 0)) targets.push(n);
    (n.children || []).forEach(walk);
  };
  provinces.forEach(walk);
  console.log(`县级及直筒子市目标数: ${targets.length}`);

  // 3. 断点缓存（仅缓存成功结果；空数组视为待复核，重新抓取以区分“真无乡级”与“抓取失败”）
  const cache = fs.existsSync(TOWN_CACHE)
    ? JSON.parse(fs.readFileSync(TOWN_CACHE, 'utf8'))
    : {};
  for (const k of Object.keys(cache)) {
    if (Array.isArray(cache[k]) && cache[k].length === 0) delete cache[k];
  }
  const pending = targets.filter((t) => !(t.code in cache));
  console.log(`已缓存: ${targets.length - pending.length}, 待抓取: ${pending.length}`);

  let done = 0;
  const failed = [];
  const queue = [...pending];
  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length) {
      const t = queue.shift();
      try {
        cache[t.code] = await fetchTownships(t.code);
      } catch (e) {
        failed.push(t.code);
        console.error(e.message);
        // 失败不写入缓存，下次运行自动重试
      }
      done++;
      if (done % 200 === 0) {
        fs.writeFileSync(TOWN_CACHE, JSON.stringify(cache));
        console.log(`进度 ${done}/${pending.length}（失败 ${failed.length}）`);
      }
      await sleep(120 + Math.random() * 180);
    }
  });
  await Promise.all(workers);
  fs.writeFileSync(TOWN_CACHE, JSON.stringify(cache));
  if (failed.length) {
    console.warn(`本轮失败 ${failed.length} 个: ${failed.join(',')}`);
    console.warn('请重新运行脚本续抓（成功结果已缓存）。');
    process.exit(2);
  }

  // 4. 挂载乡级节点
  let townCount = 0;
  for (const t of targets) {
    const towns = cache[t.code] || [];
    t.children = towns.map((tw) => ({
      code: tw.code,
      name: tw.name,
      level: 4,
      parentCode: t.code,
      type: '',
      status: 'active',
      children: [],
    }));
    townCount += t.children.length;
  }

  // 5. 统计
  const stats = { province: 0, city: 0, county: 0, town: 0 };
  const count = (n) => {
    if (n.level === 1) stats.province++;
    if (n.level === 2) stats.city++;
    if (n.level === 3) stats.county++;
    if (n.level === 4) stats.town++;
    (n.children || []).forEach(count);
  };
  provinces.forEach(count);

  // 6. 输出
  const dataset = {
    meta: {
      source: '中华人民共和国民政部 · 国家地名信息库',
      sourceUrl: 'https://dmfw.mca.gov.cn/XzqhVersionPublish.html',
      standard: '《行政区划代码管理办法》全国省、地、县、乡四级行政区划建制代码',
      version: TABLE,
      dataAsOf: '2025-12-31',
      publishedAt: '2026-01',
      fetchedAt: new Date().toISOString(),
      codeRule: '省/地/县为6位代码，乡级为9位代码；parentCode=100000 表示全国根节点',
      notes: [
        '直辖市下辖区县直接挂于省级节点（官方数据结构如此，无“市辖区”虚级）',
        '东莞、中山、儋州、嘉峪关等不设区的地级市，乡级节点直接挂于地级节点',
        '台湾省数据暂缺（官方发布标注），港澳台下级区划数据以官方发布为准',
      ],
    },
    stats,
    provinces,
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(dataset));
  const sizeMB = (fs.statSync(OUT_FILE).size / 1024 / 1024).toFixed(2);
  console.log('完成:', JSON.stringify(stats), `文件大小 ${sizeMB}MB ->`, OUT_FILE);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});