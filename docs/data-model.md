# 统一行政区划数据模型说明（第二阶段 · 任务 1）

> 版本：2026-12-29 · 状态：类型定义 + 基础校验 + 单元测试已交付
> **更新（第二阶段任务 2）**：适配器体系已实现（`src/adapters/region/`），完成「官方原始数据 → RegionRecord[] → RegionNode[]」全量往返验证；详见 [适配器设计](./region-adapter-design.md) 与 [适配器测试报告](./region-adapter-test-report.md)。本文中「适配器尚未实现 / 后续任务」等表述仅代表任务 1 时点，模型定义与校验规则本身未变。
> 配套文档：[新旧模型字段映射](./field-mapping.md) · [第二阶段实现审查](./phase2-implementation-review.md)

## 一、设计原则

1. **展示与源数据解耦**：现有 `RegionNode`（`src/types/region.ts`）继续作为**展示树投影**，store、搜索索引、拼音、详情、展开折叠全部不变。新模型是版本化的**源记录**，二者通过未来的适配器衔接（本次不实现适配器）。
2. **id 与 code 分离**：`id` 是内部稳定身份标识，跨年度版本不变；`code` 是官方代码，可能随年度调整变化。**id 绝不能直接用 code 充当**（校验器强制 `id !== code`）。这是第四阶段"代码变更≠新增+撤销"关联识别的基础。
3. **状态四维分离**（不混用）：

| 维度 | 类型 | 取值 | 回答的问题 |
|------|------|------|-----------|
| 当前记录状态 | `RecordStatus` | active / revoked / merged / historical | 这个区划现在还存在吗？ |
| 数据完整性状态 | `DataCompleteness` | complete / partial / missing | 我们手上的数据全不全？ |
| 历史变更类型 | `ChangeType` | created / revoked / renamed / code_changed / parent_changed / level_changed / merged / split / uncertain | 两个版本之间发生了什么？ |
| 变更审核状态 | `VerificationStatus` | pending / verified / rejected | 这条变更关联核实了吗？ |

   例：台湾省 = `status: active` + `completeness: missing`（区划存在，官方资料暂缺）；龙港市 = `status: active` + `completeness: partial` + `metadata.noTownshipData: true`（无乡级属官方真实建制）。旧模型把两者都塞进 `status: active|missing`，新模型彻底分开。
4. **三种代码标准严格区分**（`CodeStandard`）：
   - `mca` 民政部行政区划代码：省/地/县 6 位、乡级 9 位（当前数据即此标准）；
   - `nbs` 国家统计局统计用区划代码：12 位，不同体系，不可混拼；
   - `urban_rural` 城乡分类代码：3 位（111/112/121/122/123/210/220），是城乡属性而非区划身份。
   每条记录必须声明 `codeStandard`，校验器按标准+级别验证代码长度格式。
5. **不假设一对一变更**：`RegionChange.oldRecordId/newRecordId` 类型为 `string | string[] | null`，支持合并（N→1）、拆分（1→N）、新增（0→1）、撤销（1→0）。
6. **零新增依赖**：全部为 TypeScript 类型 + 纯函数校验，无第三方库、无 Vue 耦合，Node 可直接测试。

## 二、文件清单

| 文件 | 内容 |
|------|------|
| `src/types/region-standard.ts` | CodeStandard 枚举、标签/说明、长度规则 `expectedCodeLength` / `isValidCode` / `isKnownUrbanRuralCode` |
| `src/types/region-record.ts` | RegionRecord、RecordStatus、DataCompleteness、RegionRecordMetadata、NATIONAL_ROOT_CODE |
| `src/types/region-version.ts` | RegionVersion、RegionVersionData、VersionStatus |
| `src/types/region-change.ts` | RegionChange、ChangeType、RelationConfidence、VerificationStatus、ChangeEvidence、EvidenceKind、RecordRef |
| `src/types/region-audit.ts` | RegionAudit、AuditCheck、AuditItem、AuditSummary、AuditAppendix、AuditSeverity |
| `src/utils/model-validation.ts` | 五个模型的运行时校验 + `overallAuditSeverity` / `flattenAuditItems` |
| `scripts/test-models.ts` | 79 项单元测试（`npm run test-models`） |

原有 `src/types/region.ts`（RegionNode 等 7 个类型）**一字未动**。

## 三、模型关系

```
RegionVersion (版本注册表)
  │  id ◄──────────────┐
  │  1                  │ versionId
  ▼                    │
RegionVersionData (快照元数据: dataFile / rawDataFile / checksum / recordCount)
  │
  │  一个版本包含 N 条记录（记录的 sourceVersion 指向版本）
  ▼
RegionRecord (源记录: id 稳定身份 / code 官方代码 / status / completeness)
  │  parentId ──► RegionRecord.id   (树结构由 parentId 表达，不再内嵌 children)
  │
  │  oldRecordId / newRecordId（string | string[] | null）
  ▼
RegionChange (跨版本变更: oldVersion ─► newVersion, evidence, 审核状态)

RegionAudit (审计结果) ── versionId ──► RegionVersion
  └─ 兼容现有 reports/data-audit.json（扩展字段可选）

RegionNode (展示树投影, 现有系统继续使用)
  └─ 未来由适配器从 RegionRecord[] 生成；本次不实现、不接线
```

关键关系说明：
- **RegionVersion 1 : N RegionVersionData**（一个版本一份快照元数据；rawDataFile 支持多原始文件）。
- **RegionVersion 1 : N RegionRecord**（通过 `sourceVersion` 关联；同一实体跨版本共享 `id`）。
- **RegionRecord 自关联**：`parentId` 指向父记录 id（省级为 null，parentCode=100000 虚拟根）。
- **RegionChange N : N RegionRecord**：合并/拆分通过数组引用表达多对一/一对多；`uncertain` 类型 + `relationConfidence: uncertain` + `verificationStatus: pending` 表达"待人工核验"。
- **RegionAudit** 与现有审计脚本产物**结构兼容**：现有 JSON 可直接通过 `validateRegionAudit`；`auditId/versionId/severity/items` 为可选扩展，可由 `overallAuditSeverity()` / `flattenAuditItems()` 派生。

## 四、变更基数规则（校验器强制）

| changeType | oldRecordId | newRecordId | 附加规则 |
|------------|-------------|-------------|----------|
| created | null | 1 个 | — |
| revoked | ≥1 | null | — |
| merged | ≥2（数组） | 恰 1 | 多对一 |
| split | 恰 1 | ≥2（数组） | 一对多 |
| renamed / code_changed / parent_changed / level_changed | 恰 1 | 恰 1 | code_changed 新旧码必须不同；renamed 新旧名必须不同 |
| uncertain | 任意 | 任意（至少一侧非空） | confidence=uncertain 时不得直接 verified |

## 五、基础校验规则摘要（utils/model-validation.ts）

- **RegionRecord**：id 非空且 ≠ code；name 非空；level ∈ 1..4；code 按 codeStandard+level 校验长度格式；**空代码 ⇒ completeness 必须为 missing**；省级 parentCode=100000 且 parentId=null；非省级 parentId 不得为 null（父级资料暂缺除外）；effectiveDate 为 YYYY-MM-DD；status/completeness 枚举合法。
- **RegionVersion**：checksum 为 sha256（64 位 hex）；publishedAt 支持 YYYY-MM / YYYY-MM-DD；dataAsOf 为 YYYY-MM-DD；totalNodes 非负整数；status ∈ draft/published/archived。
- **RegionVersionData**：rawDataFile ∈ string / string[] / null；recordCount 非负整数。
- **RegionChange**：见第四节基数规则；evidence[].kind 枚举合法；oldVersion/newVersion 非空。
- **RegionAudit**：checks[].count === items.length；severity ∈ error/warn/info/pass；summary/appendix 结构完整；可选扩展字段合法。

## 六、边界与后续

**本次已交付**：类型定义、状态枚举分离、基础校验、79 项单元测试、模型文档、字段映射文档。

**本次不做（后续任务）**：
- 原始 JSON → RegionRecord 适配器、RegionRecord → RegionNode 投影适配器（任务 2）；
- 年度快照目录与版本注册表落地（第三阶段）；
- 差异比较引擎与变更记录生成（第四阶段）；
- 数据管理页面（第五阶段）。

**已知限制**：
- 校验为单记录级，不做跨记录引用解析（parentId 是否真实存在等由适配器/审计负责）；
- RegionVersion.checksum 要求 sha256，现有数据文件尚未生成校验和（快照落地时补充）；
- 现有 `audit-data.mjs` 未改动，其产物天然兼容 RegionAudit；未来接入前端时再类型化输出。