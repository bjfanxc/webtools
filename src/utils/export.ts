/**
 * 只读数据导出工具（CSV / JSON）
 * ------------------------------------------------------------
 * - CSV 默认带 UTF-8 BOM，兼容 Excel 直接打开中文不乱码；
 * - 单元格做 CSV 公式注入防护（仅对以 = + - @ \t \r 开头的文本加前置单引号）；
 * - JSON 统一附带 meta 元数据（来源、版本、截止日期、代码标准），严守数据溯源红线。
 */

export interface ExportMeta {
  title: string;
  source?: string;
  version?: string;
  dataAsOf?: string;
  codeStandard?: string;
  note?: string;
  exportedAt?: string;
}

export function sanitizeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '') || 'export';
}

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function rowsToCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [
    headers.map(csvCell).join(','),
    ...rows.map((r) => r.map(csvCell).join(',')),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<unknown>>
): void {
  const csv = rowsToCsv(headers, rows);
  triggerDownload(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    filename.endsWith('.csv') ? filename : `${filename}.csv`
  );
}

/** 构造带溯源元数据的 JSON 导出载荷（纯函数，便于测试与复用） */
export function buildJsonPayload(
  meta: ExportMeta,
  data: unknown
): { meta: ExportMeta & { exportedAt: string }; data: unknown } {
  return {
    meta: {
      ...meta,
      exportedAt: meta.exportedAt ?? new Date().toISOString(),
    },
    data,
  };
}

/** JSON 导出文本（2 空格缩进） */
export function stringifyJsonExport(meta: ExportMeta, data: unknown): string {
  return JSON.stringify(buildJsonPayload(meta, data), null, 2);
}

export function exportJson(
  filename: string,
  meta: ExportMeta,
  data: unknown
): void {
  const json = stringifyJsonExport(meta, data);
  triggerDownload(
    new Blob([json], { type: 'application/json;charset=utf-8;' }),
    filename.endsWith('.json') ? filename : `${filename}.json`
  );
}
