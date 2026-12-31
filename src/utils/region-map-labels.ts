/**
 * 地图省名标签纯函数（制图标注，不涉及坐标数据变更）
 * ------------------------------------------------------------
 * - 标签点取服务商行政中心（GCJ-02）经同一投影得到，非编造坐标；
 * - 直辖市、港澳等密集区域仅做视觉避让偏移并用引线连回真实中心；
 * - 省名使用通用简称（去「省/市/自治区/特别行政区」等后缀），不做行政区划命名推断。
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

/** 视觉避让偏移（viewBox 单位，仅为标签排版，不是地理坐标） */
export const LABEL_OFFSETS: Readonly<Record<string, readonly [number, number]>> = {
  北京市: [-30, -24],
  天津市: [26, -16],
  上海市: [34, -6],
  香港特别行政区: [36, 14],
  澳门特别行政区: [-34, 6],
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

export interface LabelPlacement {
  /** 真实中心投影坐标（引线起点） */
  anchor: [number, number];
  /** 标签文字位置 */
  pos: [number, number];
  /** 是否绘制避让引线 */
  leader: boolean;
  text: string;
}

/** 由投影后的中心点计算最终标签位置 */
export function placeProvinceLabel(
  fullname: string,
  projectedCenter: [number, number]
): LabelPlacement {
  const offset = LABEL_OFFSETS[fullname] ?? [0, 0];
  const leader = offset[0] !== 0 || offset[1] !== 0;
  return {
    anchor: projectedCenter,
    pos: [projectedCenter[0] + offset[0], projectedCenter[1] + offset[1]],
    leader,
    text: shortProvinceName(fullname),
  };
}
