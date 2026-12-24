# PR7 本机网关验收

基于 GitHub main 的 0fefb1f（PR6），使用 Node 22+。保持原逐年估值引擎、存储格式、普通问答和建模界面。PR7 无需模型、付费账户或 API 密钥。

## Windows 验收

进入含 server.js 的新源码目录，执行下方命令。程序自行分配空闲回环端口，完成后关闭测试服务。无需手工启动旧版本服务器。

```powershell
node tools/pr7-verify.cjs
$LASTEXITCODE
```

完整验收依次运行 PR1–PR7 Node 测试、静态检查、PR3–PR7 五个浏览器脚本。任一项失败即停止并返回非零退出码。只跑前两组可用 `node tools/pr7-verify.cjs --node-only`。Windows 默认寻找此前使用的 %TEMP%\pw-pr3\node_modules 和系统 Chrome。缺少 Playwright 时可在临时目录安装，然后重试。

```powershell
npm install --prefix (Join-Path $env:TEMP 'pw-pr3') playwright
$env:INSIGHT_CHROME = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
```

只复跑新浏览器脚本时先设置 `$env:NODE_PATH = Join-Path $env:TEMP 'pw-pr3\node_modules'`，再执行 `node tools/pr7-browser-check.cjs`。脚本使用临时浏览器配置和虚构数据，不读写普通浏览器项目。验收截图请勿包含一次性链接。

## 使用方式与权限

- 双击启动应用.bat 或执行 `node server.js 8931`。服务只监听 127.0.0.1。按需另加 `--offline`，禁止应用的外部抓取，保留同源示例和财务计算。这不限制系统其他进程。常规启动仍允许用户主动使用原有联网导入。
- 请在 60 秒内打开终端给出的链接。片段中的引导码只兑换一次，页面随即清除片段。每个进程允许一份会话，Cookie 限于 /api/v1、HttpOnly、SameSite=Strict，30 分钟后失效。刷新用同源请求恢复 CSRF 值。需要新会话时重启进程。引导过期不影响原有本地建模。
- 独立演示用 `node server.js 8932 --demo`，需使用不同于工作区的端口。只提供两个内置示例，无 API。工作区不接受 ?demo 链接。导出的自定义演示包需在独立静态站点使用，不能直接放入本机工作区共享。
- 静态文件由 server/public.json 列出，启动时载入，符号链接会阻止启动。唯一开放的 .log 是随仓库发布的教学样例 samples/服务日志.log。编辑源码、变更令牌后必须重启。页面与脚本不能通过接口读取项目、备份或文件系统。
- 不要将本机服务或工作区暴露到局域网。会话保护针对浏览器跨站访问，不能隔离已控制本机的进程或恶意浏览器扩展。

## API v1

所有路径使用 /api/v1 前缀。POST 要求 application/json，响应禁止缓存。错误包含 requestId、code、field、retryable。重试模型操作必须重新取得授权。

| 方法和路径 | 调用权限与作用 |
|---|---|
| GET /health | 只返回 ok |
| POST /session | 同源，一次性 code 换取会话与 csrf |
| GET /session | 同源会话，X-Insight-Session 为 resume |
| GET /providers | 同源会话，返回模式与限额，无外部探测 |
| POST /valuations | 同源会话与 X-Insight-CSRF，或显式启用的本机脚本令牌 |
| POST /ai/preview | 仅同源会话与 CSRF，预览正文并签发单次票据 |
| POST /ai/plan、POST /ai/explain | 仅同源会话与 CSRF，正文只含 requestId、ticket |
| DELETE /requests/{id} | 同源会话与 CSRF，撤销票据或中止正在执行的请求 |
| POST /context/reset | 同源会话与 CSRF，空对象，撤销当前任务 |

估值调用严格复用 FinCore.annual。金额单位元，股数单位股，比率用小数。缺少净债务时保留 EV，缺少股数时保留股权价值，未核实报表范围保留 review。完整输入示例见 tools/fixtures/pr4-reference.json 的 results.B.input。

脚本令牌默认关闭。以下 PowerShell 示例在一个窗口内临时建立独立服务并试算虚构样例。服务令牌只允许无浏览器来源的只读计算请求，拒绝 Origin、Cookie、Referer 及 Sec-Fetch-* 请求头。不要将令牌写入源码或提交版本库。

```powershell
$env:INSIGHT_SCRIPT_TOKEN = node -p "require('node:crypto').randomBytes(32).toString('base64url')"
$svc = Start-Process -FilePath node -ArgumentList 'server.js','8937','--offline' -PassThru -NoNewWindow
try {
  Start-Sleep -Seconds 2
  if ($svc.HasExited) { throw '服务启动失败' }
  $sample = Get-Content -Raw -Encoding UTF8 tools/fixtures/pr4-reference.json | ConvertFrom-Json
  $body = $sample.results.B.input | ConvertTo-Json -Depth 12
  Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:8937/api/v1/valuations' -ContentType 'application/json' -Headers @{Authorization="Bearer $env:INSIGHT_SCRIPT_TOKEN"} -Body $body
} finally {
  if (-not $svc.HasExited) { Stop-Process -Id $svc.Id }
  Remove-Item Env:INSIGHT_SCRIPT_TOKEN
}
```

## 模拟模型的边界

正式启动时提供商列表为空，AI 路由拒绝执行。只有测试代码可以注入模拟端口，地址固定为 127.0.0.1，路径固定为 /v1/chat/completions，不转发浏览器头，不跟随重定向。前端不持久化问题和票据。

测试预览只接受 task、providerId、contextDigest 和任务字段。plan 允许一条明确选中的短问题。explain 要求 sameBasis 为真，仅接收白名单差额并按比例归一化。上游只接收预览中的正文，不包含上下文摘要。候选假设限制为增长率和 EBIT 利润率两项，单项绝对值不超过 500 bp，禁止自动应用。解释仅返回可核对的模板与事实 ID。

问题上限 500 个 Unicode 码点，请求 16 KiB，响应 64 KiB，生成上限 256 tokens，票据有效 60 秒，每会话并发 1，本机超时 90 秒，云预算为零。取消已发出的请求只会尝试中止后续操作。测试模拟器不产生账单。状态记录仅存在进程内存，最多 100 条，不记录问题或原始响应。

PR8 将处理本地模型、中文语义和实际业务上下文的独立核对。PR9 将处理真实外部供应商、密钥、费用与预算持久化。PR7 模拟端口测试不能证明真实模型回答正确。

## 本轮验证记录

- 开发前 PR1–PR6 共 78/78，静态检查 4/4。财务基线 15/15、PR5 独立审计 13/13、估值契约 8/8、四组 20 行回放均通过。
- Node 24.24.0 下原 78 项及 PR7 新增 19 项均通过。静态检查新增网关清单，合计 5/5。G18 使用隔离的 JS 上下文和真实回环 HTTP。G19 逐行核对四组原始估值样例。
- 执行环境缺少 Playwright Chromium 可执行文件。真实浏览器脚本和 Windows 双击启动仍需验收。本次没有接入真实服务、推送、合并或部署。
