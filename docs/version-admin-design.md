# 版本管理 UI 设计（第三阶段 · 任务 3）

> 版本：2026-12-30 · 状态：已实现并通过 135 项版本测试 + 21 项 UI 回归
> 配套：[开发报告](./phase3-task3-report.md) · [版本加载设计](./version-loading-design.md) · [快照机制设计](./snapshot-design.md)

## 1. 定位与红线

只读管理页（路由 `/versions`，App 外壳内）：**清单 / 详情 / 完整性自检 / 切换入口**。
静态站点无写后端，因此**不做浏览器端写注册表**：发布、归档、状态迁移仍走 CLI
（`build-snapshot` / 状态迁移命令），守住"已发布版本数据不可修改、状态迁移仅改注册表元数据"。
页面不虚构任何数据：全部字段来自注册表 / manifest / 身份映射文件本体。

## 2. 页面结构

- **头部**：标题 + 只读边界说明 + 注册表更新时间 + "刷新注册表"（只读重 fetch）。
- **清单表**：年度（当前高亮 + 标签）/ 官方版本号 / 状态标签（published/archived/draft）/
  三时间（数据截止、官方发布、本地导入）/ 记录数 / records checksum 摘要 /
  操作（详情、自检、切换查看）。draft 行"切换查看"禁用；表尾注明默认版本规则与不可修改红线。
  响应式：≤1200 隐藏数量与校验和列；≤860 行转 flex 换行卡片、表头隐藏。
- **详情抽屉**（560px，五个 tab）：
  1. 概览：manifest 全字段（id/年度/官方版本/来源链接/三时间/状态/构建期结论/记录数/四级统计/
     适配器与 schema 版本/说明）+ 预留"与当前版本比较（第四阶段）"禁用按钮；
     manifest SHA-256 与注册表不一致时顶部红色警告"内容不可信"。
  2. 文件与校验和：files 逐条（file/role/字节数/完整 SHA-256 + 复制）。
  3. 归档溯源：archiveFiles 逐条（归档路径/原始来源/SHA-256/字节数）+ 说明归档位于
     data-archive/（public 之外不公开，随 Git 保存）。
  4. 身份映射：**按需**加载 identity-map.json（约 11MB，结果缓存）→ 绑定数/显式映射数/
     多身份键数/代码标准 + 审核状态与置信度分布 + "pending 绝不自动 verified"说明。
  5. 完整性自检：快速/深度模式 + 逐项 pass/fail/skip 报告 + 下载字节/耗时。
- **入口整合**：头部版本切换器 popover 底部"版本管理 →"链接；管理页"切换查看"=
  switchVersion 成功后跳回总览。

## 3. 自检服务（src/services/version-inspect.ts）

`runIntegrityCheck(entry, client, baseUrl, mode)` 逐项结论、失败不抛断页：

| 项 | 快速 | 深度 | 依据 |
|---|---|---|---|
| entry 注册表条目结构 | ✔ | ✔ | validateRegionVersion + manifestChecksum 格式 |
| manifest-sha | ✔ | ✔ | SHA-256(bytes) === entry.manifestChecksum |
| manifest-struct | ✔ | ✔ | validateSnapshotManifest + versionId/id/checksum 交叉 + validationStatus=passed |
| tree-bytes / tree-sha | ✔ | ✔ | manifest.files[tree] 钉住值 |
| tree-struct | ✔ | ✔ | validateTreeAgainstManifest |
| records-bytes / records-sha | — | ✔ | manifest.files[records] + entry.checksum |
| records-model | — | ✔ | validateSnapshotRecords（逐条模型/唯一/父子/统计）+ 数量 |
| tree-records | — | ✔ | validateSnapshotTree 逐节点比对 |

语义：读取失败 → 该项 fail、依赖项 skip；**快速部分任一 fail → 深度 records 全 skip**
（不在不可信数据上做比对）；records sha fail 但内容可解析时逐条校验仍独立运行给出结论。
全部复用既有纯校验器，不重复实现规则。深度模式 = verify-snapshot 的浏览器复现（不含归档）。

`summarizeIdentityMap`：结构校验复用第二阶段 `RegionIdentityRegistry.fromSnapshot`
（含 schemaVersion/codeStandard/键冲突检查），再统计概览；`fetchIdentitySummary` 按需加载 + 缓存。

## 4. 测试与回归

- `npm run test-versions`：**135/135**（loader 47 + store 52 + inspect 36）。
  inspect 覆盖：快速 6 项正例、tree/manifest 篡改与缺失的 fail/skip 链、深度 10 项正例
  （>26MB 下载）、records 篡改 fail、快速失败深度 skip、身份概览 41911 绑定/缓存/非法结构拒绝。
- UI 回归 `npm run screenshot`：**21/21**（新增管理页 4 项：清单列出 2025、当前高亮、
  快速自检全部通过、身份概览绑定数 41911），零控制台错误；新增截图
  version-admin.png / version-admin-identity.png。
- 其余回归：search 45 / models 79 / adapters 275 / snapshots 107 / verify 17/17 / typecheck / build 全绿。

## 5. 边界与后续

- 差异比较按钮为占位（第四阶段差异引擎接入后启用）；
- 地图可视化＝第五阶段；CSV/Excel 导入＝后续任务；
- 管理页不加载 records/identity 除非用户主动触发（深度自检/身份概览），默认零额外开销。