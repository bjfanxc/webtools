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
| `dist/` 体积 | 约 289 MB（含采集原始大文件） | 约 57 MB（其中 `public/data` 约 56 MB） |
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
5. **部署层缓存与压缩**：`deploy/nginx.conf.example` 提供 gzip（含 `application/json`、`application/geo+json` 与可选 brotli）、`/assets/`、`/data/versions/` 长期 `immutable` 缓存、注册表 / 默认数据集 / 精简地图边界 `must-revalidate`、SPA History 回退。

## 二、代码结构与去重

1. **地图渲染栈（现为 ECharts，见第七节）**：当前由 `src/composables/useEChartsMap.ts` + `src/utils/echarts-map-options.ts` 统一构建 option，`src/utils/map-colors.ts` 负责连续色阶与标签对比色；`RegionMap.vue` 与 `DiffSpatialMap.vue` 不再各自实现投影、视口与点击热区。
2. **边界加载 `src/services/geo-map-loader.ts`**：省级 / 地级 / 县级边界与 `meta.json` 统一走该加载器（Promise 缓存、失败不缓存、404 与静态服务器 HTML 回退按不存在处理，返回 `null`），页面不再裸 `fetch`。
3. **地图数据精简 `public/data/maps/`**：由 `scripts/build-map-data.mjs` 从规范化边界源目录离线生成，只保留 `name / regionCode / parentCode / cp` 四个属性，去除服务商冗余字段与自研版本治理层（详见第七节与 `docs/map-design.md`）。
4. **VersionCompare 拆分**（1155 行 → 720 行，样式同步迁移）：
   - `components/compare/CompareStatCards.vue`（变更类型统计卡）
   - `components/compare/CompareFilterBar.vue`（类型/级别/省份/关键词筛选与导出入口）
   - `components/compare/ChangeRow.vue`（变更行与展开明细）
   - `components/compare/ProvinceRankCard.vue`（省份变更排名）
   - `utils/change-view.ts`（共用标签映射、`ChangeView` 视图模型、`refText`）
5. **diff 空间分布地图**：`DiffSpatialMap.vue` 基于同一套 ECharts 工具渲染，口径可在总变更数与各 `ChangeType` 间切换（`metric` 按钮），缩放 / 复位与 `/map` 一致。

## 三、交互与可访问性

1. **搜索快捷键**：`/` 聚焦搜索框（输入态不劫持），`Ctrl/Cmd + K` 聚焦并全选关键词；搜索框内增加 `/` 键提示。
2. **搜索语义与去重**：输入框 `role="combobox"` + `aria-expanded`/`aria-controls`，结果列表 `role="listbox"`、结果项 `role="option"` + `aria-selected`；结果 `:key="r.code || \`${r.name}-${i}\`"` 防止空代码节点 key 碰撞；空代码结果显示「资料暂缺」且不提供复制按钮。
3. **地图可访问性**：地图容器保留 `role="img"` 与中文 `aria-label`，缩放 / 标签按钮均有 `title` 与 `aria-label`；ECharts 地图提供悬停提示与点击选中 / 下钻（自研 SVG 路径的键盘焦点样式随旧渲染栈移除）。
4. **地图交互**：两幅地图均提供 `+ / − / 复位` 按钮、缩放比例提示与滚轮缩放（ECharts `roam` + `georoam` 同步）；差异地图保留变更类型分层口径切换；`/map` 保留省名 / 地名标签开关与面包屑。
5. **回到顶部**：新增全局悬浮组件 `src/components/common/BackToTop.vue`（挂在 `App.vue`），监听主滚动区 `.app-main`，滚动超过 360px 后淡入出现、点击平滑回到顶部并把焦点交还内容区；位置固定于页脚上方（`bottom` 随页脚实际高度动态计算，不遮挡页脚），移动端收敛为 40px 圆形图标按钮，支持 `prefers-reduced-motion` 与键盘焦点样式。与省份快速锚点条形成「快速定位 ↔ 一键回顶」闭环，总览、地图、比较、质量页均可用。回归脚本新增 2 项断言（出现位置与点击回顶隐藏）。

## 四、测试、工程化与版本控制

1. **新增测试**：
   - `tests/utils/export.test.ts`（32 项）：CSV 转义、公式注入防护（`= + - @ \t \r`）、UTF-8 BOM、CRLF、文件名清理、JSON 元数据与 `exportedAt` 保留；为便于测试，`export.ts` 拆出纯函数 `buildJsonPayload` / `stringifyJsonExport`。
   - `tests/maps/geo-map-loader.test.ts`（37 项）：真实静态资产（34 省、地级 / 县级数量、港澳台与直辖市返回 `null`、省直辖县级 `parentCode`）、缓存命中、失败不缓存、非法 JSON / 5xx / HTML 回退处理。
   - `tests/maps/echarts-map-options.test.ts`（45 项）：配色函数与图例档位、tooltip 转义与内容、主系列 / 插图系列 / graphic 标注结构、真实省名顺序与简称。
   - `tests/maps/region-map-stats.test.ts`（27 项）：含地级 / 县级下钻统计与直辖市无地级路径。
2. **`npm test` 聚合入口**：串联 adapters / snapshots / versions / diff / maps / utils 全部测试（Node 22 `--experimental-strip-types`，无需浏览器），并新增 `npm run test-utils`。
3. **CI**：`.github/workflows/ci.yml` 在 push / PR 上执行 `npm ci` → `typecheck` → `npm test` → `verify-snapshot` → `build`。
4. **文档与部署**：新增根 `README.md`（功能、命令、目录、部署、年度更新流程）与本报告；`deploy/nginx.conf.example` 给出缓存与压缩配置。

## 五、验证结果（2026-12-31）

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过（0 错误） |
| `npm test` | 947 项断言全部通过（见下表，地图重构后口径） |
| `npm run verify-snapshot` | 2025 版本 17/17 通过 |
| `npm run build` | 通过（构建时间约 15s） |
| UI 回归 `node scripts/screenshot.mjs` | 62/62 通过（含回到顶部 2 项、ECharts 地图下钻 / 直辖市 / 省直辖县级 / 标签开关 / 缩放复位等），0 控制台/运行时错误 |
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
| region-map-stats | 27 |
| region-map-labels | 85 |
| 地图边界加载（geo-map-loader） | 37 |
| ECharts 地图配置 | 45 |
| 导出工具 | 32 |
| **合计** | **947** |

> 备注：首次在 dev server 上跑回归时，因新增按需组件触发 Vite 依赖预构建刷新，`VersionCompare.vue` 动态导入出现一次 `504 Outdated Optimize Dep`；依赖预构建完成后重跑全部通过，与生产构建无关。地图重构后的 62 项回归在 `npm run build` + `vite preview` 下运行（`BASE_URL` 指向预览地址）；原 58 项中基于旧 SVG 结构 / 地图版本区块的断言已替换为 ECharts 结构与精简边界资产断言。

## 六、未纳入本轮 / 后续事项

1. **差异空间分布地图的市/县级下钻**：当前仅有一个真实年度版本（2025），比较页在真实数据上处于空态，无法用真实差异数据验证市县级聚合与边界联动；按清单批注「等有第二真实年度后更明显」暂缓，待第二个官方年度快照接入后实现。
2. **Element Plus CSS 112 KB**：当前按组件引入样式后仍包含部分基础样式，gzip 后 15.57 KB，已可接受；后续如需可进一步裁剪。
3. **`region-data.json` 与 `region-tree.json` 数据重复**：按清单标注为非本轮必须，后续可迁移为单一来源派生。
4. **地图边界缺失项**：和康县（653228）、和安县（653229）边界服务商暂缺，台湾省无民政部代码且无下级边界；地图按缺失灰展示，不补造，见 `docs/map-design.md`。
5. **增量更新 v2**：仍为后续迭代项。

## 七、地图重构：改用 ECharts 并移除地图版本治理层

背景：地图逐渐偏离「以行政区划数据为主」的产品重心，自研投影 / SVG / 标签避让与独立地图版本治理层维护成本高。调整如下（详见 `docs/map-design.md`）：

1. **渲染栈切换**：接入 ECharts 6（按需引入，`geo-map-loader-*.js` 约 488 KB / gzip 168 KB，仅地图与比较路由加载），`/map` 与 `/compare` 的差异地图共用 `useEChartsMap` + `echarts-map-options`；保留缩放复位、滚轮、提示框、省名 / 地名标签开关、面包屑、图例与南海诸岛插图。
2. **静态边界精简**：新增 `public/data/maps/`（34 省 + 地级 333 + 县级 2843，约 15 MB），属性仅 `name / regionCode / parentCode / cp`；`meta.json` 记录来源（高德 Web 服务 district）、坐标系（GCJ-02）、年份与合规提示。`scripts/build-map-data.mjs` 负责离线重导。
3. **删除自研栈与治理层**：移除 `map-projection.ts`、`useMapViewport.ts`、`map-boundary-loader.ts`、`map-version.ts`、`map-boundary-relation.ts`、`geojson-validation.ts`、`boundary.adapter.ts`、`map-boundary.ts`、旧 `public/data/geo/**`、对应 5 个测试与 5 份旧地图文档、`/quality` 的「地图边界版本与问题清单」区块及所有旧采集脚本。
4. **回归**：`/quality` 仍保留行政区划口径与缺失项展示；`scripts/screenshot.mjs` 重写地图部分断言（省 35 图形含插图、广东 21 → 广州 11、江苏 13、北京 16 区县直达、湖北 17 含省直辖县级、香港仅选中不报错、标签开关、缩放复位、来源与合规标识）。
