# 历史差异引擎设计（第四阶段 · 任务 1）

> 状态：已实现并验收（2026-12-30）。配套报告：`docs/phase4-task1-report.md`。
> 上游依赖：第二阶段统一模型与稳定身份（`data-model.md`、`region-adapter-design.md`）、
> 第三阶段快照与加载链路（`snapshot-design.md`、`version-loading-design.md`、`version-admin-design.md`）。

## 1. 目标与边界

基于**两个年度版本的 `region-records.json` + 身份注册表快照**，逐节点识别历史变更，
生成第二阶段已定义的 `RegionChange` 清单与统计，供只读比较页展示。

红线（与全项目一致）：
- 只用经 SHA-256/模型校验的官方快照数据；**绝不编造变更**。
- **代码变更 ≠ 新增 + 撤销**：同稳定 id 的代码变化必须有显式身份映射依据；
  无依据的同名候选只能 `uncertain + pending`，等待人工核验。
- **合并 / 拆分不做自动推断**：只能来自附官方依据的声明输入（CLI / 人工登记）。
- **pending 绝不自动升级 verified**；`verificationStatus`（变更审核）与
  `RegionRecord.status`（记录状态）正交，不混用。
- 只读：不写注册表、不写数据文件、不触碰页面当前数据源（region store）。

## 2. 分层

| 层 | 文件 | 职责 |
| --- | --- | --- |
| 类型 | `src/types/region-diff.ts` | `DeclaredChange` / `DiffStats` / `RegionDiffReport` / `DiffInput`；复用 `region-change.ts` 的 `RegionChange` |
| 纯函数引擎 | `src/utils/region-diff.ts` | `diffRegionVersions()` 确定性比对；`buildProvinceLookup()` 省份归属上溯 |
| IO 编排 | `src/services/version-diff.ts` | `loadVersionRecords()` / `loadIdentitySnapshot()` / `compareVersions()`；校验、缓存、进度 |
| 视图 | `src/views/VersionCompare.vue`（路由 `/compare`） | 双版本选择、统计卡、筛选/分页、变更明细与依据展开 |
| 入口 | `VersionAdmin.vue` / `VersionSwitcher.vue` | 管理页"版本比较 / 与当前版本比较"、切换器"历史版本比较 →" |

引擎不依赖 Vue / Node / 浏览器 API；IO 层 `HttpBufferClient` 可注入，Node 磁盘客户端可复现全链路。

## 3. 判定规则（按执行顺序）

1. **官方声明优先**（`declaredChanges`）：代码→记录解析成功后"认领"两侧记录，
   后续自动判定跳过被认领记录，避免重复计数。拒绝条件（记警告、不编造）：
   缺依据 / 基数不符 / 代码在对应版本不存在 / 代码重复 / 与已认领记录冲突 /
   `uncertain + verified` 非法组合。基数约束与 `RegionChange` 模型一致
   （created 0→1、revoked 1→0、merged N→1、split 1→N、四类 1→1、uncertain 任意）。
2. **同稳定 id 逐维度比对**：`code / name / level / 隶属` 每个变化维度生成一条
   1→1 `RegionChange`（同一实体多维变化 → 多条，共享 old/newRecordId，id 含 aspect 区分）。
   - 代码变更：在身份快照中检索 `id + oldCode + newCode` 且 `effectiveVersion ≤ 新版本`
     的显式映射（取最近生效、排除 rejected），**继承映射的 relationConfidence /
     verificationStatus**；依据含映射 reason 与 officialEvidence。
     找不到映射 → 降为 `uncertain + pending` 并记警告（绝不静默）。
   - 隶属以 **parentId（父级稳定身份）** 为准：父级身份不变而 parentCode 变化 =
     父级代码变更的**级联**，不计隶属调整（`stats.cascadedParentCode` 单独统计）；
     父级身份变化（或任一侧 parentId 缺失时 parentCode 变化）才是 `parent_changed`。
3. **同名候选**：未匹配且未被认领、两侧代码均非空、`名称+级别+父代码` 完全一致且
   两侧各仅一条 → 一条 `uncertain`（`uncertain + pending`，rule_inference 依据）。
   一侧多条 = 歧义（可能合并/拆分/重名）→ 不关联、记警告，留给官方声明。
   空代码记录不参与候选（无代码可比）。
4. **集合差异**：剩余旧有新无 → `revoked`；新有旧无 → `created`。
   属推断（可能是数据缺口），`probable + pending`，依据注明"建议复核"。
5. **合并/拆分**：仅声明通道（见 1）。

### 置信度与审核语义

`relationConfidence` 描述**新旧记录关联**的置信度，不是"变更是否官方发生"：
- `confirmed`：同稳定 id / 官方声明 / 已核验显式映射；
- `probable`：集合差异推断（created/revoked）、pending 映射继承；
- `uncertain`：同名候选、缺映射依据的代码变更。

`verificationStatus`：自动生成一律 `pending`；仅当显式映射或声明中**已由人工**
标记 `verified` 时继承。`uncertain` 关联禁止 `verified`（与模型校验器一致）。

### 确定性

输入记录先按 id 排序；变更按 `类型序 → 级别 → 代码 → id` 排序；字符串比较用码元序
（不依赖 locale）；变更 id = `chg_` + FNV-1a64(`旧版本→新版本|类型|aspect|旧ids|新ids`)；
报告不含时间戳 → 同输入必同输出（测试 deepEqual 复现、输入顺序反转一致）。

## 4. IO 校验链路（与页面加载同级，失败即拒绝比较）

```
registry 条目（published/archived）
  → manifest：SHA-256 == entry.manifestChecksum；结构/跨文件一致/构建期 passed
  → records：字节数 + SHA-256 == manifest.files[records]（且 == entry.checksum）
             → validateSnapshotRecords 逐条模型/唯一性/父子 + 数量/四级统计 == manifest
  → identity-map：RegionIdentityRegistry.fromSnapshot（结构 + 键冲突）→ toSnapshot 规范化
  → diffRegionVersions（纯函数）
```

错误码复用 `VersionLoadError`，新增 `RECORDS_INVALID / IDENTITY_FETCH_FAILED /
IDENTITY_INVALID / DIFF_SAME_VERSION`（仅追加）。**失败结果不缓存**；
records 缓存键 `versionId@manifestChecksum`，identity 缓存键 URL；`clearDiffCache()` 供测试/强刷。
同版本比较直接拒绝（`DIFF_SAME_VERSION`）。records 仅比较时按需下载（各约 21.6MB），
页面常规加载链路不变（仍只下载投影树）。

## 5. 比较页（/compare，只读）

- 双版本选择（published/archived）+ 交换 + `?old=&new=` URL 同步；落地带双参数自动比较。
- 单版本空态：明确说明"需要至少两个可加载版本"，入口禁用（管理页按钮同）。
- 加载阶段文案（旧 records → 新 records → 身份 → 比对）；失败 alert + 重试，不影响主页面。
- 摘要带：年份 chip、官方版本号、记录数旧→新、同身份/无变化/有变化/父码级联、
  身份绑定数、下载字节、耗时、缓存标识。
- 9 类统计卡（可点击筛选）+ pending 横幅（含 uncertain 数）+ 引擎警告（折叠展开）。
- 筛选：类型/级别/省份/关键词；分页 50/页；行内旧→新名称与代码、级别、省份、
  置信度/审核标签；展开见记录 id、变更 id、置信度说明与逐条依据（类型/标题/文号/日期/链接/说明）。
- 省份归属：`buildProvinceLookup` 沿 parentId/parentCode 上溯至省级，memo + 防环，
  父级缺失显式标注"（父级暂缺）"，不编造归属。

## 6. 测试与验证

- `tests/diff/_fixtures.ts`：合成夹具（**明确标注非真实数据**），稳定 id 走真实身份管线
  （resolve + registerIdentityMapping），覆盖全部判定分支与 4 类声明拒绝。
- `tests/diff/region-diff.test.ts`（96 项）：统计/逐场景/确定性/缺映射降级/方向性/
  输入防御/真实 2025 自比对零差异（41,911 节点，约 245ms）/省份归属。
- `tests/diff/version-diff.test.ts`（43 项）：沙箱复制真实 records+identity；
  篡改/缺失/状态/模型非法拒绝、失败不缓存、缓存零请求、进度阶段、
  2024 夹具 vs 2025 真实 = 恰好 1 条 renamed、二次比较零下载。
- 视觉验证：临时沙箱静态服务（5199，/data 走沙箱、应用走 dist）驱动报告视图截图
  `version-compare-report-fixture*.png`（夹具数据，仅验证 UI；沙箱用后即焚）。
- `npm run test-diff` 纳入回归；UI 回归新增 5 项比较入口/空态检查。

## 7. 后续接口

- 官方声明登记 CLI（合并/拆分/代码变更依据录入）→ 作为 `declaredChanges` 输入；
  人工核验结果回写身份映射 `verificationStatus`（仍走适配器注册接口，页面只读）。
- 第五阶段地图可视化可复用 `RegionDiffReport` 做变更空间分布。
- 变更记录持久化（年度 change-log 文件）留待有真实多年度数据后设计，避免空转。