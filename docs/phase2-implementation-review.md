# 第二阶段「统一行政区划数据模型」实现情况审查报告

- **审查日期**：2026-12-29
- **审查方式**：只读代码审查（逐文件核对实际代码、数据结构与调用关系，未修改任何业务代码）
- **审查范围**：`src/types/`、`src/stores/`、`src/utils/`、`src/composables/`、`scripts/`、`public/data/`、`reports/`、git 提交历史
- **当前代码基线**：最新提交 `372d3d9`（数据审计功能）；工作区另有未提交的 UI 视觉重构改动（与数据模型无关）

---

## 一、总体结论（先行）

> **结论：需要补齐部分第二阶段任务。**
>
> 第二阶段要求的五个核心模型（Region / RegionVersion / RegionVersionData / RegionChange / RegionAudit）中，**没有任何一个以完整的 TypeScript 类型 + 运行时实现 + 测试的形式落地**。现有 `RegionNode` 是一个面向展示的树形节点模型，可视为 Region 主数据模型的雏形，但缺少版本化记录所需的关键字段。年度快照、版本切换、变更检测等第三/四阶段的前置能力完全缺失。
>
> 现有模型基础（编码规范、层级结构、来源元信息、审计脚本）是健康且可复用的，**不需要推翻重新设计**，但必须补齐记录级模型与版本化基础设施后才能进入第三阶段。

---

## 二、十项检查逐项结果

| # | 检查项 | 状态 | 依据（实际代码证据） |
|---|--------|------|----------------------|
| 1 | Region 行政区划主数据模型 | **部分完成** | `src/types/region.ts` 的 `RegionNode` 有 code/name/level/parentCode/type/status/children；**缺 id、source、version、effectiveDate**；status 仅 `active \| missing`，无撤销/合并/更名状态 |
| 2 | RegionVersion 数据版本模型 | **未完成** | 全仓库无 `RegionVersion` 类型或版本注册表；仅 `RegionMeta.version` 一个字符串字段（值 `Xzqh20251231`），无版本列表、切换、历史查询能力 |
| 3 | RegionVersionData 版本快照模型 | **未完成** | 仅单一文件 `public/data/region-data.json`；抓取脚本每次 `fs.writeFileSync` **原地覆盖**同一路径，无按年度独立保存、无 manifest、新数据会覆盖历史 |
| 4 | RegionChange 历史变更模型 | **未完成** | 全仓库无 `RegionChange` 类型、无差异比较引擎、无变更记录存储、无相关单元测试 |
| 5 | RegionAudit 数据审计模型 | **部分完成** | `scripts/audit-data.mjs`（10 项检查的实际实现）+ `reports/data-audit.json`/`.md`（结构化产物，含 checks/severity/items）真实存在且可复跑；但 **src 中无 RegionAudit TS 类型**，审计结果未接入前端，属"脚本级实现"而非"模型级实现" |
| 6 | TypeScript 类型定义 | **部分完成** | `src/types/region.ts` 已定义 RegionNode/RegionMeta/RegionStats/RegionDataset/SearchEntry/SearchResult/HighlightPart 共 7 个类型，typecheck 通过；但第二阶段要求的五个模型**均无类型定义** |
| 7 | 新旧数据转换适配器 | **部分完成（存在问题）** | `scripts/fetch-regions.mjs` 的 `normalizeTree()` 是真实可用的"官方原始树 → RegionNode"转换（补零、资料暂缺处理、乡级挂载）；但它**内嵌在抓取脚本中**，不是独立可复用、有类型约束、有测试的适配器模块；无 CSV/Excel 导入适配器，无"RegionNode → 统一记录模型"适配器 |
| 8 | 原始数据及来源信息保留 | **存在问题** | 来源信息保留良好：meta 含 source/sourceUrl/standard/version/dataAsOf/publishedAt/fetchedAt/codeRule/notes 共 9 字段。但原始文件 `scripts/xzqh_level3_raw.json`、`scripts/townships-cache.json` **被 .gitignore 排除，未随仓库保存**；乡级缓存只存清洗后的 `{code,name}`，原始响应（含 type 等字段）被丢弃；重抓即覆盖，无按版本归档 |
| 9 | 民政部代码与统计用区划代码区分 | **部分完成** | meta.standard/codeRule 明确声明采用民政部四级建制代码（6 位省地县 + 9 位乡级）；审计检查 10 实际验证了无 12 位统计局代码、无 3 位城乡分类代码混入。但**无记录级 codeStandard 字段、无三类标准的枚举类型**，区分仅靠文档声明 + 审计兜底，模型层面未建模 |
| 10 | 兼容现有搜索索引与全国展示页面 | **已完成（现状兼容）** | `buildSearchIndex()`（utils/search.ts）与 store/卡片/树组件直接消费 `RegionNode`，45 项搜索测试与 13 项 UI 回归全部通过；当前数据与展示/搜索链路完全兼容。风险在于**未来模型升级时**的迁移兼容（见第六节） |

**状态统计**：已完成 1 项（现状兼容）· 部分完成 5 项 · 未完成 3 项 · 存在问题 1 项（原始数据保留，与部分完成项有重叠）。

---

## 三、五大模型详细分析

### 3.1 Region 主数据模型 —— 部分完成

现有 `RegionNode`（src/types/region.ts:5-20）：

```ts
interface RegionNode {
  code: string;        // 6 位省地县 / 9 位乡级；资料暂缺为空串
  name: string;
  level: 1 | 2 | 3 | 4;
  parentCode: string;  // 100000 = 全国根
  type: string;        // 建制类型（乡级全空，官方接口限制）
  status: 'active' | 'missing';
  children: RegionNode[];
}
```

与第二阶段要求（id/code/name/parentCode/level/source/version/effectiveDate/status）的差距：

| 要求字段 | 现状 |
|----------|------|
| id | ❌ 无。以 code 充当事实主键（store 的 nodeMap/pathMap 均以 code 为键） |
| code / name / parentCode / level | ✅ 有，且经审计验证无重复、无父级错位 |
| source | ❌ 记录级无，仅数据集级 meta.source |
| version | ❌ 记录级无，仅数据集级 meta.version |
| effectiveDate | ❌ 无，仅数据集级 meta.dataAsOf |
| status | ⚠️ 仅 active/missing；缺 revoked（撤销）、merged（合并）、renamed（更名）等历史状态 |

**定性**：这是一个合格的"展示树节点"，但不是"版本化行政区划记录"。它无法表达同一区划在不同年度的状态，也无法在代码变更时保持身份连续性（code 即身份，code 变则身份断）。

### 3.2 RegionVersion —— 未完成

- 无类型、无版本注册表（versions.json / manifest）、无版本切换逻辑。
- store 的 `loadDataset()` 硬编码加载单一路径 `data/region-data.json`，无版本参数。
- 抓取脚本中 `TABLE = 'Xzqh20251231'` 为硬编码常量——年度更新需要改脚本代码，与"数据更新不改代码"的目标尚有距离（前端确实零改动，但数据管道需改）。

### 3.3 RegionVersionData 快照 —— 未完成

- 无 `data/versions/<year>/` 之类的按年度目录结构。
- `fetch-regions.mjs` 第 211 行 `fs.writeFileSync(OUT_FILE, ...)` 直接覆盖唯一数据文件——**违反"不允许新年度数据直接覆盖历史数据"的要求**（当前尚未发生覆盖事故，因为只抓过一个版本，但机制上没有任何防护）。
- 无快照校验和、无快照与来源文件的绑定关系。

### 3.4 RegionChange —— 未完成

- 无变更类型定义（新增/撤销/更名/代码变更/上级调整/级别变化）。
- 无差异比较引擎，无"代码变更需结合官方依据关联识别、无法确认标记待人工核验"的任何实现。
- 无变更记录的审核状态字段。
- 无单元测试（现有 `scripts/test-search.ts` 只覆盖搜索，45 项断言全部针对搜索匹配与拼音）。

### 3.5 RegionAudit —— 部分完成（脚本级）

已实现且质量良好：
- `scripts/audit-data.mjs`：10 项检查的真实实现，正确识别 195 处合法层级跳跃（直辖市 85 + 省直辖县级 32 + 不设区地级市 78），`npm run audit-data` 可复跑。
- `reports/data-audit.json`：结构化产物（generatedAt/dataFile/meta/declaredStats/recomputedStats/statsMatch/totalNodes/summary/checks/appendix），checks 含 id/title/severity/count/items/note。

缺失：
- src 中无 `RegionAudit` / `AuditCheck` / `AuditItem` 等 TS 类型（报告结构只存在于 .mjs 脚本的字面量中）。
- 审计结果未接入前端（无审计页面/入口），与第五阶段管理页面尚未打通。
- 审计脚本检查 9 查找 `status === 'revoked' | 'abolished'`，但类型上 status 不可能取这些值——该检查目前是**永真的空检查**（单快照下合理，但说明状态枚举与审计规则未对齐）。

---

## 四、已实现文件清单（与第二阶段相关）

| 文件 | 角色 | 与第二阶段的关系 |
|------|------|------------------|
| `src/types/region.ts` | 7 个 TS 类型 | RegionNode 是 Region 模型雏形；其余为展示/搜索类型 |
| `src/stores/region.ts` | 数据加载 + 索引 + 展开/定位状态 | 单版本加载，消费 RegionNode；无版本概念 |
| `src/utils/search.ts` | 纯函数搜索索引与匹配 | 依赖 RegionNode 的 code/name/level/children |
| `src/utils/pinyin.ts` | 拼音转换 + 多音字校正 | 与模型无关，可原样复用 |
| `src/utils/region.ts` | 级别标签/徽标/高亮/复制工具 | 依赖 RegionNode |
| `scripts/fetch-regions.mjs` | 官方数据抓取 + normalizeTree 转换 | 事实上的"原始→标准"适配器（内嵌、无类型、无测试） |
| `scripts/audit-data.mjs` | 10 项数据质量审计 | RegionAudit 的脚本级实现 |
| `scripts/test-search.ts` | 搜索自动化验收（45 项） | 不覆盖模型/适配器/差异算法 |
| `public/data/region-data.json` | 唯一数据快照（41911 节点，4.63MB） | 无版本目录、无历史归档 |
| `reports/data-audit.json` / `.md` | 审计产物 | 结构化但无 TS 类型约束 |
| `reports/ui-design-spec.md` 等 | UI 重构交付物 | 与数据模型无关 |

**不存在**：`src/types/version.ts`、`src/types/change.ts`、`src/types/audit.ts`、`src/utils/adapter*.ts`、`src/utils/diff*.ts`、`data/versions/`、`docs/`（本报告为首个 docs 文件）、任何模型/差异单元测试。

---

## 五、未实现功能清单

1. **记录级统一模型**：id、记录级 source/version/effectiveDate、扩展 status 枚举（revoked/merged/renamed 等）。
2. **RegionVersion 版本注册表**：版本列表、版本元信息（来源/发布日期/截止日期）、版本切换 API。
3. **年度快照机制**：按年度独立目录保存、禁止覆盖历史、快照 manifest 与校验和。
4. **RegionChange 变更模型 + 差异引擎**：六类变更识别、代码变更关联识别、待人工核验标记、审核状态。
5. **差异算法单元测试**（用户明确要求，当前为零）。
6. **独立适配器模块**：原始 JSON → 统一记录、统一记录 → 展示树（RegionNode）、未来 CSV/Excel 导入校验。
7. **RegionAudit 类型化**：审计结果 TS 模型 + 前端接入。
8. **三类代码标准建模**：codeStandard 枚举（民政部行政区划代码 / 统计局统计用区划代码 / 城乡分类代码）与记录级标注。
9. **原始数据按版本归档**：原始响应文件随版本保存并纳入版本控制（当前被 gitignore）。
10. **数据管理页面**（第五阶段范畴，依赖上述全部基础）。

---

## 六、数据模型存在的问题

1. **code 即身份，无稳定 id**：跨版本代码变更时无法保持区划身份连续性，直接阻碍第四阶段"代码变更不能简单当作新增+撤销"的要求。
2. **status 枚举过窄**：仅 active/missing，无法表达历史状态；审计脚本的 revoked 检查因此形同虚设。
3. **单文件覆盖式更新**：无快照隔离，一次误操作重抓即丢失历史版本（机制性风险，尚未发生）。
4. **原始数据未持久归档**：乡级原始响应被清洗丢弃（type 字段全空的根因之一），原始文件被 gitignore，克隆仓库者无法复核原始数据，只能重抓。
5. **版本标识硬编码**：`TABLE='Xzqh20251231'` 写死在抓取脚本，年度更新需改代码。
6. **空代码节点的 Map 键冲突隐患**：store 的 nodeMap/pathMap 以 code 为键，空串 `''` 也是键。当前仅 1 个 missing 节点（台湾省）无冲突；未来若出现多个空代码节点会互相覆盖。
7. **publishedAt 精度不足**：`'2026-01'` 仅到月，版本比较与溯源时建议精确到日。
8. **审计与模型脱节**：审计规则（.mjs）与类型定义（.ts）各自维护，无共享契约，易漂移。

---

## 七、现有数据兼容性分析

**当前链路完全兼容，可放心在此基础上演进：**

- 数据文件 `region-data.json` 的节点字段与 `RegionNode` 类型一一对应（实测县级/乡级样例字段为 code,name,level,parentCode,type,status,children）。
- meta 九字段与 `RegionMeta` 类型一致；stats 与重算结果一致（审计已验证）。
- 特殊结构（直辖市区县直挂省、省直辖县级代码第 3-4 位=90、不设区地级市乡级直挂地）在数据、类型、审计三方口径一致。
- 搜索索引（buildSearchIndex）、展示（ProvinceCard/RegionTree/RegionNode）、详情（RegionDetail）全部直接消费 RegionNode，无中间转换层——**这意味着引入统一记录模型时，必须提供"记录 → RegionNode 树"的适配输出，否则全链路受影响**。

**推荐演进路径（不破坏现状）**：统一记录模型作为"源"，RegionNode 树作为"展示投影"，由适配器从快照生成现有格式的 region-data.json（或运行时转换），前端展示/搜索代码可零改动或极小改动。

---

## 八、搜索功能受影响的风险

| 风险 | 等级 | 说明与对策 |
|------|------|-----------|
| 模型升级直接替换 RegionNode | **高** | buildSearchIndex/store/组件全部依赖 RegionNode 字段；若直接改类型将波及搜索、定位、详情、统计全链路。对策：保留 RegionNode 作为展示投影，适配器负责转换 |
| 引入 id 后索引键变化 | 中 | SearchEntry 以 code 为匹配与定位键（locate 用 `node-${code}` DOM id）；若改用 id 需同步改 locate/高亮/DOM id。对策：过渡期 code 与 id 并存 |
| 多版本切换时索引重建 | 中 | 当前索引在 loadDataset 时一次性构建（约 175ms/4.2 万节点）；版本切换需重建索引并清空 expanded/highlight 状态，否则出现跨版本脏定位。对策：切换时整体重置 store 状态 |
| 空代码/多 missing 节点 | 低 | 当前搜索索引跳过空代码节点（buildSearchIndex 的 `if (n.code)`），行为正确；但 nodeMap 的空串键隐患需在模型层用 id 根治 |
| 拼音索引性能 | 低 | 已有实测基线（索引 175ms、搜索 2.07ms/次），模型升级不应使索引构建退化为每次输入重算；保持"加载时一次预处理"架构即可 |

**结论**：只要采用"记录模型 + 展示投影适配器"的演进方式，现有搜索功能可完全不受影响；反之若原地修改 RegionNode，风险为高。

---

## 九、后续需要完成的开发任务（建议顺序）

1. **类型补齐**（src/types/）：`RegionRecord`（id/code/name/parentCode/level/source/version/effectiveDate/status/codeStandard）、`RegionVersion`、`RegionVersionData`（manifest）、`RegionChange`、`RegionAudit`/`AuditCheck`；status 扩展历史状态枚举；三类代码标准枚举。
2. **适配器模块**（src/utils/ 或 scripts/lib/）：原始 JSON → RegionRecord[]；RegionRecord[] → RegionNode 树（保证现有 region-data.json 格式可复现）；为两者编写单元测试（含特殊结构、资料暂缺、空乡级用例）。
3. **快照机制**：`public/data/versions/<version>/` 目录 + manifest.json（来源/发布日期/截止日期/校验和/节点数）；抓取脚本改为写入版本目录、禁止覆盖已存在版本；原始响应按版本归档并纳入 git。
4. **版本加载与切换**：store 支持按版本加载、切换时重建索引并重置展开/高亮状态；保持默认版本向后兼容。
5. **差异引擎 + 单元测试**：六类变更识别、代码变更关联（需官方变更依据输入）、待人工核验标记；单元测试覆盖新增/撤销/更名/改码/上级调整/级别变化。
6. **审计类型化与接入**：审计脚本输出对齐 RegionAudit 类型，供第五阶段管理页面消费。
7. **回归验证**：test-search 45 项 + UI 回归 13 项 + audit-data 全绿后，方可进入第三阶段页面开发。

---

## 十、是否具备进入第三阶段的条件

**不具备直接进入的条件。** 第三阶段（年度版本管理）要求"每年度独立保存、不覆盖历史、版本切换、版本比较、历史查询"，其全部前置基础（RegionVersion / RegionVersionData / 快照目录 / 版本加载）目前均未实现；第四阶段差异引擎所需的稳定 id 与历史 status 也未建模。

但**无需重新设计数据模型**：现有 RegionNode 的编码规范、层级口径、来源元信息、审计基础均正确且经过验证，作为展示投影层可完整保留。

### 最终结论

> ## ⚖️ 需要补齐部分第二阶段任务
>
> 按第九节顺序补齐：① 五个模型的 TS 类型与记录级字段 → ② 独立适配器 + 单元测试 → ③ 年度快照与原始数据归档 → ④ 版本加载切换。完成 ①②③ 后即可进入第三阶段（④ 可与第三阶段页面开发并行）；差异引擎（第四阶段）可在第三阶段中并行开发，但其单元测试必须先于"变更记录"页面完成。
>
> 本次审查未修改任何业务代码，仅新增本报告。