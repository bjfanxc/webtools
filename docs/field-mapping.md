# 新旧模型字段映射（RegionNode ↔ RegionRecord 等）

> 第二阶段 · 任务 1 配套文档。**更新（任务 2）**：适配器已按本映射实现（`src/adapters/region/`），真实数据逐节点往返 0 差异，详见 [适配器设计](./region-adapter-design.md)。本文中「适配器尚未实现」等表述仅代表任务 1 时点。
> 原则：现有 `RegionNode` 展示链路零改动；映射是适配器的实现依据。

## 一、RegionNode → RegionRecord（展示节点 → 源记录）

| RegionNode 字段 | RegionRecord 字段 | 映射规则 |
|-----------------|-------------------|----------|
| `code` | `code` | 直传（MCA：省地县 6 位 / 乡级 9 位；空串保留） |
| `name` | `name` | 直传 |
| `level` | `level` | 直传（1/2/3/4） |
| `parentCode` | `parentCode` | 直传（省级=100000） |
| `type` | `type` | 直传（乡级为空串时置 `metadata.typeMissing: true`） |
| `status: 'active'` | `status: 'active'` + `completeness` | **一拆二**：记录状态=active；完整性按下方规则判定 |
| `status: 'missing'` | `status: 'active'` + `completeness: 'missing'` | 旧 missing 是"数据暂缺"而非"区划失效"，记录状态仍 active |
| `children` | （不映射） | 源记录不内嵌 children；树结构由 `parentId` 表达，展示树由适配器重建 |
| — | `id` | **新增**：导入时分配的稳定身份（建议 `rgn_` + 序号/哈希），跨版本不变；同一实体在后续版本复用同一 id，不得用 code 充当 |
| — | `parentId` | **新增**：父节点的 id（省级=null；父级资料暂缺无法关联时=null） |
| — | `source` | **新增**：取 `dataset.meta.source` |
| — | `sourceVersion` | **新增**：取 `dataset.meta.version`（如 Xzqh20251231） |
| — | `codeStandard` | **新增**：当前数据固定 `mca`；未来导入统计局数据时标 `nbs`，不得混入 mca 记录 |
| — | `effectiveDate` | **新增**：取 `dataset.meta.dataAsOf`（YYYY-MM-DD） |
| — | `metadata` | **新增**：`noTownshipData`（8 个无乡级县级单位）、`typeMissing`（乡级 type 空）、notes 等 |

### completeness 判定规则（旧 status 一拆二的细则）

| 情形 | status | completeness | metadata |
|------|--------|--------------|----------|
| 一般节点 | active | complete | — |
| 台湾省（官方资料暂缺，空代码） | active | missing | notes: 官方标注 |
| 龙港市/金门县/三亚各区/三沙各区（无乡级，官方真实建制） | active | partial | noTownshipData: true |
| 乡级节点 type 空（官方接口限制） | active | complete | typeMissing: true |

> 注意：乡级 type 空不影响 completeness（名称/代码/层级齐全），仅记 metadata。

## 二、RegionRecord → RegionNode（源记录 → 展示投影，未来适配器）

| RegionNode 字段 | 来源 |
|-----------------|------|
| code / name / level / parentCode / type | RegionRecord 同名字段直传 |
| status | `completeness === 'missing' ? 'missing' : 'active'`（投影回旧二值语义，保证现有 UI/搜索零改动） |
| children | 按 `parentId` 分组重建；排序保持官方顺序（适配器需保留导入序号） |

**兼容性保证**：投影结果与现有 `public/data/region-data.json` 结构逐字段一致，`buildSearchIndex`、store、ProvinceCard/RegionNode/RegionDetail 无需任何修改。

## 三、RegionMeta → RegionVersion（数据集元信息 → 版本注册条目）

| RegionMeta 字段 | RegionVersion 字段 | 规则 |
|-----------------|--------------------|------|
| `version` | `version` | 直传（Xzqh20251231） |
| `source` | `source` | 直传 |
| `sourceUrl` | `sourceUrl` | 直传 |
| `publishedAt` | `publishedAt` | 直传（YYYY-MM 兼容） |
| `dataAsOf` | `dataAsOf` | 直传 |
| `fetchedAt` | `importedAt` | 直传（ISO） |
| — | `id` | 新增：`ver_` + version 小写（如 ver_xzqh20251231） |
| — | `checksum` | 新增：对数据文件计算 sha256（快照落地时生成） |
| `stats` 合计 | `totalNodes` | 四级数量求和（当前 41911） |
| — | `status` | 新增：当前版本 published，历史版本 archived |
| `standard` / `codeRule` / `notes` | `description` | 合并为版本说明文本 |

## 四、数据文件 → RegionVersionData（快照元数据）

| RegionVersionData 字段 | 来源 |
|------------------------|------|
| versionId | RegionVersion.id |
| dataFile | 版本目录内标准化文件路径（未来：`data/versions/<version>/region-data.json`） |
| rawDataFile | 原始文件归档路径（当前原始文件：`scripts/xzqh_level3_raw.json`、`scripts/townships-cache.json`，后续按版本归档） |
| checksum | 数据文件 sha256 |
| recordCount | 节点总数（41911） |
| createdAt | 快照生成时间 ISO |

## 五、audit-data.mjs 产物 → RegionAudit

| 现有 JSON 字段 | RegionAudit 字段 | 规则 |
|----------------|------------------|------|
| generatedAt / dataFile / meta / declaredStats / recomputedStats / statsMatch / totalNodes / summary / checks / appendix | 同名 | **原样兼容**，现有产物直接通过校验（已测试验证） |
| — | auditId | 可选扩展：审计批次 id |
| — | versionId | 可选扩展：关联 RegionVersion.id |
| — | severity | 可选扩展：`overallAuditSeverity(checks)` 派生（当前=warn） |
| — | items | 可选扩展：`flattenAuditItems(checks)` 派生 |

## 六、状态语义对照（防混用速查）

| 旧 RegionNode.status | 新 RecordStatus | 新 DataCompleteness | 说明 |
|----------------------|-----------------|---------------------|------|
| active | active | complete / partial | 区划现行有效；partial 表示部分下级数据缺失 |
| missing | active | missing | 区划存在但官方资料暂缺，**不是撤销** |
| （无） | revoked / merged / historical | 任意 | 历史状态只能由跨版本比对+官方依据认定，单快照不得臆测 |
| （无） | — | — | renamed/code_changed 等是 ChangeType，不是记录状态 |