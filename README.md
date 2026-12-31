# 中国行政区划全景展示平台

基于 **Vue 3 + TypeScript + Vite + Element Plus + Pinia** 的中国行政区划只读数据门户：
覆盖全国省 / 地 / 县 / 乡四级行政区划的浏览、搜索、详情、年度快照版本管理、历史差异比较、
当前版本行政区划地图（省级 → 地级 → 县级下钻）与差异空间分布，并公开数据口径与质量报告。

> 数据红线：只使用官方真实数据（民政部 · 国家地名信息库），不编造、不模拟、不混用国家统计局代码；
> 缺失数据显式标识；数据与展示组件分离；年度更新零前端改动。

## 功能一览

| 路由 | 页面 | 说明 |
| --- | --- | --- |
| `/` | 行政区划总览 | 省份卡片网格（手动列数 / 响应式）、智能搜索（中文 / 代码 / 全拼 / 首字母）、四级树懒渲染、详情抽屉、CSV/JSON 导出 |
| `/map` | 当前版本地图 | ECharts 渲染、静态精简边界按需加载、省级 / 地级 / 县级下钻着色、省名标签开关、缩放复位与南海诸岛插图 |
| `/versions` | 版本管理 | 年度快照注册表、当前版本、快速自检、身份映射概览、身份核验 |
| `/compare` | 历史版本比较 | 差异引擎报告、变更清单筛选 / 分页 / 导出、空间分布地图（ECharts）与省份排名 |
| `/quality` | 数据说明与质量报告 | 数据来源与代码标准、统计口径对照、实时结构检查、缺失项透明展示 |

## 快速开始

```bash
npm install
npm run dev        # 本地开发 http://localhost:5173
npm run build      # 生产构建（输出 dist/）
npm run preview    # 本地预览构建产物
```

搜索快捷键：`/` 聚焦搜索框，`Ctrl/Cmd + K` 聚焦并全选关键词。滚动后右下角出现「回到顶部」悬浮按钮（位于页脚上方，移动端仅图标），点击平滑回顶；与总览页顶部省份快速定位条配合使用。

## 测试与校验

```bash
npm run typecheck       # vue-tsc 类型检查
npm test                # 全量单元测试（适配器 / 快照 / 版本 / 差异 / 地图 / 导出工具）
npm run verify-snapshot # 重算 SHA-256 并逐节点校验官方快照（17 项检查）
npm run screenshot      # UI 截图与 62 项业务回归（需先 npm run preview 或 dev，依赖系统 Chrome/Edge）
```

测试不依赖浏览器运行环境，Node 22（`--experimental-strip-types`）可直接执行。
CI 配置见 `.github/workflows/ci.yml`：typecheck → 全量测试 → verify-snapshot → build。

## 目录结构

```
public/data/                运行时加载的数据（不放 src 打包）
  region-data.json          当前默认年度行政区划快照（展示用）
  versions/<年度>/          不可变年度快照（manifest + records + tree）
  registry/                 快照注册表与稳定身份映射
  maps/                     精简静态地图边界（provinces + cities/ + counties/ + meta.json，供 ECharts 按需加载）
data-archive/               官方原始数据归档（年度快照溯源）
src/
  views/                    5 个路由视图（全部路由懒加载）
  components/region/        行政区划树、搜索、详情、地图（ECharts）等组件
  components/compare/       版本比较页子组件（统计卡 / 筛选栏 / 变更行 / 省份排名）
  composables/              useRegionSearch / useRegionTree / useEChartsMap
  services/                 版本加载、差异比较、地图边界轻量加载
  stores/                   Pinia：region / version
  utils/                    地图配置 / 配色 / 统计 / 导出 / 差异引擎 / 搜索等纯函数
  types/                    数据模型类型
scripts/                    数据抓取、快照构建 / 校验、地图边界精简、回归截图
tests/                      Node 单测（adapters / snapshots / versions / diff / maps / utils）
docs/                       设计与阶段报告（含优化报告 optimization-report.md、地图说明 map-design.md）
deploy/nginx.conf.example   部署示例（gzip + 版本目录 immutable 缓存 + SPA 回退）
```

## 部署

1. `npm run build` 生成 `dist/`（约 57 MB，其中静态数据约 56 MB）。
2. 将 `dist/` 内容部署为站点根目录，参考 `deploy/nginx.conf.example` 配置：
   - gzip（可选 brotli）压缩 JSON / JS / CSS；
   - `/assets/`、`/data/versions/` 长缓存 `immutable`；
   - 注册表、默认数据集与 `/data/maps/` 短期缓存 `max-age=300, must-revalidate`；
   - History 路由回退 `index.html`。
3. 纯静态站点，无服务端、运行时零密钥；地图边界以静态精简 GeoJSON 随仓库发布（来源高德开放平台，GCJ-02，仅用于数据可视化）。

## 年度数据更新

1. 修改 `scripts/fetch-regions.mjs` 中 `TABLE` 为官方最新年末版本，执行 `npm run fetch-data` 重抓；
2. `npm run build-snapshot` 自动生成新年度快照并注册（失败不注册、历史版本不可覆盖）；
3. 执行 `npm run verify-snapshot` 与 `npm test` 验证；
4. 地图边界更新（可选）：将新的高德边界归档规范化为 `provinces.json + cities/ + counties/` 源目录，执行 `npm run build-map-data -- <源目录>` 重新生成 `public/data/maps/`，再跑 `npm run test-maps`；流程见 `docs/map-design.md`。

前端零改动即可切换到新年度版本。

## 文档索引

- `docs/data-model.md`、`docs/field-mapping.md`：数据模型与字段映射
- `docs/snapshot-design.md`、`docs/version-loading-design.md`、`docs/version-admin-design.md`：年度快照与版本管理
- `docs/diff-engine-design.md`：历史差异引擎与空间分布
- `docs/map-design.md`：ECharts 地图数据、渲染与边界更新说明
- `docs/optimization-report.md`：打包体积 / 代码去重 / 交互可达性 / 工程化优化记录
- 各阶段任务报告：`docs/phase*-report.md`
