#!/usr/bin/env node
'use strict';
/*
 * 发布检查：每次发布后执行，确认「线上就是本地这一版」且关键入口可用。
 *
 * 用法：
 *   node tools/publish-check.js                  完整检查：本地静态 + 线上资源 + 残留文件 + 浏览器
 *   node tools/publish-check.js --local         只做本地静态检查（发布前自检）
 *   node tools/publish-check.js --skip-browser  不启动浏览器，只比对线上资源
 *   node tools/publish-check.js --json          额外输出一份 JSON 结果
 *
 * 依赖：Node 22+（内置 fetch / WebSocket）。浏览器检查需要本机装有 Chrome 或 Edge。
 *
 * 浏览器检查使用独立的临时配置目录，不会读写你平时浏览器里的数据。
 * 退出码：0 = 全部通过；1 = 存在 FAIL；2 = 参数或环境错误。
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

/* ---------------- 参数 ---------------- */

/* 默认检查地址：优先 --url，其次环境变量 INSIGHT_URL，其次项目根目录的 .publish-target（一行分享链接，不入库）。
 * 分享链接里的 sharecode 属于访问凭证，不要写进代码或提交到仓库。 */
const TARGET_FILE = path.join(__dirname, '..', '.publish-target');
function defaultUrl() {
  if (process.env.INSIGHT_URL) return process.env.INSIGHT_URL.trim();
  try {
    const t = fs.readFileSync(TARGET_FILE, 'utf8').trim();
    if (t) return t;
  } catch (e) { /* 没有本地目标文件 */ }
  return 'https://data-analyst-35950.app.workbuddy.host/';
}
const DEFAULT_DIR = path.resolve(__dirname, '..');

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] && process.argv[i + 1][0] !== '-' ? process.argv[i + 1] : null;
}
function flag(name) { return process.argv.indexOf('--' + name) >= 0; }

const OPT = {
  url: arg('url') || defaultUrl(),
  dir: path.resolve(arg('dir') || DEFAULT_DIR),
  chrome: arg('chrome'),
  port: Number(arg('port')) || 9339,
  local: flag('local'),
  skipBrowser: flag('skip-browser'),
  json: flag('json')
};

/* 脚本加载顺序即依赖顺序（fin-ui / peer / calcdoc 依赖前面的模块挂在 window 上）。
 * 新增脚本时同步更新这张表，检查器会拦住顺序错误。 */
const EXPECTED_ORDER = [
  'js/gateway.js', 'assets/pdfjs/pdf.min.js',
  'js/data.js', 'js/kit.js', 'js/charts.js', 'js/engine.js', 'js/store.js', 'js/demo.js', 'js/backup.js',
  'js/fin-core.js', 'js/fin.js', 'js/fin-snapshot.js', 'js/scenario.js', 'js/modeling.js', 'js/bench.js', 'js/peer.js', 'js/calcdoc.js', 'js/export.js', 'js/fin-assistant.js', 'js/assistant-ui.js', 'js/modeling-ui.js', 'js/fin-ui.js',
  'js/imp-detect.js', 'js/imp-parse.js', 'js/imp-xlsx.js',
  'js/linked.js', 'js/model-book.js', 'js/panel.js', 'js/reconcile.js', 'js/lab-ui.js',
  'js/imp-text.js', 'js/imp-analyze.js',
  'js/imp-pdf.js', 'js/imp-fetch.js',
  'js/get-ui.js', 'js/workbench.js', 'js/app.js'
];

/* 旧云端版留下的模块，不应再出现在线上；被替换成空壳（很短）视为已清理 */
const STALE_MODULES = ['js/cloud.js', 'js/llm.js', 'assets/cloud-sdk.js', '_diag.html'];
/* 内部工作目录，不应被发布 */
const INTERNAL_PREFIX = '.workbuddy/';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 结果收集 ---------------- */

const results = [];
function add(group, name, status, detail) {
  results.push({ group, name, status, detail: detail || '' });
  const mark = { PASS: 'PASS', FAIL: 'FAIL', WARN: 'WARN', SKIP: 'SKIP', INFO: 'INFO' }[status] || status;
  console.log('  [' + mark + '] ' + name + (detail ? ' — ' + detail : ''));
}
function check(group, name, ok, detail) { add(group, name, ok ? 'PASS' : 'FAIL', detail); }

/* ---------------- 1. 本地静态检查 ---------------- */

function readIndex(dir) {
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const scripts = [];
  const re = /<script\s+src="([^"]+)"/g;
  let m;
  while ((m = re.exec(html))) scripts.push(m[1]);
  const assets = [];
  const re2 = /<link\s+[^>]*href="(assets\/[^"]+)"/g;
  while ((m = re2.exec(html))) assets.push(m[1]);
  return { html, scripts, assets };
}

function localResources(dir) {
  const idx = readIndex(dir);
  const list = ['index.html'].concat(idx.assets).concat(idx.scripts);
  if (fs.existsSync(path.join(dir, 'demo'))) {
    fs.readdirSync(path.join(dir, 'demo')).forEach(function (f) {
      list.push('demo/' + f);
    });
  }
  return { index: idx, files: list.filter(function (v, i, a) { return a.indexOf(v) === i; }) };
}

function checkLocal() {
  console.log('\n① 本地静态检查');
  const dir = OPT.dir;
  if (!fs.existsSync(path.join(dir, 'index.html'))) {
    add('local', 'index.html 存在', 'FAIL', '目录里没有 index.html：' + dir);
    return null;
  }

  const res = localResources(dir);
  const missing = res.files.filter(function (f) { return !fs.existsSync(path.join(dir, f)); });
  check('local', 'index.html 引用的本地文件都存在', missing.length === 0, missing.length ? '缺失：' + missing.join(', ') : res.files.length + ' 个文件');

  const order = res.index.scripts;
  const firstDiff = [];
  const n = Math.max(order.length, EXPECTED_ORDER.length);
  for (let i = 0; i < n; i++) {
    if (order[i] !== EXPECTED_ORDER[i]) firstDiff.push('第 ' + (i + 1) + ' 个：实际 ' + (order[i] || '(无)') + ' / 约定 ' + (EXPECTED_ORDER[i] || '(无)'));
  }
  check('local', '脚本加载顺序与依赖约定一致', firstDiff.length === 0,
    firstDiff.length ? firstDiff.slice(0, 3).join('；') + '（peer / calcdoc 必须在 fin-ui 之前，app.js 必须最后）' : order.length + ' 个脚本，顺序正确');

  const jsDir = path.join(dir, 'js');
  const jsFiles = fs.readdirSync(jsDir).filter(function (f) { return /\.js$/.test(f); });
  const bad = [];
  jsFiles.forEach(function (f) {
    try { execFileSync(process.execPath, ['--check', path.join(jsDir, f)], { stdio: 'pipe' }); }
    catch (e) { bad.push(f); }
  });
  check('local', '全部脚本语法正确', bad.length === 0, bad.length ? '语法错误：' + bad.join(', ') : jsFiles.length + ' 个文件通过 node --check');

  const unref = jsFiles.filter(function (f) { return order.indexOf('js/' + f) < 0; });
  add('local', '未被 index.html 引用的脚本', unref.length ? 'WARN' : 'PASS', unref.length ? unref.join(', ') + '（确认是否为遗留文件）' : '无');

  const manifest = JSON.parse(fs.readFileSync(path.join(dir,'server/public.json'),'utf8'));
  const required = ['index.html', ...res.index.scripts, ...res.index.assets, 'assets/stocks.json', 'assets/pdfjs/pdf.worker.min.js'];
  const mismatch = required.filter(f => !manifest.includes(f)).concat(manifest.filter(f =>
    !/^(index\.html|js\/[^/]+\.js|assets\/(styles\.css|stocks\.json|pdfjs\/.+)|samples\/[^/]+)$/.test(f) ||
    f.split('/').includes('..') || !fs.existsSync(path.join(dir,f))));
  check('local', '本机网关静态清单', !mismatch.length && new Set(manifest).size === manifest.length,
    mismatch.length ? mismatch.join('、') : manifest.length + ' 个文件');
  return res;
}

/* ---------------- 2. 线上资源一致性 ---------------- */

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

async function openSession(shareLink) {
  const res = await fetch(shareLink, { redirect: 'manual' });
  const raw = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const cookie = raw.map(function (c) { return c.split(';')[0]; }).join('; ');
  return { status: res.status, cookie };
}

async function getOnline(base, cookie, rel) {
  const res = await fetch(base + '/' + rel.split('/').map(encodeURIComponent).join('/'), {
    headers: cookie ? { Cookie: cookie } : {}
  });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, buf };
}

function parseUrl(u) {
  const p = new URL(u);
  return { base: p.origin, path: p.pathname === '/' ? '' : p.pathname };
}

async function checkOnline(local) {
  console.log('\n② 线上资源一致性');
  const dir = OPT.dir;
  let session;
  try { session = await openSession(OPT.url); }
  catch (e) { add('online', '访问分享链接', 'FAIL', e.message); return null; }

  // 线上分享链接会下发访问 cookie；指向本地预览（http://127.0.0.1）时没有 cookie，同样可以检查
  if (session.status !== 200) { add('online', '访问入口地址', 'FAIL', 'HTTP ' + session.status); return null; }
  add('online', '访问入口地址', 'PASS', session.cookie ? '已取得访问 cookie' : '入口可访问（本地预览，无需 cookie）');

  const parsed = parseUrl(OPT.url);
  const base = parsed.base;

  function eolNorm(buf) { return buf.toString('binary').replace(/\r\n/g, '\n'); }
  let mismatch = [], eolOnly = [], unreachable = [], same = 0;
  for (const rel of local.files) {
    let r;
    try { r = await getOnline(base, session.cookie, rel); }
    catch (e) { unreachable.push(rel + '（' + e.message + '）'); continue; }
    if (r.status !== 200) { unreachable.push(rel + '（HTTP ' + r.status + '）'); continue; }
    const localBuf = fs.readFileSync(path.join(dir, rel));
    if (sha256(localBuf) === sha256(r.buf)) same++;
    else if (eolNorm(localBuf) === eolNorm(r.buf)) eolOnly.push(rel);
    else mismatch.push(rel);
  }
  if (mismatch.length) {
    add('online', '线上文件哈希与本地一致', 'FAIL', '内容不同：' + mismatch.join(', '));
  } else if (eolOnly.length) {
    add('online', '线上文件哈希与本地一致', 'WARN', same + ' 个一致；' + eolOnly.length + ' 个仅换行符不同（LF/CRLF，不影响运行，下次发布对齐）：' + eolOnly.slice(0, 4).join(', ') + (eolOnly.length > 4 ? ' 等' : ''));
  } else {
    add('online', '线上文件哈希与本地一致', 'PASS', same + ' 个文件逐一比对一致');
  }
  check('online', '线上文件均可访问', unreachable.length === 0, unreachable.length ? '取不到：' + unreachable.join(', ') : '全部 HTTP 200');

  try {
    const r = await getOnline(base, session.cookie, 'index.html');
    const onlineScripts = [];
    const re = /<script\s+src="([^"]+)"/g;
    let m;
    const html = r.buf.toString('utf8');
    while ((m = re.exec(html))) onlineScripts.push(m[1]);
    check('online', '线上脚本加载顺序与本地一致', onlineScripts.join('|') === local.index.scripts.join('|'),
      onlineScripts.join('|') === local.index.scripts.join('|') ? onlineScripts.length + ' 个脚本，顺序一致'
        : '线上：' + onlineScripts.slice(0, 6).join(' → ') + ' …；本地：' + local.index.scripts.join(' → '));
  } catch (e) { add('online', '线上脚本加载顺序', 'FAIL', e.message); }

  try {
    const r = await getOnline(base, session.cookie, 'demo/');
    const ok = r.status === 200 && r.buf.toString('utf8').indexOf('演示入口') >= 0;
    check('online', '演示入口页 /demo/ 可访问', ok, ok ? '两张演示卡片就绪' : 'HTTP ' + r.status);
  } catch (e) { add('online', '演示入口页 /demo/', 'FAIL', e.message); }

  return { base, cookie: session.cookie };
}

/* ---------------- 3. 残留与不应公开的文件 ---------------- */

async function checkStale(session) {
  console.log('\n③ 残留与不应公开的文件');
  if (!session) return;

  for (const rel of STALE_MODULES) {
    let r;
    try { r = await getOnline(session.base, session.cookie, rel); } catch (e) { add('stale', rel, 'WARN', '探测失败：' + e.message); continue; }
    if (r.status === 200 && r.buf.length > 400) add('stale', '旧云端模块 ' + rel, 'FAIL', '线上仍有 ' + r.buf.length + ' 字节的旧代码（本地已删除，发布是覆盖式的不会清理）');
    else if (r.status === 200) add('stale', '旧云端模块 ' + rel, 'PASS', '已被替换为空壳（' + r.buf.length + ' 字节）');
    else add('stale', '旧云端模块 ' + rel, 'PASS', 'HTTP ' + r.status + '，线上不存在');
  }

  const internal = [];
  function walk(rel) {
    const abs = path.join(OPT.dir, rel);
    if (!fs.existsSync(abs)) return;
    fs.readdirSync(abs).forEach(function (f) {
      const r = rel + '/' + f;
      if (fs.statSync(path.join(OPT.dir, r)).isDirectory()) walk(r);
      else internal.push(r);
    });
  }
  walk('.workbuddy');
  let leaked = [];
  for (const rel of internal) {
    try {
      const r = await getOnline(session.base, session.cookie, rel);
      if (r.status === 200) leaked.push(rel);
    } catch (e) { /* 探测失败不计数 */ }
  }
  add('stale', '内部工作目录未被发布', leaked.length ? 'WARN' : 'PASS',
    leaked.length ? '这些文件线上可取到（需 sharecode）：' + leaked.slice(0, 4).join(', ') + (leaked.length > 4 ? ' 等' : '') +
      '。发布工具不排除点目录，只能靠不在里面写敏感内容来控制'
      : (internal.length ? internal.length + ' 个内部文件均不可访问' : '本地没有 .workbuddy 目录'));
}

/* ---------------- 4. 浏览器检查 ---------------- */

function findChrome() {
  const candidates = [OPT.chrome,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium'
  ].filter(Boolean);
  return candidates.filter(function (p) { return fs.existsSync(p); })[0] || null;
}

class CDP {
  static async connect(port) {
    const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    const page = list.filter(function (t) { return t.type === 'page' && t.webSocketDebuggerUrl; })[0];
    if (!page) throw new Error('没有可用的页面目标');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise(function (res, rej) { ws.onopen = res; ws.onerror = function () { rej(new Error('WebSocket 连接失败')); }; });
    return new CDP(ws);
  }
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.errors = [];
    const self = this;
    ws.onmessage = function (ev) {
      const msg = JSON.parse(ev.data);
      if (msg.id && self.pending.has(msg.id)) {
        const p = self.pending.get(msg.id); self.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        self.errors.push((d.exception && d.exception.description ? d.exception.description : d.text).split('\n')[0]);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        self.errors.push((msg.params.args || []).map(function (a) { return a.value || a.description || a.type; }).join(' '));
      }
    };
  }
  send(method, params) {
    const id = ++this.id;
    const self = this;
    return new Promise(function (resolve, reject) {
      self.pending.set(id, { resolve, reject });
      self.ws.send(JSON.stringify({ id, method, params: params || {} }));
      setTimeout(function () {
        if (self.pending.has(id)) { self.pending.delete(id); reject(new Error('超时：' + method)); }
      }, 30000);
    });
  }
  async ev(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description.split('\n')[0] : r.exceptionDetails.text);
    return r.result ? r.result.value : undefined;
  }
  async until(expr, ms) {
    const end = Date.now() + (ms || 8000);
    for (;;) {
      try { if (await this.ev(expr)) return true; } catch (e) { /* 页面还没就绪 */ }
      if (Date.now() > end) return false;
      await sleep(200);
    }
  }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}

async function checkBrowser() {
  console.log('\n④ 浏览器检查（独立临时配置，不触碰你的浏览器数据）');
  const chrome = findChrome();
  if (!chrome) { add('browser', '启动无头浏览器', 'SKIP', '未找到 Chrome / Edge，可用 --chrome 指定路径'); return; }

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'insight-publish-check-'));
  const proc = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=' + OPT.port, '--user-data-dir=' + profile, '--window-size=1440,1000', 'about:blank'],
    { stdio: 'ignore' });

  let c = null;
  try {
    let ready = false;
    for (let i = 0; i < 40 && !ready; i++) {
      try { await fetch('http://127.0.0.1:' + OPT.port + '/json/version'); ready = true; } catch (e) { await sleep(250); }
    }
    if (!ready) { add('browser', '启动无头浏览器', 'FAIL', '调试端口未就绪'); return; }
    c = await CDP.connect(OPT.port);
    await c.send('Page.enable'); await c.send('Runtime.enable');
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

    const entry = OPT.url;
    await c.send('Page.navigate', { url: entry });
    const ok = await c.until('typeof Demo === "object" && typeof Backup === "object" && document.readyState === "complete"');
    await sleep(600);

    check('browser', '首页加载为本地版（无登录门）', ok && (await c.ev('!document.getElementById("authGate") && document.title.indexOf("Insight") >= 0')), 'title: ' + (await c.ev('document.title')));
    const mods = await c.ev('({peer: typeof Peer, calc: typeof CalcDoc, backup: typeof Backup, demo: typeof Demo})');
    check('browser', '关键模块已加载', mods.peer === 'object' && mods.calc === 'object' && mods.backup === 'object' && mods.demo === 'object', JSON.stringify(mods));

    const flow = await c.ev('document.getElementById("connText").textContent');
    check('browser', '侧栏说明了数据流向', /外部站点/.test(flow), flow);

    // 建一份内置财务示例（只写入这个临时配置的浏览器库）
    await c.ev('(async function(){ await Store.saveDataset(Fin.sampleModel()); return 1 })()');
    await c.send('Page.reload');
    await c.until('typeof Demo === "object" && typeof Backup === "object" && document.readyState === "complete"');
    await sleep(600);
    await c.ev('document.querySelector(\'.mode-btn[data-mode="fin"]\').click(), 1');
    await sleep(900);
    const n = await c.ev('document.querySelectorAll("#dsList > *").length');
    if (n) { await c.ev('document.querySelector("#dsList > *").click(), 1'); await sleep(1600); }

    check('browser', '财务分析六个页签', (await c.ev('document.querySelectorAll(".fin-tabs .fin-tab").length')) === 6);

    const strip = await c.ev('[].map.call(document.querySelectorAll(".prov-strip .prov-cell b"), function(x){return x.textContent.trim()})');
    check('browser', '数据口径条：来源 / 报告期 / 单位 / 取数', strip.length === 4 && strip[0].indexOf('内置示例') >= 0,
      strip.join(' | ') || '未找到 .prov-strip');

    const unit = await c.ev('({unit: document.querySelector(".unit-static") ? document.querySelector(".unit-static").textContent.trim() : "", kpi: (function(){ var k = document.querySelector(".fin-body .kpi"); return k ? k.innerText.replace(/\\s+/g, " ").trim() : ""; })()})');
    const expectRev = await c.ev('(function(){ var m = Fin.sampleModel(); var v = m.data.revenue[m.periods.length - 1]; return (v / 1e8).toFixed(2); })()');
    check('browser', '数据单位正确（原表单位与金额换算一致）', unit.unit === '万元' && unit.kpi.indexOf(expectRev) >= 0 && unit.kpi.indexOf('亿') >= 0,
      '原表单位 ' + unit.unit + '；营业收入 KPI「' + unit.kpi.slice(0, 40) + '」，按 ' + expectRev + ' 亿校验');

    await c.ev('document.querySelectorAll(".fin-tabs .fin-tab")[3].click(), 1');
    await sleep(900);
    check('browser', '计算过程文档入口', (await c.ev('[].filter.call(document.querySelectorAll(".fin-tab-body button"), function(b){return (b.title || "").indexOf("计算过程文档") >= 0}).length')) >= 1);

    await c.ev('document.querySelectorAll(".fin-tabs .fin-tab")[2].click(), 1');
    await sleep(900);
    const note = await c.ev('(function(){ var n = document.querySelector(".peer-note"); return n ? n.innerText.replace(/\\s+/g, " ") : "" })()');
    check('browser', '同业比较标明样本来源与期间', note.indexOf('同业样本') === 0 && /来源/.test(note), note.slice(0, 70));

    await c.ev('(function(){ var b = document.querySelector(".export-wrap > .export-btn"); if (b) b.click(); return 1 })()');
    await sleep(400);
    const menu = await c.ev('[].map.call(document.querySelectorAll(".export-menu .ei-label"), function(x){return x.textContent.trim()})');
    check('browser', '导出菜单含「计算过程说明书」', menu.indexOf('计算过程说明书（Markdown）') >= 0, menu.length + ' 项');

    const backup = await c.ev('(async function(){ var b = document.getElementById("backupBtn"); var r = await Backup.build(); return {btn: !!b && b.offsetParent !== null, datasets: r.summary.datasets}; })()');
    check('browser', '备份入口可用', backup.btn && backup.datasets >= 1, '本机 ' + backup.datasets + ' 个数据集可备份');

    const over = await c.ev('document.documentElement.scrollWidth - document.documentElement.clientWidth');
    check('browser', '1440 宽无横向溢出', over <= 0, over + 'px');

    const demoUrl = new URL('index.html?demo=demo/demo-fin.json', OPT.url).toString();
    await c.send('Page.navigate', { url: demoUrl });
    const demoOk = await c.until('window.Demo && Demo.enabled() === true');
    await sleep(1200);
    check('browser', '演示模式可用且只读', demoOk && (await c.ev('document.getElementById("backupBtn").offsetParent === null')),
      demoOk ? '演示快照已加载，备份入口已隐藏' : '演示包未加载');

    check('browser', '控制台 0 报错', c.errors.length === 0, c.errors.length ? c.errors.slice(0, 3).join(' | ') : '无异常、无 console.error');
  } catch (e) {
    add('browser', '浏览器检查执行', 'FAIL', e.message);
  } finally {
    if (c) c.close();
    try { proc.kill(); } catch (e) { /* ignore */ }
    await sleep(500);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* 临时目录占用时留待系统清理 */ }
  }
}

/* ---------------- 主流程 ---------------- */

(async function main() {
  console.log('发布检查 · ' + new Date().toLocaleString('zh-CN'));
  console.log('本地目录：' + OPT.dir);
  if (!OPT.local) console.log('线上地址：' + OPT.url);

  const local = checkLocal();

  if (!OPT.local && local) {
    let session = null;
    try { session = await checkOnline(local); }
    catch (e) { add('online', '线上检查执行', 'FAIL', e.message); }
    try { await checkStale(session); }
    catch (e) { add('stale', '残留文件检查执行', 'FAIL', e.message); }
    if (!OPT.skipBrowser) await checkBrowser();
  }

  const count = { PASS: 0, FAIL: 0, WARN: 0, SKIP: 0 };
  results.forEach(function (r) { count[r.status] = (count[r.status] || 0) + 1; });
  console.log('\n结果：PASS ' + count.PASS + ' · FAIL ' + count.FAIL + ' · WARN ' + count.WARN + ' · SKIP ' + count.SKIP);
  if (count.FAIL) {
    console.log('未通过：');
    results.filter(function (r) { return r.status === 'FAIL'; }).forEach(function (r) { console.log('  - [' + r.group + '] ' + r.name + '：' + r.detail); });
  }
  if (OPT.json) console.log('\n' + JSON.stringify({ at: new Date().toISOString(), url: OPT.url, results, count }, null, 2));

  process.exitCode = count.FAIL ? 1 : 0;
})().catch(function (e) {
  console.error('检查脚本异常：' + (e && e.stack || e));
  process.exitCode = 2;
});
