# Insight PR5 · 逐年金融建模引擎

## 同步与范围

基于 `origin/main` 的 PR4 合并提交 `ac3e0b4e07735948eed53d559643a9a926dd09cd`。用户提供的 Windows 截图显示当时本地 `HEAD`、`main`、`origin/main` 均在 `ac3e0b4`，工作区干净。对远端做只读克隆核对；此交付不改用户工作区、不推送、不合并、不部署。

- 新增独立的 `annual-v1`；逐年预测 1–10 年，先应用全期参数，再按第 1 至 10 年的序号应用单年覆盖。预测税率路径不改变资本成本税率，另有显式 `capitalTaxRate`。假设按小数传入，比如 15% 是 `0.15`。
- 保留 `quick-v1` 的页面、快照版本和正常范围的估值结果。两条路径共用无界面依赖的 FCFF、折现、价值桥与敏感性函数。
- 区分不可用、仅企业价值、股权价值、每股价值。缺净债务不作零；缺价格不阻断每股估值。引擎可给出用于对账的机械估值；末期现金流非正、稳态未核验、借款代理或即时税盾等情形标 `review`，`formalValuation` 为空，不能作为正式价值结论。
- 基于已验证的 PR4 快照运行四条独立路径；两因素交互已分摊，不和贡献重复相加。币种、财年、资本结构等比较口径不一致时不归因。
- 不包含 PR6 界面/保存/导出改造、三表联动、AI 或部署。现有估值页继续运行快速模型。

## 调用样例

在本机启动项目后可在开发者控制台调用：

```javascript
const model = Fin.sampleModel();
const options = {horizon: 3, all: {growth: .10}, byYear: {2: {growth: .04, capexRatio: 0}}};
Fin.dcfAnnual(model, options);
Fin.annualSensitivity(model, options);
const snapshot = await FinSnapshot.capture(model);
await FinScenario.runAnnual(snapshot, options, {growthBp: -200, marginBp: -100});
```

`Fin.annualInput` 可生成供 `FinCore.annual` 使用的版本化输入。金额按元，股本为正安全整数股或空值；兼容入口对旧的亿股字段按十进制移位，不四舍五入。报告按实际财年年末折现（缺日期时标记假设）；不自动把季度或预测列当历史年报。

## 验收复现

```powershell
node --test tools/pr1-check.cjs tools/pr2-check.cjs tools/pr3-check.cjs tools/pr4-check.cjs tools/pr5-check.cjs
node tools/publish-check.js --local
```

原 15 项外部财务用例用临时副本重跑，仅在脚本加载清单的 `data` 与 `fin` 之间加入 `fin-core`，未改用例、断言或原 ZIP。

浏览器测试：在一个终端运行 `node server.js 8932`，另一个终端用已有 Playwright/Chrome（或安装 Playwright 并下载对应 Chromium）：

```powershell
$env:INSIGHT_LOCAL_URL = 'http://127.0.0.1:8932/index.html'
# 如果使用系统 Chrome，可设置 INSIGHT_CHROME 为其完整 exe 路径
node tools/pr3-browser-check.cjs
node tools/pr4-browser-check.cjs
node tools/pr5-browser-check.cjs
```

PR5 的浏览器用例在实际页面加载后，对逐年结果、敏感性和快照回放作浏览器/Node 逐值比较；并非 PR6 的 UI 验收。

## 本次实测

- 原财务基线 15/15；PR1–PR5 自动化 58/58（其中 PR5 9/9）；静态发布检查 4/4。
- Linux 云端真实 Chromium：PR3、PR4、PR5 浏览器脚本均通过。PR5 浏览器与 Node 的正常逐年计算、敏感性和四条回放路径结果一致。未在用户 Windows 上重新运行；合并前可在独立解压目录复跑。
