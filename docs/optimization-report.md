# 全面优化报告（上线前收口）

> 范围：打包体积与首屏性能、代码结构与去重、交互与可访问性、测试与工程化、部署配置。
> 原则：不改动官方数据，不改变既有业务口径（官方统计 vs 展示树统计不混用），所有优化均以回归验证为准。

## 一、打包体积与首屏性能

| 指标 | 优化前 | 优化后 |
| --- | --- | --- |
| 首屏入口 JS | 单包约 1527 KB（整站主 chunk） | `index` 50.00 KB（gzip 18.99 KB） |
| Vue 运行时 / 路由 / 状态 | 混在主包 | `vue-vendor` 113.13 KB（gzip 44.01 KB） |
| Element Plus JS | 整库约 931 KB | `element-plus` 259.06 KB（gzip 89.40 KB） |
| 拼音库 | 混在主包 | `pinyin` 303.47 KB（gzip 139.51 KB），仅搜索页按需加载 |
| Element Plus CSS | 随全量引入 | 112.10 KB（gzip 15.57 KB） |
| 路由视图 | 全部同步打进入口 | 5 个视图全部懒加载（VersionCompare 49.02 KB / RegionMapView 20.54 KB / VersionAdmin 14.36 KB / DataQuality 12.18 KB / RegionOverview 6.11 KB） |
| 移动端总览页高度（390×844） | 82,274 px | 15,169 px |
| `dist/` 体积 | 约 289 MB（含采集原始大文件） | 约 60 MB（其中 `public/data` 58 MB） |
| 第三方依赖 | 含未使用的 `axios` | 已卸载，统一使用内置 `fetch` |

主要做法：

1. **路由懒加载**：`src/router/index.ts` 全部改为 `() => import('@/views/...')`，并补充 `afterEach` 标题与兜底重定向。
2. **Element Plus 按需引入**：移除 `app.use(ElementPlus)` 全量注册，在 `vite.config.ts` 中自定义 `unplugin-vue-components` resolver：
   - 将 `El*` 组件改写为 `element-plus/es/components/<name>/index` 并自动注入对应 `style/css`；
   - 子组件无独立 `index` 时映射到父目录（`descriptions-item`→`descriptions`、`option`/`option-group`→`select`、`tab-pane`→`tabs`、`radio-button`/`radio-group`→`radio`）；
   - `ElMessage` 统一从 `element-plus/es/components/message/index` 子路径导入；
   - `App.vue` 改用 `<el-config-provider :locale="zhCn">` 提供中文语言包，`main.ts` 仅引入 `base.css` 与 `el-message.css`。
   说明：`ElementPlusResolver` 与 `unplugin-element-plus` 都会在 `element-plus/es` 产生具名导入，导致整库打进 chunk（931 KB），故采用自定义 resolver 后才降到 259 KB。`src/components.d.ts` 由插件生成并保留。
3. **manualChunks 拆分**：`element-plus` / `@element-plus` → `element-plus`；`pinyin-pro` → `pinyin`；`vue`/`@vue`/`vue-router`/`pinia` → `vue-vendor`，长期缓存更稳定。
4. **移动端默认展开收敛**：`stores/region.ts` 在 `max-width: 768px` 下默认只展开省级（桌面仍展开到地级），避免 3.9 万乡级节点一次性撑爆页面；并新增总览页顶部 `ProvinceAnchorBar` 省份快速锚点条（点击即滚动定位并高亮）。
5. **部署层缓存与压缩**：`deploy/nginx.conf.example` 提供 gzip（含 `application/json`、`application/geo+json` 与可选 brotli）、`/assets/`、`/data/versions/`、`/data/geo/versions/` 长期 `immutable` 缓存、注册表与默认数据集短期 `must-revalidate`、SPA History 回退。

## 二、代码结构与去重

1. **地图公共工具 `src/utils/map-projection.ts`**：统一投影常量（`VB_W/VB_H/CENTER_LNG/CENTER_LAT/LAT_SPAN/KX/SCALE`）、全国投影、包围盒收集、下钻自适应投影、要素/南海插图 SVG path 生成、顺序色阶 `lerpColor`。`RegionMap.vue` 与 `DiffSpatialMap.vue` 移除各自重复实现。
2. **地图视口 composable `src/composables/useMapViewport.ts`**：滚轮锚点缩放、指针拖拽平移、拖拽后点击抑制、平移边界钳制、复位；两幅地图共用。
3. **边界加载服务补齐 `src/services/map-boundary-loader.ts`**：
   - 新增 `loadDefaultMapManifest()`（注册表默认版本优先，否则首个 `published`）；
   - 新增 `loadMapProblemList()`、`loadMapValidationReport()`（均带缓存、失败不缓存）；
   - 新增 `loadLegacyProvinceAsset()`（旧 `data/geo/provinces.json` 兜底并规范化为 `BoundaryFeature`，显式标注 `amap_adcode` / `GCJ-02`，不伪造字段）；
   - `RegionMap.vue`、`DataQuality.vue`、`DiffSpatialMap.vue` 中的裸 `fetch` 全部消除，统一走校验加载服务。
4. **VersionCompare 拆分**（1155 行 → 720 行，样式同步迁移）：
   - `components/compare/CompareStatCards.vue`（变更类型统计卡）
   - `components/compare/CompareFilterBar.vue`（类型/级别/省份/关键词筛选与导出入口）
   - `components/compare/ChangeRow.vue`（变更行与展开明细）
   - `components/compare/ProvinceRankCard.vue`（省份变更排名）
   - `utils/change-view.ts`（共用标签映射、`ChangeView` 视图模型、`refText`）
5. **diff 空间分布地图重写**：`DiffSpatialMap.vue` 改用 `BoundaryFeature` 版本化属性与公共投影/视口工具，支持滚轮与按钮缩放、拖拽、按变更类型分层填色（`metric` 可在总变更数与各 `ChangeType` 间切换）、键盘可达与加载失败兜底旧静态资产。

## 三、交互与可访问性

1. **搜索快捷键**：`/` 聚焦搜索框（输入态不劫持），`Ctrl/Cmd + K` 聚焦并全选关键词；搜索框内增加 `/` 键提示。
2. **搜索语义与去重**：输入框 `role="combobox"` + `aria-expanded`/`aria-controls`，结果列表 `role="listbox"`、结果项 `role="option"` + `aria-selected`；结果 `:key="r.code || \`${r.name}-${i}\`"` 防止空代码节点 key 碰撞；空代码结果显示「资料暂缺」且不提供复制按钮。
3. **地图可访问性**：`RegionMap` 与 `DiffSpatialMap` 的要素路径增加 `tabindex="0"`、`role="button"`、中文 `aria-label`（名称+级别+统计/变更数），支持 Enter / Space 触发选中或下钻，并补充 `:focus-visible` 焦点样式。
4. **地图交互**：两幅地图均提供 `+ / − / 复位` 按钮、缩放比例提示与滚轮缩放；差异地图新增变更类型分层口径切换。
5. **回到顶部**：新增全局悬浮组件 `src/components/common/BackToTop.vue`（挂在 `App.vue`），监听主滚动区 `.app-main`，滚动超过 360px 后淡入出现、点击平滑回到顶部并把焦点交还内容区；位置固定于页脚上方（`bottom` 随页脚实际高度动态计算，不遮挡页脚），移动端收敛为 40px 圆形图标按钮，支持 `prefers-reduced-motion` 与键盘焦点样式。与省份快速锚点条形成「快速定位 ↔ 一键回顶」闭环，总览、地图、比较、质量页均可用。回归脚本新增 2 项断言（出现位置与点击回顶隐藏）。

## 四、测试、工程化与版本控制

1. **新增测试**：
   - `tests/utils/export.test.ts`（32 项）：CSV 转义、公式注入防护（`= + - @ \t \r`）、UTF-8 BOM、CRLF、文件名清理、JSON 元数据与 `exportedAt` 保留；为便于测试，`export.ts` 拆出纯函数 `buildJsonPayload` / `stringifyJsonExport`。
   - `tests/maps/map-projection.test.ts`（26 项）：全国投影中心与步长、Polygon/MultiPolygon 规整、包围盒、自适应投影留白与居中、零跨度不产生 NaN、SVG path 闭合与退化环过滤、插图框范围、色阶端点与中点。
   - `tests/maps/map-boundary-loader.test.ts` 增补 14 项：默认 manifest、问题清单、校验报告、二次读取缓存命中、失败不缓存、旧静态资产兜底规范化。
2. **`npm test` 聚合入口**：串联 adapters / snapshots / versions / diff / maps / utils 全部测试（Node 22 `--experimental-strip-types`，无需浏览器），并新增 `npm run test-utils`。
3. **CI**：`.github/workflows/ci.yml` 在 push / PR 上执行 `npm ci` → `typecheck` → `npm test` → `verify-snapshot` → `build`。
4. **文档与部署**：新增根 `README.md`（功能、命令、目录、部署、年度更新流程）与本报告；`deploy/nginx.conf.example` 给出缓存与压缩配置。

## 五、验证结果（2026-12-31）

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过（0 错误） |
| `npm test` | 1127 项断言全部通过（见下表） |
| `npm run verify-snapshot` | 2025 版本 17/17 通过 |
| `npm run build` | 通过（构建时间约 18s） |
| UI 回归 `node scripts/screenshot.mjs` | 58/58 通过（含回到顶部 2 项、地图口径按钮移除校验），0 控制台/运行时错误 |
| 搜索快捷键实测 | `/` 聚焦 `.search-input`；`Ctrl+K` 聚焦并全选，输入正常出结果 |
| 官方数据核对 | `public/data/region-data.json`、既有快照/注册表/抓取脚本 `git diff` 为空；高德 key 未落盘 |

单元测试明细（断言数，均 0 失败）：

| 套件 | 通过 |
| --- | ---: |
| RawDataAdapter | 92 |
| 稳定身份机制 | 77 |
| RegionTreeAdapter | 48 |
| 适配器往返一致性 | 58 |
| 快照纯校验 | 29 |
| SnapshotBuilder 集成 | 78 |
| 版本加载服务 | 47 |
| 版本 store | 52 |
| 版本管理自检服务 | 36 |
| region-diff | 96 |
| version-diff | 43 |
| diff-spatial | 31 |
| governance | 34 |
| region-map-stats | 19 |
| region-map-labels | 218 |
| GeoJSON 校验与适配器 | 33 |
| 地图代码关联器 | 24 |
| 地图版本管理 | 27 |
| 地图边界版本加载 | 27 |
| 地图投影公共工具 | 26 |
| 导出工具 | 32 |
| **合计** | **1127** |

> 备注：首次在 dev server 上跑回归时，因新增按需组件触发 Vite 依赖预构建刷新，`VersionCompare.vue` 动态导入出现一次 `504 Outdated Optimize Dep`；依赖预构建完成后重跑 55/55 全部通过，与生产构建无关；后续补充回到顶部与地图口径按钮移除断言后复跑为 58/58。

## 六、未纳入本轮 / 后续事项

1. **差异空间分布地图的市/县级下钻**：当前仅有一个真实年度版本（2025），比较页在真实数据上处于空态，无法用真实差异数据验证市县级聚合与边界联动；按清单批注「等有第二真实年度后更明显」暂缓，待第二个官方年度快照接入后实现。
2. **Element Plus CSS 112 KB**：当前按组件引入样式后仍包含部分基础样式，gzip 后 15.57 KB，已可接受；后续如需可进一步裁剪。
3. **`region-data.json` 与 `region-tree.json` 数据重复**：按清单标注为非本轮必须，后续可迁移为单一来源派生。
4. **地图版本核验**：和康县（653228）、和安县（653229）边界服务商暂缺，台湾省边界 pending 待人工核验，见 `docs/map-data-import-report.md`。
5. **增量更新 v2**：仍为后续迭代项。
