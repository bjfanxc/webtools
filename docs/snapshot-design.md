# 年度行政区划数据快照机制设计（第三阶段 · 任务 1）

> 版本：2026-12-29 · 状态：已实现并通过 107 项快照测试 + 全量回归
> 配套：[开发报告](./phase3-task1-report.md) · [数据模型说明](./data-model.md) · [适配器设计](./region-adapter-design.md)

## 1. 目标与数据流

建立可靠的年度数据快照系统，全程复用第二阶段适配器，不重复实现：

```
官方原始数据（scripts/xzqh_level3_raw.json + townships-cache.json，只读）
  → RawDataAdapter（adaptRawData：补零/挂接乡级/问题报告）
  → RegionRecord[]（adaptRawToRecords：稳定身份 + 逐条模型校验）
  → RegionNode[]（adaptRecordsToTree：防重复/孤立/环）
  → 数据校验（完整性/模型/数量/父子/统计/与现有数据源交叉核对）
  → 临时目录构建（versions/.staging-*）
  → SHA-256（每个文件）
  → manifest.json
  → 原子发布（rename → versions/<年度>/）
  → 注册版本（registry/versions.json，最后一步）
```

实现位置：

| 层 | 文件 | 职责 |
|---|---|---|
| 类型 | `src/types/region-snapshot.ts` | Manifest / 注册表 / 文件条目类型（扩展第二阶段 `RegionVersion`，不另造模型） |
| 纯校验 | `src/utils/snapshot-validation.ts` | manifest 结构、注册表规则、记录集合、投影树逐节点比对（无 Node 依赖，可独立测试） |
| 构建器 | `scripts/lib/snapshot-builder.ts` | SnapshotBuilder：构建/防覆盖/原子发布/注册/独立校验/恢复/状态迁移 |
| CLI | `scripts/build-snapshot.ts`、`scripts/verify-snapshot.ts` | `npm run build-snapshot` / `npm run verify-snapshot` |
| 测试 | `tests/snapshots/` | 纯校验 29 项 + 集成 78 项（沙箱内用真实官方数据） |

## 2. 目录结构

```
public/data/
├── region-data.json              # 现有页面数据源（只读，绝不修改）
├── versions/
│   └── 2025/
│       ├── manifest.json         # 版本清单
│       ├── region-records.json   # RegionRecord[]（41911 条，21.6MB）
│       └── region-tree.json      # RegionNode[]（省级数组，4.9MB）
└── registry/
    ├── versions.json             # 版本注册表
    └── identity-map.json         # 身份注册表快照（IdentityRegistrySnapshot）
data-archive/
└── 2025/                         # 官方原始归档（public 之外，不对外公开）
    ├── xzqh_level3_raw.json
    ├── townships-cache.json
    └── source-info.json          # 来源 meta + 归档时间 + 校验和
```

**原始归档公开性评估**：原始接口响应含完整接口字段与抓取痕迹，不属于页面展示所需，
故归档放在 `data-archive/`（项目根、`public/` 之外）——Vite dev/build 均不会 serve 该目录，
不默认公开。manifest 中仅登记归档路径与 SHA-256（`archiveFiles`），供独立校验溯源。
归档随 Git 仓库保存（与 `scripts/` 下原始文件一致），满足"每个版本保留原始数据及来源"。

## 3. Manifest 模型

`SnapshotManifest extends RegionVersion`（第二阶段模型），因此 manifest 本身可直接通过
`validateRegionVersion` 校验。字段：

| 字段 | 说明 |
|---|---|
| `id` | 版本内部 id（`ver_xzqh20251231`） |
| `versionId` | 版本目录标识（4 位年度，如 `2025`） |
| `version` | 官方版本号（`Xzqh20251231`） |
| `source` / `sourceUrl` | 官方来源机构与地址 |
| `publishedAt` | **官方发布日期**（2026-01，来自官方 meta） |
| `dataAsOf` | **数据截止日期**（2025-12-31） |
| `importedAt` | **本地实际导入时间**（ISO 8601，构建时刻） |
| `checksum` | 主数据文件 region-records.json 的 SHA-256 |
| `recordCount` / `totalNodes` | 记录数（两者相等，记录与投影节点一一对应） |
| `levelStats` | 四级数量（由记录实际重算，不允许写死） |
| `adapterVersion` | 适配器体系版本（2.0.0） |
| `schemaVersion` | 快照结构版本（1） |
| `validationStatus` | 构建时校验结论（passed/failed） |
| `files` | 数据文件清单：`{file, role(records/tree), sha256, bytes}` |
| `archiveFiles` | 原始归档清单：`{path, originalPath, sha256, bytes}` |
| `status` / `description` | 版本状态与说明 |

三个时间语义严格区分，校验器强制格式（publishedAt 为 YYYY-MM 或 YYYY-MM-DD，
dataAsOf 为 YYYY-MM-DD，importedAt 为可解析 ISO 时间）。

## 4. 防覆盖与原子发布（核心安全机制）

1. **目录已存在 → 拒绝**：`buildSnapshot` 先检查 `versions/<versionId>/`，存在即抛
   `VERSION_EXISTS`，无论其状态；没有任何 API 提供"覆盖"选项。
2. **注册表重复 → 拒绝**：同 `versionId` 或同官方版本号已登记即拒绝（防止换目录重复导入同一官方版本）。
3. **已发布版本数据不可修改**：构建器只新建目录；状态迁移（`updateVersionStatus`）只改
   注册表元数据，绝不触碰数据文件；`published → draft` 被禁止。
4. **临时目录构建**：`versions/.staging-<年度>-<随机>/` 内写数据、算校验和、写 manifest，
   内含 `.staging.json` 构建标记。点前缀目录不会被 `listVersionDirs` 当作版本。
5. **原子发布**：全部校验通过后删除构建标记，`fs.renameSync` 将临时目录改名为正式目录
   （同卷 rename，原子）；发布瞬间再次检查目标不存在。
6. **失败不注册**：注册表写入是最后一步；此前任何失败 → 清理临时目录、不产生注册条目、
   不触碰既有版本与归档。
7. **中断恢复**：
   - 遗留 `.staging-*` → `cleanupStaging()`（CLI `--clean-staging`）；
   - "目录已发布但注册表写入前中断" → `repairRegistry()`（CLI `--repair`）：仅接受
     **独立校验完全通过**的版本目录重新登记，不修改任何数据文件。
8. **注册表/身份文件原子写**：临时文件 + rename，避免半截 JSON。
9. **归档防覆盖**：`data-archive/<年度>/` 已存在时，仅当逐文件 SHA-256 与当前原始文件
   完全一致才复用；不一致抛 `ARCHIVE_CONFLICT`，绝不覆盖历史归档。

## 5. 版本注册表

`public/data/registry/versions.json`：

```json
{
  "schemaVersion": 1,
  "updatedAt": "…",
  "defaultVersionId": "2025",
  "versions": [
    {
      "id": "ver_xzqh20251231", "versionId": "2025", "version": "Xzqh20251231",
      "source": "…", "sourceUrl": "…",
      "publishedAt": "2026-01", "dataAsOf": "2025-12-31", "importedAt": "…",
      "checksum": "<records sha256>", "totalNodes": 41911,
      "status": "published", "description": "…",
      "manifestPath": "data/versions/2025/manifest.json",
      "manifestChecksum": "<manifest.json sha256>"
    }
  ]
}
```

- 状态支持 `draft / published / archived`；迁移规则：draft→published、published→archived、
  archived→published（published→draft 禁止）。
- **默认版本只能指向 published**：`defaultVersionId` 取 published 中 `dataAsOf` 最新者；
  无 published 时为 null。校验器强制该规则。
- `manifestPath` 相对 `public/`，前端未来可直接 `fetch('/data/registry/versions.json')`。
- `manifestChecksum` 钉住 manifest 内容，篡改 manifest 会被独立校验发现。

## 6. 历史身份映射

复用第二阶段 `RegionIdentityRegistry` 快照机制，文件即 `IdentityRegistrySnapshot`
（schemaVersion/codeStandard/bindings/mappings），不另造结构：

- **稳定 ID 全量保存**：bindings 含全部 41911 个 `rgn_` 身份（identityKey、首末见版本、历史键集合）。
- **显式代码变更关联**：mappings 保留 oldCode/newCode、生效版本、依据 reason、
  relationConfidence、verificationStatus、officialEvidence。
- **只增不改不删**（`mergeIdentitySnapshots`）：
  - 同 id 的 identityKey 与历史不一致 → 冲突报错；
  - 身份键已属于其他 id → 拒绝改绑；
  - 历史映射原样保留，**绝不把 pending/rejected 自动升级为 verified**；
  - firstSeenVersion 保留历史值，lastSeenVersion 取较新者。
- 同名不等于同身份：代码变更仍必须 `registerIdentityMapping()` 显式登记（第二阶段规则不变）。

## 7. 独立复现校验

`verifySnapshot(root, versionId)`（CLI `npm run verify-snapshot [年度|--all]`）
不依赖构建过程，全部从磁盘重新读取：

1. manifest 存在、可解析、结构校验（含 RegionVersion 共有字段）；
2. 每个数据文件：存在性 + 重算 SHA-256 + 字节数；
3. 记录：数量与 manifest 一致、逐条 `validateRegionRecord`、id/代码唯一、父子关系、
   levelStats 重算一致；
4. 投影树：逐节点与记录比对（数量/代码/名称/级别/父代码），防环防孤立；
5. 归档文件：存在性 + SHA-256；
6. 注册表：条目存在、checksum 一致、manifestChecksum 防篡改、元信息一致；
7. 身份映射：覆盖全部记录 id。

2025 快照实测 **17/17 项检查通过**。

## 8. 后续版本切换接口（预留，本任务不实现页面）

> 更新（2026-12-29 任务 2）：该接口已落地为 `src/services/version-loader.ts` +
> `src/stores/version.ts` + 头部版本切换器，见 [version-loading-design.md](./version-loading-design.md)。
> 下文为任务 1 当时的预留说明。

前端接入只需三步（均为只读 fetch，现有页面数据源不受影响）：

```ts
// 1. 读注册表，取默认（或用户选择的）已发布版本
const reg = await fetch('/data/registry/versions.json').then(r => r.json());
const entry = reg.versions.find(v => v.versionId === reg.defaultVersionId);

// 2. 读该版本 manifest 与投影树
const manifest = await fetch(`/${entry.manifestPath}`).then(r => r.json());
const provinces = await fetch(`/data/versions/${entry.versionId}/region-tree.json`).then(r => r.json());

// 3. 交给现有 store（RegionNode[] 与现有 region-data.json 的 provinces 完全同构，
//    往返一致性已在第二阶段逐节点验证）——搜索索引/展开折叠/详情零改动。
```

年度更新流程（未来每年 1 月）：
`npm run fetch-data`（改 TABLE 常量重抓）→ `npm run build-snapshot`（自动取 dataAsOf 年份，
新建 `versions/<新年>/`，历史版本不动）→ `npm run verify-snapshot` → 前端切换默认版本。

## 9. 已知边界

- `identity-map.json` 含全量绑定（约 11MB），随版本数增长；未来可拆分为
  "映射历史（小）+ 绑定索引（按需加载）"，本阶段保持与第二阶段快照机制完全一致。
- 快照文件会随 `vite build` 复制到 dist（public 目录特性）；页面当前不加载它们，无运行时开销。
- 差异比较引擎（第四阶段）将基于两个版本的 `region-records.json` 与 identity-map 实现，
  本任务未实现。