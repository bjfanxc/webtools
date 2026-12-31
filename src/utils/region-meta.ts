/**
 * 数据集元信息中的"版本不变约定"常量（第三阶段 · 任务 2）
 * ------------------------------------------------------------
 * standard / codeRule / 结构性 notes 描述的是官方代码规则与数据结构约定，
 * 不随年度变化；legacy region-data.json 的 meta 中携带同文案。
 * 年度快照 manifest 只携带版本相关字段（source/version/三个时间等），
 * 运行时投影为 RegionMeta 时由这里补齐不变约定，避免为读 meta 再下载 legacy 全量数据。
 * 文案与官方 meta 保持一致，不得自行改写数据含义。
 */
export const REGION_CODE_STANDARD =
  '《行政区划代码管理办法》全国省、地、县、乡四级行政区划建制代码';

export const REGION_CODE_RULE =
  '省/地/县为6位代码，乡级为9位代码；parentCode=100000 表示全国根节点';

export const REGION_STRUCTURE_NOTES: readonly string[] = [
  '直辖市下辖区县直接挂于省级节点（官方数据结构如此，无“市辖区”虚级）',
  '东莞、中山、儋州、嘉峪关等不设区的地级市，乡级节点直接挂于地级节点',
  '台湾省数据暂缺（官方发布标注），港澳台下级区划数据以官方发布为准',
];