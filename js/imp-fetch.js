/* imp-fetch.js — 公开网络抓取：A 股财报（东方财富公开接口）+ 任意网址文件
 *
 * A 股路径：本地股票名单搜索 → 拉取三大报表（年报口径，最近 5 期）→ 组装财务模型，
 * 并用实时行情回填股价与总股本，DCF 可直接出每股价值。
 * 全部接口允许浏览器跨域直连（Access-Control-Allow-Origin: *），无需代理。
 */
window.Get = (function () {
  'use strict';

  const BASE = 'https://datacenter-web.eastmoney.com/api/data/v1/get';
  const REPORTS = ['BALANCE', 'INCOME', 'CASHFLOW'];

  let stockList = null; // {updated, stocks:[{c,m,n}]}

  /* ---------------- 股票名单 ---------------- */

  function normalize(s) { return String(s == null ? '' : s).replace(/[\s\u3000Ａ-Ｚａ-ｚ０-９]/g, function (c) {
    if (c === '\u3000' || c === ' ') return '';
    const code = c.charCodeAt(0);
    if (code >= 0xFF01 && code <= 0xFF5E) return String.fromCharCode(code - 0xFEE0);
    return c;
  }).toLowerCase(); }

  async function stocks() {
    if (stockList) return stockList;
    const res = await fetch('assets/stocks.json', { cache: 'force-cache' });
    if (!res.ok) throw new Error('股票名单加载失败（assets/stocks.json 缺失）');
    stockList = await res.json();
    return stockList;
  }

  /** 本地搜索：按代码前缀或名称/拼音包含匹配，返回前 n 条 */
  async function search(query, n) {
    n = n || 8;
    const list = (await stocks()).stocks;
    let q = normalize(query);
    if (!q) return list.slice(0, n);
    // 串里带 6 位代码（如「贵州茅台(600519)」）时优先按代码精确匹配
    const codeIn = q.match(/(\d{6})/);
    if (codeIn) {
      const exact = list.filter(function (s) { return String(s.c) === codeIn[1]; });
      if (exact.length) return exact;
    }
    const hits = [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const code = String(s.c);
      if (code.indexOf(q) === 0) { hits.push(s); if (hits.length >= n) return hits; }
    }
    for (let i = 0; i < list.length && hits.length < n; i++) {
      if (normalize(list[i].n).indexOf(q) >= 0) hits.push(list[i]);
    }
    return hits;
  }

  /* ---------------- 三大报表 ---------------- */

  async function apiGet(params) {
    const qs = Object.keys(params).map(function (k) { return k + '=' + params[k]; }).join('&');
    const res = await fetch(BASE + '?' + qs, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error('数据接口返回 HTTP ' + res.status);
    const j = await res.json();
    if (!j.success || !j.result || !j.result.data) throw new Error(j.message || '接口未返回数据');
    return j.result.data;
  }

  function annualRows(rows, years) {
    const byDate = {};
    rows.forEach(function (r) {
      const d = String(r.REPORT_DATE || '');
      if (!/12-31/.test(d)) return; // 只取年报
      byDate[d.slice(0, 4)] = r;
    });
    const out = [];
    years.forEach(function (y) { if (byDate[y]) out.push(byDate[y]); });
    return out;
  }

  function num(v) {
    return (typeof v === 'number' && isFinite(v)) ? v : null;
  }

  /** 拉取单只股票最近 years 年的三大报表，组装为 fin.js 模型 */
  async function fetchFinancials(stock, years) {
    years = years || 5;
    const code = String(stock.c);
    const thisYear = new Date().getFullYear();
    const wanted = [];
    for (let i = 0; i < years + 1; i++) {
      const y = thisYear - i - 1; // 去掉当年（年报未出）
      wanted.push(String(y));
      if (wanted.length >= years) break;
    }
    wanted.sort();

    const datasets = {};
    for (let i = 0; i < REPORTS.length; i++) {
      const rep = REPORTS[i];
      const rows = await apiGet({
        reportName: 'RPT_DMSK_FN_' + rep,
        columns: 'ALL',
        filter: '(SECURITY_CODE="' + code + '")',
        pageNumber: 1, pageSize: 50,
        sortTypes: -1, sortColumns: 'REPORT_DATE',
        source: 'WEB', client: 'WEB'
      });
      datasets[rep] = annualRows(rows, wanted);
      if (!datasets[rep].length) throw new Error('该股票没有可用的年报数据');
    }

    const periods = datasets.INCOME.map(function (r) { return String(r.REPORT_DATE).slice(0, 4); });
    const n = periods.length;
    const series = function (rows, field) {
      const out = new Array(n).fill(null);
      periods.forEach(function (p, i) {
        const row = rows.find(function (r) { return String(r.REPORT_DATE).slice(0, 4) === p; });
        if (row) out[i] = num(row[field]);
      });
      return out;
    };

    const B = datasets.BALANCE, I = datasets.INCOME, C = datasets.CASHFLOW;
    const data = {
      revenue: series(I, 'TOTAL_OPERATE_INCOME'),
      cost: series(I, 'OPERATE_COST'),
      selling: series(I, 'SALE_EXPENSE'),
      admin: series(I, 'MANAGE_EXPENSE'),
      finance: series(I, 'FINANCE_EXPENSE'),
      operatingProfit: series(I, 'OPERATE_PROFIT'),
      totalProfit: series(I, 'TOTAL_PROFIT'),
      tax: series(I, 'INCOME_TAX'),
      netProfit: I.map(function (r) {
        const tp = num(r.TOTAL_PROFIT), tx = num(r.INCOME_TAX);
        return (tp !== null && tx !== null) ? tp - tx : null;
      }),
      cash: series(B, 'MONETARYFUNDS'),
      receivables: series(B, 'ACCOUNTS_RECE'),
      inventory: series(B, 'INVENTORY'),
      fixedAssets: series(B, 'FIXED_ASSET'),
      totalAssets: series(B, 'TOTAL_ASSETS'),
      payables: series(B, 'ACCOUNTS_PAYABLE'),
      shortDebt: series(B, 'SHORT_LOAN'),
      totalLiabilities: series(B, 'TOTAL_LIABILITIES'),
      equity: series(B, 'TOTAL_EQUITY'),
      ocf: series(C, 'NETCASH_OPERATE'),
      icf: series(C, 'NETCASH_INVEST'),
      fcfFin: series(C, 'NETCASH_FINANCE'),
      capex: series(C, 'CONSTRUCT_LONG_ASSET')
    };
    // 全空科目剔除
    Object.keys(data).forEach(function (k) {
      if (data[k].every(function (v) { return v === null; })) delete data[k];
    });

    // 派生科目补全（与 Fin.parseTable 的 ensure 逻辑一致；直构模型不经 parseTable）
    const col = function (k) { return data[k] || null; };
    const derive = function (key, fn) {
      if (data[key]) return;
      data[key] = new Array(n).fill(null);
      for (let i = 0; i < n; i++) data[key][i] = fn(i);
      if (data[key].every(function (v) { return v === null; })) delete data[key];
    };
    derive('grossProfit', function (i) {
      const r = col('revenue'), c = col('cost');
      return (r && c && r[i] !== null && c[i] !== null) ? r[i] - c[i] : null;
    });
    derive('ebit', function (i) {
      const op = col('operatingProfit');
      return (op && op[i] !== null) ? op[i] + ((col('finance') || [])[i] || 0) : null;
    });
    derive('netProfit', function (i) {
      const tp = col('totalProfit'), tx = col('tax');
      return (tp && tx && tp[i] !== null && tx[i] !== null) ? tp[i] - tx[i] : null;
    });
    derive('interestDebt', function (i) {
      const s = (col('shortDebt') || [])[i], l = (col('longDebt') || [])[i];
      return (s !== null && s !== undefined) || (l !== null && l !== undefined) ? (s || 0) + (l || 0) : null;
    });
    derive('fcf', function (i) {
      const o = col('ocf'), c = col('capex');
      return (o && c && o[i] !== null && c[i] !== null) ? o[i] - c[i] : null;
    });

    const model = {
      id: 'fin_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      type: 'financial',
      name: stock.n + '（' + code + '）',
      createdAt: Date.now(),
      unit: '元',
      periods: periods,
      data: data,
      assumptions: null,
      source: 'eastmoney',
      sourceCode: code
    };
    model.assumptions = Fin.autoAssumptions(model);
    return model;
  }

  /** 实时行情：回填股价 / 总股本 / 市值到 assumptions */
  async function fetchQuote(stock) {
    const secid = stock.m + '.' + stock.c;
    const url = 'https://push2.eastmoney.com/api/qt/stock/get?secid=' + secid +
      '&fields=f43,f57,f58,f84,f116,f162,f167&fltt=2&invt=2';
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const j = await res.json();
    if (!j || !j.data) return null;
    const d = j.data;
    const price = (typeof d.f43 === 'number') ? d.f43 : (isFinite(+d.f43) ? +d.f43 : null);
    const shares = (typeof d.f84 === 'number') ? d.f84 : (isFinite(+d.f84) ? +d.f84 : null);
    return {
      name: d.f58 || stock.n,
      price: price,               // 元/股（fltt=2 已是小数）
      shares: shares,             // 股
      marketCap: (typeof d.f116 === 'number') ? d.f116 : null,
      peTTM: (typeof d.f162 === 'number') ? d.f162 : null,
      pb: (typeof d.f167 === 'number') ? d.f167 : null
    };
  }

  /** 一站式：搜索 → 三表 → 行情 → 模型（含 price/shares 假设） */
  async function fetchModel(target, onStep) {
    const step = function (t) { if (onStep) { try { onStep(t); } catch (e) { /* 忽略 */ } } };
    // target 可以是搜索词，也可以是已选中的 {c, m, n} 股票对象
    let stock, hits;
    if (target && typeof target === 'object' && target.c) {
      stock = target;
      hits = [stock];
      step('已匹配：' + stock.n + '（' + stock.c + '），正在拉取三大报表…');
    } else {
      step('正在搜索「' + target + '」…');
      hits = await search(target, 6);
      if (!hits.length) throw new Error('没有找到匹配的股票，试试代码（如 600519）或名称关键字');
      stock = hits[0];
      step('已匹配：' + stock.n + '（' + stock.c + '），正在拉取三大报表…');
    }
    const model = await fetchFinancials(stock, 5);
    step('正在获取最新行情…');
    try {
      const q = await fetchQuote(stock);
      if (q) {
        if (q.price) model.assumptions.price = q.price;
        if (q.shares) model.assumptions.shares = +(q.shares / 1e8).toFixed(4); // 亿股
        model.quote = q;
      }
    } catch (e) { /* 行情失败不阻塞 */ }
    step('完成');
    return { model: model, stock: stock, candidates: hits };
  }

  /* ---------------- 任意网址抓取 ---------------- */

  async function fetchUrl(url) {
    let res;
    try {
      res = await fetch(url, { mode: 'cors', signal: AbortSignal.timeout(30000) });
    } catch (e) {
      throw new Error('抓取失败：该地址不允许跨域读取（CORS），或网络不可达。可改为浏览器下载后把文件拖进来。');
    }
    if (!res.ok) throw new Error('抓取失败：服务器返回 HTTP ' + res.status);
    const blob = await res.blob();
    if (blob.size > 30 * 1024 * 1024) throw new Error('文件超过 30MB，请下载后本地处理');
    let name = 'remote-file';
    try {
      const u = new URL(url);
      name = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || 'remote-file');
    } catch (e) { /* 忽略 */ }
    if (!/\./.test(name)) name += '.txt';
    return new File([blob], name, { type: blob.type || 'application/octet-stream' });
  }

  return {
    stocks: stocks,
    search: search,
    fetchFinancials: fetchFinancials,
    fetchQuote: fetchQuote,
    fetchModel: fetchModel,
    fetchUrl: fetchUrl
  };
})();
