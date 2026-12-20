#!/usr/bin/env node
'use strict';
/*
 * release-local.js — 本地发布流程（把「拉取 → 本地检查 → 对比线上 → 发布后核验」固定下来）
 *
 * 用法：
 *   node tools/release-local.js            同步代码 + 本地检查 + 对比线上差异（发布前执行）
 *   node tools/release-local.js --verify   发布后核验：完整线上检查（等同 publish-check.js）
 *   node tools/release-local.js --no-pull  跳过 git 拉取（只看本地检查与线上差异）
 *   node tools/release-local.js --no-online 跳过线上对比（离线时用）
 *
 * 说明：真正的「发布」只能由 WorkBuddy 在你的账号下执行（对话里说「更新发布」），
 * 脚本本身不会、也无法替你发布；它负责把发布前后能自动化的部分串起来。
 *
 * 依赖：Node 22+（fetch）；git 与本机 GitHub 凭证（仅拉取时用到）。
 * 退出码：0 = 流程可继续（或已一致）；1 = 有阻塞项；2 = 环境/参数问题。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const DIR = path.resolve(__dirname, '..');
const CHECK = path.join(__dirname, 'publish-check.js');
const TARGET_FILE = path.join(DIR, '.publish-target');
const args = process.argv.slice(2);
const flag = (n) => args.indexOf('--' + n) >= 0;

const OK = '\x1b[32m';
const BAD = '\x1b[31m';
const WARN = '\x1b[33m';
const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

function line(s) { console.log(s === undefined ? '' : s); }
function head(s) { line('\n' + s); }
function run(cmd, cmdArgs, opts) {
  return spawnSync(cmd, cmdArgs, Object.assign({ cwd: DIR, encoding: 'utf8', timeout: 60000 }, opts || {}));
}
function git(args2) { return run('git', args2); }

/* ---------------- ① 同步代码 ---------------- */

function stepSync() {
  head('① 同步代码（git pull）');

  const br = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (br.status !== 0) { line('  ' + BAD + '不是 git 仓库或 git 不可用' + RESET); return false; }
  const branch = br.stdout.trim();
  line('  当前分支：' + branch);

  const st = git(['status', '--porcelain']);
  if (st.stdout.trim()) {
    line('  ' + WARN + '工作区有未提交的改动：' + RESET);
    st.stdout.trim().split(/\r?\n/).slice(0, 8).forEach(function (s) { line('    ' + s); });
    line('  ' + WARN + '请先提交并推送（git add -A && git commit && git push），或加 --no-pull 跳过拉取' + RESET);
    return false;
  }

  const remote = git(['remote', 'get-url', 'origin']);
  if (remote.status !== 0) { line('  ' + WARN + '未配置 origin，跳过拉取' + RESET); return true; }
  line('  origin：' + remote.stdout.trim());

  const fetch = git(['fetch', 'origin']);
  if (fetch.status !== 0) {
    line('  ' + BAD + 'git fetch 失败：' + (fetch.stderr || fetch.stdout).trim().split(/\r?\n/).pop() + RESET);
    line('  ' + WARN + '网络不通时可用 --no-pull 只做本地检查' + RESET);
    return false;
  }

  const upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  const up = upstream.status === 0 ? upstream.stdout.trim() : ('origin/' + branch);
  const ahead = git(['rev-list', '--count', up + '..HEAD']);
  const behind = git(['rev-list', '--count', 'HEAD..' + up]);
  const a = ahead.status === 0 ? Number(ahead.stdout.trim()) : 0;
  const b = behind.status === 0 ? Number(behind.stdout.trim()) : 0;

  if (b > 0) {
    const pull = git(['pull', '--ff-only']);
    if (pull.status !== 0) {
      line('  ' + BAD + '拉取失败（本地与远端分叉）：' + (pull.stderr || pull.stdout).trim().split(/\r?\n/).pop() + RESET);
      line('  请先手动合并后再运行本脚本：git pull --rebase origin ' + branch);
      return false;
    }
    line('  ' + OK + '已拉取远端 ' + up + ' 的新提交' + RESET);
  } else {
    line('  ' + OK + '已是最新' + RESET + '（与 ' + up + ' 同步）');
  }
  if (a > 0) line('  ' + WARN + '本地有 ' + a + ' 个提交未推送到远端，记得 git push' + RESET);

  const log = git(['log', '--oneline', '-3']);
  if (log.status === 0) {
    log.stdout.trim().split(/\r?\n/).forEach(function (l) { line('    ' + DIM + l + RESET); });
  }
  return true;
}

/* ---------------- ② 本地静态检查 ---------------- */

function stepLocalCheck() {
  head('② 本地静态检查（node tools/publish-check.js --local）');
  const r = spawnSync(process.execPath, [CHECK, '--local'], { cwd: DIR, encoding: 'utf8' });
  const out = (r.stdout || '') + (r.stderr || '');
  // 只打印检查项与结果行，避免重复打印标题
  out.split(/\r?\n/).forEach(function (l) {
    if (/^\s+\[(PASS|FAIL|WARN|SKIP)\]/.test(l) || /^结果：/.test(l)) line('  ' + l.trim());
  });
  if (r.status !== 0) { line('  ' + BAD + '本地静态检查未通过，先修好再发布' + RESET); return false; }
  return true;
}

/* ---------------- ③ 与线上对比 ---------------- */

function sha(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function readTarget() {
  try { return fs.readFileSync(TARGET_FILE, 'utf8').trim(); } catch (e) { return ''; }
}

async function stepOnlineDiff() {
  head('③ 与线上对比（发布前的差异清单）');
  const target = readTarget();
  if (!target) {
    line('  ' + WARN + '未找到 .publish-target（线上分享链接），跳过对比' + RESET);
    line('  ' + DIM + '可以创建 .publish-target（一行分享链接，已 gitignore），或直接运行 node tools/publish-check.js --url <地址>' + RESET);
    return null;
  }

  let base, cookie = '';
  try {
    const u = new URL(target);
    base = u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/[^/]*$/, ''));
  } catch (e) { line('  ' + BAD + '.publish-target 不是合法地址' + RESET); return null; }

  try {
    const res = await fetch(target, { redirect: 'manual' });
    const raw = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    cookie = raw.map(function (c) { return c.split(';')[0]; }).join('; ');
    if (res.status !== 200) { line('  ' + BAD + '线上入口返回 HTTP ' + res.status + RESET); return null; }
  } catch (e) {
    line('  ' + BAD + '连不上线上站点：' + e.message + RESET);
    line('  ' + WARN + '网络恢复后再对比，或加 --no-online 跳过' + RESET);
    return null;
  }

  // 本地要发布的文件清单（与 publish-check 同口径）
  const html = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');
  const list = ['index.html'];
  let m;
  const reA = /href="(assets\/[^"]+)"/g;
  while ((m = reA.exec(html))) list.push(m[1]);
  const reS = /<script\s+src="([^"]+)"/g;
  while ((m = reS.exec(html))) list.push(m[1]);
  const demoDir = path.join(DIR, 'demo');
  if (fs.existsSync(demoDir)) fs.readdirSync(demoDir).forEach(function (f) { list.push('demo/' + f); });
  const uniq = list.filter(function (v, i, a) { return a.indexOf(v) === i; });

  const changed = [], eolOnly = [], added = [], same = [];
  for (const rel of uniq) {
    if (!fs.existsSync(path.join(DIR, rel))) continue;
    let r;
    try {
      r = await fetch(base + '/' + rel.split('/').map(encodeURIComponent).join('/'), { headers: cookie ? { Cookie: cookie } : {} });
    } catch (e) { line('  ' + BAD + '对比中断：' + e.message + RESET); return null; }
    if (r.status !== 200) { added.push(rel); continue; }
    const buf = Buffer.from(await r.arrayBuffer());
    const local = fs.readFileSync(path.join(DIR, rel));
    if (sha(buf) === sha(local)) same.push(rel);
    else if (buf.toString('binary').replace(/\r\n/g, '\n') === local.toString('binary').replace(/\r\n/g, '\n')) eolOnly.push(rel);
    else changed.push(rel);
  }

  line('  比对 ' + uniq.length + ' 个文件：相同 ' + same.length + '，内容有变化 ' + changed.length +
    (eolOnly.length ? '，仅换行符不同 ' + eolOnly.length : '') + '，线上缺失 ' + added.length);
  changed.forEach(function (f) { line('    ' + WARN + '~ ' + RESET + f); });
  eolOnly.forEach(function (f) { line('    ' + DIM + '≈ ' + f + '（仅换行符 LF/CRLF 不同，不影响功能）' + RESET); });
  added.forEach(function (f) { line('    ' + OK + '+ ' + RESET + f); });

  if (!changed.length && !eolOnly.length && !added.length) {
    line('  ' + OK + '线上已与本地一致，无需发布' + RESET);
    return { changed: [], eolOnly: [], added: [] };
  }
  if (!changed.length && !added.length && eolOnly.length) {
    line('  ' + WARN + '只有换行符差异：可以不急发布；下次发布后线上会与本地字节一致' + RESET);
  } else {
    line('  ' + WARN + '以上文件需要发布后才会在线上生效' + RESET);
  }
  return { changed: changed, eolOnly: eolOnly, added: added };
}

/* ---------------- 主流程 ---------------- */

(async function main() {
  line('Insight 本地发布助手 · ' + new Date().toLocaleString('zh-CN'));
  line('项目目录：' + DIR);

  if (flag('verify')) {
    head('发布后核验（完整线上检查）');
    const r = spawnSync(process.execPath, [CHECK], { cwd: DIR, stdio: 'inherit' });
    process.exitCode = r.status === null ? 2 : r.status;
    return;
  }

  let ok = true;
  if (!flag('no-pull')) ok = stepSync(); else head('① 跳过拉取（--no-pull）');
  if (!ok) { line('\n' + BAD + '流程在「同步代码」处停止' + RESET); process.exitCode = 1; return; }

  const localOk = stepLocalCheck();
  if (!localOk) { line('\n' + BAD + '流程在「本地检查」处停止' + RESET); process.exitCode = 1; return; }

  let diff = null;
  if (!flag('no-online') && localOk) diff = await stepOnlineDiff();
  else head('③ 跳过线上对比');

  head('④ 下一步');
  if (diff && !diff.changed.length && !diff.added.length) {
    if (diff.eolOnly && diff.eolOnly.length) line('  没有内容改动。可以发布一次让线上换行符对齐（非必需），也可以直接结束。');
    else line('  线上已是最新，无需发布。');
    return;
  }
  line('  本地检查与拉取已完成。请到 WorkBuddy 对话里说一句：' + WARN + '更新发布' + RESET);
  line('  （发布只能由 WorkBuddy 在你的账号下执行；本脚本不会替你上传）');
  line('  发布完成后运行核验：' + WARN + 'node tools/release-local.js --verify' + RESET);
})().catch(function (e) {
  console.error(BAD + 'release-local 异常：' + (e && e.message ? e.message : e) + RESET);
  process.exitCode = 2;
});
