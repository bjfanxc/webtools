/**
 * 行政区划适配器层统一出口（第二阶段 · 任务 2）
 *
 * 典型用法：
 *   import {
 *     adaptRawData,
 *     adaptRawToRecords,
 *     adaptRecordsToTree,
 *     RegionIdentityRegistry,
 *   } from '@/adapters/region';
 *
 *   const raw = adaptRawData(rawTree, { townships, source: meta });
 *   const { records } = adaptRawToRecords(raw.provinces, {
 *     source: meta.source,
 *     sourceVersion: meta.version,
 *     effectiveDate: meta.dataAsOf,
 *   });
 *   const { provinces } = adaptRecordsToTree(records);
 */
export * from './types.ts';
export * from './identity.ts';
export * from './identity-types.ts';
export * from './raw-data.adapter.ts';
export * from './region-record.adapter.ts';
export * from './region-tree.adapter.ts';
