# 第五阶段 · 任务 1 开发报告：差异报告空间分布 + 当前版本行政区划地图

日期：2026-12-30 ｜ 状态：功能完成并验收通过；合规边界 **34/34 省完整覆盖**

> 补充说明（12:40）：用户明确表示要看的是**当前版本的行政区划地图本身**，而非仅差异分布图。已额外交付独立视图 `/map`（当前版本真实数据 + 34 省合规边界 + 点击下钻），详见 `docs/region-map-design.md`；本报告第 1–3 节仍描述差异空间分布部分，两者并存互不干扰。

## 1. 交付内容

| 模块 | 文件 | 说明 |
| --- | --- | --- |
| 空间聚合纯函数 | `src/utils/diff-spatial.ts`、`src/types/region-spatial.ts` | 差异报告→省级确定性聚合，守恒/口径分离/可 deepEqual |
| choropleth 组件 | `src/components/region/DiffSpatialMap.vue` | 零依赖 SVG，顺序蓝色阶，hover/点击联动，南海诸岛插图，民政部代码与服务商 adcode 严格分离 |
| 比较页集成 | `src/views/VersionCompare.vue` | 清单/空间分布切换 + 省份排名 + 点击筛选联动 |
| 边界采集 | `scripts/fetch-boundaries.html`、`geo-capture-server.mjs`、`fetch-boundaries-key.mjs`、`process-geo.mjs` | 腾讯代理 / 个人 key 两路采集 + 保拓扑抽稀规范化 |
| 静态边界资产 | `public/data/geo/provinces.json` | **34 省** MultiPolygon（GCJ-02，670 KB / 35,826 点）+ provenance 溯源，`complete=true` |
| 测试 | `tests/diff/diff-spatial.test.ts` | 31 项 |
| 文档 | `docs/map-visualization-design.md`、本报告 | 设计与合规说明 |

## 2. 验证结果（全绿）

- 新增 `test-diff` 空间聚合 **31/31**（多省夹具归属/守恒/确定性、单省联动、真实 2025 自比对空分布）。
- 全量回归：search 45 / models 79 / adapters 275 / snapshots 107 / versions 135 / diff 170（96+43+31）/ verify-snapshot 17/17。
- UI 回归 **31/31**（新增 34 省完整覆盖检查项），零控制台错误；typecheck / build 通过。
- 浏览器端到端视觉验证（临时沙箱双版本夹具，明确标注非真实数据，用后即焚）：34 省全图 + 南海诸岛插图渲染、4 省按变更数填色（含无代码台湾省按名称对齐，hover 显示「台湾省 变更 1 条 待核验 1 名称变更 1」）、点击台湾→清单精确筛出 1 条、零控制台错误。截图 `version-compare-map-full34.png`。

## 3. 合规说明

- 最终边界来自合规白名单服务商**高德开放平台 Web服务 行政区域查询**（`extensions=all`），坐标系 **GCJ-02**，含海南省管辖南海诸岛（最南 3.84°N）；资产含 provenance 溯源与抽稀参数。
- 运行时**零 key**：边界为静态资产，任意浏览器/回归可渲染；用户个人 key 仅用于一次性采集脚本（环境变量传入），不写入前端、不提交仓库、不落日志。
- 代码红线：`properties.adcode` 为服务商边界标识，`properties.mcaCode` 为民政部省级代码；台湾省民政部代码为空，按名称对齐统计，绝不自造或混用代码。
- 南海诸岛以插图框表示；正式出版用途须另取自然资源部标准地图（审图号）。
- 只读红线：不写注册表/数据文件，不触碰页面当前数据源。

## 4. 顺带修复的真实缺陷

沙箱视觉验证暴露：省级更名时 `buildProvinceLookup` / `buildProvinceRefLookup` 在同一 id 新旧记录共存下先缓存旧名，导致清单「所属省份」显示旧名、地图排名显示新名，点击地图筛出 0 条。已改为「同 id 以最后出现者（新版）为准」（`src/utils/region-diff.ts`、`src/utils/diff-spatial.ts`），复验点击台湾→筛出 1 条，差异 170 项测试全绿。

## 5. 数据安全

`public/data/region-data.json`、2025 快照、注册表、归档、抓取脚本 `git diff` 全为空。中间采集产物 `.capture*.json` 已加入 `.gitignore`，沙箱夹具仅存于临时目录与 tests，用后即焚。

## 6. 下一步

市县级空间钻取、变更类型分层填色；其后按节奏推进地图底图浏览等第五阶段后续能力。
