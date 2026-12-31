# 版本加载与切换设计（第三阶段 · 任务 2）

> 版本：2026-12-29 · 状态：已实现并通过 99 项版本测试 + 17 项 UI 回归
> 配套：[开发报告](./phase3-task2-report.md) · [快照机制设计](./snapshot-design.md) · [适配器设计](./region-adapter-design.md)

## 1. 目标

把页面数据源从"单一 legacy JSON"升级为"注册表驱动的年度快照链路"，并支持版本切换：

- 年度更新**零前端改动**：新年快照 + 注册表条目发布后，自动出现在可切换列表；
- 加载即校验：注册表 → manifest → 投影树三级 SHA-256/结构校验，任一失败拒绝交付页面；
- 切换失败不污染现视图：保留旧版本数据与全部交互状态；
- 复用第二阶段模型/适配器产物与第三阶段任务 1 快照基础设施，不重复造结构。

## 2. 运行时数据流

```
fetch /data/registry/versions.json
  → validateVersionRegistry（结构 + 默认版本必须 published）
  → 选版本：URL ?version= 优先（须在可加载列表），否则 defaultVersionId
  → fetch <entry.manifestPath>
      SHA-256(bytes) === entry.manifestChecksum      否则 MANIFEST_CHECKSUM_MISMATCH
      validateSnapshotManifest + versionId/id/checksum 与注册表一致
      validationStatus === 'passed'                  否则 SNAPSHOT_VALIDATION_FAILED
      entry.status ∈ {published, archived}           否则 VERSION_NOT_LOADABLE（draft 拒绝）
  → fetch versions/<id>/region-tree.json（路径取自 manifestPath 目录 + files[role=tree].file）
      byteLength === files[tree].bytes               否则 FILE_SIZE_MISMATCH
      SHA-256(bytes) === files[tree].sha256           否则 FILE_CHECKSUM_MISMATCH
      validateTreeAgainstManifest（根/防重防环/父子/总数/levelStats） 否则 TREE_INVALID
  → buildDatasetFromSnapshot → RegionDataset（provinces 与 legacy 完全同构）
  → regionStore.applyDataset（重建索引 + 默认展开 + 清定位/详情 + revision++）
```

**records 文件（21.6MB）运行时不下载**：其 SHA-256 由 manifest 钉住、逐条模型校验由构建期与
`npm run verify-snapshot` 独立复现；第四阶段差异引擎再按需加载 records。
运行时校验覆盖"清单防篡改 + 投影防篡改 + 投影与清单统计一致"，足以保证展示数据可信。

**SHA-256 实现**：Web Crypto `crypto.subtle`（浏览器与 Node 22 通用）。非安全上下文
（无 crypto.subtle）明确抛 `CRYPTO_UNAVAILABLE` 拒绝加载，**不做"跳过校验"降级**。

## 3. 模块与职责

| 层 | 文件 | 职责 |
|---|---|---|
| 加载服务 | `src/services/version-loader.ts` | 注册表/manifest/tree 读取与三级校验、错误码、内存缓存、legacy 读取、快照→RegionDataset 投影；http 客户端可注入 |
| 纯校验 | `src/utils/snapshot-validation.ts` | 新增 `validateTreeAgainstManifest`（投影树 vs manifest 数量/统计/结构，无 records 依赖） |
| 元信息常量 | `src/utils/region-meta.ts` | standard/codeRule/结构性 notes 等**版本不变约定**（与官方 meta 同文案），快照 meta 投影时补齐 |
| 版本 store | `src/stores/version.ts` | registry/availableVersions/currentVersionId/dataSource/initializing/switching/initError/switchError/fallbackWarning/verifiedAt；init/switchVersion/retry |
| 数据 store | `src/stores/region.ts` | 去掉网络请求；`applyDataset` 唯一注入入口 + `datasetRevision`；索引/展开/定位/详情重置 |
| 搜索 | `src/composables/useRegionSearch.ts` | watch `datasetRevision` → 清空关键词/结果/activeIndex |
| 切换入口 | `src/components/layout/VersionSwitcher.vue` | 头部年度选择 popover：可加载列表（年度/状态/截止日期/当前勾选）、校验标识、legacy 兜底说明与重试 |
| 视图 | `src/views/RegionOverview.vue` | 初始化（读 ?version=）、兜底/切换失败警告条、失败重试、URL 规范化 |

store 与 composables 改用相对 `.ts` 导入（tsconfig 已开 `allowImportingTsExtensions`），
使 Node `--experimental-strip-types` 可直接对 store 做单元测试；组件仍用 `@/` 别名。

## 4. 状态语义矩阵

| 场景 | 数据 | 索引/展开 | 搜索关键词 | 定位/详情 | 列数设置 | 提示 |
|---|---|---|---|---|---|---|
| 初始化成功 | 快照注入 | 重建+默认展开 | 空 | 清空 | 保留 | 无 |
| URL 版本不存在 | 默认版本 | 重建 | 空 | 清空 | 保留 | fallbackWarning 标注改用默认 |
| 切换成功 | 新版本注入 | 重建+默认展开 | **清空** | 关闭/清空 | 保留 | 无 |
| 切换失败（篡改/缺失/draft…） | **保留旧数据** | 不动 | 不动 | 不动 | 保留 | switchError（含错误码+保留说明） |
| 同版本切换 | 无操作 | 不动 | 不动 | 不动 | 保留 | 无 |
| 快照链路整体不可用 | legacy 兜底 | 重建 | 空 | 清空 | 保留 | fallbackWarning 显式标注"无版本清单/未经运行时校验" |
| 快照+legacy 双失败 | 无 | 空 | 空 | 清空 | 保留 | initError + 重试按钮 |
| 切回已加载版本 | 内存缓存命中 | 重建 | 清空 | 清空 | 保留 | 零网络请求 |

缓存键 = `versionId@manifestChecksum`：注册表更新后不会误用旧校验结果；
**校验失败的结果绝不进缓存**。

## 5. 兜底与错误码

- 兜底仅发生在**初始化**阶段快照链路整体不可用时；legacy `region-data.json` 与快照同源
  （民政部官方），但无版本清单、未经运行时 SHA-256 校验，因此 UI 以琥珀色 chip +
  警告条**显式标注**，并提供"重试快照加载"。切换阶段失败绝不静默兜底。
- 错误码（`VersionLoadError.code`）：REGISTRY_FETCH_FAILED / REGISTRY_INVALID /
  NO_PUBLISHED_VERSION / VERSION_NOT_LOADABLE / MANIFEST_FETCH_FAILED /
  MANIFEST_CHECKSUM_MISMATCH / MANIFEST_INVALID / SNAPSHOT_VALIDATION_FAILED /
  FILE_FETCH_FAILED / FILE_SIZE_MISMATCH / FILE_CHECKSUM_MISMATCH / TREE_INVALID /
  LEGACY_FETCH_FAILED / CRYPTO_UNAVAILABLE。

## 6. URL 同步

`?version=<versionId>`：初始化读取作为偏好；初始化完成与切换成功后由视图/切换器
`router.replace` 规范化（store 不 import router，保持可测试）。刷新/分享链接可复现版本选择。

## 7. 年度更新流程（零前端改动）

`npm run fetch-data`（改 TABLE 重抓）→ `npm run build-snapshot`（新建新年目录，历史不动）
→ `npm run verify-snapshot` → 注册表 defaultVersionId 指向新年（构建器自动取 published 中
dataAsOf 最新者）。前端下次加载自动使用新默认版本，切换器自动列出新旧年度。

## 8. 测试与回归

- `npm run test-versions`：loader 47 项 + store 52 项 = **99 项**。
  沙箱（系统临时目录）复制真实 2025 快照/注册表/legacy；另建 2024/2023/2022 三个
  **明确标注"非真实年度数据"的测试夹具**（真实 2025 投影树复制改标 + manifest 受控变异 +
  校验和重算），仅用于切换/拒绝路径 mechanics；绝不触碰真实 public/data。
- 覆盖：三级校验和正例与篡改负例、字节数负例、缺失负例、注册表非法/默认指向非法、
  draft 拒绝、validationStatus=failed 拒绝、levelStats 不符拒绝、缓存命中零请求、
  切换重建索引/清搜索/关详情、失败保留旧引用与 revision、legacy 兜底标注、双失败、重试恢复、
  快照投影与 legacy 逐节点同构（41911 节点签名比对）。
- UI 回归 `npm run screenshot`：**17/17**（新增 4 项版本切换检查），零控制台错误。

## 9. 已知边界（后续任务）

- 完整版本管理 UI（清单详情/发布与归档操作/差异入口）＝下一步；
- 历史差异引擎＝第四阶段（按需加载两版本 records + identity-map）；
- 地图可视化＝第五阶段；
- identity-map.json（11MB）运行时不加载，仅构建/校验/差异使用。