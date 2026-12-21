# PR4 — 基准快照与情景回放

基线为 v0.1.0 / 4331c58d3905c1bda35797529b5157ef2a36153f。
对应第二阶段详细设计 PR4，使用 quick-v1（原 Fin.dcf），只实现内存工作流。

## 使用

在本机 HTTP 服务或 HTTPS 页面控制台（或 Node 22+，预先加载 data、fin、fin-snapshot、scenario）运行。

```js
const snapshot = await FinSnapshot.capture(Fin.sampleModel(), 'review-1');
const run = await FinScenario.run(snapshot, {growthBp: -200, marginBp: -100});
console.log(run.result.perShare, run.difference);
const replay = await FinScenario.run(JSON.parse(JSON.stringify(snapshot)), run.changes);
```

- capture 冻结参与 DCF 的实际年度营收、基期财务输入、来源、假设及其来源、行情观察时间。源表未披露内容保留 null，历史财报其他科目和预测年度数值不进入快照。
- inputDigest 为规范化计算输入的 SHA-256，snapshotId 同时绑定来源、项目和修订号。摘要为内容一致性检查，不是签名或授权凭据。调用方可传入来源修订号，PR4 尚无持久化修订机制。
- restore 重新核对摘要及冻结字段与原版计算的一致性，拒绝其他版本。整个快照在内存递归冻结。Web Crypto 需要安全上下文，建议使用 localhost。
- run 的调整单位为整数基点。未提供项为零，显式零与省略等价。每次相对于快照执行一次。人工试算遵循原财务引擎的有效性规则，AI 的 ±500 bp 限制留到助手阶段。
- 比较只在同一快照内进行，取双方可用的最高层级（每股、权益、企业价值）。缺失结果不给出差额，基准非正不算相对变化。基期数据有口径限制时沿用原引擎的输出级别与诊断。基期原始股数输入单位仍为亿股，整数股 API 规范化留给后续共享引擎。
- 参照文件来自第二阶段设计包中的原版复算数据，包含未来 annual-v1 请求示例和 quick-v1 预期输出。PR4 仅比对预期输出，未实现 annual-v1 或归因引擎。两项归因仅在测试中核对。

## 自动验收

从项目根目录（Node 22 或 24）运行。

```powershell
node --test tools/pr1-check.cjs tools/pr2-check.cjs tools/pr3-check.cjs tools/pr4-check.cjs
node tools/publish-check.js --local
```

预期 49/49 与 4/4。开发环境实际通过。原设计包独立 15 项基线复跑亦为 15/15。

| 情景 | 每股价值（元） | 首年 FCFF（元） |
|---|---:|---:|
| B | 16.2957156114 | 361671683.3426 |
| G | 15.4140237227 | 363895683.3426 |
| M | 15.1688477379 | 336396854.9691 |
| J | 14.3729423498 | 339042454.9691 |

四组共 20 年度行，未舍入值均符合参照误差阈值。

## Windows 浏览器验收（已通过）

启动本地服务（一个 PowerShell 窗口）。

```powershell
node server.js
```

另一 PowerShell 窗口在项目根目录中运行。沿用 PR3 验收时的独立 Playwright 安装。

```powershell
$env:NODE_PATH = Join-Path $env:TEMP 'pw-pr3\node_modules'
$env:INSIGHT_CHROME = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
node tools/pr4-browser-check.cjs
node tools/pr3-browser-check.cjs
```

如先前使用了系统浏览器，设置 INSIGHT_CHROME 为实际 Chrome 或 Edge 可执行文件路径。如 Playwright 独立安装已删除，重新按 PR3 的验收文档安装。新验收脚本使用隔离浏览器上下文，验证实际页面加载、四组估值、摘要、历史不变、JSON 回放与页面错误。

2026-12-22 用户在 Windows PowerShell 5.1 中对提交 23829a125d13582d58cde77ec3b09c2acfa75608 完成真实浏览器验收。Playwright 默认浏览器缺失，改用已安装的系统 Chrome，在隔离浏览器上下文中运行两份原验收脚本。用户提供的终端截图显示：

- PR4 浏览器脚本 PASS（实际页面加载、四组情景共 20 行、摘要、历史隔离与 JSON 回放）。
- PR3 浏览器脚本 PASS（历史页、CSV/Markdown、零值/自动/非法输入与备份还原）。
- 分支与 origin/phase2/pr4-snapshot-and-replay 一致，工作区干净。

本地开发容器的 Chromium 二进制仍缺失，以上为用户 Windows 实测记录。此验收后的提交只更新说明文档，业务代码及脚本保持已验收版本。

## 范围与回退

未修改 Fin.dcf 或其他旧业务模块，也未改动存储、备份、界面布局、服务端及模型连接。没有新增的数据落盘、联网及依赖。回退 PR4 文件即可继续使用 v0.1.0，用户数据不需要迁移。
