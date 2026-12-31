/**
 * 地级 / 县级合规边界一次性采集（高德开放平台 Web服务）
 * ------------------------------------------------------------
 * 按民政部 Xzqh20251231 展示树中 level=2/3 的唯一代码逐条请求高德
 * /v3/config/district?subdistrict=0&extensions=all，落盘为 JSONL 断点续采文件。
 * - key 仅经环境变量 AMAP_KEY 传入，绝不写入代码/资产/日志；
 * - 保守 pacing（2 并发 × 700ms ≈ 2.8 QPS）+ 限流指数退避；
 * - 失败不写成功记录，重跑自动跳过已采 code；
 * - 不采乡镇级：高德公开接口无乡镇边界，不伪造。
 *
 * 用法：AMAP_KEY=<key> node scripts/fetch-map-boundaries.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data-archive', 'geo-raw', '.raw-boundaries.jsonl');
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const KEY = process.env.AMAP_KEY;
if (!KEY) {
  console.error('✘ 缺少环境变量 AMAP_KEY');
  process.exit(1);
}

const dataset = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'region-data.json'), 'utf-8'));
const targets = [];
const seen = new Set();
function walk(n) {
  if (!n || !n.code || !n.level || n.level > 3) return;
  if (!seen.has(n.code)) {
    seen.add(n.code);
    if (n.level >= 2) targets.push({ code: n.code, name: n.name, level: n.level });
  }
  for (const c of n.children ?? []) walk(c);
}
for (const p of dataset.provinces) walk(p);

const done = new Set();
if (fs.existsSync(OUT)) {
  for (const line of fs.readFileSync(OUT, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (o.code) done.add(o.code);
    } catch {
      // 忽略半行（断点处），重采该条
    }
  }
}
const pending = targets.filter((t) => !done.has(t.code));
console.log(`目标 ${targets.length} 条，已完成 ${done.size}，待采 ${pending.length}`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stream = fs.createWriteStream(OUT, { flags: 'a', encoding: 'utf-8' });

async function fetchOne(item) {
  const url =
    `https://restapi.amap.com/v3/config/district?key=${encodeURIComponent(KEY)}` +
    `&keywords=${encodeURIComponent(item.code)}&subdistrict=0&extensions=all&output=json`;
  let lastErr = '';
  for (let attempt = 0; attempt < 7; attempt++) {
    try {
      const res = await fetch(url);
      const text = await res.text();
      let j;
      try {
        j = JSON.parse(text);
      } catch {
        lastErr = `HTTP ${res.status} 非 JSON`;
        await sleep(1500 * Math.pow(2, attempt));
        continue;
      }
      if (j.status === '1') {
        const d = j.districts?.[0] ?? null;
        return {
          ...item,
          status: d ? 'ok' : 'not_found',
          adcode: d?.adcode ?? '',
          amapName: d?.name ?? '',
          center: d?.center ?? '',
          polyline: d?.polyline ?? '',
          fetchedAt: new Date().toISOString(),
        };
      }
      lastErr = `${j.info || j.status}`;
      if (/QPS|DAILY|访问过于频繁|配额|超出/i.test(lastErr)) {
        await sleep(2000 * Math.pow(2, attempt));
        continue;
      }
      return { ...item, status: 'api_error', error: lastErr, fetchedAt: new Date().toISOString() };
    } catch (e) {
      lastErr = e.message;
      await sleep(1500 * Math.pow(2, attempt));
    }
  }
  return { ...item, status: 'failed', error: lastErr, fetchedAt: new Date().toISOString() };
}

let completed = 0;
let okCount = 0;
let failCount = 0;
let cursor = 0;
const WORKERS = 2;

async function worker() {
  while (cursor < pending.length) {
    const item = pending[cursor++];
    if (!item) break;
    const rec = await fetchOne(item);
    if (rec.status === 'ok') okCount++;
    else {
      failCount++;
      console.log(`  ${rec.status} ${rec.code} ${rec.name} ${rec.error ?? rec.adcode}`);
    }
    stream.write(JSON.stringify(rec) + '\n');
    completed++;
    if (completed % 100 === 0) {
      console.log(`进度 ${completed}/${pending.length}（ok=${okCount}, fail=${failCount}）`);
    }
    await sleep(700);
  }
}

await Promise.all(Array.from({ length: WORKERS }, () => worker()));
await new Promise((r) => stream.end(r));
console.log(`✔ 采集结束：本次 ${completed} 条，ok=${okCount}，未获得边界=${failCount}，累计 ${done.size + completed}/${targets.length}`);
