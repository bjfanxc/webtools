# 行政区划数据适配器测试报告（第二阶段 · 任务 2）

> 日期：2026-12-29 · 环境：Windows / Node v22.23.4 / npm · 测试数据：真实官方 2025 年末数据（Xzqh20251231，41,911 节点）
> 测试脚本运行方式：`node --experimental-strip-types`（无额外测试框架依赖）

## 一、执行命令与总览

| 命令 | 结果 | 说明 |
|------|------|------|
| `npm run test-adapters` | ✅ **275 通过 / 0 失败** | 4 个适配器测试文件（92 + 77 + 48 + 58） |
| `npm run test-models` | ✅ 79 通过 / 0 失败 | 第二阶段任务 1 模型测试回归 |
| `npm run test-search` | ✅ 45 通过 / 0 失败 | 搜索功能回归 |
| `npm run audit-data` | ✅ 通过 | 41,911 节点，统计一致 `true`；结论「通过（无结构性错误）」 |
| `npm run typecheck` | ✅ 通过 | `vue-tsc --noEmit -p tsconfig.app.json`，含适配器源码 |
| `npm run build` | ✅ 通过 | 1,750 模块；JS 1,440.73 kB（gzip 520.73 kB），CSS 384.09 kB（gzip 52.72 kB） |
| `npm run screenshot` | ✅ 13 / 13 通过 | UI 回归零控制台错误；5 种分辨率截图正常 |

`audit-data` 明细：检查 1/3/4/5/6/7/8/10 均 `pass`、检查 2 为 `warn`（台湾省空代码，官方资料暂缺）、检查 9 为 `info`（单快照无法判定已撤销区划）。适配器开发未改动审计脚本与原始数据，结论不变。

## 二、适配器测试文件明细

### 1. `tests/adapters/raw-data.adapter.test.ts` — 92 通过 / 0 失败

| 分组 | 验证内容 |
|------|----------|
| 真实数据全量转换 | 41,911 节点；省 34 / 地 333 / 县 2,845 / 乡 38,699 与声明一致；0 error / 0 warning，仅 1 条 info（台湾省 `RAW_CODE_MISSING`）；来源/版本原样保留 |
| 代码补零 | 北京 `11→110000`、石家庄 `1301→130100`；`rawCode` 保留原值；`codePadded` 标记；县 6 位/乡 9 位不补位 |
| 特殊结构 | 台湾省空代码/missing/无下级；香港/澳门 810000/820000 active；北京东城区 L3 直挂省级且下挂 L4；东莞 L2 直挂 32 个 L4；河南济源 419001 L3 直挂省级；8 个无乡级县级单位 `noTownshipData=true` |
| 乡级挂接 | 目标 2,849（2,845 县 + 4 不设区市）；命中 2,849；空数组 8（330383/350527/460202/460203/460204/460205/460302/460303）；缺失 0；孤立 0；挂接 38,699 |
| 全量一致性 | 逐节点遍历：`parentCode` 与父节点一致（0 错）；层级全部合法（含三种特殊跳级）；代码长度合法；非空代码无重复；全部乡级 `typeMissing=true` |
| 代码补零函数 | `normalizeOfficialCode` 正反例；县级不足 6 位、乡级不足 9 位报错（不伪造代码） |
| 异常不静默丢弃（真实北京样本变异） | 非法 level、非数字代码、重复代码、缓存键缺失/值非数组/孤立键、乡级名称缺失/代码长度非法/前缀不匹配/条目非对象、非法根结构、child 为 null、省级 type 缺失、多个空代码节点：均产生对应 `AdapterIssue`，合法兄弟节点保留，重复项跳过并报错 |

> 说明：异常分支用例均从真实官方原始树「北京市」节点克隆变异而来；主流程与全量校验全部使用完整真实数据，不用合成数据替代。

### 2. `tests/adapters/identity.test.ts` — 77 通过 / 0 失败

| 分组 | 验证内容 |
|------|----------|
| 哈希与 ID | `fnv1a64("hello")="a430d84680aabd0b"`、`fnv1a64("")="cbf29ce484222325"`、中文确定性；ID 格式 `rgn_[0-9a-f]{16}`；ID ≠ code |
| 身份键 | 非空代码键 `mca:L3:code:110108`；空代码键 `mca:L1:missing-code:100000:台湾省#33`；空代码同名不同序号键不同 |
| 首次/重复导入 | 新注册表两次解析 ID 一致；同一注册表再次解析 `existing-binding`、`created=false`、绑定数不增长 |
| 空代码节点 | `missing-code-hash` 策略；重复导入稳定；两个空代码节点 ID 不同、绑定独立 |
| 代码变更边界 | 110108→110199 **同名**仍生成新 ID（`code-hash`，`created=true`，绑定数 2），不自动沿用 |
| 显式映射（已核验） | `registerIdentityMapping` 复用旧 ID；新代码 `explicit-mapping`；`needsReview=false`；绑定数仍 1；绑定 keys 含新旧键；当前 code 更新、`firstSeenVersion` 保留、`lastSeenVersion` 更新；重复解析稳定；旧代码仍解析到同一 ID |
| 显式映射（pending） | 默认 `probable/pending`；解析 `needsReview=true` |
| 快照 | 序列化→JSON→恢复；恢复后绑定/映射数一致；映射仍生效；旧代码仍同一 ID |
| 错误边界 | 未知旧代码、新旧码相同、空 reason、`uncertain+verified`、新码已绑定其他记录、同码多级未指定 `fromLevel` 均抛错；指定 `fromLevel` 后可登记 |
| 代码标准隔离 | MCA 注册表解析 NBS 输入抛错；非法标准构造抛错 |
| 真实全量 | 41,911 条记录 ID 唯一（无哈希碰撞）；全部 `rgn_` 前缀、非空 code 均 `id≠code`；台湾省空代码获得确定性 ID；两次全量转换 41,911 个 ID 全部一致 |
| 适配器集成 | pending 映射：新版本沿用旧 ID；`explicitMappingResolved=1`、`pendingVerification=1`；产生 1 条 `IDENTITY_MAPPING_PENDING_REVIEW` warning；`metadata.identityMapping` 写入 pending/fromCode；原始码保留 |

### 3. `tests/adapters/region-tree.adapter.test.ts` — 48 通过 / 0 失败

| 分组 | 验证内容 |
|------|----------|
| 真实全量投影 | 41,911 入 / 41,911 出 / 跳过 0 / 问题 0；34 省；统计与声明一致；节点严格 7 字段（`children,code,level,name,parentCode,status,type`）；北京/东城区/东莞/济源/台湾/香港/龙港结构正确 |
| 空代码节点 | 1 个真实空代码根 + 2 个克隆空代码根（不同 id）共 3 个全部保留，0 错误，顺序保持，输出独立节点（无 Map 键冲突） |
| 顺序保持 | 根顺序、children 顺序严格跟随输入记录顺序 |
| 重复防护 | 重复 id → `TREE_DUPLICATE_ID` error、跳过；重复非空 code → `TREE_DUPLICATE_CODE` error、跳过、保留首次出现 |
| 孤立/非法根 | parentId 不存在 → `TREE_ORPHAN_NODE` error 且不输出；非省级 parentId=null → `TREE_NON_PROVINCE_ROOT` error 且不输出 |
| 循环防护 | A↔B 环两个节点各报 `TREE_CYCLE_DETECTED`；环子树 C 报 `TREE_UNREACHABLE_NODE`；全部不输出，仅合法根输出；`skipped=3` |
| parentCode 不一致 | `TREE_PARENT_CODE_MISMATCH` error；仍按 parentId 挂接、保留原字段 |
| 状态投影 | complete/partial → `active`；missing → `missing` |

### 4. `tests/adapters/adapter-roundtrip.test.ts` — 58 通过 / 0 失败

全管线耗时约 **0.3–0.5 秒**（原始树 + 乡级缓存 → 41,911 条记录 → 展示树；不同运行测得 307–498 ms）。

| 验收项（任务清单） | 结果 | 证据 |
|--------------------|------|------|
| 1. 2025 官方数据能转换为 RegionRecord[] | ✅ | 41,911 条；逐条 `validateRegionRecord` 全通过；source/version/effectiveDate/codeStandard 全量一致 |
| 2. RegionRecord[] 能重新生成 RegionNode[] | ✅ | 投影 41,911 节点、34 省，issues 0 |
| 3. 转换前后节点数量一致 | ✅ | 现有 41,911 = 投影 41,911 |
| 4. 代码一致 | ✅ | 逐节点字段比对 0 差异；`deepStrictEqual(projected, existing.provinces)` 通过 |
| 5. 名称一致 | ✅ | 同上；根顺序/名称完全一致 |
| 6. 层级一致 | ✅ | 同上 |
| 7. 父子关系一致 | ✅ | 逐节点 children 递归比对 0 差异；记录 `parentId` 全部可解析、根 34 全为省级、省级 parentId 全 null、非省级全非 null |
| 8. 特殊结构一致 | ✅ | 北京 L1→16 个 L3，东城区 L3→17 个 L4；东莞 L2→32 个 L4；济源 L3 直挂 410000；台湾末尾空代码 missing 0 子；空代码根仅 1 个；8 个无乡级县；龙港 active/0 子 |
| 9. 空代码节点不产生 Map 键冲突 | ✅ | 树测试多空代码节点保留；往返中空代码根唯一且无丢失 |
| 10. 相同数据重复转换稳定 ID | ✅ | 全新注册表：41,911 ID 逐一一致；快照逐字节一致；复用注册表：ID 一致、绑定数仍 41,911、记录内容完全一致 |
| 逐节点比较（非仅总数） | ✅ | 递归比较每个节点 6 字段 + 字段集合 + children 长度 + 每个子节点；差异 0；另加严格深度相等互证 |

**已知投影损失（明确记录，非缺陷）**：
- `RegionNode` 不包含 `id / parentId / source / sourceVersion / codeStandard / effectiveDate / completeness / metadata`（展示模型仅 7 字段；源记录完整保留这些字段）。
- `completeness='partial'`（8 个无乡级县级单位）投影为 `status='active'`；`completeness='missing'`（台湾省）投影为 `status='missing'`；源记录 `status` 恒为 `active`。
- `rawCode`、`codePadded` 等原始信息仅保存在 `RegionRecord.metadata`，展示树不保留。
- 上述损失不影响现有 `region-data.json` 的往返等价（逐节点 0 差异）。

## 三、测试数据与只读说明

- 使用真实官方文件：`scripts/xzqh_level3_raw.json`（三级树）、`scripts/townships-cache.json`（乡级缓存，2849 键 / 38,699 条）、`public/data/region-data.json`（仅取 meta 与作逐节点对照）。
- 测试不写入、不覆盖上述任何文件；未切换生产数据源、未改 UI/store/搜索。
- 异常输入测试通过 JSON 克隆真实样本（北京市/东城区/西城区/台湾省等）后变异字段构造，仍以真实全量数据为主流程。
- 开发者注意：`scripts/audit-data.mjs` 与 `scripts/screenshot.mjs` 会在 `reports/` 下刷新审计报告与截图，属回归命令的既有输出行为，不改动原始行政区划数据。

## 四、结论

- 适配器测试 **275 / 275 通过**；全量往返逐节点字段与父子关系 **0 差异**；特殊结构、空代码、重复转换稳定 ID 全部通过。
- 既有回归（模型 79、搜索 45、审计、类型检查、构建、UI 13）全部通过。
- 满足任务 2 准入条件：**新旧数据逐节点比对通过、现有全部回归测试通过**，可进入下一阶段（年度快照与版本管理）。
