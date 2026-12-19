/* kit.js — Get 导入中心的通用工具：DOM 构造、数值/日期解析、格式化、统计与下载
 * 与主程序 DataUtil 分开命名（window.Kit），避免语义混淆：这里的 parseNum 更宽松，
 * 能识别千分位/货币符号/括号负数/中文单位，供文件解析器使用。
 */
window.Kit = (function () {
  'use strict';

  /* ---------------- DOM ---------------- */

  function h(tag, props, children) {
    const el = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        const v = props[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else el.setAttribute(k, v === true ? '' : v);
      });
    }
    (Array.isArray(children) ? children : (children === null || children === undefined ? [] : [children]))
      .forEach(function (c) {
        if (c === null || c === undefined || c === false) return;
        el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
      });
    return el;
  }

  function clear(el) { while (el && el.firstChild) el.removeChild(el.firstChild); }

  let toastTimer = null;
  function toast(msg, isErr) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast' + (isErr ? ' err' : ''); }, 2800);
  }

  /* ---------------- 数值解析 ---------------- */

  const NUM_RE = /^[-+]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?([eE][-+]?\d+)?$/;

  /** 宽松数值解析：千分位/货币符号/百分号/括号负数/中文单位/全角字符 */
  function parseNum(raw) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'number') return isFinite(raw) ? { value: raw, unit: null } : null;
    let s = String(raw).trim();
    if (!s || /^(null|nil|nan|none|-|—|N\/A|NA)$/i.test(s)) return null;

    s = s.replace(/[\uFF10-\uFF19]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[\uFF0C\u3001]/g, ',')
      .replace(/[\uFF0E]/g, '.')
      .replace(/[\uFF05]/g, '%')
      .replace(/[\u00A5\uFFE5$\u20AC\u00A3]/g, '')
      .replace(/\s|\u3000/g, '')
      .replace(/(元|人民币|RMB|CNY|美元|USD)$/i, '');

    if (!s) return null;

    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    if (/^[-]/.test(s)) { neg = true; s = s.slice(1); }
    else if (s[0] === '+') s = s.slice(1);

    let unit = null;
    const m = s.match(/^(.*?)(万|亿|千|百万|千万)$/);
    if (m && m[2]) { unit = m[2]; s = m[1]; }

    let pct = false;
    if (/%$/.test(s)) { pct = true; s = s.slice(0, -1); }

    if (!NUM_RE.test(s)) return null;
    let v = parseFloat(s.replace(/,/g, ''));
    if (!isFinite(v)) return null;
    if (neg) v = -v;
    if (unit === '万') v *= 1e4;
    else if (unit === '亿') v *= 1e8;
    else if (unit === '千') v *= 1e3;
    else if (unit === '百万') v *= 1e6;
    else if (unit === '千万') v *= 1e7;
    return { value: v, unit: pct ? '%' : unit };
  }

  function isNumericLike(raw) { return !!parseNum(raw); }

  /* ---------------- 日期解析 ---------------- */

  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

  function parseDate(raw) {
    if (raw === null || raw === undefined) return null;
    if (raw instanceof Date) return { ts: raw.getTime(), precision: 'day' };
    let s = String(raw).trim();
    if (!s) return null;
    s = s.replace(/[\uFF10-\uFF19]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });

    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})([T\s].*)?$/);
    if (m) {
      const y = +m[1], mo = +m[2], d = +m[3];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return { ts: Date.UTC(y, mo - 1, d), precision: 'day' };
    }
    m = s.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日?$/);
    if (m) return { ts: Date.UTC(+m[1], +m[2] - 1, +m[3]), precision: 'day' };
    m = s.match(/^(\d{4})[-/.](\d{1,2})$/);
    if (m) {
      const mo = +m[2];
      if (mo >= 1 && mo <= 12) return { ts: Date.UTC(+m[1], mo - 1, 1), precision: 'month' };
    }
    m = s.match(/^(\d{4})年(\d{1,2})月$/);
    if (m) return { ts: Date.UTC(+m[1], +m[2] - 1, 1), precision: 'month' };
    m = s.match(/^(\d{4})$/);
    if (m) {
      const y = +m[1];
      if (y >= 1900 && y <= 2200) return { ts: Date.UTC(y, 0, 1), precision: 'year' };
    }
    m = s.match(/^(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})$/);
    if (m && s.length === 8) {
      const y = +m[1], mo = +m[2], d = +m[3];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return { ts: Date.UTC(y, mo - 1, d), precision: 'day' };
    }
    m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})$/);
    if (m) {
      const mo = MONTHS[m[2].slice(0, 3).toLowerCase()];
      if (mo !== undefined) return { ts: Date.UTC(+m[3], mo, +m[1]), precision: 'day' };
    }
    m = s.match(/^([A-Za-z]{3,})\s+(\d{1,2}),?\s+(\d{4})$/);
    if (m) {
      const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
      if (mo !== undefined) return { ts: Date.UTC(+m[3], mo, +m[2]), precision: 'day' };
    }
    return null;
  }

  function fmtDate(ts, precision) {
    const d = new Date(ts);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const dd = d.getUTCDate();
    if (precision === 'year') return y + '年';
    if (precision === 'month') return y + '-' + pad(m);
    return y + '-' + pad(m) + '-' + pad(dd);
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  /* ---------------- 格式化 ---------------- */

  function fmtInt(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function fmtNum(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    const a = Math.abs(n);
    if (a === 0) return '0';
    if (a >= 1e8) return trimZero((n / 1e8).toFixed(2)) + ' 亿';
    if (a >= 1e5) return trimZero((n / 1e4).toFixed(1)) + ' 万';
    if (a >= 1000) return fmtInt(n);
    if (a >= 1) return trimZero(n.toFixed(2));
    if (a >= 0.01) return trimZero(n.toFixed(3));
    return n.toExponential(1);
  }

  function trimZero(s) { return s.replace(/\.?0+$/, ''); }

  function fmtPct(v, digits) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return (v * 100).toFixed(digits === undefined ? 1 : digits) + '%';
  }

  function bytes(n) {
    if (n === null || n === undefined) return '—';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }

  /* ---------------- 统计 ---------------- */

  function sum(arr) {
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    return s;
  }

  function mean(arr) { return arr.length ? sum(arr) / arr.length : null; }

  function median(arr) {
    if (!arr.length) return null;
    const a = arr.slice().sort(function (x, y) { return x - y; });
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  function std(arr) {
    if (arr.length < 2) return null;
    const m = mean(arr);
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += (arr[i] - m) * (arr[i] - m);
    return Math.sqrt(s / (arr.length - 1));
  }

  function quantile(arr, q) {
    if (!arr.length) return null;
    const a = arr.slice().sort(function (x, y) { return x - y; });
    const pos = (a.length - 1) * q;
    const lo = Math.floor(pos), hi = Math.ceil(pos);
    if (lo === hi) return a[lo];
    return a[lo] + (a[hi] - a[lo]) * (pos - lo);
  }

  function pearson(x, y) {
    const n = Math.min(x.length, y.length);
    if (n < 3) return null;
    let sx = 0, sy = 0;
    for (let i = 0; i < n; i++) { sx += x[i]; sy += y[i]; }
    const mx = sx / n, my = sy / n;
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < n; i++) {
      const a = x[i] - mx, b = y[i] - my;
      num += a * b; dx += a * a; dy += b * b;
    }
    if (!dx || !dy) return null;
    return num / Math.sqrt(dx * dy);
  }

  /* ---------------- 其它 ---------------- */

  let seq = 0;
  function uid(prefix) { seq += 1; return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + seq; }

  function download(filename, content, mime) {
    try {
      const blob = new Blob(['\ufeff', content], { type: (mime || 'text/plain') + ';charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      return true;
    } catch (e) { return false; }
  }

  function safeName(s) { return String(s || '分析报告').replace(/[\\/:*?"<>|\r\n]/g, '-').slice(0, 60); }

  /** 编码探测：BOM → 严格 UTF-8 → GB18030 回落 */
  function decodeBuffer(buf) {
    const u8 = new Uint8Array(buf);
    if (u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) {
      return { text: new TextDecoder('utf-8').decode(u8.subarray(3)), encoding: 'UTF-8 (BOM)' };
    }
    if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) {
      return { text: new TextDecoder('utf-16le').decode(u8.subarray(2)), encoding: 'UTF-16LE' };
    }
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(u8), encoding: 'UTF-8' };
    } catch (e) {
      try { return { text: new TextDecoder('gb18030').decode(u8), encoding: 'GB18030 / GBK' }; }
      catch (e2) { return { text: new TextDecoder('utf-8').decode(u8), encoding: 'UTF-8' }; }
    }
  }

  return {
    h: h, clear: clear, toast: toast,
    parseNum: parseNum, isNumericLike: isNumericLike,
    parseDate: parseDate, fmtDate: fmtDate, pad: pad,
    fmtInt: fmtInt, fmtNum: fmtNum, fmtPct: fmtPct, bytes: bytes,
    sum: sum, mean: mean, median: median, std: std, quantile: quantile, pearson: pearson,
    uid: uid, download: download, safeName: safeName, decodeBuffer: decodeBuffer
  };
})();
