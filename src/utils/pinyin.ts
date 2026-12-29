import { pinyin, customPinyin } from 'pinyin-pro';

/**
 * 地名多音字校正表（依据民政部标准地名读音）。
 * pinyin-pro 已内置大量多音字词典（重庆/厦门/台州/蚌埠/亳州/番禺/六安/铅山/天台等均正确），
 * 此处仅补充其未覆盖的常见地名读音。
 */
const PLACE_PINYIN_FIXES: Record<string, string> = {
  乐清: 'yuè qīng',
  乐亭: 'lào tíng',
  乐陵: 'lào líng',
  蔚县: 'yù xiàn',
  单县: 'shàn xiàn',
  单城: 'shàn chéng',
  泌阳: 'bì yáng',
  解州: 'xiè zhōu',
  莘庄: 'xīn zhuāng',
  大埔: 'dà bù',
  六合: 'lù hé',
  涡阳: 'guō yáng',
  曾都: 'zēng dū',
  吴堡: 'wú bǔ',
  十里堡: 'shí lǐ pù',
  柴沟堡: 'chái gōu bǔ',
  黄陂: 'huáng pí',
  尉犁: 'yù lí',
  洪洞: 'hóng tóng',
};

customPinyin(PLACE_PINYIN_FIXES);

export interface PinyinInfo {
  /** 全拼（无声调、无空格、ü→v），如 beijingshi */
  full: string;
  /** 拼音首字母，如 bjs */
  initials: string;
}

/** 计算单个名称的全拼与首字母（一次 pinyin 调用，索引构建时逐节点执行一次） */
export function namePinyin(name: string): PinyinInfo {
  const syllables = pinyin(name, { toneType: 'none', type: 'array', v: true });
  let full = '';
  let initials = '';
  for (const s of syllables) {
    const lower = s.toLowerCase();
    full += lower;
    initials += lower.charAt(0);
  }
  return { full, initials };
}