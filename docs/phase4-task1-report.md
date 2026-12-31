# 第四阶段 · 任务 1 交付报告：历史差异引擎

日期：2026-12-30 ｜ 状态：完成并验收 ｜ 未自动 git 提交（按约定）

## 1. 交付内容

### 引擎与类型
- `src/types/region-diff.ts`：`DeclaredChange`（官方声明输入，附依据/基数约束）、
  `DiffStats`、`RegionDiffReport`、`DiffInput`；变更结构复用第二阶段 `RegionChange`，不另造模型。
- `src/utils/region-diff.ts`：纯函数 `diffRegionVersions()`——
  官方声明优先认领 → 同稳定 id 逐维度（代码/名称/级别/隶属）→ 同名候选 uncertain →
  集合差异 created/revoked；父级身份不变的 parentCode 变化计为级联（不算隶属调整）；
  代码变更继承显式映射的置信度/审核状态，缺映射降 uncertain+pending 并警告；
  合并/拆分仅声明通道；确定性排序与 id（FNV-1a64），报告不含时间戳。
  附 `buildProvinceLookup()`（省份归属上溯，防环、父缺显式标注）。

### 加载与编排
- `src/services/version-diff.ts`：`loadVersionRecords()`（manifest SHA → records 字节+SHA
  双钉住 → 逐条模型/数量/统计校验）、`loadIdentitySnapshot()`（fromSnapshot 结构+键冲突）、
  `compareVersions()`（双版本并行加载 + 身份 + 引擎，进度回调、同版本拒绝）。
  失败不缓存；records/identity 内存缓存（键含 manifestChecksum）；只读、不碰页面数据源。
- `version-loader.ts` 仅追加 4 个错误码：`RECORDS_INVALID / IDENTITY_FETCH_FAILED /
  IDENTITY_INVALID / DIFF_SAME_VERSION`。

### UI 与入口
- 新路由 `/compare` + `src/views/VersionCompare.vue`：双版本选择/交换/URL 同步、
  单版本空态、阶段化加载、失败重试、摘要带、9 类统计卡（点击筛选）、pending 横幅、
  引擎警告折叠、类型/级别/省份/关键词筛选、50/页分页、行展开（记录 id/变更 id/置信度/逐条依据）。
- 管理页：头部"版本比较"按钮 + 详情概览占位按钮启用为"与当前版本比较"
  （单版本时禁用并提示）；切换器 popover 增"历史版本比较 →"。
- 修复：级别筛选初值 0 导致 el-select 显示裸值 → 改空串占位。

## 2. 验证结果（全绿）

| 套件 | 结果 |
| --- | --- |
 | `test-diff`（新增） | 引擎 96/96 + 服务 43/43 = **139/139** |
| `test-versions` | 135/135 |
| `test-search` / `test-models` | 45 / 79 |
| `test-adapters` | 275（92+77+48+58） |
| `test-snapshots` | 107（29+78） |
| `verify-snapshot` | 17/17 |
| typecheck / build | 通过 |
| UI 回归（screenshot） | **26/26**（新增 5 项比较入口/空态），零控制台错误 |

关键事实：
- 真实 2025 自比对：41,911 节点 **0 变更**，matched=unchanged=41,911，耗时约 245ms。
- 沙箱 2024 夹具（真实 records 更名一县）vs 2025：恰好 1 条 renamed，
  matched 41,911 / unchanged 41,910；二次比较零下载零请求。
- 篡改/缺失/draft/模型非法（id=code）/identity 键冲突全部按错误码拒绝，失败不缓存。
- 夹具覆盖：verified/pending 映射继承、级联不算隶属、同名候选 uncertain、歧义不关联、
  同名不同父不关联、空代码、乡级 9 位、合并 N→1/拆分 1→N、4 类声明拒绝、
  缺映射降级、方向性（反向 created7/revoked6）、输入顺序无关、重复运行 deepEqual。
- 报告视图视觉验证：临时沙箱服务（5199）+ 标注夹具驱动，4 条变更/统计卡/筛选/展开均正确，
  截图 `reports/screenshots/version-compare-report-fixture*.png`（**夹具数据，非真实年度**）；
  沙箱与临时服务用后即焚，public/data 零写入。
- 当前仅 2025 一个可加载版本：/compare 诚实空态、入口禁用（回归已覆盖）；
  新年官方快照发布后报告视图自动可用，无需改前端。

## 3. 数据安全核对

`git diff -- public/data scripts/fetch-regions.mjs data-archive` 为空；
registry/versions/data-archive 为未跟踪新增（此前阶段产物，未提交），tracked 数据零改动。
测试夹具仅存于系统临时沙箱与 tests/diff（合成数据明确标注），绝不进入 public/data。

## 4. 文件清单

新增：`src/types/region-diff.ts`、`src/utils/region-diff.ts`、`src/services/version-diff.ts`、
`src/views/VersionCompare.vue`、`tests/diff/{_fixtures,region-diff.test,version-diff.test}.ts`、
`docs/diff-engine-design.md`、本报告、2 张夹具视觉截图。
修改：`src/services/version-loader.ts`（+4 错误码）、`src/router/index.ts`、
`src/views/VersionAdmin.vue`、`src/components/layout/VersionSwitcher.vue`、
`scripts/screenshot.mjs`（+5 检查）、`package.json`（test-diff）。

## 5. 节奏与下一步

快照机制 ✔ → 版本加载切换 ✔ → 版本管理 UI ✔ → **历史差异引擎 ✔** → 第五阶段地图可视化。
差异引擎后续增强（官方声明登记 CLI、核验回写、change-log 持久化）见
`diff-engine-design.md` §7；待有真实多年度官方数据后再接持久化，避免空转。