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
    if (window.InsightGateway?.offline) throw new Error('严格离线模式已关闭联网抓取');
    const qs = Object.keys(params).map(function (k) { return k + '=' + params[k]; }).join('&');
    const res = await fetch(BASE + '?' + qs, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error('数据接口返回 HTTP ' + res.status);
    const j = await res.json();
    if (!j.success || !j.result || !j.result.data) throw new Error(j.message || '接口未返回数据');
    return j.result.data;
  }

  function annualRows(rows, years) {
    return rows.filter(r => /^\d{4}-12-31(?:[ T]|$)/.test(r.REPORT_DATE) &&
      years.includes(r.REPORT_DATE.slice(0,4)));
  }

  function quoteNumber(v) {
    if (typeof v !== 'number' && (typeof v !== 'string' || !v.trim())) return null;
    return Number.isFinite(+v) ? +v : null;
  }

  /** 拉取单只股票最近 years 年的三大报表，组装为 fin.js 模型 */
  async function fetchFinancials(stock, years) {
    if (window.InsightGateway?.offline) throw new Error('严格离线模式已关闭联网抓取');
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

    // 每个会计年度单独归集，同一报表期的三张表才可参与推导。
    const fields = {
      INCOME: { revenue:'TOTAL_OPERATE_INCOME', cost:'OPERATE_COST', selling:'SALE_EXPENSE',
        admin:'MANAGE_EXPENSE', finance:'FINANCE_EXPENSE', operatingProfit:'OPERATE_PROFIT',
        totalProfit:'TOTAL_PROFIT', tax:'INCOME_TAX', netProfit:'NETPROFIT' },
      BALANCE: { cash:'MONETARYFUNDS', receivables:'ACCOUNTS_RECE', inventory:'INVENTORY',
        fixedAssets:'FIXED_ASSET', totalAssets:'TOTAL_ASSETS', payables:'ACCOUNTS_PAYABLE',
        shortDebt:'SHORT_LOAN', longDebt:'LONG_LOAN', interestDebt:'INTEREST_DEBT',
        totalLiabilities:'TOTAL_LIABILITIES', equity:'TOTAL_EQUITY' },
      CASHFLOW: { ocf:'NETCASH_OPERATE', icf:'NETCASH_INVEST', fcfFin:'NETCASH_FINANCE',
        capex:'CONSTRUCT_LONG_ASSET', distributionAndInterestPaid:'ASSIGN_DIVIDEND_PORFIT' }
    };
    const reports = [];
    const observedAt = new Date().toISOString();
    const currencies = new Set(), scopes = new Set();
    wanted.forEach(function (year) {
      const parts = [];
      REPORTS.forEach(function (statement) {
        const rows = datasets[statement].filter(r=>r.REPORT_DATE.startsWith(year));
        if (!rows.length) return;
        const keys = [null], matrix = [['科目']], origins = [null];
        const dates = rows.map(r=>r.REPORT_DATE.slice(0,10));
        matrix[0].push(...dates);
        rows.forEach(function (r) {
          if (r.SECURITY_CODE && String(r.SECURITY_CODE) !== code) throw new Error('报表证券代码不一致');
          currencies.add(r.CURRENCY || 'CNY');
          scopes.add(r.REPORT_SCOPE || 'unknown');
        });
        Object.entries(fields[statement]).forEach(function ([key,field]) {
          keys.push(key);
          matrix.push([field,...rows.map(r=>r[field])]);
          origins.push(rows.map((r,i)=>({reportDate:dates[i], observedAt,
            disclosureDate:r.NOTICE_DATE ? String(r.NOTICE_DATE).slice(0,10) : null})));
        });
        parts.push({statement, keys, matrix, origins, unit:'元',
          currency:rows[0].CURRENCY || 'CNY', scope:rows[0].REPORT_SCOPE || 'unknown'});
      });
      if (parts.length) reports.push({sourceId:'eastmoney:' + code + ':' + year, reportYear:+year, parts});
    });
    if (currencies.size > 1 || scopes.size > 1) throw new Error('报表币种或范围不一致，请分别导入');
    const {model} = Fin.parseReports(stock.n + '（' + code + '）', reports, {unit:'元',source:'eastmoney'});
    model.periods = model.periodMeta.map(p=>String(p.fiscalYear));
    model.sourceCode = code;
    return model;
  }

  /** 实时行情：回填股价 / 总股本 / 市值到 assumptions */
  async function fetchQuote(stock) {
    if (window.InsightGateway?.offline) throw new Error('严格离线模式已关闭联网抓取');
    const secid = stock.m + '.' + stock.c;
    const url = 'https://push2.eastmoney.com/api/qt/stock/get?secid=' + secid +
      '&fields=f43,f57,f58,f84,f116,f162,f167&fltt=2&invt=2';
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const j = await res.json();
    if (!j || !j.data) return null;
    const d = j.data;
    const price = quoteNumber(d.f43), shares = quoteNumber(d.f84);
    // 行情接口未提供这两个字段各自的有效日，抓取时刻单独保存。
    const observedAt = new Date().toISOString();
    return {
      marketMeta: {
        price: {sourceId:'eastmoney:' + secid + ':f43', unit:'元/股', asOf:null, observedAt},
        shares: {sourceId:'eastmoney:' + secid + ':f84', unit:'股', asOf:null, observedAt}
      },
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
    if (window.InsightGateway?.offline) throw new Error('严格离线模式已关闭联网抓取');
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
        model.marketMeta = q.marketMeta;
        if (q.price !== null) model.assumptions.price = q.price;
        if (q.shares !== null) model.assumptions.shares = q.shares / 1e8; // 兼容估值输入的亿股单位
        model.quote = q;
      }
    } catch (e) { /* 行情失败不阻塞 */ }
    step('完成');
    return { model: model, stock: stock, candidates: hits };
  }

  /* ---------------- 任意网址抓取 ---------------- */

  async function fetchUrl(url) {
    if (window.InsightGateway?.offline) throw new Error('严格离线模式已关闭联网抓取');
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
