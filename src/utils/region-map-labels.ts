/**
 * 地图行政区名称简写（纯函数，仅用于地图标签显示）
 * ------------------------------------------------------------
 * 省名使用显式简称表（覆盖自治区与特别行政区）；地市/县名仅去除通用行政后缀，
 * 不做行政区划命名推断，不改变任何原始数据。
 */

/** 全称 → 地图简称（显式表，覆盖自治区与特别行政区） */
export const PROVINCE_SHORT_NAMES: Readonly<Record<string, string>> = {
  北京市: '北京',
  天津市: '天津',
  河北省: '河北',
  山西省: '山西',
  内蒙古自治区: '内蒙古',
  辽宁省: '辽宁',
  吉林省: '吉林',
  黑龙江省: '黑龙江',
  上海市: '上海',
  江苏省: '江苏',
  浙江省: '浙江',
  安徽省: '安徽',
  福建省: '福建',
  江西省: '江西',
  山东省: '山东',
  河南省: '河南',
  湖北省: '湖北',
  湖南省: '湖南',
  广东省: '广东',
  广西壮族自治区: '广西',
  海南省: '海南',
  重庆市: '重庆',
  四川省: '四川',
  贵州省: '贵州',
  云南省: '云南',
  西藏自治区: '西藏',
  陕西省: '陕西',
  甘肃省: '甘肃',
  青海省: '青海',
  宁夏回族自治区: '宁夏',
  新疆维吾尔自治区: '新疆',
  台湾省: '台湾',
  香港特别行政区: '香港',
  澳门特别行政区: '澳门',
};

/**
 * 密集区域省名标签像素偏移（仅视觉避让，不改变标签所对应的真实行政中心）
 * 由原 SVG 避让表（viewBox 1000×736 单位）按实际渲染比例折算；其余省份原位标注。
 */
export const PROVINCE_LABEL_OFFSETS: Readonly<Record<string, readonly [number, number]>> = {
  北京市: [-16, -14],
  天津市: [15, -10],
  上海市: [20, -2],
  香港特别行政区: [18, 9],
  澳门特别行政区: [-18, 5],
};

/** 由全称取地图简称；未列入显式表时仅去除通用后缀（不推断行政级别） */
export function shortProvinceName(fullname: string): string {
  const explicit = PROVINCE_SHORT_NAMES[fullname];
  if (explicit) return explicit;
  return fullname.replace(/(特别行政区|维吾尔自治区|回族自治区|壮族自治区|自治区|省|市)$/, '') || fullname;
}

/** 地级 / 县级显示名：仅去通用行政后缀，不做模糊归并 */
export function shortDivisionName(fullname: string): string {
  const explicit = PROVINCE_SHORT_NAMES[fullname];
  if (explicit) return explicit;
  return (
    fullname.replace(
      /(自治县|自治旗|特别行政区|维吾尔自治区|回族自治区|壮族自治区|自治区|地区|自治州|林区|特区|市辖区|市|县|区|旗|盟)$/,
      ''
    ) || fullname
  );
}
