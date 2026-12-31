# 地图模块设计（ECharts + 精简静态边界）

> 定位：本平台以行政区划数据为主，地图只作为辅助可视化，不再维护自研投影 / SVG 渲染栈与独立的「地图版本治理层」。
> 原则：边界只做展示用途；行政区划统计与下级清单永远来自国家地名信息库快照，二者不混用。

## 1. 技术选型

- 渲染：ECharts 6，按需引入（`echarts/core` + `MapChart` + `TooltipComponent` + `GraphicComponent` + `SVGRenderer`），集中在 `src/composables/useEChartsMap.ts`；地图路由懒加载时整包约 488 KB（gzip 168 KB），总览页不加载。
- 地图注册：`registerMap(name, geoJson)`；`/map` 与 `/compare` 共用 `src/utils/echarts-map-options.ts` 生成 option，共用 `src/utils/map-colors.ts` 配色、`src/utils/region-map-stats.ts` 统计与 `src/utils/region-map-labels.ts` 标签简称。
- 交互：内置 `roam` 缩放平移（`scaleLimit` 1–8 倍），`georoam` 回写视图供按钮缩放 / 复位使用；点击由 `chart.on('click')` 抛出要素名称。

## 2. 静态边界数据（`public/data/maps/`）

| 文件 | 内容 |
| --- | --- |
| `provinces.json` | 34 省要素（省级边界 + 南海诸岛归属海南省的几何） |
| `cities/<省码>.json` | 27 省地级要素（直辖市、港澳台无此文件） |
| `counties/<省码>.json` | 县级要素（含省直辖县级，`parentCode` 为省码；港澳台无此文件；台湾省缺省） |
| `meta.json` | 来源、坐标系、数据年份、要素计数、合规说明 |

- 每个要素仅保留最小属性：`name`（行政全称，地图主键）、`regionCode`（民政部代码，台湾省缺省不补造）、`parentCode`（仅县级：所属地级或省级代码）、`cp`（行政中心 `[lng, lat]`）。不保留任何服务商专属代码或多套版本字段。
- 要素计数：省 34、地级 333、县级 2843；`properties.regionCode` 与行政区划快照中的民政部代码一一对应（地图按代码匹配统计，名称仅作无代码时的兜底展示）。
- 来源与合规：高德开放平台 Web 服务行政区域查询 district，坐标系 GCJ-02，2025 年版。`meta.licenseNote` 与页面页脚均标注「仅供数据可视化，非标准地图」；正式出版需另取自然资源部标准地图并标注审图号。
- 边界文件通过 `npm run build-map-data -- <源目录>` 离线生成（`scripts/build-map-data.mjs`）：只剔除多余属性，不修改几何坐标、不编造代码。

## 3. 边界加载（`src/services/geo-map-loader.ts`）

- `loadProvinceGeo()` / `loadCityGeo(省码)` / `loadCountyGeo(省码)` / `loadMapMeta()`，按 `import.meta.env.BASE_URL` 拼接路径，模块级 `Map` 缓存 Promise（成功与「确定为不存在」的 `null` 都缓存，失败不缓存，支持注入 `client` 供 Node 测试）。
- 地级 / 县级文件对直辖市、港澳台本就不存在，返回 `null`；若静态服务器把 404 回退为 `index.html`（HTTP 200 但非 JSON），同样按「文件不存在」处理，避免误判为加载失败；真正的 5xx 与非法省级代码仍按约定处理。
- 省级边界与元数据缺失视为错误，页面展示加载失败提示。

## 4. 渲染约定（`src/utils/echarts-map-options.ts`）

- 主系列：`map`，`selectedMode: false`，`aspectScale: 0.82`；默认 `itemStyle.areaColor` 为缺失灰 `#eef0f4`、白色 `0.8px` 边界；悬停加蓝色描边；选中要素用 `#1d4ed8` + `2.2px` 描边覆盖。
- 全国视图：`boundingCoords: [[72.5, 17], [136, 55]]` 聚焦大陆与海南；南海诸岛以海南省几何注册为插图地图 `xzqh-south-sea`，按容器尺寸在右下角绘制虚线框（`buildInsetPlacement`）并标注「南海诸岛」。
- 下钻视图：`layoutCenter: ['50%', '50%']`、`layoutSize: '96%'`，不显示插图。
- 标签：省级用简称（`shortProvinceName`，内蒙古 / 新疆 / 香港 / 澳门 / 台湾等），地级与县级用 `shortDivisionName` 去行政后缀；`PROVINCE_LABEL_OFFSETS` 校正北京 / 天津 / 上海 / 香港 / 澳门等密集标签；深色填充用白字并加 `textBorderColor` 深色描边，浅色用深蓝字。
- 连续性统计填色：`mapFillColor(value, max)`（幂次 0.7 的蓝阶），缺失数据用固定灰并提示「资料暂缺」；图例档位由 `buildLegendStops(max)` 生成。
- 提示框：行内样式 HTML（`buildTooltipHtml`），按当前级别展示地级 / 县级 / 乡级或下级统计，附带代码与缺失提示；所有文本做 HTML 转义。

## 5. 页面行为

- `/map`（`RegionMap.vue`）：
  - 省级视图点击省份：联动右侧下级清单；有地级 / 县级边界时下钻（直辖市直接进入区县视图），港澳台无下级边界时仅选中并打开详情面板。
  - 地级视图：地级要素与省直辖县级（`parentCode === 省码`，如湖北仙桃 / 潜江 / 天门 / 神农架、河南济源、海南 15 个、新疆兵团市）合并展示；点击有下级的市进入县级视图，省直辖县级仅选中。
  - 面包屑：全国 / 省 / 市三级，`goLevel` 返回；`drillToCity` 供右侧清单直达县级。
  - 缩放：`+ / − / 复位` 按钮与滚轮，比例徽标 `Math.round(zoom * 100)%`，切换视图自动复位。
  - 标签开关：切换省名 / 地名（县级显示区县名）。
  - 图例标题：全国与地级视图为「下级总数」，县级视图为「乡级单位」。
- `/compare`（`DiffSpatialMap.vue`）：与 `/map` 共用静态边界与渲染工具，按当前差异报告做空间聚合；口径可在「全部变更」与各变更类型（新增 / 撤销 / 更名 / 改隶 / 代码变更等）间切换；统计来自差异引擎，不另造数据。

## 6. 测试

- `tests/maps/geo-map-loader.test.ts`：真实静态资产（34 省、港澳台/直辖市无文件返回 `null`、省直辖县级 `parentCode`、meta 字段）+ 缓存、错误路径与 HTML 回退。
- `tests/maps/echarts-map-options.test.ts`：配色函数、tooltip 转义、option 结构（主系列、插图系列、graphic 标注）、真实省名顺序。
- `tests/maps/region-map-stats.test.ts`：三级视图统计（含地级 21 / 广州 11 / 北京 16 等）。
- `tests/maps/region-map-labels.test.ts`：34 省简称唯一、地名简称规则。
- UI 回归 `scripts/screenshot.mjs` 覆盖 `/map` 下钻、直辖市、省直辖县级、无下级省份、标签开关、缩放复位、来源合规与 `/quality` 无地图版本区块等断言。

## 7. 边界数据年度更新（离线）

1. 通过合规渠道重新获取高德分省边界（严格按 `provinces.json + cities/ + counties/` 结构，坐标系与坐标系声明保持 GCJ-02），并规范化为统一的 `properties`（`fullname` / `regionCode` / `parentCode` / `center`）。
2. 执行 `node scripts/build-map-data.mjs <源目录>` 重新生成 `public/data/maps/`（同时更新 `meta.json` 中的 `dataAsOf` / `capturedAt` / 计数）。
3. 更新 `scripts/build-map-data.mjs` 中 `meta.dataAsOf` 为对应年份（当前 `2025`），运行 `npm run test-maps` 与 `npm run screenshot` 验证。
4. 地图边界与行政区划快照是两条独立资产线：边界只影响填色与名称匹配，不参与统计口径计算；缺失边界只需在地图上留灰，不得编造几何或代码。

## 8. 已移除内容与原因

- 自研地图栈：`map-projection.ts`、`useMapViewport.ts`、SVG 要素渲染与引线避让、旧 `data/geo/` 资产。原因：维护成本高、交互（缩放 / 提示 / 标签）重复造轮子，偏离「行政区划数据平台」主线。
- 地图版本治理层：地图注册表 / manifest / SHA-256 / `relations.json` / `validation-report.json` / `problem-list.json`、`/quality` 页「地图边界版本与问题清单」区块、旧 `data/geo/provinces.json` 兜底。原因：地图仅作展示辅助，边界不值得独立版本化；省份统计的合规保障来自行政区划快照与 `verify-snapshot`。
- 边界采集脚本与中间产物（`fetch-map-boundaries.mjs` 等）：运行时零密钥，仓库只保留精简后的静态边界与离线精简脚本。

## 9. 已知限制

- 和康县（653228）、和安县（653229）在边界服务商侧暂缺，对应县级要素留作灰色缺失态，不补造。台湾省有省级轮廓但缺民政部代码、无下级边界文件，地图仅展示省级轮廓与缺失态，不补造代码与下级要素。
- 地图按名称匹配时以 `properties.name` 为地图主键；地区改名（如自治州简称变化）不影响匹配，但全称变化需同步更新边界文件。
- GCJ-02 与标准地图（CGCS2000）存在偏移，仅用于概览展示；对外出版或测绘用途须使用标准地图。
