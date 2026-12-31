import type { RegionLevel } from '@/types/region';
import type { ChangeType, EvidenceKind, RegionChange, RecordRef } from '@/types/region-change';

/** 版本比较页展示用标签与视图模型（纯函数/常量，无副作用） */
export const LEVEL_LABELS: Record<RegionLevel, string> = { 1: '省级', 2: '地级', 3: '县级', 4: '乡级' };

export const EVIDENCE_KIND_LABELS: Record<EvidenceKind, string> = {
  official_announcement: '官方公告',
  official_website: '官方网站',
  gb_standard: '国家标准',
  rule_inference: '规则推断',
  manual: '人工登记',
};

export const TYPE_TAG: Record<ChangeType, 'success' | 'danger' | 'primary' | 'warning' | 'info'> = {
  created: 'success',
  revoked: 'danger',
  renamed: 'primary',
  code_changed: 'warning',
  parent_changed: 'info',
  level_changed: 'info',
  merged: 'primary',
  split: 'primary',
  uncertain: 'warning',
};

/** 单条变更的展示视图（附带所属省份、级别与检索串） */
export interface ChangeView {
  change: RegionChange;
  level: RegionLevel;
  province: string;
  oldName: string;
  newName: string;
  oldCode: string;
  newCode: string;
  search: string;
}

/** 记录引用（字符串或字符串数组）转为可读文本 */
export function refText(r: RecordRef | null): string {
  return r === null ? '—' : Array.isArray(r) ? r.join('、') : r;
}
