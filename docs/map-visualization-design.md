# 地图可视化设计（第五阶段 · 任务 1：差异报告空间分布）

## 1. 目标与范围

把第四阶段差异引擎的 `RegionDiffReport` 按所属省级行政区聚合，以 choropleth（分级填色地图）呈现变更的空间分布，并与比较页变更清单联动。本任务只做「差异报告空间分布」；行政区划底图浏览、市县级钻取等留待后续。

红线延续：
- 只读，不写注册表 / 数据文件；不触碰页面当前数据源。
- 边界几何必须来自合规地图服务商，绝不编造；坐标系与疆域表达符合国家标准。
- 运行时零 key：边界一次性采集为静态数据资产，任意浏览器 / 回归均可渲染。

## 2. 合规边界数据

### 2.1 服务商与坐标系
- 最终资产来源：**高德开放平台 Web服务 行政区域查询**（`restapi.amap.com/v3/config/district?extensions=all`，合规白名单），经用户提供的一次性个人 Web服务 key 采集全部 34 省。
- 早期 16 省由**腾讯位置服务** `TMap.service.District`（JavaScript API GL，代理模式）采集；最终由高德全量重采并统一规范化，避免混源。
- 坐标系：**GCJ-02**（火星坐标，国内合规）；高德 `extensions=all` 含海南省管辖南海诸岛（最南约 3.84°N）。
- 资产：`public/data/geo/provinces.json` —— GeoJSON `FeatureCollection`（670 KB，34 省，35,826 点），每省一个 `MultiPolygon` Feature：
  `properties={adcode, mcaCode, name, fullname, center}`；顶层 `provenance` 外国成员记录来源、坐标系、抽稀信息、采集时间、省份完整度。
- **代码严格分离**：`adcode` 是地图服务商边界标识；`mcaCode` 是民政部省级代码（台湾省在民政部数据中无代码，为空字符串 `''`）。二者绝不混用，也绝不把服务商 adcode 反填进行政区划数据。

### 2.2 采集与规范化链路（三条路径，落盘同一资产）
1. `scripts/fetch-boundaries.html` + `scripts/geo-capture-server.mjs`：经 WorkBuddy 呈现式预览运行腾讯 SDK（`_TMapSecurityConfig` 代理，前端无 key），`District.getChildren()` → 逐省 `search(adcode)` → POST 回本机捕获服务落盘 `.capture.json`。严格串行 + 保守 pacing + 指数退避，断点续采（`/capture`）。
2. `scripts/fetch-boundaries-key.mjs`：用户自备免费个人 Web服务 key（高德 / 腾讯），经环境变量传入，一次性采集 34 省 → `.capture-key.json`。高德侧设 700ms 请求间隔、QPS 限流长退避（最多 6 次）；台湾省按名称请求（不自造民政部代码）。**key 仅用于采集脚本，绝不写入前端代码或提交仓库。**
3. `scripts/process-geo.mjs`：校验 adcode 格式、MultiPolygon、坐标疆域哨兵（含南海诸岛 `minLat=3`）、对照民政部 34 省（非空按 `mcaCode`、无代码按名称匹配）；按 adcode 排序；保拓扑 Douglas-Peucker 抽稀（最大容差 0.02° ≈ 2km，省级 1000px 视图下约 0.3px；小岛礁自适应更细容差）+ 4 位小数（约 11m），点数 798,246 → 35,826（95.5% 压缩），按 `complete` 标志发布静态资产。

### 2.3 当前状态
**34/34 省完整覆盖，`complete=true`**，来源 `AMap (Gaode)` / `GCJ-02`；台湾省 `mcaCode=''` 按名称对齐，港澳台边界齐全。中间采集产物 `public/data/geo/.capture*.json` 已加入 `.gitignore`。

### 2.4 疆域合规
- 南海诸岛以插图框（标注「南海诸岛」）表示；海南（460000）真实多边形（含南海诸岛）按统一比例尺拟合绘入插图。
- 边界数据源自合规服务商，国界 / 岛屿表达以其为准；本图为数据可视化，正式出版用途须另取自然资源部标准地图（审图号）。

## 3. 空间聚合纯函数

`src/utils/diff-spatial.ts` + `src/types/region-spatial.ts`：

```
buildSpatialDiff({ report, oldRecords, newRecords }) → SpatialDiffReport
```

- 归属规则：每条变更归属其「代表记录」所在省份——新版本记录优先（created/renamed/code_changed/level_changed/parent_changed 取新侧），撤销取旧侧，合并/拆分取首个记录；沿 `parentId/parentCode` 上溯到 level=1 祖先取 code/name（`buildProvinceRefLookup`，带环保护 + 记忆化）。
- 同 id 新旧记录共存时以最后出现者（新版）为准：省/市更名时清单归属、排名与地图一致，不显示旧名。
- 守恒：单归属不重复计数，`Σ provinces.total == totalChanges`；解析不到省份的变更计入 `unmappedChanges` 并归入「（未知）」桶，不臆造归属。
- 口径分离：`pendingReview` / `uncertain` 单独计数，不混入已确认。
- 确定性：省份按 code 升序（未知排最后），`byType`/`byLevel` 含 0 项，输出不含时间戳，同输入必同输出（可 deepEqual）。
- `maxProvinceTotal`（≥1）供色阶上限；`affectedProvinces` 供统计。

## 4. SVG choropleth 组件

`src/components/region/DiffSpatialMap.vue`（零新依赖，轻量 SVG）：
- 投影：GCJ-02 → viewBox（1000×736），等距圆柱 + 中纬 cos 修正（中心 104.5°E/36°N），保持形状比例。
- 填色：顺序蓝色色阶（数据编码）——0 条中性浅灰 `#f1f3f7`；>0 条按 `(n/max)^0.7` 在浅蓝 `[220,232,252]`→深蓝 `[30,64,175]` 插值，与品牌蓝 `#2563eb` 同族。
- 统计匹配：`mcaCode` 非空时按民政部代码查 `provinceCode`；`mcaCode` 为空（台湾省）按省名匹配，不臆造代码；服务商 `adcode` 不参与统计匹配。
- 交互：hover 浮层显示省全称 + 变更数 + 非零类型明细 + 待核验数；点击省份 `emit('select', fullname)` 联动比较页省份筛选；`activeProvinceName` / `activeProvinceCode` 高亮当前筛选省。
- 图例：0→max 五档色标；图脚标注边界来源 / 坐标系 / 完整度 / 有变更但暂无边界的省份数。
- 南海诸岛插图框；边界资产加载失败 / 加载中各有状态态。

## 5. 比较页集成

`src/views/VersionCompare.vue`：
- 结果区新增视图切换「变更清单 / 空间分布」（`viewMode`）。
- 空间分布视图 = `DiffSpatialMap` + 省份变更排名卡（按变更数降序、代码 tie-break，条形 + 待核验标注）。
- `spatial` 由 `buildSpatialDiff(result.report, old.records, new.records)` 计算；点击地图省份或排名行 → 设 `provinceFilter` 并切回清单视图；`provinceFilter` 与 `provinceFilterCode` 双向传给地图高亮（名称优先，兼容无代码省份）。
- 单版本（无差异）时诚实空态；空间分布无变更时排名卡显示「两版本数据完全一致，无空间差异」。
- 响应式：≤860px 地图与排名上下堆叠。

## 6. 测试与回归

- `tests/diff/diff-spatial.test.ts`（31 项）：多省合成夹具（明确标注非真实数据）归属/计数/守恒/确定性/排序/未知桶；单省夹具与差异引擎联动；真实 2025 自比对空分布。
- `scripts/screenshot.mjs` 新增 5 项：边界资产可访问、来源合规标注、GCJ-02、MultiPolygon、34 省完整覆盖（`complete=true`）。
- 地图报告视图用临时沙箱双版本夹具（明确标注非真实数据、用后即焚，不写 public/data）做端到端视觉验证：34 省全图 + 南海诸岛插图、4 省按变更数填色（含无代码台湾省按名称命中）、悬浮明细与点击台湾→清单精确筛出 1 条、零控制台错误。截图 `version-compare-map-full34.png`。

## 7. 后续

- 市县级空间钻取、变更类型分层填色、底图浏览（如需 live 底图须合规服务商 key）。
