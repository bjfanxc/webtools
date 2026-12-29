# 行政区划数据适配器设计（第二阶段 · 任务 2）

> 日期：2026-12-29 · 状态：适配器与测试已完成，**未接入生产数据源**（现有 `public/data/region-data.json` 与页面链路保持原样）
> 配套文档：[适配器测试报告](./region-adapter-test-report.md) · [开发报告](./phase2-task2-report.md) · [统一数据模型](./data-model.md) · [字段映射](./field-mapping.md)

## 一、适配器架构

数据单向流动、职责分离，新增目录 `src/adapters/region/`：

```
官方原始数据（只读）
  scripts/xzqh_level3_raw.json   省/地/县三级树（trimCode：省 2 位、地 4 位、县 6 位）
  scripts/townships-cache.json   乡级缓存（2849 个键：2845 个县级 + 4 个不设区地级市）
        │
        ▼
┌──────────────────────────────┐
│ raw-data.adapter.ts          │  adaptRawData(rawTree, { townships, source })
│ RawDataAdapter               │  → NormalizedRawNode[] + issues + summary
└──────────────────────────────┘
        │
        ▼
┌──────────────────────────────┐
│ region-record.adapter.ts     │  adaptRawToRecords(provinces, { source, sourceVersion,
│ RegionRecordAdapter          │    effectiveDate, codeStandard, version, registry })
│                              │  ← identity.ts（RegionIdentityRegistry 稳定身份）
└──────────────────────────────┘
        │
        ▼
┌──────────────────────────────┐
│ region-tree.adapter.ts       │  adaptRecordsToTree(records)
│ RegionTreeAdapter            │  → RegionNode[]（现有展示树投影）
└──────────────────────────────┘
```

| 文件 | 职责 |
|------|------|
| `src/adapters/region/types.ts` | 原始数据结构、问题条目 `AdapterIssue`、规范化节点 `NormalizedRawNode`、各适配器结果/汇总类型 |
| `src/adapters/region/raw-data.adapter.ts` | 解析官方三级树与乡级缓存；代码补零；父级关联；前缀/层级校验；重复代码显式报错跳过；乡级缓存缺失/非法/孤立显式告警 |
| `src/adapters/region/identity.ts` | `RegionIdentityRegistry`、`identityKeyFor`、`deterministicRecordId`、`fnv1a64`；显式身份映射、待核验标记、快照序列化 |
| `src/adapters/region/identity-types.ts` | 身份注册表相关纯类型（绑定、映射、解析结果、快照） |
| `src/adapters/region/region-record.adapter.ts` | 规范化树 → 扁平 `RegionRecord[]`（先序、保留官方顺序）；`source/sourceVersion/codeStandard/effectiveDate` 注入；`status` 与 `completeness` 分离；逐条调用 `validateRegionRecord` |
| `src/adapters/region/region-tree.adapter.ts` | `RegionRecord[]` → `RegionNode[]`；以 `id` 建索引（不用 `code` 作键）；按 `parentId` 建树；防重复/孤立/环/`parentCode` 不一致 |
| `src/adapters/region/index.ts` | 统一出口 |
| `scripts/lib/region-data-adapter.ts` | 只读加载原始文件与现有 `meta`；`loadOfficialRawFiles()`、`runAdapterPipeline()`（测试/脚本共用，不写任何文件） |

约束遵守：
- 零新增依赖、零 Vue 耦合；适配器可直接在 Node 中运行（`node --experimental-strip-types`）。
- 不修改 `RegionNode`、`RegionRecord` 等既有模型定义；不修改 store / 搜索 / 查询索引 / 组件 / 原始数据。
- 所有无法识别的原始数据都产生显式 `AdapterIssue`（`error` / `warning` / `info`），不静默丢弃。

## 二、数据转换流程

`runAdapterPipeline()` 的五个步骤：

1. **读取（只读）**：`scripts/xzqh_level3_raw.json`、`scripts/townships-cache.json`；`public/data/region-data.json` 仅用于取 `meta`（官方来源/版本/日期）和作往返对照。
2. **规范化原始树**（`adaptRawData`）：
   - 递归解析省/地/县（以及原始树中若存在的乡级）节点；保留 `rawCode`、`rawLevel`、`rawType`。
   - 代码补零：省 2 位→6 位、地 4 位→6 位（右侧补 0）；县必须 6 位、乡必须 9 位（不臆测补位）。
   - 「资料暂缺」或空代码 → `code=''`、`status='missing'`、`metadata.missingCode=true`。
   - 代码前缀一致性：按父级与子级层级计算期望前缀（见第五节）。
   - 全局非空代码去重：重复项产生 `RAW_DUPLICATE_CODE` error 并跳过重复项及其子树（保留首次出现）。
3. **挂接乡级**：
   - 目标父级 = 全部无下级的县级节点（L3）+ 无下级的地级节点（L2，不设区地级市）。
   - 缓存键存在且为数组 → 逐条校验 `name/code`（纯数字、9 位、以父代码开头）并生成 L4 节点（`type=''`、`metadata.typeMissing=true`、`origin='township-cache'`）。
   - 空数组 → `metadata.noTownshipData=true`、`townshipCacheStatus='empty'`（官方真实无乡级，属正常情况，不报错）。
   - 缺失键 → `TOWNSHIP_CACHE_MISSING` warning，标记 `townshipCacheStatus='missing'`（无法区分官方无乡级与抓取缺失，待复核）。
   - 值非数组 → `TOWNSHIP_CACHE_VALUE_INVALID` error；孤立缓存键 → `TOWNSHIP_CACHE_ORPHAN_KEY` warning；条目非对象/缺名/代码非法/前缀不匹配 → 各自 error（不静默丢弃）。
4. **生成统一记录**（`adaptRawToRecords`）：
   - 递归先序遍历（官方顺序），为每个节点调用身份注册表 `resolve()` 获取稳定 `id`，递归传入 `parentId`。
   - 注入 `source/sourceVersion/codeStandard/effectiveDate`。
   - `status='active'`（单快照内区划均现行有效；资料暂缺不是撤销）；`completeness` 按规则计算。
   - 每条记录运行 `validateRegionRecord`；失败产生 `RECORD_VALIDATION_FAILED` error。
   - 显式身份映射 `pending` → 写入 `metadata.identityMapping`、产生 `IDENTITY_MAPPING_PENDING_REVIEW` warning。
5. **展示投影**（`adaptRecordsToTree`）：
   - `id` 为键建索引，跳过重复 `id` / 重复非空 `code` 并报 error；`code=''` 不参与去重（不会键冲突）。
   - 按 `parentId` 挂接，保持记录顺序；`parentCode` 与父记录不一致报 error（仍按 `parentId` 挂接并保留原字段）。
   - 孤儿、非省级根、成环节点及环子树均报 error 且不输出；最后从根遍历统计输出节点与统计。

**真实 2025 官方数据管线结果**（`Xzqh20251231`）：

| 指标 | 结果 |
|------|------|
| 节点总数 | 41,911（省 34 / 地 333 / 县 2,845 / 乡 38,699） |
| 乡级目标父级 | 2,849（命中 2,849；空数组 8；缺失 0；孤立 0） |
| 挂接乡级节点 | 38,699 |
| 无乡级县级单位 | 8（330383 龙港市、350527 金门县、460202–460205 三亚四区、460302/460303 三沙两区） |
| 缺失代码节点 | 1（台湾省 `资料暂缺`） |
| RegionRecord 校验失败 | 0 |
| 问题条目 | 1 条 `info`（台湾省 `RAW_CODE_MISSING`）；error 0、warning 0 |
| 全管线耗时 | 约 0.3–0.5 秒（本机 Node v22.23.4） |

## 三、字段映射规则

### 3.1 官方原始节点 → NormalizedRawNode

| NormalizedRawNode | 来源 / 规则 |
|-------------------|-------------|
| `code` | 官方代码补零：L1/L2 右侧补 0 至 6 位；L3 必须 6 位；L4 必须 9 位；「资料暂缺」/空 → `''` |
| `rawCode` | 官方原始代码字符串（如 `"11"`、`"1301"`、`"110101001"`、`"资料暂缺"`） |
| `name` / `level` / `type` | 原样保留（类型异常时转字符串；缺失名称不编造，报 `RAW_NAME_MISSING`） |
| `parentCode` | 省级=`100000`；其余=父节点规范化后的 `code` |
| `status` | `active`；官方代码为「资料暂缺」/空 → `missing` |
| `children` | 官方树子节点（保持顺序）+ 挂接的乡级节点（保持缓存顺序） |
| `origin` | `official-tree` 或 `township-cache` |
| `metadata` | `rawCode / rawLevel / rawType / origin / codePadded`；按需 `typeMissing / noTownshipData / townshipCacheStatus / missingCode` |

### 3.2 NormalizedRawNode → RegionRecord

| RegionRecord | 来源 / 规则 |
|--------------|-------------|
| `id` | `RegionIdentityRegistry.resolve()` 生成（见第四节） |
| `code` / `name` / `level` / `parentCode` / `type` | 直接取规范化节点 |
| `parentId` | 递归传入的父记录 `id`；省级 `null` |
| `source` | 调用方传入的官方来源（`meta.source`） |
| `sourceVersion` | 调用方传入的官方版本（`meta.version`，`Xzqh20251231`） |
| `codeStandard` | `CodeStandard.MCA`（`mca`）；原始官方树固定为民政部标准，禁止混入 `nbs` / `urban_rural` |
| `effectiveDate` | `meta.dataAsOf`（`2025-12-31`） |
| `status` | 恒为 `active`（单快照内不作撤销/合并臆测） |
| `completeness` | `missing`：代码为空/资料暂缺；`partial`：`noTownshipData`、乡级缓存 `missing/invalid`、或无下级的 L2；其余 `complete` |
| `metadata` | 保留 `rawCode/rawLevel/rawType/origin/codePadded`；`typeMissing/noTownshipData/townshipCacheStatus/missingCode`；`notes[]`；显式映射时附 `identityMapping` |

### 3.3 RegionRecord → RegionNode（展示投影）

| RegionNode | 来源 / 规则 |
|------------|-------------|
| `code` / `name` / `level` / `parentCode` / `type` | 直接取 `RegionRecord` 同名字段 |
| `status` | `completeness === 'missing' ? 'missing' : 'active'`（投回旧二值语义） |
| `children` | 按 `parentId` 分组重建，保持输入记录顺序（即官方顺序） |

## 四、稳定 ID 生成机制

### 4.1 确定性 ID

- 哈希：FNV-1a 64 位（纯 BigInt 实现，Node/浏览器一致），输出 16 位小写十六进制。
- `id = "rgn_" + fnv1a64(identityKey)`，长度恒为 20，**永不用 `code` 充当 id**（校验器同时强制 `id !== code`）。
- 已知向量：`fnv1a64("hello") = "a430d84680aabd0b"`；碰撞时抛错，绝不静默合并两个实体。

**身份键 `identityKeyFor()`**：

| 节点 | 身份键格式 | 示例 |
|------|-----------|------|
| 非空代码 | `${standard}:L${level}:code:${code}` | `mca:L3:code:110108` |
| 空代码（资料暂缺） | `${standard}:L${level}:missing-code:${parentCode}:${name}#${siblingIndex}` | `mca:L1:missing-code:100000:台湾省#33` |

- 同一数据重复导入：身份键相同 → ID 相同（新注册表、同一注册表均验证 41,911 个 ID 逐一一致）。
- 同一注册表重复解析同一身份键 → 不新增绑定（幂等）。
- 空代码节点：键包含父代码、名称、同级序号；为每个空代码节点分配独立 ID，不写入基于代码的 Map 键 → 无冲突。
- 真实数据 41,911 条记录 ID 唯一（无哈希碰撞），全部以 `rgn_` 开头。

### 4.2 代码变更的身份边界

- 代码变化 → 身份键变化 → **默认生成新 ID**，即使名称完全相同也不会自动沿用旧 ID（已在测试中验证）。
- 跨版本沿用身份必须显式登记：

```ts
const registry = new RegionIdentityRegistry(CodeStandard.MCA);
// 1) 旧版本导入
const old = registry.resolve({ code: '110108', name: '海淀区', level: 3, parentCode: '110000',
  codeStandard: CodeStandard.MCA, siblingIndex: 0, version: 'Xzqh20251231' });
// 2) 登记显式映射（旧代码已在注册表中）
registry.registerIdentityMapping({
  fromCode: '110108',
  toCode: '110199',
  effectiveVersion: 'Xzqh20261231',        // 新代码开始生效的版本
  reason: '官方公告依据说明',                // 必填，禁止无依据关联
  relationConfidence: 'confirmed',         // confirmed | probable | uncertain
  verificationStatus: 'verified',          // pending | verified | rejected
  officialEvidence: '民函〔...〕号',         // 可选
});
// 3) 新版本导入：新代码沿用旧 ID（strategy = 'explicit-mapping'）
```

规则：
- 显式映射必须指定 `fromCode`（必须已导入）、`toCode`、`effectiveVersion`、`reason`；`fromLevel` 缺省按代码唯一匹配，匹配多条时报错要求显式指定。
- 默认 `relationConfidence='probable'`、`verificationStatus='pending'`；`uncertain` 不允许直接 `verified`。
- 解析顺序：生效的显式映射（`version >= effectiveVersion` 且未被 `rejected`）→ 已有身份键 → 新建确定性绑定。
- 若映射为 `pending` 或 `uncertain`，解析结果 `needsReview=true`；`RegionRecordAdapter` 写入 `metadata.identityMapping` 并发 `IDENTITY_MAPPING_PENDING_REVIEW` warning（**标记待人工核验**）。
- 新代码已绑定到其他记录时拒绝覆盖；同一 `(newKey, effectiveVersion)` 重复登记同目标幂等，不同目标报错。
- 注册表可 `toSnapshot()` / `fromSnapshot()` 完整 JSON 序列化恢复；快照按 id 排序，两次全新导入的快照逐字节一致。
- 代码标准隔离：MCA 注册表解析 NBS/城乡分类输入直接抛错；注册表本身按单一 `codeStandard` 构造。
- **当前边界**：本机制只做「同码同身份 + 显式映射沿用身份」；不自动做同名校验、相似名推断、合并/拆分的自动身份归并。跨版本变更识别、`RegionChange` 生成与多对一/一对多关系属第四阶段差异引擎；无法确认关系时应登记为 `pending/uncertain` 等待人工核验。

## 五、特殊行政区划处理规则

| 结构 | 真实样例 | 代码特征 | 适配处理 |
|------|----------|----------|----------|
| 直辖市区县直挂省级（L1→L3） | 北京→东城区（110000→110101） | 省份前缀 11；child 第 3–4 位非 90 | 保留 L1 直接挂 L3；前缀校验取省级前 2 位 |
| 省直辖县级（L1→L3） | 河南济源 419001、湖北仙桃/潜江/天门/神农架、海南 15 个、新疆兵团 12 市 | child 第 3–4 位为 `90` | 保留 L1 直接挂 L3；前缀校验同样取省级前 2 位（如 41） |
| 不设区地级市（L2→L4） | 东莞 441900（32）、中山 442000（23）、儋州 460400（17）、嘉峪关 620200（6） | L2 无 L3 子节点；乡级代码以 6 位市代码开头 | 作为乡级目标父级（childless L2）；乡级直接挂 L2；前缀取父代码前 6 位 |
| 资料暂缺 / 空代码 | 台湾省 | 官方 code=`资料暂缺`，children=null | `code=''`、`status='missing'`、`completeness='missing'`、`metadata.missingCode=true`、保留 name/level/type；ID 用 missing-code 身份键；树投影为 `missing`；不会与任何代码键冲突 |
| 无乡级下级的县级单位 | 龙港市、金门县、三亚四区、三沙两区（8 个） | 官方乡级缓存键存在且为空数组 | `metadata.noTownshipData=true`、`completeness='partial'`；不产生 error/warning；树投影 `status='active'`、`children=[]` |
| 无下级的特别行政区 | 香港 810000、澳门 820000 | 省级 `children=[]` | 正常省级节点，`complete`、`active`，无下级 |
| 乡级建制类型缺失 | 全部 38,699 个乡级 | 官方乡级接口仅返回 `{code,name}` | `type=''`、`metadata.typeMissing=true`；不影响 completeness |

**代码前缀一致性规则**（`expectedChildCodePrefix`）：
- 子级 L4 → 父代码前 6 位（L3 全码或 L2 全码）；
- 子级 L3 且父级 L2 → 父代码前 4 位（如 1301）；
- 其余（L2 挂 L1、L3 挂 L1 含 90 段）→ 父代码前 2 位（省级前缀）。
真实 2025 数据全部通过，前缀不匹配数为 0。

## 六、数据转换损失说明

1. **展示投影（`RegionRecord → RegionNode`）的设计性省略**：`id / parentId / source / sourceVersion / codeStandard / effectiveDate / status(四值) / completeness / metadata` 不进入 `RegionNode`（旧模型仅 7 字段）。展示链路需要的 `code / name / level / parentCode / type / status / children` 逐节点零差异。
2. **完整性二值投影**：`completeness='partial'`（8 个无乡级县级单位）投影为 `status='active'`，与 `complete` 在 `RegionNode` 上不可区分；`completeness='missing'` 投影为 `status='missing'`。需要区分时须读取 `RegionRecord`。
3. **源记录状态语义**：源记录 `status` 恒为 `active`；`RegionNode.status='missing'` 由 `completeness='missing'` 投影得到。
4. **原始码与补零信息**：`rawCode`、`rawLevel`、`rawType`、`codePadded` 仅保存在 `RegionRecord.metadata`，`RegionNode` 不保留。
5. **官方原始树响应包装字段**：`status/message/total/tag` 属接口包装，不进入节点数据；节点未知扩展字段不复制（当前官方节点仅 `code/name/level/type/children` 五字段，实际无损失）。
6. **乡级缓存条目**：仅 `code/name` 进入记录（当前缓存条目也只有这两个字段）；其他未知字段不复制。
7. **不丢失清单（已逐节点验证）**：节点总数、`code`、`name`、`level`、`parentCode`、`type`、`status`、`children` 顺序与父子关系、官方根顺序；特殊结构（直辖市/省直辖县级/不设区地级市/资料暂缺/无乡级/港澳）全部一致。

## 七、测试结果（摘要）

| 测试文件 | 通过/失败 | 覆盖重点 |
|----------|-----------|----------|
| `tests/adapters/raw-data.adapter.test.ts` | 92 / 0 | 真实全量转换、补零、特殊结构、乡级挂接、前缀/父子校验、异常输入显式报错 |
| `tests/adapters/identity.test.ts` | 77 / 0 | FNV 向量、确定性 ID、空代码、代码变更边界、显式映射、pending 标记、快照恢复、标准隔离、真实 41,911 ID 唯一 |
| `tests/adapters/region-tree.adapter.test.ts` | 48 / 0 | 真实投影、顺序、空代码多节点、重复/孤立/环/父码不一致、状态投影 |
| `tests/adapters/adapter-roundtrip.test.ts` | 58 / 0 | 全量逐节点字段/父子比对 0 差异、严格深度相等、重复转换稳定、已知投影损失明示 |
| **合计** | **275 / 0** | `npm run test-adapters` |

其他回归全部通过：`test-models` 79/0、`test-search` 45/0、`audit-data`（41,911 节点，统计一致）、`typecheck`、`build`、UI 回归 13/13 零控制台错误。详见 [region-adapter-test-report.md](./region-adapter-test-report.md)。

## 八、后续版本快照如何接入（第三阶段预留）

本次不实现年度快照落地；接口已按第三阶段设计，可直接接入：

1. **版本目录**：每个版本独立保存 `data/versions/<version>/`，包含
   - 原始归档：`raw/xzqh_level3_raw.json`、`raw/townships-cache.json`（或官方 CSV/Excel/JSON 原件）；
   - 标准化快照：`region-records.json`（`RegionRecord[]` + 身份注册表快照）、`region-data.json`（投影的 `RegionDataset`，可直接被现有 store 加载）。
2. **版本注册**：`RegionVersion` 记录 `version/source/sourceUrl/publishedAt/dataAsOf/importedAt/checksum(sha256)/totalNodes/status/description`；`RegionVersionData` 记录 `versionId/dataFile/rawDataFile/checksum/recordCount/createdAt`。适配器输出可直接提供 `totalNodes`、`recordCount`、`stats`。
3. **身份延续**：导入新版本时 `fromSnapshot(上一版本 registrySnapshot)` 恢复注册表（或传入同一 registry 实例）；同码同级记录自动沿用 ID；代码变更必须先登记显式映射（可附带官方公告依据），未确认的以 `pending/uncertain` 导入并保留警告清单供人工核验；**禁止直接覆盖旧版本目录**。
4. **差异引擎**：第四阶段逐版本比对 `RegionRecord[]`（同 `id` 比对 `code/name/parentId/level`，按代码/身份键匹配），生成 `RegionChange`；未匹配且有候选的标记 `uncertain + pending`，代码变更须依赖显式映射或官方依据，不自动等同于新增+撤销。
5. **前端接入（后续）**：现有 store 仍读取 `RegionDataset`；切换版本只需加载对应 `region-data.json` 或运行时把 `adaptRecordsToTree(records)` 输出包装为 `{ meta, stats, provinces }`，搜索/详情/展开折叠零改动。
6. **发布门禁**：`RegionDataAdapter` 的 `issues` 中任何 `error` 必须阻止该版本 `published`；`warning`（如缓存缺失、pending 身份映射）保留在审计记录中，不静默发布。
7. **CSV/Excel/JSON 导入**：第三方导入先转换为 `RawOfficialTree`（三级树）或 `NormalizedRawNode[]` 形态，再走同一 `adaptRawToRecords → adaptRecordsToTree` 链路；不同代码标准（`nbs` / `urban_rural`）不得混入 MCA 记录，需独立标准标识与校验。

---

**结论**：适配器体系已完成且通过真实全量往返验证，现有系统与数据零改动；具备进入第三阶段（年度快照与版本管理）的条件。
