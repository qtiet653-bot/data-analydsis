# Insight PR5.1 · 可靠性修复与验收

## 范围与基准

本次基于用户验收时提交的 PR5 ZIP/补丁源码（Git 树 `2cd405b6dbe92d886d45be543e75725c33534a21`），其 PR4 基准为远端 main 合并提交 `ac3e0b4e07735948eed53d559643a9a926dd09cd`（树 `94935a04420c38048258e9bbd83f90fde5795516`）。本地重建提交仅用于交付补丁与完整源码归档，不声称是原始 PR5 提交哈希。

范围仅为 PR5.1：A01–A08、旧离线工具加载兼容和测试。保持 quick-v1 / annual-v1 计算公式、PR4 快照格式和原页面不变。没有实现 PR6、AI、HTTP AI 接口、保存工作区或三表联动。未推送、未合并、未部署。

## 修复对应表

| 编号 | 实施 | 验收结果 |
|---|---|---|
| A01 | 自动 WACC 验证实际生效的资本成本税率，必须为有限 0–1；预测期税率不能覆盖此检查 | PASS |
| A02 | 自动 WACC 的 rf、erp、beta、kd 为有限数，kd 不得为负，最终 WACC 为正且高于 g；有效手动 WACC 不依赖未用资本成本参数，异常给出警告 | PASS |
| A03 | 报表口径未知、明示冲突及无报表来源的纯数值合同均标 review，formalValuation 为空；终值现值占正 EV 超过 70% 产生诊断 | PASS |
| A04 | 规范化逐年输入、冻结草稿、来源/财年/范围/日期、股价股数单位及行情观测/实际日期、资本成本参数及来源、项目修订号、完整快照身份随回放保存 | PASS |
| A05 | 四路径使用同一规范化基准一次生成；归因/现金流桥校验不可由 JSON 字段伪造的运行组身份；拒绝不同快照、修订、草稿、复制及互换归因顺序 | PASS |
| A06 | 第一个 await 前校验、复制并冻结逐年覆盖和冲击草稿；回放结果及其嵌套输入冻结 | PASS |
| A07 | annual-v1 关闭顶级、base、每年行的结构；严格检查必需键、未知键、密集数组、普通数据属性及数值类型，不改变原设计 schema | PASS |
| A08 | Number 型旧亿股达到 2^26（浮点间隔超过一股）时要求原始十进制文本；否则股数留空、提示核对，仍可计算股权价值 | PASS |
| 兼容 | 旧 data + fin 的 VM/Node 加载序列保留 quick-v1 专用算术备用路径；正常页面仍使用共享 FinCore；原始外部脚本完全不变即可执行 | PASS |

## 有意调整的 API 行为

- `FinCore.annual(input)` 是严格的无报表上下文数学合同。缺乏 scope 的原始数值请求仍可返回机械 EV、股权、每股与逐年现金流，但 publicationStatus=review，formalValuation=null。正式估值应使用 `Fin.dcfAnnual(model,opts)` 或验证快照的 `FinScenario.runAnnual(snapshot,opts,shocks)`。这改变了旧 PR5 对纯数值输入 ready 的单项断言；仓库原测试相应加强为“裸合同 review + 已知报表口径可以 ready”。其他原 57 项断言不变。标为 ready 只代表当前引擎检查通过，不代表已经审计财务报告或确认实际报价有效日期。
- `Fin.annualInput` 生成两层信息：严格的 `input`（annual-v1 合同不加键），以及供本地适配器使用的 `basis`、`options`、资本成本和诊断。核心 `evaluatePrepared`、`scenarioPaths` 属于引擎内部适配函数，不是未来对外 API。
- `FinCore.attribute` 和 `cashFlowBridge` 仅接受同一次 `FinScenario.runAnnual` 实际产生的路径对象。序列化、复制或另一轮试算的路径不可混合；需从原快照及规范化草稿重放。已有回放对象含归因和现金流桥，可直接审查/导出。
- 正式输出保持缺失分级。敏感性 matrix 仍保存机械估值；新增 publicationMatrix 对每格给出 ready/review/unavailable。终值依赖、估值日推定、行情日期未核验是诊断提示，不独立改变数值；未知/冲突报表范围会阻止正式输出。原行情日期不明时不把抓取时点当作有效日。
- 手动 WACC 下无效继承资本成本不会影响数值；返回 UNUSED_CAPITAL_COST_INVALID 和 capitalTaxUsed=false。显式传入非法 capitalTaxRate 仍拒绝。负的无风险利率或 beta 不被一概禁止；与原 quick-v1 数值约束一致。
- 年度假设清空使用删除对应覆盖键（继承），真零保留；显式 null 仍报 INVALID_OVERRIDE。PR6 需要按这一合同实现操作界面。
- 在不能保证 Number 整股精度的极端范围，改用原始十进制字符串。普通股数与合法字符串转换保持不变。
- 为旧离线脚本保留的快估值备用算术有少量重复实现，正常路径仅使用 FinCore；新增直接逐值回归以免备用路径漂移。

## 测试记录（2026-12-22）

Linux / Node v24.24.0：

| 测试 | 结果 |
|---|---:|
| PR1–PR5 原仓库测试（加强一项发布门禁） | 58/58 |
| PR5.1 新增边界与兼容测试 | 12/12 |
| 仓库合计 | 70/70 |
| 原始独立审查工具 V01–V05 + A01–A08（未修改） | 13/13 |
| 原始财务基线（未修改、无需注入 fin-core） | 15/15 |
| 第二阶段设计估值合同用例 | 8/8 |
| 第二阶段原始 replay.cjs（未修改） | 四组情景 20 行、价值桥和归因通过 |
| 本地静态发布检查 | 4/4 |
| 本地 HTTP 服务首页及 3 个修改的 JS 文件 | 4/4 |
| PR3/PR4/PR5 Chromium | 环境阻断，3 个脚本均在启动时缺少 Chromium 可执行文件；未完成真实浏览器断言 |

原设计四组每股数值：B 16.295715611380714、G 15.414023722701781、M 15.168847737914618、J 14.37294234975754；原始 replay.cjs 的金额/每股误差容限内全部一致，归因及现金流贡献不变。估值结果仅来自内置虚构案例。

PR3、PR4、PR5 的真实 Chromium 脚本必须在有 Chrome/Playwright 的机器上复跑。PR5 浏览器脚本已新增 A01、A03–A08 相关的页面内复算、身份及竞态验证。此前交付方的 Chromium 通过记录不等同本轮 PR5.1 浏览器验收。

## 复跑

在独立解压的完整源代码目录内，不覆盖现有仓库：

```powershell
node --test tools/pr1-check.cjs tools/pr2-check.cjs tools/pr3-check.cjs tools/pr4-check.cjs tools/pr5-check.cjs tools/pr51-check.cjs
node tools/publish-check.js --local
node ..\验收工具\Insight-PR5-Audit.cjs .
node ..\验收工具\insight-finance-check.cjs .
node ..\验收工具\replay.cjs .
node ..\验收工具\valuation-contract-check.cjs .
```

各命令均应退出 0。Windows 浏览器复跑见压缩包根目录的验收说明。完成真实浏览器验收后再决定是否合并。
