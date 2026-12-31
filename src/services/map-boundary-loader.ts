/**
 * 地图边界版本加载服务（复用 version-loader 的校验骨架）
 * ------------------------------------------------------------
 * 链路：geo/registry/versions.json → manifest（注册表钉住 SHA-256）
 *       → 分级分省 GeoJSON 文件（manifest 钉住字节数 + SHA-256 + GeoJSON 校验）
 * 运行时零 key；失败不缓存；已校验结果内存缓存按省加载支持逐级下钻。
 */
import type {
  MapVersionManifest,
  MapVersionRegistry,
  MapVersionFileEntry,
  MapBoundaryRelation,
  MapValidationReport,
} from '../types/map-boundary.ts';
import { validateMapVersionManifest, validateMapVersionRegistry } from '../utils/map-version.ts';
import { validateGeoJSON } from '../utils/geojson-validation.ts';
import { sha256Hex, type HttpBufferClient, VersionLoadError, createFetchClient } from './version-loader.ts';

const CHINA_BBOX = { minLng: 70, maxLng: 138, minLat: 3, maxLat: 56 };

/** 地图版本问题清单条目（problem-list.json） */
export interface MapProblemItem {
  kind: string;
  code: string;
  name: string;
  detail: string;
}

export interface BoundaryFeature {
  type: 'Feature';
  properties: {
    boundaryId: string;
    sourceCode: string;
    sourceCodeStandard: string;
    regionCode: string;
    regionId: string;
    parentCode?: string;
    parentId?: string;
    name: string;
    fullname: string;
    level: 1 | 2 | 3;
    provinceCode: string;
    coordinateSystem: string;
    precision: number;
    status: string;
    checksum: string;
    center: [number, number] | null;
    [key: string]: unknown;
  };
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: number[][][] | number[][][][] };
}
export interface BoundaryFileAsset {
  type: 'FeatureCollection';
  provenance: Record<string, unknown>;
  features: BoundaryFeature[];
}

const fileCache = new Map<string, BoundaryFileAsset>();
const manifestCache = new Map<string, MapVersionManifest>();
const problemCache = new Map<string, MapProblemItem[]>();
const reportCache = new Map<string, MapValidationReport>();
let registryCache: MapVersionRegistry | null = null;

export function clearMapBoundaryCache(): void {
  fileCache.clear();
  manifestCache.clear();
  problemCache.clear();
  reportCache.clear();
  registryCache = null;
}

function defaultRoot(): string {
  return typeof import.meta !== 'undefined' ? (import.meta.env?.BASE_URL ?? '/') : '/';
}

function base(baseUrl: string): string {
  return baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
}

async function fetchBuffer(
  client: HttpBufferClient,
  url: string
): Promise<ArrayBuffer> {
  try {
    return await client.getBuffer(url);
  } catch (err) {
    throw new VersionLoadError('MAP_FILE_FETCH_FAILED', `地图数据读取失败 ${url}：${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function loadMapVersionRegistry(
  client: HttpBufferClient = createFetchClient(),
  root: string = typeof import.meta !== 'undefined' ? (import.meta.env?.BASE_URL ?? '/') : '/'
): Promise<MapVersionRegistry> {
  if (registryCache) return registryCache;
  const buf = await fetchBuffer(client, `${base(root)}data/geo/registry/versions.json`);
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8').decode(buf));
  } catch {
    throw new VersionLoadError('MAP_INVALID_JSON', '地图版本注册表不是合法 JSON');
  }
  const errs = validateMapVersionRegistry(raw);
  if (errs.length) throw new VersionLoadError('REGISTRY_INVALID', errs.join('；'));
  registryCache = raw as MapVersionRegistry;
  return registryCache;
}

export async function loadMapManifest(
  entry: MapVersionRegistry['versions'][number],
  client: HttpBufferClient = createFetchClient(),
  root: string = typeof import.meta !== 'undefined' ? (import.meta.env?.BASE_URL ?? '/') : '/'
): Promise<MapVersionManifest> {
  const key = `${entry.versionId}@${entry.manifestChecksum}`;
  const cached = manifestCache.get(key);
  if (cached) return cached;
  const rel = entry.manifestPath.replace(/^data\/geo\//, '');
  const url = `${base(root)}data/geo/${rel}`;
  const buf = await fetchBuffer(client, url);
  const sha = await sha256Hex(buf);
  if (sha !== entry.manifestChecksum) {
    throw new VersionLoadError('MANIFEST_CHECKSUM_MISMATCH', `地图 manifest SHA-256 不一致：${sha} ≠ ${entry.manifestChecksum}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8').decode(buf));
  } catch {
    throw new VersionLoadError('MAP_INVALID_JSON', '地图 manifest 不是合法 JSON');
  }
  const errs = validateMapVersionManifest(raw);
  if (errs.length) throw new VersionLoadError('MANIFEST_INVALID', errs.join('；'));
  const manifest = raw as MapVersionManifest;
  if (manifest.versionId !== entry.versionId || manifest.checksum !== entry.checksum) {
    throw new VersionLoadError('MANIFEST_INVALID', '地图 manifest 与注册表条目不一致');
  }
  manifestCache.set(key, manifest);
  return manifest;
}

function findFile(manifest: MapVersionManifest, role: MapVersionFileEntry['role'], provinceCode?: string): MapVersionFileEntry {
  const hit = manifest.files.find(
    (f) => f.role === role && (provinceCode === undefined || f.file.includes(`/${provinceCode}.json`))
  );
  if (!hit) {
    throw new VersionLoadError('MAP_FILE_NOT_FOUND', `地图版本 ${manifest.versionId} 缺少 ${role} 文件${provinceCode ? `（${provinceCode}）` : ''}`);
  }
  return hit;
}

export async function loadBoundaryFile(
  manifest: MapVersionManifest,
  role: MapVersionFileEntry['role'],
  provinceCode?: string,
  client: HttpBufferClient = createFetchClient(),
  root: string = typeof import.meta !== 'undefined' ? (import.meta.env?.BASE_URL ?? '/') : '/'
): Promise<BoundaryFileAsset> {
  const entry = findFile(manifest, role, provinceCode);
  const cacheKey = `${manifest.versionId}@${manifest.checksum}/${entry.file}`;
  const cached = fileCache.get(cacheKey);
  if (cached) return cached;
  const url = `${base(root)}data/geo/versions/${manifest.versionId}/${entry.file}`;
  const buf = await fetchBuffer(client, url);
  if (buf.byteLength !== entry.bytes) {
    throw new VersionLoadError('FILE_SIZE_MISMATCH', `${entry.file} 字节数 ${buf.byteLength} ≠ ${entry.bytes}`);
  }
  const sha = await sha256Hex(buf);
  if (sha !== entry.sha256) {
    throw new VersionLoadError('FILE_CHECKSUM_MISMATCH', `${entry.file} SHA-256 不一致`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8').decode(buf));
  } catch {
    throw new VersionLoadError('MAP_INVALID_JSON', `${entry.file} 不是合法 JSON`);
  }
  const vr = validateGeoJSON(raw, {
    coordinateSystem: manifest.coordinateSystem,
    maxPrecision: manifest.precision,
    bbox: CHINA_BBOX,
    expectedFeatureCount: entry.boundaryCount,
  });
  if (!vr.valid) {
    throw new VersionLoadError('MAP_GEOJSON_INVALID', `${entry.file} GeoJSON 校验失败：${vr.errors.slice(0, 5).map((e) => e.code + ' ' + e.message).join('；')}`);
  }
  const asset = raw as BoundaryFileAsset;
  fileCache.set(cacheKey, asset);
  return asset;
}

/** 读取关联清单（按版本与行政区划版本定位，供审核/问题清单展示） */
export async function loadMapRelations(
  manifest: MapVersionManifest,
  client: HttpBufferClient = createFetchClient(),
  root: string = typeof import.meta !== 'undefined' ? (import.meta.env?.BASE_URL ?? '/') : '/'
): Promise<MapBoundaryRelation[]> {
  const url = `${base(root)}data/geo/versions/${manifest.versionId}/relations.json`;
  const buf = await fetchBuffer(client, url);
  const raw = JSON.parse(new TextDecoder('utf-8').decode(buf)) as { relations: MapBoundaryRelation[] };
  return raw.relations ?? [];
}

/**
 * 读取默认地图版本 manifest：注册表默认版本优先，否则取首个 published。
 * 供地图页 / 差异地图 / 质量报告页共用，消除重复的注册表选择逻辑。
 */
export async function loadDefaultMapManifest(
  client: HttpBufferClient = createFetchClient(),
  root: string = defaultRoot()
): Promise<MapVersionManifest> {
  const registry = await loadMapVersionRegistry(client, root);
  const entry =
    registry.versions.find((v) => v.versionId === registry.defaultVersionId) ??
    registry.versions.find((v) => v.status === 'published');
  if (!entry) {
    throw new VersionLoadError('MAP_VERSION_NOT_FOUND', '地图版本注册表无已发布版本');
  }
  return loadMapManifest(entry, client, root);
}

async function fetchVersionJson(
  manifest: MapVersionManifest,
  file: string,
  client: HttpBufferClient,
  root: string
): Promise<unknown> {
  const buf = await fetchBuffer(client, `${base(root)}data/geo/versions/${manifest.versionId}/${file}`);
  try {
    return JSON.parse(new TextDecoder('utf-8').decode(buf));
  } catch {
    throw new VersionLoadError('MAP_INVALID_JSON', `${file} 不是合法 JSON`);
  }
}

/** 地图版本问题清单（边界缺口 / 待核验 / 冲突等，带缓存） */
export async function loadMapProblemList(
  manifest: MapVersionManifest,
  client: HttpBufferClient = createFetchClient(),
  root: string = defaultRoot()
): Promise<MapProblemItem[]> {
  const cached = problemCache.get(manifest.versionId);
  if (cached) return cached;
  const raw = await fetchVersionJson(manifest, 'problem-list.json', client, root);
  if (!Array.isArray(raw)) {
    throw new VersionLoadError('MAP_INVALID_JSON', 'problem-list.json 不是合法数组');
  }
  const list = raw as MapProblemItem[];
  problemCache.set(manifest.versionId, list);
  return list;
}

/** 地图版本结构化校验报告（带缓存） */
export async function loadMapValidationReport(
  manifest: MapVersionManifest,
  client: HttpBufferClient = createFetchClient(),
  root: string = defaultRoot()
): Promise<MapValidationReport> {
  const cached = reportCache.get(manifest.versionId);
  if (cached) return cached;
  const raw = (await fetchVersionJson(manifest, 'validation-report.json', client, root)) as Partial<MapValidationReport>;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.issues) || typeof raw.versionId !== 'string') {
    throw new VersionLoadError('MAP_INVALID_JSON', 'validation-report.json 结构不合法');
  }
  const report = raw as MapValidationReport;
  reportCache.set(manifest.versionId, report);
  return report;
}

/**
 * 旧静态省级边界资产（data/geo/provinces.json）兜底加载：
 * 仅当独立地图版本不可用时使用，统一规范化为 BoundaryFeature（不伪造字段，缺项留空），
 * 调用方必须显式标注「旧静态资产（未纳入独立地图版本管理）」。
 */
export async function loadLegacyProvinceAsset(
  client: HttpBufferClient = createFetchClient(),
  root: string = defaultRoot()
): Promise<BoundaryFileAsset> {
  let buf: ArrayBuffer;
  try {
    buf = await client.getBuffer(`${base(root)}data/geo/provinces.json`);
  } catch (err) {
    throw new VersionLoadError(
      'MAP_FILE_FETCH_FAILED',
      `旧省级边界读取失败：${err instanceof Error ? err.message : String(err)}`
    );
  }
  let raw: { features?: Array<Record<string, unknown>>; provenance?: Record<string, unknown> };
  try {
    raw = JSON.parse(new TextDecoder('utf-8').decode(buf));
  } catch {
    throw new VersionLoadError('MAP_INVALID_JSON', '旧省级边界不是合法 JSON');
  }
  const features = (raw.features ?? []).map((f) => {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    return {
      ...f,
      type: 'Feature',
      properties: {
        ...p,
        boundaryId: String(p.adcode ?? ''),
        sourceCode: String(p.adcode ?? ''),
        sourceCodeStandard: 'amap_adcode',
        regionCode: String(p.mcaCode ?? ''),
        regionId: '',
        name: String(p.name ?? ''),
        fullname: String(p.fullname ?? p.name ?? ''),
        level: 1,
        provinceCode: String(p.mcaCode ?? ''),
        coordinateSystem: 'GCJ-02',
        precision: 4,
        status: 'active',
        checksum: '',
        center: (p.center as [number, number] | null) ?? null,
      },
      geometry: f.geometry,
    } as unknown as BoundaryFeature;
  });
  return { type: 'FeatureCollection', provenance: raw.provenance ?? {}, features };
}
