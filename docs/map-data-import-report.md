# 地图边界数据接入与导入实施报告

日期：2026-12-30 ｜ 地图版本：`geo_amap_20251231_v1` ｜ 状态：**完成并验收通过，未自动提交**

## 1. 任务对照结论

任务书「地图可视化阶段 - 任务 1：地图边界数据接入与关联体系」全部交付物已落地，并额外完成市县级多边形下钻着色：

| 交付物 | 文件 | 状态 |
|---|---|---|
| 地图数据模型 | `src/types/map-boundary.ts` | ✔ 三个独立模型 + 校验/关联/报告类型 |
| GeoJSON 适配器 | `src/adapters/geo/boundary.adapter.ts` | ✔ 高德 polyline → MultiPolygon、checksum、Feature 序列化 |
| GeoJSON 校验器 | `src/utils/geojson-validation.ts` | ✔ 10 项校验全覆盖，error/warning 结构化 |
| 地图代码关联器 | `src/utils/map-boundary-relation.ts` | ✔ 显式转换规则 + 证据 + 审核状态 + 问题清单 |
| 地图版本管理基础结构 | `src/utils/map-version.ts`、`scripts/build-map-version.mjs`、`public/data/geo/registry/versions.json` | ✔ 独立版本、SHA-256、防覆盖、失败不注册、历史保留 |
| 运行时加载服务 | `src/services/map-boundary-loader.ts` | ✔ 注册表→manifest→分省文件三级校验 + 缓存 |
| 对应测试 | `tests/maps/`（7 组） | ✔ 覆盖任务书 12 类场景 |
| 数据来源与授权说明 | `docs/map-data-design.md` §3、`manifest.licenseNote` | ✔ |
| 设计文档 / 导入报告 | `docs/map-data-design.md`、`docs/map-data-import-report.md` | ✔ |
| 市县级多边形下钻着色 | `RegionMap.vue`、`RegionMapView.vue`、`region-map-stats.ts` | ✔ 省→地→县三级 |

## 2. 数据源调查与授权

- **省级（34）**：高德开放平台 Web服务 `district?extensions=all`（GCJ-02，含南海诸岛）；早期 16 省曾用腾讯 `TMap.service.District` 代理采集，最终统一由高德全量重采、避免混源。
- **地级（333）/ 县级（2845）**：同一高德接口逐码采集，共 3178 个民政部唯一代码；`subdistrict>0` 返回的子节点不带 polyline，因此必须逐码请求。
- **采集合规**：一次性个人 Web服务 key 仅经环境变量 `AMAP_KEY` 传入 `scripts/fetch-map-boundaries.mjs`，不写入前端代码、资产、文档或仓库；2 并发 × 700ms 保守 pacing + 限流退避 + JSONL 断点续采；运行时零 key。
- **乡镇级评估**：高德 `district` 对 9 位乡镇码返回空 `districts`，未见可靠权威公开乡镇 GeoJSON；**不采集、不伪造**。
- **授权边界**：高德数据仅供本平台可视化；正式出版须另取自然资源部标准地图并标注审图号。南海诸岛以插图框合规表达。

## 3. 导入结果

- 采集：3178 条目标，**3176 条成功**，2 条 `not_found`（和康县 653228、和安县 653229，新疆新设县，高德尚未更新边界）。
- 规范化：保拓扑 Douglas-Peucker（地级容差 0.005°、县级 0.002°，4 位小数），点数 **7,157,278 → 766,218（89.3% 压缩）**；显式剔除 20 个服务商零面积退化环（非真实岛礁，逐条记 warning）。
- 资产：`public/data/geo/versions/geo_amap_20251231_v1/`（18 MB，60 个文件：1 省级 + 29 地级分省 + 30 县级分省 + relations + problem-list + validation-report + manifest）。
- 清单：`manifest.versionId=geo_amap_20251231_v1`，`boundaryCount=3210`，`coordinateSystem=GCJ-02`，`precision=4`，`dataAsOf=""`（不默认等于行政区划截止日），`compatibleRegionVersions=["2025"]`，`validationStatus=warning`（0 error / 25 warning），`status=published`。
- SHA-256：`checksum=03fd543a34b90f5d28d44d6e98e3ad6a25b578f5c045f9e6f26949ed4ebbc3fd`（主文件 provinces.json），`manifestChecksum=d8465243037f546f62e17d0327e4da6027b6f10d60024efec8dc87fe00c5b81d`（注册表钉住）。

## 4. 代码关联与问题清单

- 显式转换规则仅 1 条：`amap_adcode_6_to_mca_6`（要求名称完全一致，置信度 0.9）；禁止 NBS→MCA 自动转换。
- 关联统计：3212 条三级民政部记录 ↔ 3210 个边界；`code_converted + verified` **3209**，`name_candidate + pending` **1**（台湾省，民政部代码资料暂缺，不自造代码），`unmatchedRecords` **2**，`unmatchedBoundaries` **0**，一对多/多对一冲突 **0**。
- 问题清单（`problem-list.json`）：
  1. `pending` ×1：台湾省 710000 仅名称候选待人工核验，民政部 `code=''`；
  2. `unmatched_record` ×2 / `missing_boundary` ×2：和康县 653228、和安县 653229，服务商暂无边界，按红线不伪造；
  3. `ZERO_AREA_RING_DROPPED` ×20：服务商零面积退化环已剔除并记录。

## 5. 测试结果

- 新增 `npm run test-maps` 六组共 **334 项**：region-map-stats 19（含下钻统计）、region-map-labels 218、geojson-validation 33、map-boundary-relation 24、map-version 27、map-boundary-loader 13。全部合成夹具明确标注「非真实数据」。
- 12 类任务书测试逐项覆盖：GeoJSON 解析、Polygon/MultiPolygon、坐标校验、代码关联、代码标准转换、重复边界、无匹配记录、一对多/多对一、地图版本注册、文件 checksum、历史版本保护、导入失败不注册/回滚。
- 既有全量回归全绿：search 45 / models 79 / adapters 275 / snapshots 107 / versions 135 / diff 170 / verify-snapshot 17/17 / typecheck / build。
- UI 回归 **44/44**（新增 4 项：地图版本 SHA-256 标识、下钻地级 21、下钻县级 11、面包屑返回全国），零控制台错误；截图 `region-map.png`、`region-map-drill-city.png`、`region-map-drill-county.png`。

## 6. 新增与修改文件

- 新增：`src/types/map-boundary.ts`、`src/utils/geojson-validation.ts`、`src/utils/map-boundary-relation.ts`、`src/utils/map-version.ts`、`src/adapters/geo/boundary.adapter.ts`、`src/services/map-boundary-loader.ts`、`scripts/fetch-map-boundaries.mjs`、`scripts/build-map-version.mjs`、`scripts/lib/geo-simplify.mjs`、`tests/maps/{geojson-validation,map-boundary-relation,map-version,map-boundary-loader}.test.ts`、`docs/map-data-design.md`、`docs/map-data-import-report.md`。
- 修改：`RegionMap.vue`（三级下钻）、`RegionMapView.vue`（分级清单联动）、`region-map-stats.ts`（下钻统计）、`region-map-labels.ts`（地县简称）、`version-loader.ts`（仅追加地图错误码）、`package.json`、`scripts/screenshot.mjs`、`.gitignore`。
- 官方行政区划数据：`public/data/region-data.json`、年度快照、行政区划注册表、归档、抓取脚本 `git diff` **全为空**。

## 7. 未解决问题与下一阶段建议

1. **2 县缺边界与台湾省待审**：待高德更新或引入第二合规数据源后增量更新地图版本；台湾省名称候选必须人工核验，不可自动升为 verified。
2. **乡镇级无可靠公开边界**：不做乡镇多边形，保持行政区划记录层面的完整展示。
3. **历史地图版本比较**：当前仅 1 个地图版本、1 个行政区划年度版本；待新年官方快照发布后，可复用 `compatibleRegionVersions` 与 `RegionChange` 做历史版本地图比较。
4. **发布保护与磁盘清理**：已发布版本不可覆盖由 `canOverwriteMapVersion` 守住；本地 `.staging-*` 中间目录（已加入 `.gitignore`）受 Windows 文件监视器锁定，待锁释放后可清理。
