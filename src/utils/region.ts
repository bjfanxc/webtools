import type { HighlightPart, RegionLevel, RegionNode } from '@/types/region';

/** 级别中文标签 */
export const LEVEL_LABELS: Record<RegionLevel, string> = {
  1: '省级',
  2: '地级',
  3: '县级',
  4: '乡级',
};

/** 级别完整说明 */
export const LEVEL_DESCRIPTIONS: Record<RegionLevel, string> = {
  1: '省级行政区划（省 / 自治区 / 直辖市 / 特别行政区）',
  2: '地级行政区划（地级市 / 地区 / 自治州 / 盟）',
  3: '县级行政区划（市辖区 / 县级市 / 县 / 自治县 / 旗等）',
  4: '乡级行政区划（街道 / 镇 / 乡 / 民族乡 / 苏木等）',
};

export function levelLabel(level: RegionLevel): string {
  return LEVEL_LABELS[level] ?? '未知';
}

/** 省级简称（用于卡片徽标），按省级代码前两位映射 */
const PROVINCE_SHORT: Record<string, string> = {
  '11': '京',
  '12': '津',
  '13': '冀',
  '14': '晋',
  '15': '蒙',
  '21': '辽',
  '22': '吉',
  '23': '黑',
  '31': '沪',
  '32': '苏',
  '33': '浙',
  '34': '皖',
  '35': '闽',
  '36': '赣',
  '37': '鲁',
  '41': '豫',
  '42': '鄂',
  '43': '湘',
  '44': '粤',
  '45': '桂',
  '46': '琼',
  '50': '渝',
  '51': '川',
  '52': '黔',
  '53': '滇',
  '54': '藏',
  '61': '陕',
  '62': '甘',
  '63': '青',
  '64': '宁',
  '65': '新',
  '81': '港',
  '82': '澳',
  '71': '台',
};

export function provinceBadge(province: RegionNode): string {
  const prefix = province.code.slice(0, 2);
  if (PROVINCE_SHORT[prefix]) return PROVINCE_SHORT[prefix];
  return province.name.charAt(0);
}

/** 去掉行政区划名称中的通用后缀，得到紧凑名（仅用于展示辅助） */
export function compactName(name: string): string {
  return name
    .replace(/(壮族|回族|维吾尔|哈萨克|蒙古|藏族|羌族|彝族|苗族|侗族|布依族|土家族|哈尼族|傣族|黎族|傈僳族|佤族|拉祜族|水族|东乡族|纳西族|景颇族|柯尔克孜族|土族|达斡尔族|仫佬族|羌族|布朗族|撒拉族|毛南族|仡佬族|锡伯族|阿昌族|普米族|塔吉克族|怒族|乌孜别克族|俄罗斯族|鄂温克族|德昂族|保安族|裕固族|京族|塔塔尔族|独龙族|鄂伦春族|赫哲族|门巴族|珞巴族|基诺族)+自治/g, '')
    .replace(/(特别行政区|自治区|自治州|自治县|自治旗|地区|新区|林区|特区|省|市|县|区|旗|盟)$/g, '');
}

/** 关键词高亮分段 */
export function highlightParts(text: string, keyword: string): HighlightPart[] {
  if (!keyword) return [{ text, hit: false }];
  const lower = text.toLowerCase();
  const kw = keyword.toLowerCase();
  const parts: HighlightPart[] = [];
  let start = 0;
  let idx = lower.indexOf(kw, start);
  while (idx !== -1) {
    if (idx > start) parts.push({ text: text.slice(start, idx), hit: false });
    parts.push({ text: text.slice(idx, idx + kw.length), hit: true });
    start = idx + kw.length;
    idx = lower.indexOf(kw, start);
  }
  if (start < text.length) parts.push({ text: text.slice(start), hit: false });
  return parts.length ? parts : [{ text, hit: false }];
}

/** 数字千分位 */
export function formatNumber(n: number): string {
  return n.toLocaleString('zh-CN');
}

/** 格式化 ISO 时间为中文日期 */
export function formatDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 复制文本到剪贴板（优先 Clipboard API，降级 execCommand） */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 继续走降级方案 */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}