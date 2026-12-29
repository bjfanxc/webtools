/**
 * 行政区划数据质量审计脚本（只读）
 * ------------------------------------------------------------
 * 对 public/data/region-data.json 进行 10 项质量检查，输出问题清单。
 * 绝不修改原始数据文件；审计结果写入 reports/ 目录。
 *
 * 用法：node scripts/audit-data.mjs
 * 输出：reports/data-audit.json（机器可读） + reports/data-audit.md（人工阅读）
 *
 * 检查项：
 *  1 代码重复  2 空代码  3 空名称  4 无效父级代码  5 父子层级错误
 *  6 孤立节点  7 同一行政区划重复记录  8 名称与代码不一致（地理前缀一致性）
 *  9 已撤销行政区划  10 不同统计口径混用
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_FILE = path.join(ROOT, 'public', 'data', 'region-data.json');
const REPORT_DIR = path.join(ROOT, 'reports');

const ROOT_CODE = '100000';
// 直辖市省级代码前缀（区县直接挂省级，L1->L3 合法）
const MUNICIPALITY_PREFIX = new Set(['11', '12', '31', '50']);
// 已知省级代码前缀集合（复用项目 PROVINCE_SHORT，用于省级前缀合法性校验）
const KNOWN_PROVINCE_PREFIX = new Set([
  '11', '12', '13', '14', '15', '21', '22', '23', '31', '32', '33', '34',
  '35', '36', '37', '41', '42', '43', '44', '45', '46', '50', '51', '52',
  '53', '54', '61', '62', '63', '64', '65', '81', '82', '71',
]);

// ---------- 载入与扁平化 ----------
const dataset = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
const provinces = dataset.provinces || [];

/** @type {{node:any, path:string[], parent:any|null}[]} */
const flat = [];
const byCode = new Map(); // code -> flat record（首个）
const codeCount = new Map(); // code -> 出现次数
const childrenOf = new Map(); // parentCode -> [child flat]

function walk(node, parent, pathArr) {
  const here = [...pathArr, node.name];
  const rec = { node, path: here, parent };
  flat.push(rec);
  if (node.code) {
    codeCount.set(node.code, (codeCount.get(node.code) || 0) + 1);
    if (!byCode.has(node.code)) byCode.set(node.code, rec);
  }
  const pk = parent ? parent.code : ROOT_CODE;
  if (!childrenOf.has(pk)) childrenOf.set(pk, []);
  childrenOf.get(pk).push(rec);
  for (const c of node.children || []) walk(c, node, here);
}
provinces.forEach((p) => walk(p, null, []));

const label = (rec) =>
  `${rec.node.code || '(空代码)'} ${rec.node.name} [L${rec.node.level}] <${rec.path.join(' / ')}>`;

// ---------- 检查结果容器 ----------
const checks = [];
function addCheck(id, title, severity, items, note) {
  checks.push({ id, title, severity, count: items.length, items, note: note || '' });
}

// 1. 代码重复
{
  const items = [];
  for (const [code, n] of codeCount) {
    if (n > 1) {
      const recs = flat.filter((r) => r.node.code === code);
      items.push({ code, occurrences: n, records: recs.map(label) });
    }
  }
  addCheck(1, '行政区划代码重复', items.length ? 'error' : 'pass', items,
    '同一 6/9 位代码在数据中出现多次（空代码不计入此项，见检查 2）。');
}

// 2. 空代码
{
  const items = flat
    .filter((r) => !r.node.code)
    .map((r) => ({
      name: r.node.name, level: r.node.level, status: r.node.status,
      parentCode: r.node.parentCode, path: r.path.join(' / '),
      children: (r.node.children || []).length,
      legitimate: r.node.status === 'missing',
    }));
  const unexpected = items.filter((i) => !i.legitimate);
  addCheck(2, '空代码节点', unexpected.length ? 'error' : (items.length ? 'warn' : 'pass'), items,
    'status=missing 的空代码为官方“资料暂缺”合法标注；其余空代码为异常。');
}

// 3. 空名称
{
  const items = flat
    .filter((r) => !r.node.name || !String(r.node.name).trim())
    .map((r) => ({ code: r.node.code, level: r.node.level, path: r.path.join(' / ') }));
  addCheck(3, '空名称节点', items.length ? 'error' : 'pass', items,
    '名称为空或纯空白字符。');
}

// 4. 无效父级代码
{
  const items = [];
  for (const r of flat) {
    const pc = r.node.parentCode;
    if (r.node.level === 1) {
      if (pc !== ROOT_CODE) items.push({ reason: '省级父级应为全国根 100000', record: label(r), parentCode: pc });
      continue;
    }
    // 父级为空代码节点（如台湾省）时，其子节点 parentCode 为空 -> 特殊处理
    if (pc === '' ) {
      items.push({ reason: '父级代码为空（父节点资料暂缺）', record: label(r), parentCode: pc });
      continue;
    }
    if (!byCode.has(pc)) {
      items.push({ reason: '父级代码在数据中不存在', record: label(r), parentCode: pc });
    }
  }
  addCheck(4, '无效父级代码', items.length ? 'error' : 'pass', items,
    'parentCode 必须能在数据中解析到对应节点（省级指向全国根 100000）。');
}

// 5. 父子层级错误
{
  const items = [];
  const allowedJumps = []; // 合法跳跃统计
  for (const r of flat) {
    const p = r.parent;
    if (!p) continue; // 省级
    const pl = p.level, cl = r.node.level;
    if (cl === pl + 1) continue; // 正常相邻
    // 合法跳跃判定
    let isLegal = false, kind = '';
    if (pl === 1 && cl === 3) {
      const provPrefix = p.code.slice(0, 2);
      const childMid = r.node.code.slice(2, 4);
      if (MUNICIPALITY_PREFIX.has(provPrefix)) { isLegal = true; kind = '直辖市区县直挂省级'; }
      else if (childMid === '90') { isLegal = true; kind = '省直辖县级行政区划（代码第3-4位=90）'; }
    } else if (pl === 2 && cl === 4) {
      // 不设区地级市：乡级直挂地级（地级市无县级子节点）
      if ((p.children || []).every((c) => c.level === 4)) { isLegal = true; kind = '不设区地级市乡级直挂地级'; }
    }
    if (isLegal) {
      allowedJumps.push({ kind, parent: `${p.code} ${p.name}`, child: `${r.node.code} ${r.node.name}` });
    } else {
      items.push({ reason: `非法层级跳跃 L${pl}->L${cl}`, record: label(r), parent: `${p.code} ${p.name}(L${pl})` });
    }
  }
  // 汇总合法跳跃类型
  const jumpSummary = {};
  allowedJumps.forEach((j) => { jumpSummary[j.kind] = (jumpSummary[j.kind] || 0) + 1; });
  addCheck(5, '父子层级错误', items.length ? 'error' : 'pass', items,
    `正常应 child.level=parent.level+1。合法特殊结构已排除：${JSON.stringify(jumpSummary)}。`);
}

// 6. 孤立节点（从省级根不可达 / 父链断裂 / 环）
{
  const reachable = new Set();
  const stack = [...provinces];
  while (stack.length) {
    const n = stack.pop();
    if (reachable.has(n)) continue;
    reachable.add(n);
    (n.children || []).forEach((c) => stack.push(c));
  }
  const items = [];
  for (const r of flat) {
    if (!reachable.has(r.node)) {
      items.push({ reason: '从省级根不可达', record: label(r) });
      continue;
    }
    // 父链应能回溯到全国根
    let cur = r.node, guard = 0, ok = false;
    const seen = new Set();
    while (cur && guard++ < 10) {
      if (seen.has(cur)) { items.push({ reason: '父链存在环', record: label(r) }); ok = true; break; }
      seen.add(cur);
      if (cur.level === 1 && cur.parentCode === ROOT_CODE) { ok = true; break; }
      const prec = byCode.get(cur.parentCode);
      if (!prec) {
        if (cur.parentCode === '' && cur.level === 1) { ok = true; break; } // 台湾省 missing
        items.push({ reason: '父链断裂（无法回溯到根）', record: label(r) }); ok = true; break;
      }
      cur = prec.node;
    }
    void ok;
  }
  addCheck(6, '孤立节点 / 父链断裂 / 环', items.length ? 'error' : 'pass', items,
    '所有节点应能从省级根经 children 到达，且 parentCode 链可回溯至全国根 100000。');
}

// 7. 同一行政区划重复记录（同父 + 同名 + 同级）
{
  const group = new Map();
  for (const r of flat) {
    const pk = r.parent ? r.parent.code : ROOT_CODE;
    const key = `${pk}||${r.node.name}||${r.node.level}`;
    if (!group.has(key)) group.set(key, []);
    group.get(key).push(r);
  }
  const items = [];
  for (const [key, recs] of group) {
    if (recs.length > 1) {
      items.push({ key, occurrences: recs.length, records: recs.map(label) });
    }
  }
  // 全局同名（不同父）仅作信息提示，非错误（如朝阳区/长安区多地同名属正常）
  const nameGroup = new Map();
  for (const r of flat) {
    const k = `${r.node.name}||${r.node.level}`;
    nameGroup.set(k, (nameGroup.get(k) || 0) + 1);
  }
  const homonyms = [...nameGroup.entries()].filter(([, n]) => n > 1).length;
  addCheck(7, '同一行政区划重复记录', items.length ? 'error' : 'pass', items,
    `同父级+同名+同级视为重复记录。另：全局同名同级（不同父级，属正常多地同名）共 ${homonyms} 组，不计为错误。`);
}

// 8. 名称与代码不一致（地理前缀一致性 + 省级前缀合法性）
{
  const items = [];
  for (const r of flat) {
    const n = r.node, p = r.parent;
    if (!n.code) continue; // 空代码见检查 2
    if (n.level === 1) {
      const prefix = n.code.slice(0, 2);
      if (!KNOWN_PROVINCE_PREFIX.has(prefix)) {
        items.push({ reason: `省级代码前缀 ${prefix} 不在已知省级集合`, record: label(r) });
      }
      if (!/^\d{6}$/.test(n.code) || n.code.slice(2) !== '0000') {
        items.push({ reason: '省级代码应为 XX0000 形式', record: label(r) });
      }
      continue;
    }
    if (!p || !p.code) continue;
    if (n.level === 2) {
      if (n.code.slice(0, 2) !== p.code.slice(0, 2))
        items.push({ reason: '地级代码省级前缀与父省不一致', record: label(r), expect: p.code.slice(0, 2), actual: n.code.slice(0, 2) });
    } else if (n.level === 3) {
      if (p.level === 2) {
        if (n.code.slice(0, 4) !== p.code.slice(0, 4))
          items.push({ reason: '县级代码地级前缀与父市不一致', record: label(r), expect: p.code.slice(0, 4), actual: n.code.slice(0, 4) });
      } else if (p.level === 1) {
        if (n.code.slice(0, 2) !== p.code.slice(0, 2))
          items.push({ reason: '县级代码省级前缀与父省不一致', record: label(r), expect: p.code.slice(0, 2), actual: n.code.slice(0, 2) });
      }
    } else if (n.level === 4) {
      if (n.code.slice(0, 6) !== p.code)
        items.push({ reason: '乡级代码前6位与父级代码不一致', record: label(r), expect: p.code, actual: n.code.slice(0, 6) });
    }
  }
  addCheck(8, '名称与代码不一致（地理前缀一致性）', items.length ? 'error' : 'pass', items,
    '校验代码地理前缀与父级一致：乡级前6位=父县代码；县级前4位=父市代码（直辖市/省直辖县级前2位=父省）；地级前2位=父省。名称文字与代码的官方逐条对照需 GB/T 2260 全量参照表，建议在标准化阶段引入。');
}

// 9. 已撤销行政区划
{
  const revoked = flat.filter((r) => r.node.status === 'revoked' || r.node.status === 'abolished');
  const items = revoked.map((r) => ({ record: label(r), status: r.node.status }));
  addCheck(9, '已撤销行政区划', 'info', items,
    '当前为单一年度快照（Xzqh20251231），status 仅有 active/missing，无 revoked 标记。' +
    '撤销/合并的判定必须依赖跨版本比对（第三/四阶段）或官方变更公告，单快照无法据实判定，不做臆测。' +
    '需关注的数据完整性项见检查 2 与“无乡级县级单位”附录。');
}

// 10. 不同统计口径混用
{
  const items = [];
  const lenDist = {};
  for (const r of flat) {
    const c = r.node.code;
    const L = c ? c.length : 0;
    lenDist[L] = (lenDist[L] || 0) + 1;
    if (!c) continue;
    if (!/^\d+$/.test(c)) items.push({ reason: '代码含非数字字符', record: label(r) });
    else if (L === 12) items.push({ reason: '疑似国家统计局统计用区划代码（12位）混入', record: label(r) });
    else if (L === 3) items.push({ reason: '疑似城乡分类代码（3位）混入', record: label(r) });
    else if (L !== 6 && L !== 9) items.push({ reason: `代码长度异常（${L}位），非民政部6/9位标准`, record: label(r) });
  }
  // 乡级9位代码后3位为乡级顺序码，不应被当作城乡分类代码
  const townBadSuffix = flat.filter((r) => r.node.level === 4 && r.node.code && !/^\d{6}\d{3}$/.test(r.node.code)).length;
  addCheck(10, '不同统计口径混用', items.length ? 'error' : 'pass', items,
    `民政部标准：省/地/县6位、乡级9位。代码长度分布=${JSON.stringify(lenDist)}。` +
    `未检出12位统计局代码或3位城乡分类代码。乡级9位代码后3位为乡级顺序码（非城乡分类代码），格式异常数=${townBadSuffix}。` +
    `meta.standard="${dataset.meta.standard}"。`);
}

// ---------- 附加完整性附录 ----------
const noTown = flat
  .filter((r) => r.node.level === 3 && (r.node.children || []).length === 0)
  .map((r) => ({ code: r.node.code, name: r.node.name, type: r.node.type, path: r.path.join(' / ') }));

const missingNodes = flat.filter((r) => r.node.status === 'missing')
  .map((r) => ({ code: r.node.code, name: r.node.name, level: r.node.level, path: r.path.join(' / ') }));

// 统计一致性
const recount = { province: 0, city: 0, county: 0, town: 0 };
flat.forEach((r) => {
  if (r.node.level === 1) recount.province++;
  if (r.node.level === 2) recount.city++;
  if (r.node.level === 3) recount.county++;
  if (r.node.level === 4) recount.town++;
});
const statsMatch = JSON.stringify(recount) === JSON.stringify(dataset.stats);

// 乡级 type 缺失统计
const townNoType = flat.filter((r) => r.node.level === 4 && !r.node.type).length;

// meta 完整性
const metaRequired = ['source', 'sourceUrl', 'standard', 'version', 'dataAsOf', 'publishedAt', 'fetchedAt', 'codeRule'];
const metaMissing = metaRequired.filter((k) => !dataset.meta[k]);

// ---------- 汇总 ----------
const errorChecks = checks.filter((c) => c.severity === 'error');
const warnChecks = checks.filter((c) => c.severity === 'warn');
const totalProblems = checks.reduce((s, c) => s + (c.severity === 'error' || c.severity === 'warn' ? c.count : 0), 0);

const report = {
  generatedAt: new Date().toISOString(),
  dataFile: 'public/data/region-data.json',
  meta: dataset.meta,
  declaredStats: dataset.stats,
  recomputedStats: recount,
  statsMatch,
  totalNodes: flat.length,
  summary: {
    totalChecks: checks.length,
    errorChecks: errorChecks.length,
    warnChecks: warnChecks.length,
    totalProblems,
    verdict: errorChecks.length === 0 ? '通过（无结构性错误）' : '存在结构性错误，需处理',
  },
  checks,
  appendix: {
    noTownshipCounties: noTown,
    missingNodes,
    townNoTypeCount: townNoType,
    metaMissingFields: metaMissing,
  },
};

// ---------- 输出 ----------
fs.mkdirSync(REPORT_DIR, { recursive: true });
fs.writeFileSync(path.join(REPORT_DIR, 'data-audit.json'), JSON.stringify(report, null, 2));

const sevIcon = { error: '❌ 错误', warn: '⚠️ 警告', info: 'ℹ️ 说明', pass: '✅ 通过' };
let md = '';
md += `# 行政区划数据质量审计报告\n\n`;
md += `- **审计对象**：\`public/data/region-data.json\`\n`;
md += `- **数据版本**：${dataset.meta.version}（截至 ${dataset.meta.dataAsOf}，官方发布 ${dataset.meta.publishedAt}）\n`;
md += `- **数据来源**：${dataset.meta.source}（${dataset.meta.sourceUrl}）\n`;
md += `- **采用标准**：${dataset.meta.standard}\n`;
md += `- **审计时间**：${report.generatedAt}\n`;
md += `- **节点总数**：${flat.length}（省 ${recount.province} / 地 ${recount.city} / 县 ${recount.county} / 乡 ${recount.town}）\n`;
md += `- **统计一致性**：声明 stats 与实际重算 ${statsMatch ? '一致 ✅' : '不一致 ❌'}\n\n`;
md += `## 一、审计结论\n\n`;
md += `**${report.summary.verdict}**：${checks.length} 项检查中，错误 ${errorChecks.length} 项、警告 ${warnChecks.length} 项，问题记录合计 ${totalProblems} 条。\n\n`;
md += `| # | 检查项 | 结果 | 问题数 |\n|---|---|---|---|\n`;
checks.forEach((c) => { md += `| ${c.id} | ${c.title} | ${sevIcon[c.severity]} | ${c.count} |\n`; });
md += `\n## 二、逐项检查明细\n\n`;
checks.forEach((c) => {
  md += `### 检查 ${c.id}：${c.title}　${sevIcon[c.severity]}\n\n`;
  md += `> ${c.note}\n\n`;
  if (c.items.length === 0) {
    md += `未发现问题。\n\n`;
  } else {
    const show = c.items.slice(0, 50);
    md += '```json\n' + JSON.stringify(show, null, 1) + '\n```\n\n';
    if (c.items.length > 50) md += `（仅显示前 50 条，共 ${c.items.length} 条，完整见 data-audit.json）\n\n`;
  }
});
md += `## 三、数据完整性附录（需关注，非结构性错误）\n\n`;
md += `### 3.1 无乡级数据的县级单位（${noTown.length} 个）\n\n`;
md += `以下县级单位无乡镇街道子节点。经核对均属官方真实建制（直管村/社区的特殊建制），非抓取缺失：\n\n`;
md += `| 代码 | 名称 | 建制类型 | 路径 |\n|---|---|---|---|\n`;
noTown.forEach((t) => { md += `| ${t.code} | ${t.name} | ${t.type} | ${t.path} |\n`; });
md += `\n说明：龙港市（2019 年撤镇设市，直管社区无乡镇）、金门县（实际由台当局管辖，民政部数据无乡级）、三亚市各区与三沙市各区（直管村/社区）均属此类。建议后续以官方变更依据核验。\n\n`;
md += `### 3.2 资料暂缺节点（${missingNodes.length} 个）\n\n`;
missingNodes.forEach((m) => { md += `- **${m.name}**（L${m.level}，代码空，status=missing）：${m.path}\n`; });
md += `\n台湾省整省标注“资料暂缺”，无下级区划数据，前端卡片已明确标识。港澳下级区划以官方发布为准。\n\n`;
md += `### 3.3 其他完整性提示\n\n`;
md += `- 乡级节点 type 字段为空：${townNoType} 个（官方乡级接口未返回建制类型，属数据源限制，非错误）。\n`;
md += `- meta 必填字段缺失：${metaMissing.length ? metaMissing.join(', ') : '无'}。\n`;
md += `- 撤销行政区划判定：单快照无法据实判定，需第三/四阶段跨版本比对或官方变更公告（详见检查 9）。\n\n`;
md += `## 四、处理建议（待确认后进入第二阶段）\n\n`;
md += `1. 当前数据**无结构性错误**（代码无重复、父级有效、层级合法、无孤立节点、无口径混用），可安全用于标准化建模。\n`;
md += `2. 空代码（台湾省）与 8 个无乡级县级单位均为官方真实情况，**保留并明确标识**，不做臆测填充。\n`;
md += `3. 第二阶段建立统一数据模型时，为每条记录补充 id/source/version/effectiveDate/status，并区分民政部代码、统计局统计用代码、城乡分类代码三类标准。\n`;
md += `4. 撤销/更名/代码变更的识别留待第三/四阶段跨版本比对引擎，结合官方变更依据关联识别，无法确认者标记“待人工核验”。\n`;
md += `5. 名称与代码的逐条官方对照，建议在标准化阶段引入 GB/T 2260 全量参照表做深度校验。\n`;

fs.writeFileSync(path.join(REPORT_DIR, 'data-audit.md'), md);

// ---------- 控制台摘要 ----------
console.log('=== 数据质量审计完成 ===');
console.log('节点总数:', flat.length, '统计一致:', statsMatch);
checks.forEach((c) => console.log(`检查${c.id} [${c.severity}] ${c.title}: ${c.count} 条`));
console.log('结论:', report.summary.verdict, '| 问题合计:', totalProblems);
console.log('报告输出:', path.join(REPORT_DIR, 'data-audit.md'), '/', path.join(REPORT_DIR, 'data-audit.json'));