# 第三阶段任务 3 开发报告：版本管理 UI

> 日期：2026-12-30 · 状态：已完成，全部验收通过
> 设计文档：[version-admin-design.md](./version-admin-design.md)

## 一、已完成内容

### 1. 只读版本管理页 `/versions`

- 新增 `src/views/VersionAdmin.vue`：注册表清单（年度/当前高亮/官方版本/状态标签/三时间/
  记录数/checksum 摘要/操作）、刷新注册表（只读）、legacy 兜底与刷新失败警告条、
  响应式（≤1200 精简列、≤860 卡片化）。
- 详情抽屉五 tab：概览（manifest 全字段 + 第四阶段差异比较占位按钮 + manifest 篡改红色警告）、
  文件与校验和（完整 SHA-256 + 复制）、归档溯源（data-archive 登记信息 + 不公开说明）、
  身份映射（按需加载 11MB + 缓存 + 审核/置信度分布 + pending 不自动 verified 说明）、
  完整性自检（快速/深度 + 逐项 pass/fail/skip + 字节/耗时）。
- 路由 `/versions`（meta 标题"版本管理 · 中国行政区划查询"）；直接落地该页时自动保证
  注册表与头部数据初始化。
- 头部切换器 popover 底部新增"版本管理 →"入口；管理页"切换查看"切换成功后跳回总览。

### 2. 自检服务（复用既有校验器，不重复造规则）

- 新增 `src/services/version-inspect.ts`：
  - `runIntegrityCheck`：快速 6 项 / 深度 10 项逐项结论；读取失败 fail + 依赖 skip；
    快速任一 fail → 深度 records 全 skip；records sha fail 但可解析时逐条校验独立运行；
    失败不抛断页面；统计实际下载字节与耗时。
  - `summarizeIdentityMap` / `fetchIdentitySummary`：结构校验复用第二阶段
    `RegionIdentityRegistry.fromSnapshot`（含键冲突），概览缓存、按需加载。
- 只读红线：页面与服务均不写注册表/数据文件；发布/归档/状态迁移说明走 CLI。

## 二、测试结果（全部通过）

| 命令 | 结果 |
|---|---|
| `npm run test-versions` | ✅ **135 / 0**（loader 47 + store 52 + inspect 36 新增） |
| `npm run test-snapshots` | ✅ 107 / 0 |
| `npm run test-adapters` | ✅ 275 / 0 |
| `npm run test-models` | ✅ 79 / 0 |
| `npm run test-search` | ✅ 45 / 0 |
| `npm run verify-snapshot` | ✅ 2025 版本 17/17 |
| `npm run typecheck` | ✅ 通过 |
| `npm run build` | ✅ 通过（7.0s） |
| `npm run screenshot` | ✅ **21/21**（新增管理页 4 项），零控制台错误 |

inspect 36 项要点：快速 6 项全 pass（真实 2025，下载 4.6MB/63ms 量级）；tree 同长度篡改 →
tree-sha fail 且结构项独立判定；tree/manifest 缺失 → fail+skip 链；深度 10 项全 pass
（下载 >26MB）；records 篡改 → records-sha fail、逐条校验独立运行、树比对不通过；
快速失败 → 深度全 skip；身份概览 41911 绑定 / 0 显式映射 / mca 标准 / 缓存命中 / 清缓存重读 /
空对象、空 keys、非法 schemaVersion 拒绝。

UI 回归新增：管理页列出 2025、当前版本高亮、快速自检"全部通过 · 6 项"、身份概览绑定数 41,911。

## 三、数据安全措施

1. `public/data/region-data.json`、2025 快照、注册表、身份映射、归档、抓取脚本零改动
   （verify-snapshot 17/17 复证）。
2. 管理页只读：无写注册表/数据文件路径；draft 不可加载、已发布不可修改的红线在页面文案与交互中体现。
3. manifest 与注册表校验和不一致时详情顶部红色"内容不可信"警告；自检失败逐项暴露。
4. 大文件按需：records 仅深度自检下载、identity-map 仅身份 tab 主动加载，默认零额外开销。
5. 未虚构数据：概览/清单/详情全部字段来自官方产物文件本体。

## 四、文件清单

**新增源码（2）**：`src/services/version-inspect.ts`、`src/views/VersionAdmin.vue`
**修改源码（2）**：`src/router/index.ts`（/versions 路由）、`src/components/layout/VersionSwitcher.vue`（管理入口链接）
**新增测试（1）**：`tests/versions/version-inspect.test.ts`（36 项）
**修改配置/脚本（2）**：`package.json`（test-versions 串联 inspect）、`scripts/screenshot.mjs`（+4 管理页回归项）
**新增文档（2）**：`docs/version-admin-design.md`、`docs/phase3-task3-report.md`
**回归自动刷新**：`reports/ui-regression.json`、截图（含 version-admin.png、version-admin-identity.png）
**明确未改动**：数据文件、抓取脚本、第二阶段模型/适配器、加载服务与版本 store 语义、总览页交互。

## 五、未完成（按节奏明确不做）

- 历史差异引擎＝第四阶段（管理页已预留比较按钮位）
- 地图可视化＝第五阶段；CSV/Excel 导入＝后续任务

## 六、结论

版本管理 UI 已落地：只读清单/详情/按需身份概览/快速与深度完整性自检全部经 135 项测试与
21 项 UI 回归验证，历史数据零影响。**具备进入第四阶段（历史差异引擎）的条件。**