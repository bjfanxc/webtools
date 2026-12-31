/**
 * 地图边界轻量加载器（public/data/maps）
 * ------------------------------------------------------------
 * 静态 GeoJSON 按需加载并缓存；不依赖任何运行时 key，也不做版本校验链路。
 * 省级与元数据缺失视为错误；地级 / 县级文件不存在（直辖市无地级、港澳台无下级，或被静态服务器回退成 HTML）返回 null。
 */
import type { GeoMapCollection, GeoMapFeature, GeoMapMeta } from '../types/geo-map.ts';

export interface GeoMapResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}
export type GeoMapClient = (url: string) => Promise<GeoMapResponse>;

function defaultRoot(): string {
  return typeof import.meta !== 'undefined' ? (import.meta.env?.BASE_URL ?? '/') : '/';
}
function defaultClient(): GeoMapClient {
  return (url) => fetch(url);
}
function joinRoot(root: string): string {
  return root.endsWith('/') ? root : `${root}/`;
}

const cache = new Map<string, Promise<unknown>>();

/** 清空内存缓存（测试用） */
export function clearGeoMapCache(): void {
  cache.clear();
}

/** 资源返回 200 但内容不是 JSON（典型场景：静态服务器把 404 回退为 index.html） */
class GeoJsonParseError extends Error {}

async function fetchJson(client: GeoMapClient, url: string): Promise<{ found: boolean; json: unknown }> {
  const res = await client(url);
  if (!res.ok) {
    if (res.status === 404) return { found: false, json: null };
    throw new Error(`地图边界读取失败（HTTP ${res.status}）：${url}`);
  }
  try {
    return { found: true, json: await res.json() };
  } catch {
    throw new GeoJsonParseError(`地图边界不是合法 JSON：${url}`);
  }
}

function isCollection(raw: unknown): raw is GeoMapCollection {
  if (!raw || typeof raw !== 'object') return false;
  const o = raw as Record<string, unknown>;
  if (o.type !== 'FeatureCollection' || !Array.isArray(o.features) || o.features.length === 0) return false;
  return o.features.every((f) => {
    if (!f || typeof f !== 'object') return false;
    const feat = f as Record<string, unknown>;
    const p = feat.properties as Record<string, unknown> | undefined;
    const g = feat.geometry as Record<string, unknown> | undefined;
    return (
      feat.type === 'Feature' &&
      Boolean(p) &&
      typeof p!.name === 'string' &&
      (p!.name as string).length > 0 &&
      Boolean(g) &&
      (g!.type === 'Polygon' || g!.type === 'MultiPolygon')
    );
  });
}

function validateCollection(raw: unknown, label: string): GeoMapCollection {
  if (!isCollection(raw)) throw new Error(`${label} 结构不合法`);
  return raw;
}

function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit) return hit as Promise<T>;
  const p = load().catch((err: unknown) => {
    cache.delete(key);
    throw err;
  });
  cache.set(key, p);
  return p;
}

/** 34 省边界（FeatureCollection） */
export function loadProvinceGeo(
  client: GeoMapClient = defaultClient(),
  root: string = defaultRoot()
): Promise<GeoMapCollection> {
  return cached(`provinces@${root}`, async () => {
    const { found, json } = await fetchJson(client, `${joinRoot(root)}data/maps/provinces.json`);
    if (!found) throw new Error('缺少省级边界数据 data/maps/provinces.json');
    return validateCollection(json, '省级边界');
  });
}

async function loadProvincePart(
  kind: 'cities' | 'counties',
  provinceCode: string,
  label: string,
  client: GeoMapClient,
  root: string
): Promise<GeoMapCollection | null> {
  if (!/^\d{6}$/.test(provinceCode)) return null;
  return cached(`${kind}/${provinceCode}@${root}`, async () => {
    const url = `${joinRoot(root)}data/maps/${kind}/${provinceCode}.json`;
    let result: { found: boolean; json: unknown };
    try {
      result = await fetchJson(client, url);
    } catch (err) {
      // 地级 / 县级文件对直辖市、港澳台本就不存在；部分静态托管会把 404 回退成 index.html，
      // 这类“非 JSON 200”按文件不存在处理（真正的 5xx 仍向上抛出）。
      if (err instanceof GeoJsonParseError) return null;
      throw err;
    }
    if (!result.found) return null;
    return validateCollection(result.json, label);
  });
}

/** 某省地级边界（直辖市 / 港澳台无此文件，返回 null） */
export function loadCityGeo(
  provinceCode: string,
  client: GeoMapClient = defaultClient(),
  root: string = defaultRoot()
): Promise<GeoMapCollection | null> {
  return loadProvincePart('cities', provinceCode, `${provinceCode} 地级边界`, client, root);
}

/** 某省县级边界（港澳台无此文件，返回 null）；省直辖县级 parentCode 为省级代码 */
export function loadCountyGeo(
  provinceCode: string,
  client: GeoMapClient = defaultClient(),
  root: string = defaultRoot()
): Promise<GeoMapCollection | null> {
  return loadProvincePart('counties', provinceCode, `${provinceCode} 县级边界`, client, root);
}

/** 地图元数据（来源、坐标系、合规说明、要素数量） */
export function loadMapMeta(
  client: GeoMapClient = defaultClient(),
  root: string = defaultRoot()
): Promise<GeoMapMeta> {
  return cached(`meta@${root}`, async () => {
    const { found, json } = await fetchJson(client, `${joinRoot(root)}data/maps/meta.json`);
    if (!found) throw new Error('缺少地图元数据 data/maps/meta.json');
    const raw = json as Partial<GeoMapMeta> | null;
    if (
      !raw ||
      typeof raw !== 'object' ||
      typeof raw.provider !== 'string' ||
      typeof raw.coordinateSystem !== 'string' ||
      typeof raw.licenseNote !== 'string' ||
      !raw.counts ||
      typeof raw.counts.provinces !== 'number'
    ) {
      throw new Error('地图元数据结构不合法');
    }
    return raw as GeoMapMeta;
  });
}

/** 按名称查找要素（同一地图内名称唯一） */
export function findFeatureByName(
  geo: GeoMapCollection | null | undefined,
  name: string
): GeoMapFeature | undefined {
  return geo?.features.find((f) => f.properties.name === name);
}
