/* calcdoc.js — 计算过程说明书（纯逻辑，无 DOM 依赖）
 *
 * 从财务模型与 Fin.analyze 结果实时生成「计算过程」文档（Markdown）：
 * 数据来源 → 每项比率的公式/代入/中间步骤/结果/评分 → 杜邦 → 综合评分 →
 * DCF（假设、CAPM/WACC、逐年 FCFF、终值、估值链）→ 相对估值 → 敏感性 → 行业分位 → 同业排名。
 * 所有数字直接引用 model / analysis，与页面展示保证同源一致。
 *
 * 公式文案与 Fin.METRICS 的 calc 实现一一对应；改动 fin.js 计算时请同步本表。
 */
window.CalcDoc = (function () {
  'use strict';

  /* ================= 格式化 ================= */

  function money(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    const a = Math.abs(v);
    if (a >= 1e8) return (v / 1e8).toFixed(2) + ' 亿';
    if (a >= 1e4) return (v / 1e4).toFixed(1) + ' 万';
    return v.toFixed(0) + ' 元';
  }
  function num(v, dg) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return v.toFixed(dg === undefined ? 2 : dg);
  }
  function pct(v, dg) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return (v * 100).toFixed(dg === undefined ? 1 : dg) + '%';
  }
  // 带正负号的百分比（与页面 fmt.signed 一致：正数加 +）
  function signed(v, dg) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return (v > 0 ? '+' : '') + pct(v, dg);
  }
  // 千分位，用于「原表数值」
  function grp(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return v.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  }
  function table(head, body) {
    return '| ' + head.join(' | ') + ' |\n| ' + head.map(function () { return '---'; }).join(' | ') + ' |\n' +
      body.map(function (row) { return '| ' + row.join(' | ') + ' |'; }).join('\n');
  }
  // 比率/指标的展示值（与页面 fmt 一致：pct 一位小数、天数一位小数、倍数两位小数）
  function shown(mt, v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return mt.fmt === 'pct' ? pct(v) : mt.fmt === 'day' ? num(v, 1) + ' 天' : num(v) + 'x';
  }
  // 评分阈值按指标自身的单位展示（0.25 → 25%）
  function bandTxt(mt, b) {
    if (mt.fmt === 'pct') return pct(b, 1).replace('.0%', '%');
    if (mt.fmt === 'day') return num(b, 0) + ' 天';
    return num(b, 2).replace(/\.00$/, '') + 'x';
  }
  function periodWord(n) {
    const cn = { 2: '两', 3: '三', 4: '四', 5: '五' };
    return (cn[n] || String(n)) + '年序列';
  }

  /* ================= 平均口径（与 fin.js avgCur 一致） ================= */

  function avgCur(d, k, i) {
    const arr = d[k];
    if (!arr || arr[i] === null) return null;
    if (i > 0 && arr[i - 1] !== null) return { v: (arr[i] + arr[i - 1]) / 2, avg: true };
    return { v: arr[i], avg: false };
  }

  /* 最近一期有效值（与 fin.js lastValid 一致：DCF 的净债务、基期营收都取它，而不是当期下标或最大值） */
  function lastValid(arr) {
    if (!arr) return null;
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i] !== null && arr[i] !== undefined && isFinite(arr[i])) return arr[i];
    }
    return null;
  }

  /* ================= 科目名称与来源 ================= */

  // fin.js ITEMS 之外的科目名
  var LABEL = { ebit: 'EBIT（息税前利润）', totalProfit: '利润总额', fcf: '自由现金流' };

  // fin.js parseTable 的 ensure() 补全规则（原表没给时按此推导），用于标注数据来源
  var DERIVED = {
    grossProfit: '营业收入 − 营业成本',
    totalAssets: '总负债 + 所有者权益',
    totalLiabilities: '总资产 − 所有者权益',
    equity: '总资产 − 总负债',
    operatingProfit: '毛利润 − 销售费用 − 管理费用 − 研发费用 − 财务费用',
    ebit: '营业利润 + 财务费用',
    totalProfit: 'EBIT',
    netProfit: '利润总额 − 所得税',
    interestDebt: '短期借款 + 长期借款',
    fcf: '经营现金流 − 资本开支'
  };

  function itemLabel(k) {
    if (LABEL[k]) return LABEL[k];
    const it = (window.Fin ? Fin.ITEMS : []).filter(function (x) { return x.key === k; })[0];
    return it ? it.label : k;
  }

  /* ================= 比率公式与代入 ================= */

  // 与 Fin.METRICS calc 一一对应；num/den 返回 {v, text}，缺数据返回 null
  // 非比值型指标（现金转换周期）返回 {expr, mid}：expr 为逐项代入，mid 为汇总算式
  function ratioInput(key, model, i, tax) {
    const d = model.data;
    const g = function (k) { return (d[k] && d[k][i] !== null && d[k][i] !== undefined) ? d[k][i] : null; };
    const m = function (k) { return avgCur(d, k, i); };
    const pair = function (nv, nt, dv, dt) {
      if (nv === null || dv === null || !dv) return null;
      return { num: nv, den: dv, numText: nt, denText: dt };
    };
    const avgTxt = function (o, name) { return (o.avg ? '平均' + name : name + '（当期，缺上期）') + ' ' + money(o.v); };
    switch (key) {
      case 'grossMargin': return pair(g('grossProfit'), '毛利润 ' + money(g('grossProfit')), g('revenue'), '营业收入 ' + money(g('revenue')));
      case 'opMargin': return pair(g('operatingProfit'), '营业利润 ' + money(g('operatingProfit')), g('revenue'), '营业收入 ' + money(g('revenue')));
      case 'netMargin': return pair(g('netProfit'), '净利润 ' + money(g('netProfit')), g('revenue'), '营业收入 ' + money(g('revenue')));
      case 'roe': {
        const e = m('equity');
        if (!e || g('netProfit') === null) return null;
        return pair(g('netProfit'), '净利润 ' + money(g('netProfit')), e.v, avgTxt(e, '所有者权益'));
      }
      case 'roa': {
        const a = m('totalAssets');
        if (!a || g('netProfit') === null) return null;
        return pair(g('netProfit'), '净利润 ' + money(g('netProfit')), a.v, avgTxt(a, '总资产'));
      }
      case 'roic': {
        const ebit = g('ebit');
        if (ebit === null) return null;
        const t = tax || 0.25;
        const nopat = ebit * (1 - t);
        const idv = g('interestDebt') || 0, eqv = g('equity') || 0;
        const den = idv + eqv;
        if (!den) return null;
        return pair(nopat, 'NOPAT = EBIT × (1 − 税率) = ' + money(ebit) + ' × (1 − ' + pct(t) + ') = ' + money(nopat),
          den, '(有息负债 + 所有者权益) = ' + money(idv) + ' + ' + money(eqv) + ' = ' + money(den));
      }
      case 'revGrowth': {
        if (i === 0 || g('revenue') === null || d.revenue[i - 1] === null) return null;
        const prev = d.revenue[i - 1];
        return pair(g('revenue') - prev, '(' + money(g('revenue')) + ' − ' + money(prev) + ')', Math.abs(prev), '|' + money(prev) + '|');
      }
      case 'npGrowth': {
        if (i === 0 || g('netProfit') === null || d.netProfit[i - 1] === null) return null;
        const prev = d.netProfit[i - 1];
        return pair(g('netProfit') - prev, '(' + money(g('netProfit')) + ' − ' + money(prev) + ')', Math.abs(prev), '|' + money(prev) + '|');
      }
      case 'taGrowth': {
        if (i === 0 || g('totalAssets') === null || d.totalAssets[i - 1] === null) return null;
        const prev = d.totalAssets[i - 1];
        return pair(g('totalAssets') - prev, '(' + money(g('totalAssets')) + ' − ' + money(prev) + ')', Math.abs(prev), '|' + money(prev) + '|');
      }
      case 'debtRatio': return pair(g('totalLiabilities'), '负债合计 ' + money(g('totalLiabilities')), g('totalAssets'), '资产总计 ' + money(g('totalAssets')));
      case 'currentRatio': return pair(g('currentAssets'), '流动资产 ' + money(g('currentAssets')), g('currentLiabilities'), '流动负债 ' + money(g('currentLiabilities')));
      case 'quickRatio': {
        const ca = g('currentAssets'), inv = g('inventory');
        if (ca === null) return null;
        const q = ca - (inv || 0);
        return pair(q, '流动资产 − 存货 = ' + money(ca) + ' − ' + money(inv || 0) + ' = ' + money(q), g('currentLiabilities'), '流动负债 ' + money(g('currentLiabilities')));
      }
      case 'intCover': {
        const fin = g('finance');
        if (fin === null || fin <= 0 || g('ebit') === null) return null;   // 与 fin.js 一致：财务费用>0 才计算
        return pair(g('ebit'), 'EBIT ' + money(g('ebit')), fin, '财务费用 ' + money(fin));
      }
      case 'taTurn': {
        const a = m('totalAssets');
        if (!a || g('revenue') === null) return null;
        return pair(g('revenue'), '营业收入 ' + money(g('revenue')), a.v, avgTxt(a, '总资产'));
      }
      case 'invTurn': {
        const inv = m('inventory');
        if (!inv || g('cost') === null) return null;
        return pair(g('cost'), '营业成本 ' + money(g('cost')), inv.v, avgTxt(inv, '存货'));
      }
      case 'arTurn': {
        const ar = m('receivables');
        if (!ar || g('revenue') === null) return null;
        return pair(g('revenue'), '营业收入 ' + money(g('revenue')), ar.v, avgTxt(ar, '应收账款'));
      }
      case 'ccc': {
        // 与 fin.js 一致：三个周转率分别用 营业成本/平均存货、营业收入/平均应收、营业成本/平均应付
        const cost = g('cost'), rev = g('revenue');
        const inv = m('inventory'), ar = m('receivables'), ap = m('payables');
        if (cost === null || rev === null || !inv || !ar || !ap || !inv.v || !ar.v || !ap.v) return null;
        const dInv = 365 * inv.v / cost, dAr = 365 * ar.v / rev, dAp = 365 * ap.v / cost;
        const day = function (v) { return num(v, 1) + ' 天'; };
        return {
          expr: '存货周转天数 = 365 ÷ 存货周转率 ' + num(cost / inv.v) + ' = ' + day(dInv) +
            '；应收周转天数 = 365 ÷ 应收周转率 ' + num(rev / ar.v) + ' = ' + day(dAr) +
            '；应付周转天数 = 365 ÷ 应付周转率 ' + num(cost / ap.v) + ' = ' + day(dAp),
          mid: num(dInv, 1) + ' + ' + num(dAr, 1) + ' − ' + num(dAp, 1) + ' = ' + day(dInv + dAr - dAp)
        };
      }
      case 'ocfRatio': return pair(g('ocf'), '经营现金流 ' + money(g('ocf')), g('netProfit'), '净利润 ' + money(g('netProfit')));
      case 'fcfMargin': {
        const o = g('ocf'), c = g('capex');
        if (o === null || c === null || g('revenue') === null) return null;
        const fcf = o - c;
        return pair(fcf, '经营现金流 − 资本开支 = ' + money(o) + ' − ' + money(c) + ' = ' + money(fcf), g('revenue'), '营业收入 ' + money(g('revenue')));
      }
      case 'capexIntensity': return pair(g('capex'), '资本开支 ' + money(g('capex')), g('revenue'), '营业收入 ' + money(g('revenue')));
      default: return null;
    }
  }

  // 公式文案（与 fin.js METRICS calc 一一对应）
  var FORMULA = {
    grossMargin: '毛利率 = 毛利润 ÷ 营业收入',
    opMargin: '营业利润率 = 营业利润 ÷ 营业收入',
    netMargin: '净利率 = 净利润 ÷ 营业收入',
    roe: 'ROE = 净利润 ÷ 平均所有者权益',
    roa: 'ROA = 净利润 ÷ 平均总资产',
    roic: 'ROIC = EBIT×(1−税率) ÷ (有息负债 + 所有者权益)',
    revGrowth: '营收增速 = (本期营收 − 上期营收) ÷ |上期营收|',
    npGrowth: '净利增速 = (本期净利 − 上期净利) ÷ |上期净利|',
    taGrowth: '总资产增速 = (本期总资产 − 上期总资产) ÷ |上期总资产|',
    debtRatio: '资产负债率 = 负债合计 ÷ 资产总计',
    currentRatio: '流动比率 = 流动资产 ÷ 流动负债',
    quickRatio: '速动比率 = (流动资产 − 存货) ÷ 流动负债',
    intCover: '利息保障倍数 = EBIT ÷ 财务费用（仅财务费用 > 0 时计算）',
    taTurn: '总资产周转率 = 营业收入 ÷ 平均总资产',
    invTurn: '存货周转率 = 营业成本 ÷ 平均存货',
    arTurn: '应收周转率 = 营业收入 ÷ 平均应收账款',
    ccc: '现金转换周期 = 365/存货周转率 + 365/应收周转率 − 365/应付周转率',
    ocfRatio: '经营现金流/净利润 = 经营现金流净额 ÷ 净利润',
    fcfMargin: '自由现金流/营收 = (经营现金流 − 资本开支) ÷ 营业收入',
    capexIntensity: '资本开支/营收 = 资本开支 ÷ 营业收入'
  };

  var GROUPS = [
    { key: 'profit', label: '盈利能力', weight: 0.30 },
    { key: 'growth', label: '成长能力', weight: 0.20 },
    { key: 'solvency', label: '偿债能力', weight: 0.20 },
    { key: 'efficiency', label: '营运能力', weight: 0.15 },
    { key: 'cash', label: '现金流质量', weight: 0.15 }
  ];

  function scoreText(metric, v) {
    if (v === null || v === undefined || !isFinite(v)) return '无法计算（数据缺失），不参与评分';
    const b = metric.bands;
    const dirTxt = metric.lower ? '越低越好' : '越高越好';
    let s;
    if (metric.lower) s = v <= b[0] ? 4 : v <= b[1] ? 3 : v <= b[2] ? 2 : 1;
    else s = v >= b[0] ? 4 : v >= b[1] ? 3 : v >= b[2] ? 2 : 1;
    const cmp = metric.lower
      ? (s === 4 ? '≤' + bandTxt(metric, b[0]) : s === 3 ? '≤' + bandTxt(metric, b[1]) : s === 2 ? '≤' + bandTxt(metric, b[2]) : '>' + bandTxt(metric, b[2]))
      : (s === 4 ? '≥' + bandTxt(metric, b[0]) : s === 3 ? '≥' + bandTxt(metric, b[1]) : s === 2 ? '≥' + bandTxt(metric, b[2]) : '<' + bandTxt(metric, b[2]));
    return s + '/4（判定阈值：' + cmp + '，' + dirTxt + '）';
  }

  /* ================= 文档构建 ================= */

  function build(model, analysis, bench) {
    const r = analysis.ratios;
    const F = window.Fin || {};
    if (F.withProvenance) model = F.withProvenance(model);
    const n = model.periods.length;
    const i = n - 1;
    const unit = model.unit === '元' ? '元' : ('元（原表 ' + model.unit + '）');
    const md = [];
    // 某科目某期的取值（缺数据统一返回 null）
    const val = function (k, idx) {
      const arr = model.data[k];
      return (arr && arr[idx] !== null && arr[idx] !== undefined && isFinite(arr[idx])) ? arr[idx] : null;
    };

    md.push('# 计算过程说明书 — ' + model.name);
    md.push('');
    md.push('> 生成时间：' + new Date().toLocaleString('zh-CN') +
      ' ｜ 数据基准期：' + model.periods[i] + '（最近一期）｜ 数值单位：' + unit +
      ' ｜ 本文档所有数字与页面展示同源（Fin.analyze），四舍五入仅影响显示、不影响计算。');

    /* 一、数据来源 */
    md.push('');
    md.push('## 一、数据来源');
    md.push('');
    // 口径信息取自 Fin.provenance()，与页面顶部「数据口径」条完全同源
    const pv = F.provenance ? F.provenance(model) : null;
    if (pv) {
      md.push('**数据来源**：' + pv.source.label + (pv.source.detail ? '（' + pv.source.detail + '）' : '') + '。');
      md.push('');
      md.push('**报告期**：' + pv.period.from + ' – ' + pv.period.to + '，共 ' + pv.period.count + ' 期' +
        (pv.period.interim ? '，含中期数据' : '，年报口径') +
        (pv.period.gaps.length ? '；期间不连续（' + pv.period.gaps.join('、') + '）' : '') + '。');
      md.push('');
      md.push('**单位**：原表按「' + pv.unit.original + '」编制，系统内部统一折算为元后计算；比率不受单位影响。');
      md.push('');
      if (pv.subjects.known) {
        md.push('**取数方式**：' + pv.subjects.total + ' 个科目中，' + pv.subjects.raw + ' 个至少有一期直接取自原表，' +
          pv.subjects.derived + ' 个完全由其他科目推导' +
          (pv.subjects.derivedLabels.length ? '（' + pv.subjects.derivedLabels.join('、') + '）' : '') + '。');
      } else {
        md.push('**取数方式**：该模型建立较早，没有记录哪些值直接取自原表，下表来源一栏只能标为「原表或系统补全」。');
      }
      md.push('');
      if (pv.issues.length) {
        md.push('**数据核对提示（' + pv.issues.length + ' 项，使用结论前请先确认）**：');
        md.push('');
        pv.issues.forEach(function (it) {
          const tag = { check: '勾稽', missing: '缺失', unmatched: '未识别', gap: '期间' }[it.type] || '提示';
          md.push('- 「' + tag + '」' + it.text);
        });
        md.push('');
      } else if (pv.checks.length) {
        md.push('勾稽核对：已检查 ' + pv.checks.length + ' 项（资产=负债+权益、净利润=利润总额−所得税、毛利=营业收入−营业成本，仅对参与项都取自原表的期间检查，阈值 2%），未发现异常。');
        md.push('');
      }
    }
    md.push('模型期间：' + model.periods.join('、') + '。比率与估值的取数基准为最近一期（' + model.periods[i] +
      '）；涉及「平均」口径的科目取（期初+期末）/2，缺上期时退回当期值并在公式旁标注。下表列出全部用到的科目及其来源（金额为 ' + model.periods[i] + ' 年末/全年数）。');
    md.push('');
    const scale = F.scaleOf ? F.scaleOf(model.unit)
      : (model.unit === '万元' ? 1e4 : model.unit === '亿元' ? 1e8 : model.unit === '千元' ? 1e3 : 1);
    // 无法核验的历史来源，不能仅根据 rawMap=false 标成推导。
    const hasRawMap = !!(model.rawMap && typeof model.rawMap === 'object');
    const isRaw = function (k, idx) {
      if (!hasRawMap || model.cellMeta?.[k]?.[idx]?.kind === 'unknown') return null;
      return !!(model.rawMap[k] && model.rawMap[k][idx]);
    };
    const srcKeys = [];
    (F.ITEMS || []).forEach(function (it) {
      srcKeys.push(it.key);
      if (it.key === 'operatingProfit') srcKeys.push('ebit');
    });
    ['totalProfit', 'fcf'].forEach(function (k) {
      if (srcKeys.indexOf(k) < 0) srcKeys.push(k);      // ITEMS 里已有的不重复列
    });
    const srcRows = srcKeys.filter(function (k) { return val(k, i) !== null; }).map(function (k) {
      const raw = isRaw(k, i);
      const derived = model.cellMeta?.[k]?.[i]?.formula || DERIVED[k] || '由其他科目推导';
      const src = raw === true ? '原表'
        : raw === false ? '系统补全：' + derived
          : '历史来源待核验';
      return [itemLabel(k), src, raw !== true ? '—' : grp(val(k, i) / scale) + ' ' + model.unit, money(val(k, i))];
    });
    md.push(table(['科目', '来源', '原表数值（' + model.unit + '）', '折算为元'], srcRows));
    md.push('');
    md.push('说明：「原表」指该科目直接取自导入的报表；「系统补全」指原表未提供该科目（或该期为空），由其他科目按公式推导：' +
      '毛利润 = 营业收入 − 营业成本；营业利润 = 毛利润 − 销售/管理/研发/财务费用；EBIT = 营业利润 + 财务费用；' +
      '净利润 = 利润总额 − 所得税；借款代理值 = 短期借款 + 长期借款（仅覆盖两类借款）；自由现金流 = 经营现金流 − 资本开支；总资产、总负债、所有者权益三者知二补一。' +
      '成本费用类科目统一按正数口径列示（原表为负数时已取反）。');
    if (r.series && r.series.grossMargin && r.series.grossMargin[i] === null) {
      md.push('');
      md.push('注意：部分科目缺失时，对应比率不参与计算与评分，页面显示为 —。');
    }

    /* 二、财务比率 */
    md.push('');
    md.push('## 二、财务比率（逐项公式与代入）');
    md.push('');
    md.push('每项比率给出：公式 → 代入（取数见第一节）→ 中间结果（未四舍五入的小数）→ 页面展示值 → 评分。');
    const seqLabel = periodWord(n);
    var gi = -1;
    (F.METRICS || []).forEach(function (mt) {
      if (mt.group !== gi) {
        gi = mt.group;
        const gDef = GROUPS.filter(function (g) { return g.key === gi; })[0];
        md.push('');
        md.push('### ' + (gDef ? gDef.label : gi) + '（评分权重 ' + pct(gDef ? gDef.weight : 0, 0) + '）');
      }
      const series = r.series[mt.key] || [];
      const v = series[i];
      md.push('');
      md.push('#### ' + mt.label);
      md.push('- 公式：' + (FORMULA[mt.key] || mt.key));
      const inp = ratioInput(mt.key, model, i, (model.assumptions || {}).taxRate);
      if (!inp) {
        md.push('- 代入：—（缺少所需科目，无法计算；页面显示 — 且不参与评分）');
      } else if (inp.expr) {
        md.push('- 代入：' + inp.expr);
        md.push('- 汇总：' + inp.mid + ' → 展示值 ' + shown(mt, v));
      } else {
        md.push('- 代入：' + inp.numText + ' ÷ ' + inp.denText);
        md.push('- 中间结果：' + num(inp.num / inp.den, 6) + ' → 展示值 ' + shown(mt, v));
      }
      if (inp) md.push('- 结果（' + model.periods[i] + '）：' + shown(mt, v) + '；评分：' + scoreText(mt, v));
      const seq = series.map(function (sv, yi) { return model.periods[yi] + '：' + shown(mt, sv); }).join('；');
      md.push('- ' + seqLabel + '：' + seq);
    });

    /* 三、杜邦分解 */
    if (analysis.dupont) {
      const dp = analysis.dupont;
      const taAvg = avgCur(model.data, 'totalAssets', i);
      const eqAvg = avgCur(model.data, 'equity', i);
      md.push('');
      md.push('## 三、杜邦分解（' + dp.period + '）');
      md.push('');
      md.push('公式：ROE = 净利率 × 总资产周转率 × 权益乘数');
      md.push('');
      if (dp.netMargin !== null) {
        md.push('- 净利率 = 净利润 ÷ 营业收入 = ' + money(model.data.netProfit[i]) + ' ÷ ' + money(model.data.revenue[i]) + ' = ' + pct(dp.netMargin));
      } else {
        md.push('- 净利率：—（缺少净利润或营业收入数据）');
      }
      if (dp.taTurn !== null && taAvg) {
        md.push('- 总资产周转率 = 营业收入 ÷ 平均总资产 = ' + money(model.data.revenue[i]) + ' ÷ ' + money(taAvg.v) + ' = ' + num(dp.taTurn) + 'x');
      } else {
        md.push('- 总资产周转率：—（缺少资产负债表数据，无法展示代入过程）');
      }
      if (dp.leverage !== null && eqAvg) {
        md.push('- 权益乘数 = 平均总资产 ÷ 平均所有者权益 = ' + money(taAvg ? taAvg.v : null) + ' ÷ ' + money(eqAvg.v) + ' = ' + num(dp.leverage) + 'x');
      } else {
        md.push('- 权益乘数：—（缺少资产负债表数据，无法展示代入过程）');
      }
      if (dp.check !== null) {
        md.push('');
        md.push('验算：' + pct(dp.netMargin) + ' × ' + num(dp.taTurn) + 'x × ' + num(dp.leverage) + 'x = ' + pct(dp.check, 2) +
          '（直接计算 ROE = ' + pct(dp.roe, 2) + '，差异来自四舍五入显示）');
      } else {
        md.push('');
        md.push('验算：—（缺少资产负债表数据，无法完成三因子验算）');
      }
    }

    /* 四、综合评分 */
    md.push('');
    md.push('## 四、综合评分（五维加权）');
    md.push('');
    md.push('规则：每项比率按判定阈值打 1–4 分（见各比率条目的评分行）；组得分 = 组内指标评分均值 × 25；总分 = Σ(组得分 × 组权重)，权重 30/20/20/15/15；评级 A ≥ 85，B ≥ 70，C ≥ 55，否则 D。');
    md.push('');
    const weighted = [];
    const gRows = GROUPS.map(function (g) {
      const grpR = r.groups[g.key] || { score: null };
      const members = (F.METRICS || []).filter(function (m) { return m.group === g.key; });
      const detail = members.map(function (m) {
        const s = r.latest[m.key] ? r.latest[m.key].score : null;
        return m.label + ' ' + (s === null ? '—' : s + '分');
      }).join('，');
      const wv = grpR.score === null ? null : grpR.score * g.weight;
      weighted.push(wv);
      return [g.label, detail || '—', grpR.score === null ? '—' : num(grpR.score, 1), pct(g.weight, 0),
        wv === null ? '不参与' : num(wv, 2)];
    });
    md.push(table(['维度', '成员评分', '组得分(×25)', '权重', '加权得分'], gRows));
    md.push('');
    const wParts = weighted.filter(function (x) { return x !== null; });
    if (wParts.length) {
      md.push('加权得分相加：' + wParts.map(function (x) { return num(x, 2); }).join(' + ') + ' = ' + num(wParts.reduce(function (a, b) { return a + b; }, 0), 2) +
        '（按未四舍五入的中间值相加）；总分 = ' + num(r.overall, 2) + ' → 评级 **' + r.grade + '**。');
    } else {
      md.push('总分：—（可计算的指标不足，暂不评分）。');
    }

    /* 五、DCF */
    if (analysis.dcf && analysis.dcf.ok) {
      const dc = analysis.dcf;
      const a = dc.assumptions;
      md.push('');
      md.push('## 五、DCF 估值（自由现金流折现）');
      md.push('');
      md.push('### 5.1 假设（假设面板可改；初始值由历史数据自动推导）');
      md.push('');
      md.push(table(['假设', '取值', '推导口径'], [
        ['预测期 H', dc.horizon + ' 年', '面板设置'],
        ['营收增速 g₁', pct(a.growth), '营收 CAGR = (最新营收÷最早营收)^(1/(期数−1)) − 1，截断在 −5%~35%'],
        ['EBIT 利润率', pct(a.ebitMargin), '最近一期 EBIT ÷ 营业收入'],
        ['税率 t', pct(a.taxRate), '最近一期 所得税 ÷ 利润总额，截断在 0~35%'],
        ['折旧摊销/营收', pct(a.daRatio), '最近一期 折旧摊销 ÷ 营收（缺数据用 3%）'],
        ['资本开支/营收', pct(a.capexRatio), '最近一期 资本开支 ÷ 营收（缺数据用 6%）'],
        ['净营运资本/营收', pct(a.nwcRatio), '（应收+存货−应付）÷ 营收（缺数据用 15%）'],
        ['永续增长率 g', pct(a.g), '面板设置'],
        ['无风险利率 rf', pct(a.rf), '面板设置'],
        ['股权风险溢价 ERP', pct(a.erp), '面板设置'],
        ['β（贝塔）', num(a.beta), '面板设置'],
        ['债务成本 kd', pct(a.kd), '面板设置']
      ]));

      md.push('');
      md.push('### 5.2 折现率 WACC（CAPM）');
      md.push('');
      md.push('- 股权成本 ke = rf + β × ERP = ' + pct(a.rf) + ' + ' + num(a.beta) + ' × ' + pct(a.erp) + ' = **' + pct(dc.ke, 2) + '**');
      md.push('- 债务成本（税后）kd′ = kd × (1 − t) = ' + pct(a.kd) + ' × (1 − ' + pct(a.taxRate) + ') = **' + pct(dc.kd, 2) + '**');
      // 股价/股本按「元」「亿股」原样保留两位小数（money 会把万元以下的数取整）
      const priceTxt = num(a.price) + ' 元', sharesTxt = num(a.shares) + ' 亿股';
      const capTxt = dc.marketCap ? '市值 = 股价 ' + priceTxt + ' × 股本 ' + sharesTxt + ' = ' + money(dc.marketCap)
        : '未填股价/股本 → 以最近一期所有者权益参与权重（见下）';
      md.push('- 资本权重：' + capTxt);
      md.push('  - E 占比 We = ' + pct(dc.we) + '，D（有息负债）占比 Wd = ' + pct(dc.wd));
      md.push('- **WACC = ke × We + kd′ × Wd = ' + pct(dc.ke, 2) + ' × ' + pct(dc.we) + ' + ' + pct(dc.kd, 2) + ' × ' + pct(dc.wd) + ' = ' + pct(dc.wacc, 2) + '**');
      md.push('');
      md.push('### 5.3 预测期自由现金流 FCFF');
      md.push('');
      md.push('公式：FCFF = EBIT×(1−t) + 折旧摊销 − 资本开支 − ΔNWC；ΔNWC = (本年营收 − 上年营收) × NWC/营收；折现因子 = 1/(1+WACC)^t。');
      md.push('');
      md.push(table(['年', '营收', 'EBIT', 'NOPAT', '+折旧摊销', '−资本开支', '−ΔNWC', 'FCFF', '折现因子', '现值 PV'],
        dc.rows.map(function (row) {
          return ['第 ' + row.year + ' 年', money(row.revenue), money(row.ebit), money(row.nopat), money(row.da),
            money(row.capex), money(row.dnwc), money(row.fcff), num(1 / Math.pow(1 + dc.wacc, row.year), 4), money(row.pv)];
        })));
      md.push('');
      md.push('- 基期净营运资本 NWC₀ = 应收 ' + money(val('receivables', i)) + ' + 存货 ' + money(val('inventory', i)) + ' − 应付 ' + money(val('payables', i)) + ' = ' + money(dc.nwcBase) + '。');
      md.push('');
      md.push('### 5.4 终值与企业价值');
      md.push('');
      md.push('- 终值 TV = FCFF_H × (1 + g) ÷ (WACC − g) = ' + money(dc.rows[dc.rows.length - 1].fcff) + ' × (1 + ' + pct(a.g) + ') ÷ (' + pct(dc.wacc, 2) + ' − ' + pct(a.g) + ') = **' + money(dc.tv) + '**');
      md.push('- 现值 PV(TV) = TV ÷ (1 + WACC)^H = ' + money(dc.tv) + ' ÷ ' + num(Math.pow(1 + dc.wacc, dc.horizon), 4) + ' = ' + money(dc.pvTv));
      md.push('- 预测期现值合计 ΣPV(FCFF) = ' + money(dc.pvFcff));
      md.push('- 企业价值 EV = ΣPV(FCFF) + PV(TV) = ' + money(dc.pvFcff) + ' + ' + money(dc.pvTv) + ' = **' + money(dc.ev) + '**（终值占比 ' + pct(dc.tvShare, 0) + '）');
      md.push('- 净债务 = ' + F.debtInputLabel(model) + ' ' + money(lastValid(model.data.interestDebt) || 0) + ' − 货币资金 ' + money(lastValid(model.data.cash) || 0) + ' = ' + money(dc.netDebt) + '（取最近一期有效值）');
      md.push('- **股权价值 = EV − 净债务 = ' + money(dc.equityValue) + '**' + (dc.perShare !== null
        ? '；÷ 股本 ' + sharesTxt + ' = **每股 ' + num(dc.perShare) + ' 元**' + (dc.price ? '（现价 ' + priceTxt + '，空间 ' + signed(dc.upside, 0) + '）' : '（未填股价，暂不计算较现价空间）')
        : '（未填股价/股本，页面以股权价值展示）'));
      md.push('');
      md.push('### 5.5 敏感性分析');
      md.push('');
      md.push('对 WACC 与 g 各取 −1% / −0.5% / 0 / +0.5% / +1% 五档重跑上述全流程（中心格为基准情形），得到' + (dc.perShare !== null ? '每股价值' : '股权价值') + '矩阵。');
    }

    /* 六、相对估值 */
    if (analysis.relative) {
      const rel = analysis.relative;
      md.push('');
      md.push('## 六、相对估值（倍数法）');
      md.push('');
      if (rel.marketCap) {
        md.push('- 市值 = 股价 × 股本 = ' + num(model.assumptions.price) + ' 元 × ' + num(model.assumptions.shares) + ' 亿股 = ' + money(rel.marketCap));
        const nd = (lastValid(model.data.interestDebt) || 0) - (lastValid(model.data.cash) || 0);   // 与 fin.js relative() 一致
        md.push('- 企业价值 EV = 市值 + 净债务 = ' + money(rel.marketCap) + ' + ' + (nd < 0 ? '（' + money(nd) + '）' : money(nd)) + ' = ' + money(rel.ev));
        md.push('- EBITDA = EBIT + 折旧摊销 = ' + money(lastValid(model.data.ebit)) + ' + ' + money(lastValid(model.data.depreciation) || 0) + ' = ' + money(rel.ebitda) + '（各科目取最近一期有效值）');
        md.push('');
        md.push(table(['倍数', '公式', '代入', '结果'], [
          ['PE', '市值 ÷ 净利润', money(rel.marketCap) + ' ÷ ' + money(rel.np), num(rel.pe) + 'x'],
          ['PB', '市值 ÷ 所有者权益', money(rel.marketCap) + ' ÷ ' + money(rel.eq), num(rel.pb) + 'x'],
          ['PS', '市值 ÷ 营业收入', money(rel.marketCap) + ' ÷ ' + money(rel.rev), num(rel.ps) + 'x'],
          ['EV/EBITDA', 'EV ÷ EBITDA', money(rel.ev) + ' ÷ ' + money(rel.ebitda), num(rel.evEbitda) + 'x']
        ]));
      } else {
        md.push('未填股价与股本，无法计算市值类倍数（页面显示 —）。');
      }
    }

    /* 七、行业分位（内置经验基准） */
    if (bench && bench.rows && bench.rows.length) {
      const B = window.Bench;
      const bf = function (v, kind) { return B && B.fmt ? B.fmt(v, kind) : shown({ fmt: kind }, v); };
      md.push('');
      md.push('## 七、行业分位（' + bench.name + '）');
      md.push('');
      md.push('方法：以内置行业基准的 P25/中位/P75 构造区间，σ = (P75 − P25) ÷ 1.349，z = (本公司值 − 中位) ÷ σ（「越低越好」的指标先将本公司值与中位同乘 −1 再计算），' +
        '分位 = 正态分布 Φ(z) × 100，并截断在 1–99（Φ 用 Abramowitz-Stegun 近似计算）。');
      md.push('');
      md.push(table(['指标', '本公司', 'P25', '中位', 'P75', 'z', '分位'],
        bench.rows.map(function (row) {
          const sign = row.dir === 'lower' ? -1 : 1;
          const iqr = Math.abs(row.p75 - row.p25);
          const sigma = iqr > 1e-9 ? iqr / 1.349 : null;
          const z = (sigma !== null && row.value !== null) ? (sign * row.value - sign * row.median) / sigma : null;
          return [row.label, row.valueText, bf(row.p25, row.fmt), row.medianText, bf(row.p75, row.fmt),
            z === null ? '—' : num(z, 2), row.percentile === null ? '—' : num(row.percentile, 0)];
        })));
    }

    /* 八、同业排名（用户导入的同业数据） */
    const cmp = analysis.bench;
    const P = window.Peer;
    if (cmp && cmp.peerSource === 'custom' && cmp.peerCount > 0 && P && P.analyze) {
      const pa = P.analyze((cmp.peers || []).filter(function (p) { return !p.isCompany; }), cmp.values);
      const usable = (pa.metrics || []).filter(function (m) { return m.count > 0; });
      if (usable.length) {
        md.push('');
        md.push('## 八、同业排名（基于导入的同业数据）');
        md.push('');
        md.push('数据来源：在「行业对比」页导入的同业企业 ' + cmp.peerCount + ' 家。方法：每项指标把本公司与各家同业的有效值放在一起排序' +
          '（「越高越好」的指标降序、「越低越好」的指标升序）；排名 = 严格优于本公司的同业数量 + 1（数值相同视为并列）；' +
          '同业中位数为本公司与同业有效值合并后的中位数；差异 = 本公司 − 中位数。');
        md.push('');
        md.push(table(['指标', '方向', '本公司', '同业中位数', '差异', '参与家数（含本公司）', '排名', '判定'],
          usable.map(function (m) {
            return [m.label, m.dir === 'lower' ? '越低越好' : '越高越好',
              m.mine.value === null ? '—' : P.fmtVal(m, m.mine.value), m.mine.medianText, m.mine.gapText,
              String(m.count), m.mine.rankText, m.mine.verdict.text];
          })));
      }
    }

    /* 附 */
    md.push('');
    md.push('## 附：口径与限制');
    md.push('');
    md.push('- 「平均」科目默认（期初+期末）/2；首期缺上期时用当期值，文档中已逐项标注。');
    md.push('- 利息保障倍数仅在财务费用 > 0 时计算（财务费用为负即利息净收入，无保障倍数概念）。');
    md.push('- DCF 的净债务、相对估值的 EBITDA 取各科目最近一期的有效值（最近一期为空时自动前移）。');
    md.push('- 第七节的行业区间为内置经验基准，非真实同业披露数据；导入同业数据后的排名见第八节及页面「行业对比」。');
    md.push('- 表中数字均为四舍五入后的显示值，用显示值逐项复算可能与最终结果有尾差；页面与本文档使用同一批未舍入的中间值。');
    md.push('- 本文档由页面同一套计算引擎（Fin.analyze）实时生成；修改假设面板后重新下载即为最新口径。');

    return md.join('\n');
  }

  return { build: build };
})();
