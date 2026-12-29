/**
 * 代码标准定义（第二阶段 · 统一数据模型）
 * ------------------------------------------------------------
 * 严格区分三种代码标准，禁止混用：
 *  1. 民政部行政区划代码（GB/T 2260 体系）：省/地/县 6 位，乡级 9 位。
 *     本项目当前数据（Xzqh20251231）即此标准。
 *  2. 国家统计局统计用区划代码：12 位（省地县乡 + 村级延伸），
 *     与民政部代码不可直接互换或混拼。
 *  3. 城乡分类代码：3 位（111/112/121/122/123/210/220），
 *     描述城乡属性，不是行政区划身份代码。
 *
 * 纯定义模块：无 Vue / 无第三方依赖，可在 Node 测试中直接引用。
 */

/** 代码标准枚举（运行时值 + 类型同名导出） */
export const CodeStandard = {
  /** 民政部行政区划代码 */
  MCA: 'mca',
  /** 国家统计局统计用区划代码 */
  NBS: 'nbs',
  /** 城乡分类代码 */
  URBAN_RURAL: 'urban_rural',
} as const;

export type CodeStandard = (typeof CodeStandard)[keyof typeof CodeStandard];

/** 全部合法取值（供运行时校验） */
export const CODE_STANDARDS: readonly CodeStandard[] = Object.values(CodeStandard);

/** 中文标签 */
export const CODE_STANDARD_LABELS: Record<CodeStandard, string> = {
  [CodeStandard.MCA]: '民政部行政区划代码',
  [CodeStandard.NBS]: '国家统计局统计用区划代码',
  [CodeStandard.URBAN_RURAL]: '城乡分类代码',
};

/** 标准说明（用于文档与 UI 提示） */
export const CODE_STANDARD_DESCRIPTIONS: Record<CodeStandard, string> = {
  [CodeStandard.MCA]:
    '民政部《行政区划代码管理办法》四级建制代码：省/地/县 6 位，乡级 9 位（前 6 位为所属县级代码，后 3 位为乡级顺序码）。',
  [CodeStandard.NBS]:
    '国家统计局统计用区划代码：12 位数字，用于统计口径，与民政部行政区划代码属不同体系，不可混用。',
  [CodeStandard.URBAN_RURAL]:
    '国家统计局城乡分类代码：3 位数字，表示城乡属性（非行政区划身份代码）。',
};

/** 官方城乡分类代码取值集合 */
export const KNOWN_URBAN_RURAL_CODES = [
  '111', // 主城区
  '112', // 城乡结合区
  '121', // 镇中心区
  '122', // 镇乡结合区
  '123', // 特殊区域
  '210', // 乡中心区
  '220', // 村庄
] as const;

/**
 * 期望代码长度。
 * MCA 与级别相关（乡级 9 位，其余 6 位）；未提供级别时返回 null（6 或 9 均可）。
 * NBS 恒为 12 位；城乡分类恒为 3 位。
 */
export function expectedCodeLength(standard: CodeStandard, level?: number): number | null {
  if (standard === CodeStandard.MCA) {
    if (level === undefined) return null;
    return level === 4 ? 9 : 6;
  }
  if (standard === CodeStandard.NBS) return 12;
  return 3;
}

/**
 * 校验代码是否符合指定标准（纯数字 + 长度规则）。
 * 空代码不在此处判定（空代码属"资料暂缺"特殊节点，见 RegionRecord 校验）。
 */
export function isValidCode(code: string, standard: CodeStandard, level?: number): boolean {
  if (!/^\d+$/.test(code)) return false;
  const expected = expectedCodeLength(standard, level);
  if (expected !== null) return code.length === expected;
  return code.length === 6 || code.length === 9;
}

/** 是否为已知的官方城乡分类代码取值 */
export function isKnownUrbanRuralCode(code: string): boolean {
  return (KNOWN_URBAN_RURAL_CODES as readonly string[]).includes(code);
}