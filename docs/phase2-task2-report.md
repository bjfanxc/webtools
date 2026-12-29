# 第二阶段任务 2 开发报告：数据适配器与展示投影

> 日期：2026-12-29 · 状态：已完成并通过全量回归 · 未提交 Git（按项目约定不自动提交）
> 详细设计：[region-adapter-design.md](./region-adapter-design.md) · 测试明细：[region-adapter-test-report.md](./region-adapter-test-report.md)

## 一、本次完成内容

### 1. 适配器体系（`src/adapters/region/`，7 个文件，约 1,800 行）

- **RawDataAdapter**：官方三级树 + 乡级缓存 → `NormalizedRawNode[]`（完整四级树）
  - 代码补零（省 2→6、地 4→6；县 6 位、乡 9 位严格校验，不伪造代码）
  - 保留原始代码/级别/类型（`rawCode/rawLevel/rawType`）
  - 识别「资料暂缺」/空代码（台湾省）→ `code=''`、`status='missing'`、`metadata.missingCode`
  - 建立 `parentCode`；校验代码前缀一致性（含直辖市/省直辖县级 90 段/不设区地级市）
  - 挂接乡级：2,849 个目标父级全部命中，挂接 38,699 个乡级；8 个官方空数组标记 `noTownshipData`；缓存缺失/非法/孤立键/条目异常全部显式告警或报错
  - 重复非空代码显式报错并跳过，不静默保留重复身份
- **稳定身份机制（`identity.ts`）**
  - `RegionIdentityRegistry` + FNV-1a 64 位确定性 ID（`rgn_` + 16 hex，永不用 code 充当 id）
  - 非空代码身份键 `标准:L级别:code:代码`；空代码身份键含父代码/名称/序号
  - 重复导入一致、同注册表幂等；真实数据 41,911 个 ID 唯一
  - 代码变更**不因同名自动沿用**旧 ID；必须 `registerIdentityMapping()` 显式登记（含生效版本、依据、置信度、审核状态）；pending/uncertain 解析结果标记 `needsReview` 并由适配器写入 warning + metadata
  - 注册表快照 `toSnapshot()/fromSnapshot()` 支持跨版本复用与 JSON 持久化
- **RegionRecordAdapter**：`NormalizedRawNode[]` → `RegionRecord[]`
  - 扁平先序 41,911 条；`parentId` 递归建立；`source/sourceVersion/codeStandard/effectiveDate` 由官方 meta 注入
  - `status`（active）与 `completeness`（missing 1 / partial 8 / complete 41,902）分离
  - 原始字段与标志写入 `metadata`；逐条调用任务 1 的 `validateRegionRecord`，0 失败
- **RegionTreeAdapter**：`RegionRecord[]` → `RegionNode[]`
  - 以 `id` 建索引（空代码安全）；按 `parentId` 建树并保持官方顺序
  - 严格输出 RegionNode 七字段；`status` 由 completeness 投影（missing→missing，其余→active）
  - 重复 id/重复非空 code、孤儿、非省级根、环及环子树、parentCode 不一致均显式报错并防护
- **统一出口** `index.ts` 与只读加载库 `scripts/lib/region-data-adapter.ts`（`loadOfficialRawFiles` / `runAdapterPipeline`，不写文件）

### 2. 测试（`tests/adapters/`，5 个文件，约 1,095 行）

- 新增命令 `npm run test-adapters`：**275 通过 / 0 失败**
  - RawDataAdapter 92、稳定身份 77、RegionTreeAdapter 48、全量往返 58
- 全量往返：`真实原始数据 → 41,911 RegionRecord → 41,911 RegionNode`，与现有 `public/data/region-data.json` **逐节点字段 + 父子关系 0 差异**，并额外通过严格 `deepStrictEqual`
- 异常分支测试均由真实官方节点克隆变异构造，不静默丢弃、均有显式 issue 断言

### 3. 文档

- `docs/region-adapter-design.md`：架构、流程、字段映射、稳定 ID 机制、特殊结构规则、转换损失、测试结果、第三阶段快照接入方案
- `docs/region-adapter-test-report.md`：命令总览、各测试文件明细、10 项验收对照、测试数据只读说明
- `docs/phase2-task2-report.md`：本报告
- `docs/data-model.md`、`docs/field-mapping.md`：顶部补充「任务 2 已实现适配器」更新说明，避免旧时点表述误导

## 二、验证结果

| 命令 | 结果 |
|------|------|
| `npm run test-adapters` | ✅ 275 / 0（92 + 77 + 48 + 58） |
| `npm run test-models` | ✅ 79 / 0 |
| `npm run test-search` | ✅ 45 / 0 |
| `npm run audit-data` | ✅ 通过：41,911 节点，统计一致，结论「通过（无结构性错误）」 |
| `npm run typecheck` | ✅ 通过 |
| `npm run build` | ✅ 通过（1,750 模块） |
| `npm run screenshot` | ✅ 13 / 13，零控制台错误，5 分辨率截图正常 |

真实数据管线摘要：省 34 / 地 333 / 县 2,845 / 乡 38,699；缺失代码 1（台湾省）；无乡级县级 8；乡级缓存缺失 0、孤立 0；error 0、warning 0、info 1；全管线约 0.3–0.5 秒。

## 三、修改文件清单

### 新增（源码 7）

- `src/adapters/region/types.ts`
- `src/adapters/region/identity-types.ts`
- `src/adapters/region/identity.ts`
- `src/adapters/region/raw-data.adapter.ts`
- `src/adapters/region/region-record.adapter.ts`
- `src/adapters/region/region-tree.adapter.ts`
- `src/adapters/region/index.ts`

### 新增（测试 5）

- `tests/adapters/_harness.ts`
- `tests/adapters/raw-data.adapter.test.ts`
- `tests/adapters/identity.test.ts`
- `tests/adapters/region-tree.adapter.test.ts`
- `tests/adapters/adapter-roundtrip.test.ts`

### 新增（脚本库 1）

- `scripts/lib/region-data-adapter.ts`

### 新增（文档 3）

- `docs/region-adapter-design.md`
- `docs/region-adapter-test-report.md`
- `docs/phase2-task2-report.md`

### 修改（3）

- `package.json`：新增 `test-adapters` 脚本（其余内容未动）
- `docs/data-model.md`、`docs/field-mapping.md`：仅顶部补充任务 2 实现状态说明

### 回归命令自动刷新（非业务改动）

- `reports/data-audit.json`、`reports/data-audit.md`（`npm run audit-data` 的既有输出，含新 `generatedAt`）
- `reports/ui-regression.json`、`reports/screenshots/*.png`（`npm run screenshot` 的既有输出）

### 明确未修改

- `public/data/region-data.json`（生产数据源未替换，原样保留）
- `scripts/xzqh_level3_raw.json`、`scripts/townships-cache.json`（原始数据只读）
- `scripts/fetch-regions.mjs`、`scripts/audit-data.mjs`
- `src/stores/region.ts`、`src/utils/search.ts`、`src/utils/pinyin.ts`、`src/types/region.ts` 等任务 1 模型文件
- 所有页面组件与样式（`src/components/` 当前未提交 diff 来自上一轮 UI 视觉重构，本次未触碰）
- 未新增任何第三方依赖、未修改 UI、未开发版本管理页面/年度快照/差异引擎

## 四、如何使用

```ts
import {
  adaptRawData,
  adaptRawToRecords,
  adaptRecordsToTree,
  RegionIdentityRegistry,
  CodeStandard,
} from '@/adapters/region';

const raw = adaptRawData(rawTree, { townships, source: meta });
const { records, registry, issues } = adaptRawToRecords(raw.provinces, {
  source: meta.source,
  sourceVersion: meta.version,
  effectiveDate: meta.dataAsOf,
});
const { provinces } = adaptRecordsToTree(records);
```

脚本/测试可直接使用只读管线：

```ts
import { runAdapterPipeline } from '../scripts/lib/region-data-adapter.ts';
const result = runAdapterPipeline(); // 不写文件
// result.raw / result.recordResult / result.tree / result.issues
```

跨版本身份延续：

```ts
const registry = RegionIdentityRegistry.fromSnapshot(prevSnapshot); // 或复用上一版本 registry
registry.registerIdentityMapping({ fromCode, toCode, effectiveVersion, reason, ... });
const next = adaptRawToRecords(nextRaw.provinces, { ..., registry, version: nextVersion });
```

## 五、未完成内容（按任务边界明确不做）

- 年度快照目录、原始文件归档、`RegionVersion/RegionVersionData` 落地、版本切换（第三阶段）
- 版本差异比较引擎与 `RegionChange` 自动生成（第四阶段）
- 数据管理页面与导入界面（第五阶段）
- 生产数据源切换（本次仅用独立测试证明兼容，现有页面继续读取 `region-data.json`）
- CSV/Excel 导入解析器（设计已预留，后续实现）

## 六、结论

适配器体系与稳定身份机制已完整落地；真实 2025 官方数据全量往返**逐节点 0 差异**、所有既有回归通过、受保护业务代码与原始数据零改动，**具备进入下一阶段（年度版本管理/快照机制）的条件**。
