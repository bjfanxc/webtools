# 地图边界数据接入与关联体系设计

日期：2026-12-30 ｜ 状态：实施完成 ｜ 适用范围：地图可视化阶段 · 任务 1 + 市县级下钻

## 1. 目标与边界

本任务建立**行政区划数据与 GeoJSON 地理边界之间的接入、校验、关联与独立版本体系**，为逐级下钻与历史版本地图比较提供基础；渲染沿用现有零依赖轻量 SVG（不引入大型 GIS 依赖，符合「不引入不必要的大型 GIS 依赖」约束）。

红线：
- 边界只能来自合规地图服务商，绝不伪造、不按名称模糊匹配直接认定关联；
- 不修改 `RegionRecord` 核心语义、不替换 `RegionNode` 展示模型、不改搜索与拼音逻辑；
- 服务商 `adcode` 与民政部 `MCA` 代码严格分离，两套代码绝不混用；
- 地图版本与行政区划年度版本独立管理，已发布版本不可覆盖，导入失败不注册。

## 2. 现有架构审查与复用边界（先审查再实施）

| 既有能力 | 文件 | 复用方式 | 是否重复建设 |
|---|---|---|---|
| 统一行政区划记录 / 稳定 ID | `src/types/region-record.ts`、`src/adapters/region/identity.ts` | 地图关联引用 `RegionRecord.id`，不另造身份体系 | 否 |
| 代码标准三分离 | `src/types/region-standard.ts` | `MapBoundaryRecord.codeStandard` 直接复用 `CodeStandard` | 否 |
| 年度快照与版本注册 | `src/types/region-snapshot.ts`、`src/utils/snapshot-validation.ts` | 地图版本清单/注册表沿用 SHA-256 + 防覆盖 + 原子发布模式，但**独立目录与注册表** | 否 |
| 展示树与统计 | `src/utils/region-map-stats.ts`、`src/utils/region-map-labels.ts` | 下钻统计复用并扩展 `buildDivisionMapStats`；名称标签复用简称与避让表 | 否 |
| 字节校验与可注入客户端 | `src/services/version-loader.ts` | 复用 `sha256Hex`、`HttpBufferClient`、`VersionLoadError`（仅追加错误码） | 否 |
| 省级合规边界资产 | `public/data/geo/provinces.json` | 作为地图版本的省级数据来源，并入版本目录 | 否 |

**审查结论**：原项目缺的是「地图边界数据治理层」（模型、校验器、关联器、独立版本管理），不是页面；因此本任务不重建行政区划能力，只补这一层并把现有 `/map` 接入它。

## 3. 数据源调查、授权与限制

| 层级 | 数据源 | 授权 / 合规 | 坐标系 | 结论 |
|---|---|---|---|---|
| 省级 | 高德开放平台 Web服务 行政区域查询 `district?extensions=all` | 合规白名单服务商；一次性个人 Web服务 key 经环境变量采集，运行时零 key | GCJ-02 | 34/34 采齐，含海南省管辖南海诸岛（最南约 3.84°N） |
| 地级 | 同上 | 同上 | GCJ-02 | 按民政部 level=2 唯一代码逐条采集（333 条） |
| 县级 | 同上 | 同上 | GCJ-02 | 按民政部 level=3 唯一代码逐条采集（2845 条） |
| 乡镇级 | 高德 `district` 对 9 位乡镇码返回空；未见可靠权威公开 GeoJSON | — | — | **不采集、不伪造**；乡镇级仅保留行政区划记录 |

- 早期 16 省来自腾讯位置服务 `TMap.service.District`（代理模式），最终统一由高德全量重采，避免混源；两者均为合规白名单服务商。
- 高德 API 每次请求只返回**所请求节点自身**的 `polyline`，`subdistrict>0` 的子节点不带边界，因此省/地/县需逐码请求；采集脚本采用 2 并发 × 700ms 保守 pacing + 限流退避 + JSONL 断点续采。
- 用途限制：高德数据仅用于本平台数据可视化；正式出版用途须另取自然资源部标准地图并标注审图号。南海诸岛以插图框表达。
- 实际导入结果：3178 条目标采得 3176 条（和康县 653228、和安县 653229 服务商暂无边界，不伪造）；地图版本 `geo_amap_20251231_v1` 共 3210 边界、60 文件、18 MB、0 error / 25 warning，详见 `docs/map-data-import-report.md`。

## 4. 地图数据模型（`src/types/map-boundary.ts`）

三个独立模型，不改动 `RegionRecord` 核心字段：
1. `MapBoundaryRecord`：`id`（`bnd_` 前缀 FNV-1a64，不等于 regionId/adcode）、`regionId`、`regionCode`、`codeStandard`、`sourceCode`、`sourceCodeStandard`、`level`、`name`、`geometryType`、`geometry`、`source`、`sourceVersion`、`dataAsOf`、`checksum`（规范化几何 SHA-256）、`coordinateSystem`、`precision`、`status`、`parentCode`/`parentId`、`center`。
2. `MapBoundaryVersion` / `MapVersionManifest`：`versionId`、`source`、`sourceUrl`、`importedAt`、`dataAsOf`（**不默认等于行政区划截止日**）、`coordinateSystem`、`boundaryCount`、`checksum`、`validationStatus`、`compatibleRegionVersions`（显式兼容声明）、`precision`、`status`、`files`（每项带 SHA-256 与字节数）、`licenseNote`、`simplification`、`errorCount`/`warningCount`。
3. `MapBoundaryRelation`：`regionId`、`regionCode`、`boundaryId`、`sourceCode`、`matchType`、`matchConfidence`、`reviewStatus`、`evidence`（可追溯依据数组）。
4. `MapValidationIssue` / `MapValidationReport`：结构化 error / warning 与统计，绝不静默忽略。

## 5. GeoJSON 校验（`src/utils/geojson-validation.ts`）

`validateGeoJSON(input, options)` 纯函数，逐项产出 error / warning：
1. 顶层 `FeatureCollection` 与 Feature 结构合法；
2. 仅接受 `Polygon` / `MultiPolygon`，coordinates 层级合法；
3. 坐标必须为有限数值的 `[lng, lat]`；
4. 经纬度顺序与范围合法，并支持中国疆域 bbox 哨兵（含南海诸岛 `minLat=3`）；
5. 每个 ring 首尾完全闭合（不自动闭合）；
6. 空几何 / 空多边形 / 点数不足 / 零面积退化环检测；
7. 规范化几何指纹判重（重复边界报 `DUPLICATE_BOUNDARY`）；
8. 坐标系与精度必须由资产自身 `provenance` 声明，options 只表达要求与上限；
9. 边界与行政区划记录的关联由关联器校验（第 6 节）；
10. 同版本关联冲突由关联器校验（第 6 节）。

`computeBoundaryChecksum` 对规范化几何计算 SHA-256，供去重与文件级溯源。

## 6. 代码关联与转换规则（`src/utils/map-boundary-relation.ts`）

- 匹配顺序：**显式代码标准转换优先**，名称只作证据与低置信度候选。
- `CODE_CONVERSION_RULES` 当前仅登记 `amap_adcode_6_to_mca_6`（省/地/县三级 6 位恒等映射，要求名称完全一致，置信度 0.9）；NBS 12 位 → MCA 6 位**禁止自动转换**。
- 名称一致 → `code_converted` + `verified`；代码一致但名称不符 → `pending` 并写明名称差异证据；仅名称相同 → `name_candidate`（置信度 ≤0.45、`pending`），同名多义不产生候选。
- 冲突检测：同 `regionId` 多个边界记 `CONFLICT_ONE_TO_MANY`，同 `boundaryId` 多个记录记 `CONFLICT_MANY_TO_ONE`，额外关联置 `rejected` 并列入问题清单。
- 输出 `problemList` 与 `MapValidationIssue[]`：`UNMATCHED_RECORD`、`UNMATCHED_BOUNDARY`、`NAME_ONLY_CANDIDATE`、`CONFLICT_*`。

## 7. 独立地图版本管理

- 目录：`public/data/geo/versions/<versionId>/{manifest.json, provinces.json, cities/<省码>.json, counties/<省码>.json, relations.json, problem-list.json, validation-report.json}`；注册表：`public/data/geo/registry/versions.json`。
- 构建器 `scripts/build-map-version.mjs`：采集原始记录 → 高德 polyline 解析 → 保拓扑 Douglas-Peucker 抽稀（地级 0.005°、县级 0.002°、4 位小数）→ 逐文件 GeoJSON 校验 → 代码关联 → SHA-256 文件清单 → 注册表钉住 `manifestChecksum`。
- 保护：`canOverwriteMapVersion` 禁止覆盖已发布/归档版本；校验有 error 时清理 `.staging-*` 且不注册；发布采用临时目录 rename 原子切换；历史版本目录只读保留。
- 兼容：`isMapVersionCompatible` 只认显式 `compatibleRegionVersions`，不从发布日期推断。

## 8. 运行时加载与下钻渲染

`src/services/map-boundary-loader.ts`：注册表 → manifest（SHA-256 == 注册表钉住值）→ 按省 GeoJSON（字节数 + SHA-256 + `validateGeoJSON`），内存缓存按文件键，失败不缓存。`RegionMap.vue` 支持：
- 全国省级 → 省内地级（自适应 bbox 投影）→ 地内县级（按 `parentCode` 过滤）三级下钻着色；
- 面包屑返回上级；深浅底色自适应省/地/县名称标签；南海诸岛插图仅在全国视图显示；
- 地图版本清单不可用或校验失败时回退旧静态省级资产，并显式标注「旧静态资产（未纳入独立地图版本管理）」，不假装可下钻。

## 9. 测试矩阵

`tests/maps/` 共 6 组 334 项：省级与下钻统计、省名标签、GeoJSON 校验与适配器、代码关联器、地图版本管理、边界加载服务。覆盖任务书要求的 12 类场景，全部使用明确标注「非真实数据」的合成夹具 + 真实已发布资产校验。

## 10. 未解决与后续

- 乡镇级无可靠公开边界，不做乡镇多边形；
- 当前仅一个地图版本与一个行政区划年度版本，历史地图版本比较待第二个官方年度快照到位；
- 名称候选与待审核关联需人工核验流程（后续可做审核登记 CLI）。
