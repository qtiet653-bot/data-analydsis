# Insight PR6 — 情景建模工作区（候选版）

基于已经合并的远程 main `4383831e093a3664a2f9feb3a667771cb9f608e0`，基准 Git tree `d081e82ebb83dfed9c828be816439a5fd494b27b`。
本次只实施 PR6，不合并 main、不推送、不部署，不实现 PR7 的本地/外部 AI 网关。旧 quick-v1 及 annual-v1 计算引擎保持不变。

## 新增功能
- 「财务比率」和「估值」之间新增「情景建模」。现有财报及快速估值保持原有入口。冻结实际财年、口径、币种、来源、市场数据日期与债务代理。明确确认适用非金融企业，名称/行业匹配金融机构时关闭试算，未知企业由用户确认。
- 1–10 年全期/单年假设，0 与留空继承区分；撤销、显式运行、非法输入红框和旧结果失效、预测税率与资本成本税率分离。情景未保存离开提示。编辑不会写入财报、快速估值或历史指标。
- 冻结参考、编辑零冲击路径、两项独立及联合冲击；年度现金流、归因、FCFF 有符号桥、估值降级、诊断、WACC × g 敏感性状态。任意两个已保存情景仅在同一基准、方法、币种、基期、期限和覆盖范围可比时比较，不对任意多驱动差值强制归因。
- 版本名称、理由、父版本、输入摘要、完整数值及计算依据；重复使用同一内容摘要的基准仅存一份，情景修订 ID 总是独立。历史只读，复制、迁移须明示差异并另存。可导出 CSV（UTF-8 BOM，未舍入，缺失空白）、Markdown、JSON；JSON 重新打开会校验摘要及复算。JSON 属于原项目，不支持跨项目迁入。
- 不升级 IndexedDB 数据库版本；新增可选 modeling schemaVersion 1（首次保存才创建）。项目修订使用不透明 CAS 令牌，同时事务内核对、追加及写入；旧快速假设更新也使用令牌，不覆盖 modeling。切换取消待保存任务，冲突或配额异常可保留草稿、重载或导出。
- 备份 v2 兼容 v1；校验有限数、大小（128 MiB）、版本、引用、摘要、复算，恢复两对象仓库同一事务，失败回滚。单项目建模区上限 32 MiB / 100 修订。localStorage 降级允许原版数据功能，但建模仅试算与下载，禁止持久化和恢复建模数据。
- 演示导出只含显式选中数据集白名单，不含建模区、历史问答或凭据字段；选中表格本身可能含敏感数据，导出前仍需检查。

## 验证结果（2026-12-22）
| 验收 | 结果 |
|---|---|
| 实施前 PR1–PR5.1 | 70/70 PASS |
| 实施后 PR1–PR5.1 | 70/70 PASS |
| PR6 Node 自动回归 | 8/8 PASS（M01–M13，其中 M07–M12 在一个事务模拟组内）|
| 累计 Node 回归 | 78/78 PASS |
| 独立原财务基线 | 15/15 PASS |
| PR5 独立审计 | 13/13 PASS |
| 估值输入契约 | 8/8 PASS |
| 独立四情景复算 | 4 个情景、20 年度行 PASS |
| 本地静态发布检查 | 4/4 PASS |
| PR3–PR6 真 Chromium 浏览器 | **待验收**；当前执行环境 Chromium 启动脚本存在，但 /usr/lib/chromium/chromium 二进制缺失，启动退出 127。未将模拟事务当作真实 IndexedDB 测试。|
| Windows 真浏览器 | 用户截图确认 PR3、PR4、PR5 浏览器通过，Node 78/78 通过；PR6 首轮止于原第 70 行增长率严格相等断言；修复后待复跑 |

旧 PR1 的测试存储替身仅增加 restoreAll API 适配；旧 PR3 浏览器验收只适配删除 CAS 接口及取消手工保存前的待执行防抖，未放宽旧断言。PR6 测试中的模拟 IndexedDB 用于验证代码的事务协议与失败行为，不替代真实浏览器。

## Windows PR6 首轮验收：数值断言补丁

用户截图中复制情景、清空第 2 年单年覆盖后的 JSON 增速为 `0.030000000000000002`，预期为 `0.03`。按原第 39–40 行设置，全期 5% 减 200 bp 的结果应为 3%；Node 中同一 annual-v1 路径可复现该 IEEE-754 表示（绝对差约 3.47e-18）。仅将该单条计算结果断言改为有限数且绝对差不超过 1e-12，其余断言、业务代码、精确零值、摘要与数据一致性校验保持不变。后续浏览器测试步骤尚未验证，不能宣布 PR6 通过。需重新完整执行 PR6 浏览器脚本及 Windows 静态检查。

## Windows 本地验收
先将候选源码解压到新目录，勿覆盖 D:\data-analydsis、勿直接在 main 上应用。
PowerShell 中进入含 index.html、server.js、tools 的 Insight-PR6-Source 目录，执行：

```powershell
node --test tools/pr1-check.cjs tools/pr2-check.cjs tools/pr3-check.cjs tools/pr4-check.cjs tools/pr5-check.cjs tools/pr51-check.cjs tools/pr6-check.cjs
node tools/publish-check.js --local
node ..\验收工具\insight-finance-check.cjs .
node ..\验收工具\Insight-PR5-Audit.cjs .
node ..\验收工具\valuation-contract-check.cjs .
node ..\验收工具\replay.cjs .
```

第一窗口启动独立服务（端口 8936，以免加载旧版 8931/8932，若端口占用改用其他空闲端口）：

```powershell
node server.js 8936
```

第二窗口进入同一源码目录：

```powershell
$env:INSIGHT_LOCAL_URL = "http://127.0.0.1:8936/index.html"
$env:NODE_PATH = Join-Path $env:TEMP "pw-pr3\node_modules"
$env:INSIGHT_CHROME = "C:\Program Files\Google\Chrome\Application\chrome.exe"
node tools/pr3-browser-check.cjs
node tools/pr4-browser-check.cjs
node tools/pr5-browser-check.cjs
node tools/pr6-browser-check.cjs
```

若此前 Playwright 目录已不存在，可在临时目录重新安装（不修改项目依赖）：
```powershell
npm install --prefix (Join-Path $env:TEMP "pw-pr3") playwright
```
若 Chrome 路径不同，请替换为本机可执行文件完整路径。PR6 浏览器脚本使用新隔离 profile、同一浏览器上下文两页面验证竞争，测试结束自动关闭浏览器。脚本连接已启动的本机服务，服务窗口最后 Ctrl+C。

## 合并门槛（尚未达到）
必须完成上述 Windows 真浏览器全部 4 项，尤其是 PR6 新建、复制、撤销、导出、双窗口冲突、配额中止、历史隔离、损坏备份及恢复、延迟写取消；随后人工检查模型工作区视觉布局及金融机构禁用提示，再决定正式合并。PR6 无 AI 接入、无 linked-v1 三表联动、无跨项目情景迁移、无未来引擎的历史只读兼容实现；仅支持当前 annual-v1 与已验证快照。不得把候选版视作正式发布。

注意：如将来需要回退 v0.1.0 或 PR5.1，请先导出 v2 完整备份并保存在浏览器之外；旧程序不可直接安全处理新建模区，建议从隔离副本恢复原 v1。不同浏览器/端口是不同本地存储来源。
