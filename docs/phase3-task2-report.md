# 第三阶段任务 2 开发报告：版本加载与切换

> 日期：2026-12-29 · 状态：已完成，全部验收通过
> 设计文档：[version-loading-design.md](./version-loading-design.md)

## 一、已完成内容

### 1. 页面数据源切换到快照链路（任务 1 预留接口落地）

- 新增 `src/services/version-loader.ts`：注册表 → manifest（SHA-256 由注册表钉住）→
  投影树（SHA-256 + 字节数由 manifest 钉住）→ `validateTreeAgainstManifest` 结构/统计校验；
  任一环节失败抛带错误码的 `VersionLoadError`，**未通过校验的数据绝不交付页面**。
- 新增 `src/stores/version.ts`：init（URL ?version= 偏好 → 默认 published）、switchVersion、
  retry；availableVersions 仅 published/archived（draft 拒绝）；切换失败保留旧数据。
- `src/stores/region.ts` 去掉 axios 直连：改为 `applyDataset` 唯一注入入口 +
  `datasetRevision`；注入时重建节点/路径/搜索索引、恢复默认展开、清空定位/高亮/详情。
- `useRegionSearch` watch revision 清空关键词/结果；列数设置等布局偏好不受切换影响。
- 新增 `src/utils/region-meta.ts`：版本不变约定常量（与官方 meta 同文案），快照 meta 投影补齐；
  三个时间语义保持区分（fetchedAt 在快照下映射 importedAt 并在 notes 说明）。
- `snapshot-validation.ts` 新增纯函数 `validateTreeAgainstManifest`（运行时不下载 21.6MB records）。

### 2. 最小版本切换入口（完整管理 UI 留待下一步）

- 新增 `src/components/layout/VersionSwitcher.vue`：头部年度 chip（绿点=快照已校验 /
  琥珀=legacy 兜底）+ popover 列表（年度/已发布/已归档/数据截至/当前勾选）+
  "快照 SHA-256 校验通过 · 时间"标识 + 兜底说明与重试按钮。
- `AppHeader` 接入切换器（原静态 version-chip 移除）；`RegionOverview` 改由版本 store
  初始化，新增兜底警告条（warning）与切换失败提示条（error，可关闭），失败重试按钮。
- URL `?version=` 同步：初始化读取偏好、完成后规范化，刷新/分享可复现版本选择。

### 3. 安全语义

- 三级校验和链 + 字节数 + 结构/统计校验；失败不缓存、不交付、不静默兜底（切换失败保留旧版）。
- 初始化快照链路整体不可用 → legacy `region-data.json` 兜底并**显式标注**
  （同源官方数据、无版本清单、未经运行时校验），琥珀 chip + 警告条 + 重试入口。
- `crypto.subtle` 缺失（非安全上下文）明确拒绝加载，不做跳过校验降级。
- 内存缓存键含 manifestChecksum；切回已加载版本零网络请求。

## 二、测试结果（全部通过）

| 命令 | 结果 |
|---|---|
| `npm run test-versions`（新增） | ✅ **99 / 0**（loader 47 + store 52） |
| `npm run test-snapshots` | ✅ 107 / 0 |
| `npm run test-adapters` | ✅ 275 / 0 |
| `npm run test-models` | ✅ 79 / 0 |
| `npm run test-search` | ✅ 45 / 0 |
| `npm run verify-snapshot` | ✅ 2025 版本 17/17 |
| `npm run typecheck` | ✅ 通过 |
| `npm run build` | ✅ 通过（14.6s） |
| `npm run screenshot`（UI 回归） | ✅ **17/17**（新增 4 项版本切换检查），零控制台错误 |

版本测试要点（沙箱内复制真实官方文件；2024/2023/2022 为**明确标注非真实年度数据**的夹具）：

1. 真实 2025 全链路加载 ✔（34 省 / 41911 节点 / tree SHA-256 与 manifest 一致）
2. 快照投影与 legacy provinces 逐节点同构 ✔（41911 节点签名 deepEqual）
3. 缓存命中零请求 / 清缓存重走网络 ✔
4. tree 同长度篡改 / 追加字节 / manifest 篡改 / 文件缺失 / 注册表缺失或非法 / 默认指向非法 ✔ 全部拒绝且错误码正确
5. draft 拒绝、validationStatus=failed 拒绝、levelStats 不符拒绝 ✔
6. 切换：revision 递增、索引重建、搜索清空、详情关闭、展开恢复默认 ✔
7. 切换失败：旧数据集引用与 revision 不变、错误码与"保留当前版本"提示 ✔；恢复文件后可切换 ✔
8. 切回缓存命中、同版本无操作、未知版本拒绝 ✔
9. legacy 兜底显式标注 / 双失败 initError / 重试恢复快照 ✔
10. URL 偏好生效 / 不存在版本回退默认并标注 ✔

UI 回归新增：版本切换器列出已发布版本、当前版本勾选、SHA-256 校验标识、?version=2025 同步。

## 三、数据安全措施（逐条落实）

1. `public/data/region-data.json` 零改动（git diff 为空），仅作显式标注兜底保留。
2. `scripts/fetch-regions.mjs` 零改动；2025 快照/注册表/归档零改动（verify 17/17 复证）。
3. 未虚构任何官方数据：夹具仅存于系统临时目录沙箱且 description 明确标注非真实年度数据。
4. 校验失败不缓存、不交付；切换失败保留旧视图；兜底必标注。
5. 年度更新零前端改动：注册表驱动，新年发布后自动进入可切换列表与默认版本。

## 四、文件清单

**新增源码（4）**
- `src/services/version-loader.ts`（约 330 行）
- `src/stores/version.ts`（约 180 行）
- `src/components/layout/VersionSwitcher.vue`
- `src/utils/region-meta.ts`

**修改源码（6）**
- `src/stores/region.ts`（去网络请求，applyDataset/resetDataset/datasetRevision）
- `src/composables/useRegionSearch.ts`（revision 清空 + 相对导入）
- `src/composables/useRegionTree.ts`（相对导入）
- `src/components/layout/AppHeader.vue`（接入切换器）
- `src/views/RegionOverview.vue`（版本 store 初始化/警告条/重试/URL 规范化）
- `src/utils/snapshot-validation.ts`（新增 validateTreeAgainstManifest）

**新增测试（3）**：`tests/versions/_helpers.ts`、`version-loader.test.ts`（47）、`version-store.test.ts`（52）

**修改配置/脚本（2）**：`package.json`（test-versions）、`scripts/screenshot.mjs`（+4 回归项）

**新增文档（2）**：`docs/version-loading-design.md`、`docs/phase3-task2-report.md`；
`docs/snapshot-design.md` §8 标注接口已落地。

**回归自动刷新（非业务改动）**：`reports/ui-regression.json`、截图（含新增 version-switcher.png）

**明确未改动**：`public/data/region-data.json`、`public/data/versions/2025/*`、
`public/data/registry/*`、`data-archive/`、抓取脚本、第二阶段模型与适配器、搜索打分/拼音逻辑。

## 五、未完成（按节奏明确不做）

- 完整版本管理 UI（清单详情/发布与归档操作/差异入口）＝下一步
- 历史差异引擎＝第四阶段；地图可视化＝第五阶段
- CSV/Excel 导入＝后续任务

## 六、结论

版本加载与切换已落地：页面默认经三级校验加载 2025 快照，切换/兜底/失败保留/缓存/URL 同步
全部经 99 项测试与 17 项 UI 回归验证，历史数据与抓取链路零影响。
**具备进入"版本管理 UI"步骤的条件。**