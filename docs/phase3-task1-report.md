# 第三阶段任务 1 开发报告：年度行政区划数据快照机制

> 日期：2026-12-29 · 状态：已完成，全部验收通过
> 设计文档：[snapshot-design.md](./snapshot-design.md)

## 一、已完成内容

### 1. 快照基础设施（全部复用第二阶段模型与适配器，未重复创建）

- **类型**：`SnapshotManifest` / `VersionRegistryEntry` 直接扩展第二阶段 `RegionVersion`，
  manifest 可直接通过既有 `validateRegionVersion`；身份映射文件直接使用第二阶段
  `IdentityRegistrySnapshot`，不另造结构。
- **SnapshotBuilder**（`scripts/lib/snapshot-builder.ts`）：
  官方原始数据 → `runAdapterPipeline`（RawDataAdapter → RegionRecord[] → RegionTreeAdapter
  → RegionNode[]）→ 完整性/模型/数量/父子/统计校验 + 与现有数据源交叉核对 →
  临时目录构建 → 逐文件 SHA-256 → manifest → 原子发布 → 注册版本。
- **防覆盖机制**：目录已存在拒绝、同官方版本拒绝、已发布数据无写入路径、
  published→draft 禁止、失败不注册、`.staging-*` 临时目录 + rename 原子发布、
  中断清理（`cleanupStaging`）与注册表修复（`repairRegistry`）、归档校验和不一致拒绝覆盖。
- **版本注册表**：draft/published/archived 状态与迁移规则；默认版本只能指向 published
  （取 dataAsOf 最新）；`manifestChecksum` 防清单篡改。
- **历史身份映射**：全量稳定 ID 绑定 + 显式代码变更映射（依据/置信度/审核状态）；
  合并只增不改不删，pending 绝不自动升级 verified，冲突直接报错。
- **独立复现校验**：`verifySnapshot` 重读文件、重算 SHA-256、重算统计、逐条模型校验、
  逐节点树比对、归档与注册表一致性。
- **原始归档**：`data-archive/2025/`（public 之外，不对外公开）保存官方原始文件 +
  source-info.json（来源 meta、归档时间、校验和）。

### 2. 真实 2025 年度快照（已发布）

| 项 | 值 |
|---|---|
| versionId / 官方版本 | `2025` / `Xzqh20251231` |
| 数据截止 / 官方发布 / 导入时间 | 2025-12-31 / 2026-01 / 2026-12-29T08:41:51Z（三者严格区分） |
| 记录数 | 41,911（省 34 / 地 333 / 县 2,845 / 乡 38,699） |
| records SHA-256 | `de6e1f0ab087a9555b02c0e491f0fe974b5b9ea1ac8e052543fd699d22634c96` |
| 构建耗时 | 1.1s，error 0 / warning 0 / info 1（台湾省资料暂缺，官方如实标注） |
| 独立校验 | **17/17 项通过**（`npm run verify-snapshot`） |

产物：`public/data/versions/2025/{manifest.json, region-records.json(21.6MB), region-tree.json(4.9MB)}`、
`public/data/registry/{versions.json, identity-map.json(11MB)}`、`data-archive/2025/`。

## 二、测试结果（全部通过）

| 命令 | 结果 |
|---|---|
| `npm run test-snapshots`（新增） | ✅ **107 / 0**（纯校验 29 + 构建器集成 78） |
| `npm run test-models` | ✅ 79 / 0 |
| `npm run test-adapters` | ✅ 275 / 0（92+77+48+58） |
| `npm run test-search` | ✅ 45 / 0 |
| `npm run audit-data` | ✅ 41,911 节点，统计一致，结论"通过" |
| `npm run typecheck` | ✅ 通过 |
| `npm run build` | ✅ 通过（16.7s） |
| `npm run verify-snapshot` | ✅ 2025 版本 17/17 |
| UI 回归（screenshot） | ✅ 13/13，零控制台错误 |

任务书 12 项测试逐项覆盖（集成测试在系统临时目录沙箱内复制真实官方文件进行，
绝不触碰真实 public/data；跨版本流程用真实 2025 数据作沙箱夹具并明确标注非真实新年数据）：

1. 快照正常创建 ✔（A 节，真实数据 41911 条）
2. 重复版本拒绝创建 ✔（B 节：同目录/显式 versionId/同官方版本换目录三路拒绝，注册表与数据字节级不变）
3. 已发布版本禁止修改 ✔（C 节：published→draft 禁止；状态迁移不触碰数据文件；archived 下重建仍拒绝）
4. SHA-256 校验正确 ✔（D 节：独立 crypto 重算逐文件交叉验证）
5. 文件缺失校验失败 ✔（E 节）
6. 文件被修改后校验失败 ✔（F 节：数据文件篡改 + manifest 篡改双路）
7. manifest 结构校验 ✔（纯校验 10 项负例）
8. 记录数量校验 ✔（F 节：即使同步更新防篡改校验和，数量不符仍失败）
9. 生成失败不注册版本 ✔（I 节：注入非法原始数据 → 无目录/无注册表/无身份映射/无归档/无残留）
10. 临时目录异常恢复 ✔（J 节：遗留 .staging 清理 + 注册表中断修复）
11. 历史身份映射完整性 ✔（K 节：映射原样保留、pending 不升级、firstSeen 保留、冲突拒绝、损坏拒绝）
12. 历史版本不可覆盖 ✔（B/C/L 节终检：全部操作后 2025 仍 17/17 通过）

## 三、数据安全措施（逐条落实）

1. 现有 `region-data.json` 未修改（构建前后 SHA-256 一致，git diff 为空）；页面数据源未切换。
2. 抓取脚本 `fetch-regions.mjs` 零改动（git diff 为空）。
3. 历史版本不可覆盖：目录存在即拒绝，无覆盖 API；归档校验和不一致即拒绝。
4. 失败导入不污染正式版本：注册表最后写入，失败清理临时目录。
5. 未虚构任何官方数据：快照完全来自真实官方原始文件；沙箱测试夹具明确标注。
6. 未经审核的身份关联绝不标记 verified（合并规则强制，测试覆盖）。
7. 版本校验可独立复现：`npm run verify-snapshot` 不依赖构建过程，全部磁盘重读重算。
8. 原始归档不默认公开：位于 `data-archive/`（public 之外），Vite 不 serve。

## 四、文件清单

**新增源码（5）**
- `src/types/region-snapshot.ts`（117 行）
- `src/utils/snapshot-validation.ts`（322 行）
- `scripts/lib/snapshot-builder.ts`（749 行）
- `scripts/build-snapshot.ts`（88 行）
- `scripts/verify-snapshot.ts`（47 行）

**新增测试（3）**
- `tests/snapshots/_sandbox.ts`、`snapshot-validation.test.ts`（29 项）、`snapshot-builder.test.ts`（78 项）

**新增数据产物**
- `public/data/versions/2025/`（manifest + records + tree）
- `public/data/registry/`（versions.json + identity-map.json）
- `data-archive/2025/`（原始归档 + source-info.json）

**新增文档（2）**：`docs/snapshot-design.md`、`docs/phase3-task1-report.md`

**修改（1）**：`package.json` 新增 `build-snapshot` / `verify-snapshot` / `test-snapshots` 命令

**回归自动刷新（非业务改动）**：`reports/data-audit.*`、`reports/ui-regression.json`、部分截图

**明确未改动**：`public/data/region-data.json`、`scripts/fetch-regions.mjs`、原始数据文件、
store、搜索索引、拼音、全部页面组件、第二阶段模型与适配器。

## 五、后续版本切换接口（预留）

前端只需只读 fetch：`/data/registry/versions.json` → 取 `defaultVersionId`（必为 published）
→ `/{manifestPath}` → `/data/versions/<年度>/region-tree.json`（与现有 provinces 完全同构）
→ 交给现有 store，搜索/展开/详情零改动。详见 snapshot-design.md §8。

年度更新：`fetch-data`（改 TABLE 重抓）→ `build-snapshot`（自动新建新年目录，历史不动）
→ `verify-snapshot` → 切换默认版本。

## 六、未完成（按约束明确不做）

- 版本管理页面（第五阶段）
- 页面数据源切换 / 版本切换 UI（后续任务）
- 差异比较引擎（第四阶段）
- CSV/Excel 导入（后续任务）

## 七、结论

年度快照基础设施已就绪：真实 2025 快照已发布并可独立复现校验，防覆盖/防篡改/失败隔离/
中断恢复/身份历史保护全部经测试验证，现有页面与数据源零影响。**具备进入第四阶段
（版本差异比较引擎）的条件。**