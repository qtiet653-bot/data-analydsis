# Insight · 数据分析 Agent

> **PR10 · 新版工作台试用**　以 v3.0.0 为基线。侧栏选择「试用新版工作台」进入项目首页，可搜索数据集与财务模型、返回当前草稿或切回经典界面。沿用原浏览器项目，无需迁移。Windows 本轮待验。
>
> 双击 `Start-PR10.cmd` 启动严格离线版，`Verify-PR10.cmd` 运行回归。[验收步骤和依赖](tools/PR10-VERIFICATION.md)。关闭研究窗口前请单独导出临时输入。试算不代表正式估值结论。
>
> [架构与计算口径](docs/PHASE3-ARCHITECTURE.md) · [已验证项目与逐项验收步骤](tools/PHASE3-VERIFICATION.md) · 无密钥复跑 `node tools/phase3-verify.cjs`

一个在本机运行、可选接入云端模型的数据分析网页应用：把表格、文本、结构化文件或 A 股财报丢进来，用自然语言提问，得到结论、图表与可导出的分析报告。无需构建，项目保存在浏览器中。本机 Node 服务提供静态文件和只读估值 API，AI 默认关闭。

## 功能

- **数据获取**：拖入 CSV / TSV / JSON / JSONL / XML / XLSX / PDF / TXT，自动识别类型并分析；支持从网址导入（受对方 CORS 限制）、抓取 A 股近 5 年三大报表与实时行情。
- **数据问答**：规则引擎解析 8 类意图（趋势、异常、分组排名、分布占比、对比、相关性、条件筛选、概览），输出结论要点、图表、数据明细，可导出明细与图表数据。
- **财务分析**：粘贴或导入财报后进入财务工作区——概览、经营画像（9 类原型判定 + 重点科目）、行业对比（9 行业 / 13 指标 / 54 家代表企业，支持导入同业数据）、财务比率（20 项比率五维评分 + 杜邦）、情景建模、估值（DCF、敏感性、相对估值）、分析报告。
- **可核验**：财务页顶部标注数据来源、报告期、单位、原表值与推导值；自动做勾稽校验并列出缺失科目；可下载《计算过程说明书》（Markdown）。
- **导出**：CSV、合并图表数据、Markdown、Word；卡片级导出按钮与顶栏导出菜单。
- **演示模式**：把选定数据打包成只读快照，供他人浏览而不暴露本机数据。
- **备份与恢复**：把全部数据集与问答记录导出为备份文件，可合并或清空后恢复。

## 本地金融助手（PR8.2）

在「情景建模」确认冻结基准，展开「金融助手」，输入“营收增速下降 200 bp”。默认在页面内解析，先核对逐年差异，再确认试算。默认关闭模型调用。离线使用 Ollama 时建议选择 `qwen3:4b-q4_K_M`，启动时须显式指定模型。启动步骤、权限范围和真实模型测试见 [PR8.2 验证说明](tools/PR82-VERIFICATION.md)。

## 可选云端金融助手（PR9.1）

常规启动和本地 Ollama 模式不会连接 DeepSeek。Windows 用户可先双击 `tools/pr91-session.cmd` 离线检查登录，按 Ctrl+C 停止检查后再用 `tools/pr9-cloud.cmd` 单独启用云端。请先核对账户币种、计费及数据范围。预览在本机完成，每次外发都需要确认，可能产生费用。

使用 Node 24 在源码根目录执行 `node tools/pr9-verify.cjs` 进行无密钥回归。浏览器测试需要 Playwright 和 Chromium 或 Chrome。详见 [PR9 预算、核账和验收说明](tools/PR9-VERIFICATION.md)。请勿将凭据或私有财报写入本仓库。

## 快速开始

使用 Node.js 22 或更高版本。本机服务无需安装第三方包。

```bash
node server.js          # 默认 http://127.0.0.1:8931
# 或 Windows 下双击「启动应用.bat」
```

使用终端显示的一次性链接进入工作区，60 秒内有效，请勿分享。普通地址 <http://127.0.0.1:8931/index.html> 仍可使用原有本地分析功能。修改源码后重启服务。

- 严格离线启动用 `node server.js 8931 --offline`，禁止应用联网抓取。
- 在独立端口运行内置演示用 `node server.js 8932 --demo`，打开 <http://127.0.0.1:8932/demo/>。工作区不再直接加载演示包。
- 网关权限、只读计算示例和 Windows 验收见 [PR7 验证说明](tools/PR7-VERIFICATION.md)。

## 目录结构

```
index.html              页面入口（脚本加载顺序即依赖顺序）
js/                     全部前端逻辑（均为挂到 window 的独立模块）
  data.js / kit.js      解析工具、类型推断
  charts.js             自研 SVG 图表
  engine.js             数据问答规则引擎
  fin.js                财务引擎（比率 / 画像 / 估值 / 口径核对）
  bench.js / peer.js    行业基准与同业导入
  calcdoc.js            计算过程说明书生成
  imp-*.js              多格式导入（Excel、PDF、文本、抓取等）
  fin-ui.js / get-ui.js 界面渲染
  app.js                主流程
  store.js / backup.js  本地存储与备份恢复
  demo.js               只读演示模式
assets/                 样式、pdf.js、股票名单
samples/                四类示例数据
demo/                   演示入口页与演示包快照
tools/publish-check.js  发布检查脚本
server.js               本机启动入口
server/                 静态清单、会话、只读估值及模拟任务策略
HANDOVER.md             交接文档（架构、约定、已知问题、发布检查）
```

## 开发提示

- 改脚本后刷新页面即可（服务器不缓存）。**不要在 `file://` 下调试**。
- `index.html` 的脚本顺序不能随意调整：`store.js`、`demo.js`、`backup.js` 在业务模块之前，`app.js` 必须最后；新增脚本要同步 `tools/publish-check.js` 里的 `EXPECTED_ORDER`。
- 改完可先跑本地检查：`node tools/publish-check.js --local`；视觉与交互用真实浏览器回归。
- 发布后执行 `node tools/publish-check.js`（线上地址放在不入库的 `.publish-target`，或用 `--url` / 环境变量 `INSIGHT_URL` 传入）。
- **发布流程**：`node tools/release-local.js`（拉取代码 → 本地检查 → 对比线上差异）→ 在 WorkBuddy 里说「更新发布」→ `node tools/release-local.js --verify`（发布后核验）。

## 数据与隐私

- 数据集与问答记录保存在浏览器 IndexedDB（`insight_agent`），降级用 localStorage；清缓存或换设备会丢失，请用侧栏「备份与恢复」自行留存。
- 常规模式下 A 股抓取和网址导入会请求外部站点。单独开启 DeepSeek 后，每次经确认的请求会外发预览内容并可能计费。严格离线模式禁止外部取数及云端助手。
- 备份文件（`app: "insight-backup"`）与演示包（`app: "insight"`）格式不同，演示包是只读快照，不能当备份恢复。

更多细节见 [HANDOVER.md](HANDOVER.md)。
