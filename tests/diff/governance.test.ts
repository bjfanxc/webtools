/**
 * 历史数据治理闭环测试（官方声明变更 + 身份映射核验回写 + CLI）
 * ------------------------------------------------------------
 * 全部使用合成夹具与系统临时沙箱（明确标注非真实数据），
 * 绝不写入 public/data/ 或 data-archive/。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DECLARED_CHANGES_PATH,
  DECLARED_CHANGES_SCHEMA_VERSION,
  appendDeclaredChange,
  applyIdentityReview,
  filterDeclaredChangesForPair,
  validateDeclaredChange,
  validateDeclaredChangesRegistry,
  type DeclaredChangesRegistry,
} from '../../src/utils/governance.ts';
import { RegionIdentityRegistry } from '../../src/adapters/region/identity.ts';
import { CodeStandard } from '../../src/types/region-standard.ts';
import { loadDeclaredChanges, clearDiffCache } from '../../src/services/version-diff.ts';
import type { HttpBufferClient } from '../../src/services/version-loader.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    pass++;
    console.log(`  ✔ ${name}`);
  } else {
    fail++;
    console.error(`  ✘ ${name}${detail ? ' — ' + detail : ''}`);
  }
}

function throws(name: string, fn: () => unknown): void {
  try {
    fn();
    check(name, false, '预期抛错但未抛错');
  } catch {
    check(name, true);
  }
}

console.log('\n── A 官方声明变更校验与追加 ──');
const emptyReg: DeclaredChangesRegistry = {
  schemaVersion: DECLARED_CHANGES_SCHEMA_VERSION,
  updatedAt: '2026-12-31T00:00:00.000Z',
  entries: [],
};
check('空注册表校验通过', validateDeclaredChangesRegistry(emptyReg).length === 0);

const validMerge = {
  oldVersionId: '2024',
  newVersionId: '2025',
  changeType: 'merged' as const,
  oldCodes: ['990101', '990102'],
  newCodes: ['990109'],
  evidence: [
    {
      kind: 'official_announcement' as const,
      title: '合成夹具：合并公告（非真实数据）',
      documentNumber: '民函〔2025〕0号',
      date: '2025-06-01',
    },
  ],
  registeredBy: 'tester',
};
check('合法合并声明校验通过', validateDeclaredChange(validMerge).length === 0);

const { registry: reg1, entry: e1 } = appendDeclaredChange(emptyReg, validMerge, '2026-12-31T01:00:00.000Z');
check('追加后条目数 1', reg1.entries.length === 1);
check('默认审核状态 pending（绝不自动 verified）', e1.verificationStatus === 'pending');
check('确定性 id 前缀 dcl_', e1.id.startsWith('dcl_'));
check('原注册表未被原地修改', emptyReg.entries.length === 0);
check('按版本对筛选命中', filterDeclaredChangesForPair(reg1, '2024', '2025').length === 1);
check('不匹配版本对筛选为空', filterDeclaredChangesForPair(reg1, '2025', '2026').length === 0);

throws('重复声明拒绝覆盖', () => appendDeclaredChange(reg1, validMerge));
check('同版本声明拒绝', validateDeclaredChange({ ...validMerge, newVersionId: '2024' }).length > 0);
check('缺依据拒绝', validateDeclaredChange({ ...validMerge, evidence: [] }).length > 0);
check('merged 基数不符拒绝（1→1）', validateDeclaredChange({ ...validMerge, oldCodes: ['990101'] }).length > 0);
check('split 基数不符拒绝（1→1）', validateDeclaredChange({ ...validMerge, changeType: 'split', oldCodes: ['990101'], newCodes: ['990109'] }).length > 0);
check('created 基数不符拒绝（1→1）', validateDeclaredChange({ ...validMerge, changeType: 'created', oldCodes: ['990101'], newCodes: ['990109'] }).length > 0);
check('revoked 基数不符拒绝（1→1）', validateDeclaredChange({ ...validMerge, changeType: 'revoked', oldCodes: ['990101'], newCodes: ['990109'] }).length > 0);
check('重复代码拒绝', validateDeclaredChange({ ...validMerge, oldCodes: ['990101', '990101'] }).length > 0);
check(
  'uncertain + verified 禁止',
  validateDeclaredChange({
    ...validMerge,
    changeType: 'uncertain',
    relationConfidence: 'uncertain',
    verificationStatus: 'verified',
  }).length > 0
);
check(
  '错误日期格式拒绝',
  validateDeclaredChange({
    ...validMerge,
    evidence: [{ kind: 'official_announcement', title: 'x', date: '2025/06/01' }],
  }).length > 0
);

console.log('\n── B 身份映射人工核验回写（纯函数） ──');
const idReg = new RegionIdentityRegistry(CodeStandard.MCA);
idReg.resolve({
  code: '990101',
  name: '测试旧县（合成夹具）',
  level: 3,
  parentCode: '990100',
  codeStandard: CodeStandard.MCA,
  siblingIndex: 0,
  version: 'Xzqh20241231',
});
idReg.registerIdentityMapping({
  fromCode: '990101',
  toCode: '990181',
  effectiveVersion: 'Xzqh20251231',
  reason: '合成夹具：撤县设市（非真实数据）',
  relationConfidence: 'probable',
  verificationStatus: 'pending',
});
const snap = idReg.toSnapshot();

const reviewed = applyIdentityReview(
  snap,
  {
    oldCode: '990101',
    newCode: '990181',
    effectiveVersion: 'Xzqh20251231',
    verificationStatus: 'verified',
    reviewer: 'reviewer-a',
    officialEvidence: '民函〔2025〕0号（合成夹具）',
    relationConfidence: 'confirmed',
    note: '核对无误',
  },
  '2026-12-31T02:00:00.000Z'
);
check('核验后状态为 verified', reviewed.updated.verificationStatus === 'verified');
check('核验后置信度为 confirmed', reviewed.updated.relationConfidence === 'confirmed');
check('原快照未被修改（仍 pending）', snap.mappings[0].verificationStatus === 'pending');
check('审计记录保留前后状态', reviewed.auditRecord.fromStatus === 'pending' && reviewed.auditRecord.toStatus === 'verified');

throws('缺 reviewer 拒绝', () =>
  applyIdentityReview(snap, {
    oldCode: '990101',
    newCode: '990181',
    effectiveVersion: 'Xzqh20251231',
    verificationStatus: 'verified',
    reviewer: '   ',
    officialEvidence: '依据',
  })
);
throws('缺 officialEvidence 拒绝', () =>
  applyIdentityReview(snap, {
    oldCode: '990101',
    newCode: '990181',
    effectiveVersion: 'Xzqh20251231',
    verificationStatus: 'verified',
    reviewer: 'a',
    officialEvidence: '',
  })
);
throws('uncertain 升级 verified 禁止', () =>
  applyIdentityReview(snap, {
    oldCode: '990101',
    newCode: '990181',
    effectiveVersion: 'Xzqh20251231',
    verificationStatus: 'verified',
    reviewer: 'a',
    officialEvidence: '依据',
    relationConfidence: 'uncertain',
  })
);

console.log('\n── C loadDeclaredChanges 容错与校验 ──');
const makeClient = (map: Record<string, string>): HttpBufferClient => ({
  async getBuffer(url: string) {
    const body = map[url];
    if (body === undefined) throw new Error('404');
    return new TextEncoder().encode(body).buffer;
  },
});
clearDiffCache();
check('文件缺失时返回空数组', (await loadDeclaredChanges(makeClient({}), '/')).length === 0);
clearDiffCache();
const loaded = await loadDeclaredChanges(
  makeClient({ [`/${DECLARED_CHANGES_PATH}`]: JSON.stringify(reg1) }),
  '/',
  '2024',
  '2025'
);
check('存在且合法时按版本对加载', loaded.length === 1 && loaded[0].changeType === 'merged');
clearDiffCache();
let badThrown = false;
try {
  await loadDeclaredChanges(
    makeClient({ [`/${DECLARED_CHANGES_PATH}`]: JSON.stringify({ schemaVersion: 99, entries: [] }) }),
    '/'
  );
} catch {
  badThrown = true;
}
check('存在但结构非法时拒绝', badThrown);
clearDiffCache();

console.log('\n── D CLI 沙箱端到端验证 ──');
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'region-gov-'));
try {
  const declFile = path.join(sandbox, 'declared-changes.json');
  const inputFile = path.join(sandbox, 'input-change.json');
  const idFile = path.join(sandbox, 'identity-map.json');
  const logFile = path.join(sandbox, 'review-log.jsonl');
  fs.writeFileSync(inputFile, JSON.stringify(validMerge), 'utf-8');
  fs.writeFileSync(idFile, JSON.stringify(snap), 'utf-8');

  const runNode = (args: string[]) =>
    execFileSync(process.execPath, ['--experimental-strip-types', ...args], {
      cwd: ROOT,
      encoding: 'utf-8',
    });

  const addOut = runNode(['scripts/register-change.ts', `--file=${declFile}`, `--add=${inputFile}`, '--by=cli-test']);
  check('CLI register-change 登记成功', addOut.includes('已登记 1 条'));
  const verifyOut = runNode(['scripts/register-change.ts', `--file=${declFile}`, '--verify']);
  check('CLI register-change 校验通过', verifyOut.includes('1 条记录'));

  const listOut = runNode(['scripts/review-identity.ts', `--identity=${idFile}`, `--log=${logFile}`, '--list', '--status=pending']);
  check('CLI review-identity 列出待核验映射', listOut.includes('990101 → 990181'));

  const revOut = runNode([
    'scripts/review-identity.ts',
    `--identity=${idFile}`,
    `--log=${logFile}`,
    '--review',
    '--old=990101',
    '--new=990181',
    '--effective=Xzqh20251231',
    '--status=verified',
    '--reviewer=qa',
    '--evidence=民函〔2025〕0号',
    '--confidence=confirmed',
  ]);
  check('CLI review-identity 回写 verified', revOut.includes('pending → verified'));
  const updatedSnap = JSON.parse(fs.readFileSync(idFile, 'utf-8')) as typeof snap;
  check('落盘身份映射已更新', updatedSnap.mappings[0].verificationStatus === 'verified');
  const logLines = fs.readFileSync(logFile, 'utf-8').trim().split('\n');
  check('审计日志已追加 1 行', logLines.length === 1 && logLines[0].includes('"reviewer":"qa"'));
} finally {
  fs.rmSync(sandbox, { recursive: true, force: true });
}

console.log(`\n========================================`);
console.log(`历史数据治理闭环（governance）: ${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
console.log('全部通过 ✔');
