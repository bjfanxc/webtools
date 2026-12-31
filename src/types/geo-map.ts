/**
 * 地图边界精简数据结构（public/data/maps）
 * ------------------------------------------------------------
 * 仅保留 ECharts 地图与统计匹配所需属性：
 *  - name：行政区全称（地图区域主键；同一地图内唯一）
 *  - regionCode：民政部代码（台湾省等资料暂缺者缺省，不补造）
 *  - parentCode：县级所属上级代码（地级市或省直辖县级所属省级代码）
 *  - cp：行政中心 [lng, lat]（GCJ-02，用于标签定位）
 */
export interface GeoMapProperties {
  name: string;
  regionCode?: string;
  parentCode?: string;
  cp?: [number, number];
}

export interface GeoMapGeometry {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: number[][][] | number[][][][];
}

export interface GeoMapFeature {
  type: 'Feature';
  properties: GeoMapProperties;
  geometry: GeoMapGeometry;
}

export interface GeoMapCollection {
  type: 'FeatureCollection';
  features: GeoMapFeature[];
}

export interface GeoMapMeta {
  schemaVersion: number;
  dataAsOf: string;
  coordinateSystem: string;
  provider: string;
  sourceUrl?: string;
  capturedAt?: string;
  licenseNote: string;
  counts: { provinces: number; cities: number; counties: number };
  files?: Record<string, string>;
  note?: string;
}
