/* fin-ui.js — 财务报表分析与估值工作台 */
window.FinUI = (function () {
  'use strict';

  const F = window.Fin;
  const U = window.DataUtil;
  const S = window.Store;

  let root = null;
  let model = null;
  let analysis = null;
  let tab = 'overview';
  let hooks = {};
  let saveTimer = null;

  function h(tag, props, children) {
    const e = document.createElement(tag);
    if (props) {
      for (const k in props) {
        const v = props[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'html') e.innerHTML = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
        else if (k.indexOf('on') === 0 && typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v);
        else e.setAttribute(k, v);
      }
    }
    if (children !== null && children !== undefined) {
      (Array.isArray(children) ? children : [children]).forEach(function (c) {
        if (c === null || c === undefined || c === false) return;
        e.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
      });
    }
    return e;
  }

  const fmt = F.fmt;
  const BEN = window.Bench;
  const EX = window.Export;

  const ICON_DL = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none">'
    + '<path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14" stroke="currentColor" stroke-width="1.9" '
    + 'stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_X = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none">'
    + '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

  /** 导出图表数据（CSV） */
  function expChart(name, spec, msg) {
    return function () {
      if (EX.chartCSV(name, spec)) toast(msg || '已导出图表数据');
      else toast('导出失败，请重试', true);
    };
  }

  /** 导出表格（CSV） */
  function expTable(name, columns, rows, msg) {
    return function () {
      if (EX.csv(name, columns, rows)) toast(msg || '已导出表格数据');
      else toast('导出失败，请重试', true);
    };
  }

  function exportBtn(title, onClick) {
    return h('button', { class: 'card-export', title: title, html: ICON_DL, onClick: onClick });
  }

  function toast(msg, isErr) {
    if (hooks.toast) return hooks.toast(msg, isErr);
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(t._tid);
    t._tid = setTimeout(function () { t.className = 'toast'; }, 2600);
  }

  /* ================= 容器 ================= */

  function mount(el, opts) {
    root = el;
    hooks = opts || {};
    if (!mount._bound) {
      mount._bound = true;
      document.addEventListener('click', function () { closeMenus(); });
    }
  }

  function canLeave() { return !window.ModelingUI || ModelingUI.canLeave(); }
  function cancelPending(){clearTimeout(saveTimer);saveTimer=null;}
  function leave() { window.InsightGateway?.invalidate(); cancelPending(); if(window.ModelingUI)ModelingUI.clear(); }
  function show(m) {
    if(!canLeave())return false;
    leave();
    model = F.withProvenance(m);
    analysis = F.analyze(model);
    tab = 'overview';
    render();
    return true;
  }

  function current() { return model; }

  function render() {
    if (!root) return;
    const prevBody = root.querySelector('.fin-body');
    const prevScroll = prevBody ? prevBody.scrollTop : 0;
    root.innerHTML = '';
    if (!model) { renderEmpty(); return; }
    root.appendChild(topbar());

    const body = h('div', { class: 'fin-body' });
    const inner = h('div', { class: 'fin-inner' });
    inner.appendChild(provenanceBlock());
    inner.appendChild(kpiRow());
    inner.appendChild(tabBar());
    inner.appendChild(tabContent());
    body.appendChild(inner);
    root.appendChild(body);
    body.scrollTop = prevScroll;

    flushCharts();
  }

  function pendingCharts(list) {
    root._pending = root._pending || [];
    root._pending = root._pending.concat(list || []);
  }

  function flushCharts() {
    const list = root._pending || [];
    root._pending = [];
    if (!list.length) return;
    let done = false;
    const run = function () {
      if (done) return;
      done = true;
      list.forEach(function (item) {
        if (item.el && item.el.isConnected) Charts.render(item.el, item.spec);
      });
    };
    // 优先等下一帧（布局已稳定），同时留超时兜底，避免后台标签页不触发 rAF 时图表空白
    requestAnimationFrame(run);
    setTimeout(run, 120);
  }

  /* ================= 空状态 ================= */

  function renderEmpty() {
    const box = h('div', { class: 'fin-empty' }, [
      h('div', { class: 'fin-empty-inner' }, [
        h('div', { class: 'hero-badge', text: '财务报表分析 · 估值' }),
        h('h1', { text: '导入财报，得到一份能用的分析与估值' }),
        h('p', { class: 'hero-sub', text: '第一列是会计科目，后面每一列是一个年度（或期间）。系统会自动识别科目、判断企业类型、挑出最该盯的几个科目，再把它放进行业参照系里对比，最后用 DCF 与相对估值给出定价参考。' }),
        h('div', { class: 'fin-empty-actions' }, [
          h('button', { class: 'btn-primary', onClick: openImport }, '导入财务报表'),
          h('button', {
            class: 'btn-ghost',
            onClick: async function () {
              const m = F.sampleModel();
              await save(m);
              show(m);
              toast('已载入示例：星海智造');
            }
          }, '先看示例（星海智造 5 年数据）')
        ]),
        h('div', { class: 'fin-hint-grid' }, [
          hintCard('支持的科目', '营业收入、营业成本、净利润、资产总计、负债合计、经营现金流、资本开支等 30+ 标准科目，兼容常见别名。两期即可算成长，含资产负债表才能算 ROE 与负债率。'),
          hintCard('会判断企业类型', '按资产结构、毛利结构、费用投向、周转效率，把公司归到硬件制造、品牌消费、零售流通、软件服务、项目工程、医药研发、公用事业、轻资产服务之一，再从 30+ 科目里挑出 6 个重点。'),
          hintCard('行业对标', '内置 9 个行业的经验基准区间与典型可比公司定位，可手动切换参照行业。分位用于判断相对位置，不是实时行情数据。')
        ])
      ])
    ]);
    root.appendChild(box);
  }

  function hintCard(title, desc) {
    return h('div', { class: 'fin-hint' }, [
      h('strong', { text: title }),
      h('span', { text: desc })
    ]);
  }

  /* ================= 顶栏 ================= */

  /* ================= 导出 ================= */

  let openMenuNode = null;

  function closeMenus() {
    if (!openMenuNode) return;
    openMenuNode.hidden = true;
    if (openMenuNode._wrap) openMenuNode._wrap.classList.remove('open');
    openMenuNode = null;
  }

  function exportMenu() {
    const menu = h('div', { class: 'export-menu', hidden: 'hidden' });
    const wrap = h('div', { class: 'export-wrap' });

    const items = [
      { label: '全部数据（CSV）', hint: '科目 / 比率 / 评分 / 行业 / 估值', fn: exportAllCSV },
      { label: '全部图表数据（CSV）', hint: '每张图还原成可计算的表', fn: exportChartsCSV },
      { label: '计算过程说明书（Markdown）', hint: '比率 / 评分 / DCF 公式与逐步代入', fn: downloadCalcDoc },
      { label: '分析报告（Word）', hint: '.doc，可继续编辑', fn: downloadReportWord },
      { label: '分析报告（Markdown）', hint: '.md，便于归档', fn: downloadReport },
      { label: '复制报告全文', hint: '直接粘到邮件或文档', fn: copyReport }
    ];

    items.forEach(function (it) {
      menu.appendChild(h('button', {
        class: 'export-item',
        onClick: function (ev) { ev.stopPropagation(); closeMenus(); it.fn(); }
      }, [
        h('span', { class: 'ei-label', text: it.label, title: term(it.label) }),
        h('span', { class: 'ei-hint', text: it.hint })
      ]));
    });

    const btn = h('button', {
      class: 'btn-ghost sm export-btn',
      onClick: function (ev) {
        ev.stopPropagation();
        const willOpen = menu.hidden;
        closeMenus();
        if (willOpen) {
          menu.hidden = false;
          wrap.classList.add('open');
          menu._wrap = wrap;
          openMenuNode = menu;
        }
      }
    }, [h('span', { class: 'btn-ico', html: ICON_DL }), h('span', { text: '导出' })]);

    wrap.appendChild(btn);
    wrap.appendChild(menu);
    return wrap;
  }

  // Presentation only. Keep original metric keys, source labels and exports intact.
  const terms = new Map(Object.entries({
    'ROE':'净资产收益率 · Return on Equity', 'ROA':'总资产收益率 · Return on Assets',
    'ROIC':'投入资本回报率 · Return on Invested Capital',
    '毛利率':'Gross Profit Margin', '营业利润率':'Operating Profit Margin', '净利率':'Net Profit Margin',
    '营收增速':'Revenue Growth', '净利增速':'Net Income Growth', '总资产增速':'Total Asset Growth',
    '资产负债率':'Total Liabilities to Total Assets', '流动比率':'Current Ratio', '速动比率':'Quick Ratio',
    '利息保障倍数':'Interest Coverage Ratio', '总资产周转率':'Total Asset Turnover',
    '存货周转率':'Inventory Turnover', '应收周转率':'Accounts Receivable Turnover',
    '现金转换周期':'Cash Conversion Cycle (CCC)', '经营现金流/净利润':'Operating Cash Flow / Net Income',
    '自由现金流/营收':'Free Cash Flow Margin', '资本开支/营收':'Capital Expenditures / Revenue',
    '营业收入':'Revenue', '收入':'Revenue', '营业成本':'Cost of Revenue', '毛利润':'Gross Profit',
    '销售费用':'Selling Expenses', '管理费用':'Administrative Expenses', '研发费用':'R&D Expenses',
    '财务费用':'Finance Expenses', '营业利润':'Operating Profit', '利润总额':'Profit Before Tax',
    '所得税':'Income Tax Expense', '净利润':'Net Income', '折旧摊销':'Depreciation and Amortization (D&A)',
    '货币资金':'Monetary Funds', '应收账款':'Accounts Receivable', '存货':'Inventory',
    '流动资产合计':'Total Current Assets', '固定资产':'Fixed Assets', '总资产':'Total Assets',
    '短期借款':'Short-term Borrowings', '应付账款':'Accounts Payable', '流动负债合计':'Total Current Liabilities',
    '长期借款':'Long-term Borrowings', '总负债':'Total Liabilities', '所有者权益':'Owners’ Equity',
    '有息负债':'Interest-bearing Debt', '经营现金流':'Operating Cash Flow', '投资现金流':'Investing Cash Flow',
    '筹资现金流':'Financing Cash Flow', '资本开支':'Capital Expenditures (CapEx)', '现金分红':'Cash Dividends',
    'EBIT':'息税前利润 · Earnings Before Interest and Taxes', 'EBIT 利润率':'息税前利润率 · EBIT Margin',
    'NOPAT':'税后经营利润 · Net Operating Profit After Tax', '营运资本增量':'Change in Net Working Capital (ΔNWC)',
    'FCFF':'企业自由现金流 · Free Cash Flow to the Firm', '现值':'Present Value (PV)',
    'WACC':'加权平均资本成本 · Weighted Average Cost of Capital', '基期收入':'Base Year Revenue',
    '净债务':'Net Debt','预测期现值':'Present Value of Forecast Cash Flows',
    '终值':'Terminal Value (TV)', '终值现值':'Present Value of Terminal Value',
    '终值占比':'Present Value of Terminal Value / Enterprise Value',
    '企业价值':'Enterprise Value (EV)', '股权价值':'Equity Value', '每股价值':'Value per Share',
    '相对现价':'Upside / Downside to Current Price', '永续增速':'Perpetual Growth Rate',
    '预测税率':'Forecast Tax Rate','折旧摊销率':'D&A / Revenue','资本开支率':'CapEx / Revenue',
    '营运资本率':'Net Working Capital / Revenue','市盈率':'Price-to-Earnings Ratio (P/E)',
    '市净率':'Price-to-Book Ratio (P/B)','市销率':'Price-to-Sales Ratio (P/S)'
  }));
  function term(label) {
    return typeof label === 'string' ? terms.get(label.replace(/（.*$| EV$| \/ (来源|覆盖)$/u,'')) : undefined;
  }
  const termPattern = new RegExp('(' + [...terms.keys()].sort((a,b)=>b.length-a.length).join('|') + ')','g');
  function annotated(text) {
    return text.split(termPattern).map((part,i)=>i%2 ? h('span',{text:part,title:terms.get(part)}) : part);
  }

  function labelOf(key) {
    const it = F.ITEMS.filter(function (x) { return x.key === key; })[0];
    return it ? it.label : key;
  }

  /** 当前模型全部图表的数据（不依赖当前页签是否渲染） */
  function allChartSpecs() {
    const d = Object.fromEntries(Object.keys(model.data).map(k=>[k,model.periods.map((_,i)=>F.valueAt(model,k,i))]));
    const r = analysis.ratios;
    const list = [];

    list.push({
      title: '收入与利润',
      spec: {
        type: 'bar', categories: model.periods,
        series: [
          { name: '营业收入', data: d.revenue.slice() },
          { name: '净利润', data: d.netProfit.slice() }
        ]
      }
    });

    list.push({
      title: '盈利能力趋势（%）',
      spec: {
        type: 'line', categories: model.periods, percent: true,
        series: [
          { name: '毛利率', data: r.series.grossMargin.slice() },
          { name: '净利率', data: r.series.netMargin.slice() },
          { name: 'ROE', data: r.series.roe.slice() }
        ]
      }
    });

    const ocf = d.ocf || [];
    if (ocf.some(function (v) { return v !== null; })) {
      list.push({
        title: '现金流',
        spec: {
          type: 'bar', categories: model.periods,
          series: [
            { name: '经营现金流', data: ocf.slice() },
            { name: '自由现金流', data: ocf.map(function (v, i) { return v !== null && d.capex && d.capex[i] !== null ? v - d.capex[i] : null; }) }
          ]
        }
      });
    }

    const g = r.groups;
    list.push({
      title: '五维评分',
      spec: {
        type: 'radar',
        indicators: Object.keys(g).map(function (k) { return { name: g[k].label, max: 100 }; }),
        series: [{ name: '得分', values: Object.keys(g).map(function (k) { return g[k].score ?? null; }) }]
      }
    });

    const cmp = analysis.bench;
    if (cmp) {
      const rows = BAND_KEYS.map(function (k) {
        const row = cmp.rows.filter(function (x) { return x.key === k; })[0];
        return row ? { label: row.label, value: row.value, p25: row.p25, median: row.median, p75: row.p75, percentile: row.percentile } : null;
      }).filter(Boolean);
      list.push({ title: '经验基准估计分位（' + cmp.name + '）', spec: { type: 'band', rows: rows } });
    }

    if (analysis.dcf && analysis.dcf.ok) {
      list.push({
        title: '预测期 FCFF（基准实际年度 '+analysis.dcf.basePeriod+'）',
        spec: {
          type: 'bar',
          categories: analysis.dcf.rows.map(function (x) { return '第 ' + x.year + ' 年'; }),
          series: [{ name: 'FCFF', data: analysis.dcf.rows.map(function (x) { return x.fcff; }) }]
        }
      });
    }

    return list;
  }

  function exportChartsCSV() {
    const list = allChartSpecs();
    if (EX.chartsCSV(model.name + '-图表数据', list, F.valuationRows(analysis.dcf))) toast('已导出 ' + list.length + ' 张图表的数据');
    else toast('没有可导出的图表', true);
  }

  function allDataBlocks() {
    const d = Object.fromEntries(Object.keys(model.data).map(k=>[k,model.periods.map((_,i)=>F.valueAt(model,k,i))]));
    const blocks = [];
    const r = analysis.ratios;

    blocks.push({
      title: '报表科目（单位：元）',
      note: '原表按' + model.unit + '编制，已统一折算为元',
      columns: ['科目'].concat(model.periods),
      rows: Object.keys(d).map(function (k) {
        return [labelOf(k)].concat(d[k].map(function (v) {
          return Number.isFinite(v) ? v : null;
        }));
      })
    });

    blocks.push({title:'报告期与来源', columns:['期间','类型','状态','报表口径','币种'],
      rows:model.periods.map((p,i)=>{const m=model.periodMeta?.[i]||F.periodInfo(p);return [p,m.type,m.status,m.scope,m.currency];})});
    blocks.push({title:'科目取数来源',columns:['科目','期间','值（元）','性质','原表行名','原单位','原期间','来源ID','公式','覆盖','限制'],
      rows:Object.keys(d).flatMap(k=>model.periods.map((p,i)=>{const c=model.cellMeta?.[k]?.[i]||{};return [
        labelOf(k),p,F.valueAt(model,k,i),c.kind,c.originalLabel,c.originalUnit,c.originalPeriod,c.sourceId,c.formula,c.coverage,c.reason];}))});
    blocks.push({
      title: '财务比率',
      columns: ['指标', '分组'].concat(model.periods),
      rows: F.METRICS.map(function (m) {
        return [metricLabel(m), F.GROUP_LABEL[m.group]].concat((r.series[m.key] || []).map(function (v) {
          return (v === null || v === undefined || !isFinite(v)) ? null : +v.toFixed(6);
        }));
      })
    });

    blocks.push({
      title: '五维评分',
      columns: ['维度', '得分'],
      rows: Object.keys(r.groups).map(function (k) {
        return [r.groups[k].label, r.groups[k].score === null ? null : +r.groups[k].score.toFixed(1)];
      }).concat([['综合', r.overall === null ? null : +r.overall.toFixed(1)]])
    });

    const cmp = analysis.bench;
    if (cmp) {
      const pDefs = cmp.peerKeys.map(function (k) {
        return BEN.METRICS.filter(function (m) { return m.key === k; })[0] || { label: k, fmt: 'pct' };
      });
      blocks.push({
        title: '内置经验基准 · ' + cmp.name, note:cmp.benchmarkLabel,
        columns: ['指标', '本公司', 'P25', '经验中位', 'P75', '经验估计分位', '判断','与中位方向比较'],
        rows: cmp.rows.map(function (x) {
          return [x.label, +(+x.value).toFixed(6), +(+x.p25).toFixed(6), +(+x.median).toFixed(6), +(+x.p75).toFixed(6),
            x.percentile === null ? null : +x.percentile.toFixed(1), x.verdictText,x.medianRelationText];
        })
      });
      if(cmp.peerSource==='custom' && window.Peer) {
        const pa=Peer.analyze(cmp.peers.filter(p=>!p.isCompany),cmp.values,cmp.peerContext);
        blocks.push({title:'导入真实同业样本排名',note:'同实际年度、报表口径和币种；有效同业至少3家；中位值排除本公司',columns:['指标','本公司','可比样本数','同业中位','排名','合计','判断'],
          rows:pa.metrics.map(m=>[m.label,m.mine.value,m.comparableCount,m.median,m.mine.rank,m.mine.total,m.mine.verdict.text])});
      }
      if (cmp.companies && cmp.companies.length) {
        blocks.push({
          title: '行业代表企业 · ' + cmp.name,
          columns: ['公司', '代码', '定位', '关注点'],
          rows: cmp.companies.map(function (c) { return [c.name, c.code, c.role, c.note]; })
        });
      }
      blocks.push({
        title: '可比公司对照', note:cmp.peerLabel,
        columns: ['公司', '定位','报告期','口径','币种','数据来源'].concat(pDefs.map(function (x) { return x.label; })),
        rows: cmp.peers.map(function (peer) {
          return [peer.name, peer.tag,peer.period||'',peer.scope||'',peer.currency||'',peer.source||cmp.peerLabel].concat(cmp.peerKeys.map(function (k) {
            const v = peer.values[k];
            return (v === null || v === undefined || !isFinite(v)) ? null : +(+v).toFixed(6);
          }));
        })
      });
    }

    const dp = analysis.dupont;
    if (dp) {
      const dv = function (v) { return (v === null || v === undefined || !isFinite(v)) ? null : +(+v).toFixed(6); };
      blocks.push({
        title: '杜邦分解 · ' + (dp.period || ''),
        columns: ['项目', '取值'],
        rows: [
          ['净利率', dv(dp.netMargin)],
          ['总资产周转率', dv(dp.taTurn)],
          ['权益乘数', dv(dp.leverage)],
          ['ROE', dv(dp.roe)],
          ['校验（三者乘积）', dv(dp.check)]
        ]
      });
    }

    const dcf = analysis.dcf;
    if(dcf) {
      blocks.push({title:'估值状态',columns:['项目','取值'],rows:F.valuationRows(dcf)});
      blocks.push({title:'估值假设及来源',columns:['假设','取值（比率为小数）','来源','推导基期','说明'],rows:F.assumptionRows(dcf)});
    }
    if (dcf && dcf.ok) {
      blocks.push({
        title: 'DCF 测算',
        columns: ['期间', '营业收入', 'EBIT', 'NOPAT', '折旧摊销', '资本开支', '营运资本增加', 'FCFF', '现值'],
        rows: dcf.rows.map(function (x) {
          return [x.year, x.revenue, x.ebit, x.nopat, x.da, x.capex, x.dnwc, x.fcff, x.pv];
        }).concat([
          [],
          ['基准期',dcf.basePeriod], ['输出级别',dcf.level], ['WACC', dcf.wacc], ['永续增速 g', dcf.assumptions.g],
          ['企业价值 EV', dcf.ev], ['股权价值', dcf.equityValue], ['每股内在价值', dcf.perShare]
        ])
      });
      const sens = analysis.sensitivity;
      if (sens) {
        blocks.push({
          title: '敏感性分析 · '+({ev:'企业价值',equityValue:'股权价值',perShare:'每股价值'}[sens.metric])+'（元）',
          columns: ['WACC \\ g'].concat(sens.gs.map(function (x) { return +(x * 100).toFixed(2) + '%'; })),
          rows: sens.matrix.map(function (row, i) {
            return [+(sens.waccs[i] * 100).toFixed(2) + '%'].concat(row.map(function (v) {
              return (v === null || v === undefined) ? null : +v.toFixed(4);
            }));
          })
        });
      }
    }

    const rel = analysis.relative;
    if (rel) {
      blocks.push({
        title: '相对估值', note:'基准实际年度：'+(rel.basePeriod||'无')+'；空值代表未披露或公式不适用',
        columns: ['指标', '取值（x）', '参考下限', '参考上限'],
        rows: [
          ['PE', rel.pe === null ? null : +rel.pe.toFixed(4), 15, 25],
          ['PB', rel.pb === null ? null : +rel.pb.toFixed(4), 1.5, 3],
          ['PS', rel.ps === null ? null : +rel.ps.toFixed(4), 1, 3],
          ['EV/EBITDA', rel.evEbitda === null ? null : +rel.evEbitda.toFixed(4), 8, 15],
          ['市值', rel.marketCap === null ? null : +rel.marketCap.toFixed(0), null, null]
        ]
      });
    }

    blocks.push({
      title: '分析结论（文字）',
      columns: ['章节', '段落', '内容'],
      rows: (analysis.sections || []).reduce(function (acc, sec) {
        sec.paras.forEach(function (p, i) { acc.push([sec.title, i + 1, p]); });
        return acc;
      }, [])
    });

    return blocks;
  }

  function exportAllCSV() {
    const blocks = allDataBlocks();
    if (EX.blocks(model.name + '-全部分析数据', blocks)) toast('已导出 ' + blocks.length + ' 段数据');
    else toast('导出失败，请重试', true);
  }

  function topbar() {
    const n = model.periods.length;

    return h('header', { class: 'fin-topbar' }, [
      h('div', { class: 'fin-head' }, [
        h('div', { class: 'ds-name-row' }, [
          h('h1', { text: model.name }),
          h('button', {
            class: 'icon-btn tiny', title: '重命名',
            html: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M4 20h4l10-10a2.8 2.8 0 10-4-4L4 16v4z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
            onClick: rename
          })
        ]),
        h('div', { class: 'fin-meta' }, [
          h('span', { text: model.periods[0] + ' – ' + model.periods[n - 1] }),
          h('span', { text: '·' }),
          h('span', { text: n + ' 个期间' }),
          h('span', { text: '·' }),
          h('span', { text: Object.keys(model.data).length + ' 个科目' }),
          h('span', { text: '·' }),
          h('span', {
            class: 'meta-type',
            text: '类型：' + (analysis.profile.weak ? '待定' : analysis.profile.primary.short),
            title: analysis.profile.primary.name + '（匹配度 ' + analysis.profile.confidence + '%）'
          }),
          h('span', { text: '·' }),
          h('span', { class: 'unit-wrap' }, [
            h('em', { text: '原表单位' }),
            h('b', {
              class: 'unit-static', text: model.unit,
              title: '导入时报表所用的单位。系统内部统一折算为「元」计算，图表与导出均按元标注。'
            })
          ])
        ])
      ]),
      h('div', { class: 'top-actions' }, [
        exportMenu(),
        h('button', { class: 'btn-ghost sm', 'data-demo-hide': '1', onClick: openImport }, '导入新报表'),
        h('button', {
          class: 'icon-btn danger', title: '删除', 'data-demo-hide': '1',
          html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M5 7h14M10 7V5h4v2M6 7l1 13h10l1-13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
          onClick: remove
        })
      ])
    ]);
  }

  /* ================= KPI ================= */

  function kpiRow() {
    const r = analysis.ratios;
    const i = F.baseIndex(model);
    const d = model.data;
    const cards = [];

    const rev = F.valueAt(model,"revenue",i);
    const g = r.series.revGrowth[i];
    cards.push(kpi('营业收入', fmt.money(rev), g === null ? null : fmt.signed(g) + ' 同比', g));

    const np = F.valueAt(model,"netProfit",i);
    const ng = r.series.npGrowth[i];
    cards.push(kpi('净利润', fmt.money(np), ng === null ? null : fmt.signed(ng) + ' 同比', ng));

    cards.push(kpi('毛利率', fmt.pct(r.series.grossMargin[i]), r.latest.grossMargin.score, null, 'plain'));
    cards.push(kpi('ROE', fmt.pct(r.series.roe[i]), r.latest.roe.score, null, 'plain'));
    cards.push(kpi('资产负债率', fmt.pct(r.series.debtRatio[i]), r.latest.debtRatio.score, null, 'plain', true));

    const grade = h('div', { class: 'kpi kpi-grade' }, [
      h('span', { class: 'kpi-label', text: '综合评分' }),
      h('div', { class: 'kpi-grade-row' }, [
        h('b', { class: 'kpi-value', text: r.overall === null ? '—' : r.overall.toFixed(0) }),
        h('span', { class: 'grade-badge g-' + (r.grade || 'C'), text: r.grade || '—' })
      ]),
      h('span', { class: 'kpi-sub', text: r.grade === 'A' ? '优秀' : r.grade === 'B' ? '良好' : r.grade === 'C' ? '一般' : '偏弱' })
    ]);
    cards.push(grade);
    if (i >= 0) ['revenue','netProfit','grossMargin','roe','debtRatio'].forEach((key,j)=>{
      cards[j].appendChild(h('button',{type:'button',class:'hist-link','data-history':key,
        text:'查看依据',onclick:()=>historyProof(key,i)}));
    });

    return h('div', { class: 'kpi-row' }, cards);
  }

  function kpi(label, value, sub, trend, style, lowerBetter) {
    let subEl = null;
    if (sub !== null && sub !== undefined) {
      let cls = 'kpi-sub';
      if (style === 'plain') {
        const s = Number(sub);
        cls += s >= 4 ? ' good' : s === 3 ? ' ok' : s === 2 ? ' warn' : ' bad';
      } else if (typeof trend === 'number') {
        cls += trend > 0 ? ' good' : trend < 0 ? ' bad' : '';
      }
      subEl = h('span', { class: cls, text: style === 'plain' ? ratingWord(Number(sub)) : sub });
    }
    return h('div', { class: 'kpi' }, [
      h('span', { class: 'kpi-label', text: label, title: term(label) }),
      h('b', { class: 'kpi-value', text: value }),
      subEl
    ]);
  }

  function ratingWord(score) {
    return score >= 4 ? '优秀' : score === 3 ? '良好' : score === 2 ? '关注' : score === 1 ? '风险' : '—';
  }

  /* ================= 数据口径（可核验信息） =================
   * 口径数据统一取自 Fin.provenance()，与《计算过程说明书》同源。
   */

  const ISSUE_TYPE = { check: '勾稽', missing: '缺失', unmatched: '未识别', gap: '期间' };

  function provenanceBlock() {
    if (!F.provenance) return null;
    const pv = F.provenance(model);
    const sub = pv.subjects;

    let periodSub = pv.period.count + ' 个期间' + (pv.period.interim ? ' · 含中期数据' : ' · 年报口径');
    if (pv.period.gaps.length) periodSub += ' · 期间不连续';

    const cells = [
      { k: '数据来源', v: pv.source.label, sub: pv.source.detail },
      { k: '报告期', v: pv.period.from + ' – ' + pv.period.to, sub: periodSub },
      { k: '单位', v: '原表 ' + pv.unit.original, sub: '内部统一折算为「元」计算；比率不受单位影响' },
      {
        k: '原表值 / 推导值',
        v: sub.known ? ('原表 ' + sub.raw + ' 项 · 推导 ' + sub.derived + ' 项') : '未区分',
        sub: !sub.known ? '该模型建立较早，没有记录哪些值直接取自原表'
          : (sub.derived ? '推导：' + sub.derivedLabels.slice(0, 4).join('、') + (sub.derivedLabels.length > 4 ? ' 等' : '')
            : '全部直接取自原表')
      }
    ];

    const wrap = h('div', { class: 'prov-wrap' });
    wrap.appendChild(h('div', { class: 'prov-strip' }, cells.map(function (c) {
      return h('div', { class: 'prov-cell', title: c.sub }, [
        h('span', { text: c.k }),
        h('b', { text: c.v }),
        h('em', { text: c.sub })
      ]);
    })));

    const issues = pv.issues;
    if (issues.length) {
      let expanded = false;
      const list = h('div');
      const moreBtn = issues.length > 4
        ? h('button', { class: 'link-btn', type: 'button', text: '展开全部 ' + issues.length + ' 项' })
        : null;
      const draw = function () {
        list.innerHTML = '';
        issues.slice(0, expanded ? issues.length : 4).forEach(function (it) {
          list.appendChild(h('li', null, [
            h('span', { class: 'prov-tag pt-' + it.type, text: ISSUE_TYPE[it.type] || '提示' }),
            h('span', { text: it.text })
          ]));
        });
        if (moreBtn) moreBtn.textContent = expanded ? '收起' : '展开全部 ' + issues.length + ' 项';
      };
      if (moreBtn) moreBtn.addEventListener('click', function () { expanded = !expanded; draw(); });
      draw();
      wrap.appendChild(h('div', { class: 'prov-issues' }, [
        h('div', { class: 'prov-issues-head' }, [
          h('b', { text: '数据核对提示 · ' + issues.length + ' 项' }),
          h('span', { text: '下面的结果依赖这些数据，使用前请先确认' })
        ]),
        h('ul', null, [list]),
        moreBtn
      ]));
    } else if (pv.checks.length) {
      wrap.appendChild(h('div', { class: 'prov-ok', text: '已核对 ' + pv.checks.length + ' 项勾稽关系，未发现异常' }));
    }
    return wrap;
  }

  /** 同业样本的来源与数据期间说明 */
  function peersSampleNote(cmp) {
    const meta = model.peerMeta || {};
    const lastP = cmp.peerContext.period || '无可用年度';
    let title, lines;

    if (cmp.peerSource === 'custom') {
      const per = (meta.periods || []).filter(Boolean);
      let mismatch = false;
      if (per.length === 1) {
        const y = parseInt(per[0], 10), ly = parseInt(lastP, 10);
        if (y > 1900 && ly > 1900 && y !== ly) mismatch = true;
      }
      title = '同业样本：手工导入 ' + cmp.peerCount + ' 家';
      lines = [
        '来源：' + (meta.source === 'file' ? '文件导入' : '粘贴导入') +
          (meta.importedAt ? ' · 导入于 ' + new Date(meta.importedAt).toLocaleDateString('zh-CN') : ''),
        '数据期间：' + (per.length ? per.join(' / ') : '未填写，无法确认与本公司最近一期（' + lastP + '）是否同期'),
        per.length > 1 ? '注意：这批同业数据混用了多个报告期，横向对比仅供参考' : '',
        mismatch ? '注意：同业期间与本公司最近一期（' + lastP + '）不一致，横向对比仅供参考' : '',
        '仅同实际财年、同报表口径、同币种且每项至少 3 家去重同业参与排名；比率定义仍需用户核对。'
      ];
    } else {
      title = '同业样本：内置定位原型典型值';
      lines = [
        '来源：系统内置的行业典型水平，不是任何一家公司的真实披露数据，也不对应特定报告期',
        '用途：只用于判断「在本行业里大致处于什么位置」；需要精确对标请导入同业的真实比率',
        '下方「行业代表企业」名单只用于指明对标对象，其数值同样不是这些公司的披露值'
      ];
    }

    return h('div', { class: 'peer-note' + (cmp.peerSource === 'custom' ? ' custom' : '') }, [
      h('b', { text: title }),
      h('ul', null, lines.filter(Boolean).map(function (t) { return h('li', { text: t }); }))
    ]);
  }

  /* ================= Tab ================= */

  const TABS = [
    { key: 'overview', label: '概览' },
    { key: 'profile', label: '经营画像' },
    { key: 'peers', label: '行业对比' },
    { key: 'ratios', label: '财务比率' },
    { key: 'modeling', label: '情景建模' },
    { key: 'valuation', label: '估值' },
    { key: 'report', label: '分析报告' }
  ];

  function tabBar() {
    return h('div', { class: 'fin-tabs' }, TABS.filter(t=>t.key!=='modeling'||window.ModelingUI).map(function (t) {
      return h('button', {
        class: 'fin-tab' + (tab === t.key ? ' active' : ''),
        onClick: async function () {
          if(tab===t.key)return;
          if(tab==='modeling'){if(!canLeave())return;ModelingUI.clear();}
          if(t.key==='modeling'){
            const target=model,prev=tab;
            try{
              if(saveTimer){clearTimeout(saveTimer);saveTimer=null;await save(target);}
              else if(writeQueues.has(target))await writeQueues.get(target);
            }catch(e){return;}
            if(model!==target||tab!==prev)return;
          }
          tab=t.key;render();
        }
      }, t.label);
    }));
  }

  function tabContent() {
    const box = h('div', { class: 'fin-tab-body' });
    if (tab === 'overview') box.appendChild(overviewTab());
    else if (tab === 'profile') box.appendChild(profileTab());
    else if (tab === 'peers') box.appendChild(peersTab());
    else if (tab === 'ratios') box.appendChild(ratiosTab());
    else if (tab === 'modeling'&&window.ModelingUI) {
      const work=h('div');box.appendChild(work);
      ModelingUI.mount(work,model,{analysis,toast,onSaved:()=>hooks.onChange?.(),onReload:latest=>{model=F.withProvenance(latest);analysis=F.analyze(model);}});
    } else if (tab === 'valuation') box.appendChild(valuationTab());
    else box.appendChild(reportTab());
    return box;
  }

  /* ================= 概览 ================= */

  function overviewTab() {
    const d = Object.fromEntries(Object.keys(model.data).map(k=>[k,model.periods.map((_,i)=>F.valueAt(model,k,i))]));
    const r = analysis.ratios;
    const wrap = h('div', { class: 'fin-grid' });
    const nm = model.name;

    const revSpec = {
      type: 'bar',
      categories: model.periods,
      series: [
        { name: '营业收入', data: d.revenue.slice() },
        { name: '净利润', data: d.netProfit.slice() }
      ],
      valueLabels: false,
      yFormat: 'number',
      height: 288
    };
    const revChart = h('div', { class: 'chart-box' });
    pendingCharts([{ el: revChart, spec: revSpec }]);
    wrap.appendChild(card('收入与利润', '单位自动换算为万 / 亿', revChart, 'span-2',
      expChart(nm + '-收入与利润', revSpec)));

    const marginSpec = {
      type: 'line',
      categories: model.periods,
      series: [
        { name: '毛利率', data: r.series.grossMargin.slice() },
        { name: '净利率', data: r.series.netMargin.slice() },
        { name: 'ROE', data: r.series.roe.slice() }
      ],
      area: false,
      percent: true,
      height: 288
    };
    const marginChart = h('div', { class: 'chart-box' });
    pendingCharts([{ el: marginChart, spec: marginSpec }]);
    wrap.appendChild(card('盈利能力趋势', '毛利率 / 净利率 / ROE', marginChart, 'span-2',
      expChart(nm + '-盈利能力趋势', marginSpec)));

    const ocf = d.ocf || [];
    const fcf = (d.ocf || []).map(function (v, i) { return v !== null && d.capex && d.capex[i] !== null ? v - d.capex[i] : null; });
    if (ocf.some(function (v) { return v !== null; })) {
      const cfSpec = {
        type: 'bar',
        categories: model.periods,
        series: [
          { name: '经营现金流', data: ocf.slice() },
          { name: '自由现金流', data: fcf }
        ],
        yFormat: 'number',
        height: 260
      };
      const cfChart = h('div', { class: 'chart-box' });
      pendingCharts([{ el: cfChart, spec: cfSpec }]);
      wrap.appendChild(card('现金流', '经营现金流 vs 自由现金流（扣除资本开支）', cfChart, 'span-4',
        expChart(nm + '-现金流', cfSpec)));
    }

    wrap.appendChild(takeaways());
    return wrap;
  }

  function metricLabel(m) {
    return m.key==='roic' && analysis.ratios.details.roic.some(v=>v.coverage==='borrowingsOnly' && v.value!==null)
      ? 'ROIC（含借款代理口径）' : m.label;
  }

  function takeaways() {
    const r = analysis.ratios;
    const items = [];

    const cagr=F.cagrOf(model,'revenue');
    const latest=r.latest.revGrowth;
    items.push('营收 CAGR '+F.cagrText(cagr)+'，最新实际年度同比 '+
      (latest.value===null?(r.details.revGrowth[r.latestIndex]?.reason||'未知'):fmt.signed(latest.value))+'。');
    if (analysis.dupont.roe !== null) {
      items.push('ROE ' + fmt.pct(analysis.dupont.roe) + '，由净利率 ' + fmt.pct(analysis.dupont.netMargin) +
        '、资产周转 ' + fmt.x(analysis.dupont.taTurn) + '、权益乘数 ' + fmt.x(analysis.dupont.leverage) + ' 三项驱动。');
    }
    if (analysis.bench && analysis.bench.overall !== null) {
      const cmp = analysis.bench;
      const top = cmp.rows.filter(function (x) { return x.dir !== 'neutral' && x.percentile !== null; })
        .sort(function (x, y) { return y.percentile - x.percentile; })[0];
      items.push('行业对标：以「' + cmp.name + '」为参照，经验估计分位 ' + cmp.overall.toFixed(0) + '（' + cmp.rankWord + '）' +
        (top ? '，' + top.label + '为 ' + top.valueText + '，经验估计分位 ' + top.percentile.toFixed(0) + '。' : '。'));
    }

    return h('div', { class: 'fin-card span-4 takeaway-card' }, [
      h('div', { class: 'fin-card-head' }, [
        h('strong', { text: '核心结论' }),
        h('span', { text: '基于最近一期数据自动生成' })
      ]),
      h('div', { class: 'takeaway-list' }, items.map(function (t, idx) {
        return h('div', { class: 'takeaway' }, [
          h('span', { class: 'takeaway-num', text: String(idx + 1) }),
          h('span', { text: t })
        ]);
      }))
    ]);
  }

  function card(title, sub, bodyNode, cls, onExport) {
    return h('div', { class: 'fin-card' + (cls ? ' ' + cls : '') }, [
      h('div', { class: 'fin-card-head' }, [
        h('strong', { text: title }),
        h('div', { class: 'head-right' }, [
          h('span', { text: sub }),
          onExport ? exportBtn('导出这张图表的数据（CSV）', onExport) : null
        ])
      ]),
      bodyNode
    ]);
  }

  /* ================= 比率 ================= */

  function ratiosTab() {
    const wrap = h('div', null);
    const groups = analysis.ratios.groups;

    const radarSpec = {
      type: 'radar',
      indicators: Object.keys(groups).map(function (g) { return { name: groups[g].label, max: 100 }; }),
      series: [{ name: '得分', values: Object.keys(groups).map(function (g) { return groups[g].score ?? null; }) }],
      height: 320
    };
    const radarEl = h('div', { class: 'chart-box', style: { flex: '1 1 58%', minWidth: '240px' } });
    pendingCharts([{ el: radarEl, spec: radarSpec }]);

    const scoreList = h('div', { class: 'score-list' });
    Object.keys(groups).forEach(function (g) {
      const s = groups[g].score;
      scoreList.appendChild(h('div', { class: 'score-row' }, [
        h('span', { class: 'score-name', text: groups[g].label }),
        h('div', { class: 'score-bar' }, [h('i', { style: { width: (s === null ? 0 : s) + '%' } })]),
        h('b', { text: s === null ? '—' : s.toFixed(0) })
      ]));
    });

    wrap.appendChild(h('div', { class: 'fin-card' }, [
      h('div', { class: 'fin-card-head' }, [
        h('strong', { text: '五维能力评估' }),
        h('div', { class: 'head-right' }, [
          h('span', { text: '满分 100 · 最近一期' }),
          exportBtn('计算过程文档（.md）', downloadCalcDoc),
          exportBtn('导出五维得分（CSV）', expChart(model.name + '-五维评分', radarSpec))
        ])
      ]),
      h('div', { class: 'radar-flex' }, [
        radarEl,
        h('div', { class: 'score-panel' }, [
          h('div', { class: 'score-panel-title', text: '综合评分 ' + (analysis.ratios.overall === null ? '—' : analysis.ratios.overall.toFixed(0)) + ' 分' }),
          scoreList,
          h('p', { class: 'score-note', text: '评分按盈利、成长、偿债、营运、现金流五组指标加权，权重 30/20/20/15/15。绿色为行业健康水平，橙色及以下需要关注。' })
        ])
      ])
    ]));

    const grid = h('div', { class: 'ratio-grid' });
    Object.keys(groups).forEach(function (g) {
      grid.appendChild(ratioGroupCard(g));
    });
    wrap.appendChild(grid);
    return wrap;
  }

  // Explain the engine's selected period without recalculating the displayed ratio.
  function historyProof(key, i) {
    const displayName = k => k === 'ebit' ? 'EBIT' : labelOf(k);
    const metric = F.METRICS.find(m => m.key === key);
    const detail = analysis.ratios.details[key]?.[i];
    const prev = F.priorIndex(model, i);
    const inputs = new Map();
    const amount = v => Number.isFinite(v) ? v.toLocaleString('zh-CN', { maximumFractionDigits: 8 }) : '缺失';
    function read(k, j = i) {
      if (j < 0) return '缺少可比上年';
      const v = F.valueAt(model, k, j);
      inputs.set(k + '/' + j, { k, j, v });
      return displayName(k) + '〔' + model.periods[j] + '〕' + amount(v);
    }
    function avg(k) {
      const cur = read(k);
      if (!Number.isFinite(F.valueAt(model,k,i))) return cur;
      return prev >= 0 && Number.isFinite(F.valueAt(model,k,prev))
        ? '((' + cur + ' + ' + read(k,prev) + ') ÷ 2)'
        : cur + '（无可比上年值，使用期末值）';
    }
    const divide = (a,b) => a + ' ÷ ' + b;
    const diff = (a,b) => '(' + read(a) + ' − ' + read(b) + ')';
    const turn = (a,b) => divide(read(a),avg(b));
    function growth(k) {
      const cur = read(k), prior = read(k,prev);
      return divide('(' + cur + ' − ' + prior + ')','|' + prior + '|');
    }
    const formulas = {
      grossMargin:()=>divide(read('grossProfit'),read('revenue')),
      opMargin:()=>divide(read('operatingProfit'),read('revenue')),
      netMargin:()=>divide(read('netProfit'),read('revenue')),
      roe:()=>turn('netProfit','equity'), roa:()=>turn('netProfit','totalAssets'),
      roic:()=>read('ebit') + ' × (1 − ' + divide(model.cellMeta?.tax?.[i]?.signReversed ? '−(' + read('tax') + ')' : read('tax'),read('totalProfit')) +
        ') ÷ (' + read('equity') + ' + ' + read('interestDebt') + ')',
      revGrowth:()=>growth('revenue'), npGrowth:()=>growth('netProfit'), taGrowth:()=>growth('totalAssets'),
      debtRatio:()=>divide(read('totalLiabilities'),read('totalAssets')),
      currentRatio:()=>divide(read('currentAssets'),read('currentLiabilities')),
      quickRatio:()=>divide(diff('currentAssets','inventory'),read('currentLiabilities')),
      intCover:()=>divide(read('ebit'),read('finance')) + '（财务费用须为正）',
      taTurn:()=>turn('revenue','totalAssets'), invTurn:()=>turn('cost','inventory'),
      arTurn:()=>turn('revenue','receivables'),
      ccc:()=> '365 ÷ (' + turn('cost','inventory') + ') + 365 ÷ (' + turn('revenue','receivables') +
        ') − 365 ÷ (' + turn('cost','payables') + ')',
      ocfRatio:()=>divide(read('ocf'),read('netProfit')),
      fcfMargin:()=>divide(diff('ocf','capex'),read('revenue')),
      capexIntensity:()=>divide(read('capex'),read('revenue'))
    };
    const formula = metric ? formulas[key]?.() : read(key);
    const value = metric ? analysis.ratios.series[key][i] : F.valueAt(model,key,i);
    const title = model.periods[i] + ' · ' + (metric ? metric.label : displayName(key));
    const dlg = h('dialog',{class:'hist-proof','aria-label':title});
    const line = (tag,text) => dlg.appendChild(h(tag,null,annotated(text)));
    dlg.appendChild(h('button',{type:'button',class:'dismiss-x','aria-label':'关闭',text:'×',onclick:()=>dlg.close()}));
    line('h3',title + '　' + (metric ? fmtMetric(value,metric.fmt) : amount(value) + ' 元'));
    line('p',formula || '暂无公式');
    if (!Number.isFinite(value)) line('p',detail?.reason || '无法计算，请核对缺失科目及分母。');
    if (detail?.coverage === 'borrowingsOnly') line('p','借款代理口径，未覆盖全部有息负债。');
    line('h4','科目依据 · 金额统一为元，计算使用原精度');
    for (const {k,j,v} of inputs.values()) {
      const c = model.cellMeta?.[k]?.[j] || {};
      const matches = (model.sources || []).filter(s => c.sourceId && s.sourceId === c.sourceId);
      const file = matches.length === 1 && matches[0].fileName;
      const kind = c.kind === 'derived' ? '推导' : c.kind === 'reported' ? '原表' : '待核验';
      line('strong',model.periods[j] + ' · ' + displayName(k) + '　' + amount(v) + '　' + kind);
      if (c.kind === 'derived') {
        line('div',[c.formula,...(c.inputs || []).map((name,n)=>displayName(name) + ' ' + amount(c.inputValues?.[n]))].filter(Boolean).join(' · '));
      }
      line('div',[file || '来源文件待核验',c.statement,c.originalLabel,c.originalPeriod,
        c.originalUnit && '原单位 ' + c.originalUnit,c.page && '第 ' + c.page + ' 页',
        c.column && '数据列 ' + c.column,c.signReversed && '已反转符号',c.reason].filter(Boolean).join(' · '));
    }
    dlg.addEventListener('close',()=>dlg.remove(),{once:true});
    document.body.appendChild(dlg);
    dlg.showModal();
  }

  function ratioGroupCard(groupKey) {
    const metrics = F.METRICS.filter(function (m) { return m.group === groupKey; });
    const series = analysis.ratios.series;
    const n = model.periods.length;
    const rows = metrics.map(function (m) {
      const vals = series[m.key];
      const last = vals[analysis.ratios.latestIndex] ?? null;
      const score = scoreOfValue(last, m);
      const cells = vals.map(function (v, i) {
        return h('td', {
          class: 'num' + (i === analysis.ratios.latestIndex ? ' latest' : ''),
          title: analysis.ratios.details[m.key]?.[i]?.reason || (m.key==='roic'&&analysis.ratios.details.roic[i]?.coverage==='borrowingsOnly'?'简化 ROIC（借款代理口径）':null)
        }, [h('span', { class:'hist-plain', text: fmtMetric(v, m.fmt) }),
          h('button',{type:'button',class:'hist-link','data-ratio':m.key,'data-index':i,
            'aria-label':model.periods[i] + ' ' + m.label + ' 查看依据 ' + fmtMetric(v,m.fmt),
            text:fmtMetric(v,m.fmt),onclick:()=>historyProof(m.key,i)})]);
      });
      return h('tr', null, [
        h('td', { class: 'metric-name' }, [
          h('span', { text: metricLabel(m), title: term(m.label) }),
          h('i', { class: 'dot s-' + (score || 0) })
        ])
      ].concat(cells));
    });

    const table = h('table', { class: 'fin-table' }, [
      h('thead', null, [h('tr', null, [h('th', { text: '指标' })].concat(
        model.periods.map(function (p, i) { return h('th', { class: 'num' + (i === analysis.ratios.latestIndex ? ' latest' : ''), text: p }); })
      ))]),
      h('tbody', null, rows)
    ]);

    const scoreText = (analysis.ratios.groups[groupKey].score === null
      ? '—' : analysis.ratios.groups[groupKey].score.toFixed(0)) + ' 分';
    const expCols = ['指标'].concat(model.periods);
    const expRows = metrics.map(function (m) {
      return [metricLabel(m)].concat((series[m.key] || []).map(function (v) {
        return (v === null || v === undefined || !isFinite(v)) ? null : +v.toFixed(6);
      }));
    });

    return h('div', { class: 'fin-card ratio-card' }, [
      h('div', { class: 'fin-card-head' }, [
        h('strong', { text: F.GROUP_LABEL[groupKey] }),
        h('div', { class: 'head-right' }, [
          h('span', { text: scoreText }),
          exportBtn('导出该组比率（CSV）',
            expTable(model.name + '-' + F.GROUP_LABEL[groupKey], expCols, expRows))
        ])
      ]),
      h('div', { class: 'ratio-table-wrap' }, [table])
    ]);
  }

  function scoreOfValue(v, m) {
    if (v === null || v === undefined) return null;
    const b = m.bands;
    if (m.lower) return v <= b[0] ? 4 : v <= b[1] ? 3 : v <= b[2] ? 2 : 1;
    return v >= b[0] ? 4 : v >= b[1] ? 3 : v >= b[2] ? 2 : 1;
  }

  function fmtMetric(v, t) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    if (t === 'pct') return (v * 100).toFixed(1) + '%';
    if (t === 'x') return v.toFixed(2);
    if (t === 'day') return v.toFixed(0) + ' 天';
    return v.toFixed(2);
  }

  /* ================= 估值 ================= */

  const FIELDS = [
    { key: 'growth', label: '营收增速', type: 'pct' },
    { key: 'ebitMargin', label: 'EBIT 利润率', type: 'pct' },
    { key: 'taxRate', label: '所得税率', type: 'pct' },
    { key: 'daRatio', label: '折旧摊销 / 营收', type: 'pct' },
    { key: 'capexRatio', label: '资本开支 / 营收', type: 'pct' },
    { key: 'nwcRatio', label: '营运资本 / 营收', type: 'pct' },
    { key: 'horizon', label: '预测期', type: 'int', suffix: '年' },
    { key: 'g', label: '永续增速', type: 'pct' },
    { key: 'wacc', label: '手动 WACC（留空自动）', type: 'pct' },
    { key: 'rf', label: '无风险利率', type: 'pct' },
    { key: 'erp', label: '风险溢价', type: 'pct' },
    { key: 'beta', label: 'Beta', type: 'num' },
    { key: 'kd', label: '债务成本', type: 'pct' },
    { key: 'price', label: '股价', type: 'num', suffix: '元' },
    { key: 'shares', label: '总股本', type: 'num', suffix: '亿股' }
  ];

  /* ================= 经营画像 ================= */

  function feat(v, kind) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    if (kind === 'day') return v.toFixed(0) + ' 天';
    if (kind === 'x') return v.toFixed(2) + 'x';
    return fmt.pct(v);
  }

  function profileTab() {
    const p = analysis.profile;
    const wrap = h('div', null);
    const items = analysis.focus;

    const hero = h('div', { class: 'fin-card span-2 profile-hero' }, [
      h('div', { class: 'fin-card-head' }, [
        h('strong', { text: '经营特征判定' }),
        h('div', { class: 'head-right' }, [
          h('span', { text: p.reliable ? '科目覆盖充分' : '科目有限，结论仅供参考' }),
          exportBtn('导出判定依据（CSV）', function () {
            const rows = [
              ['判定类型', p.weak ? '待定' : p.primary.name, '', ''],
              ['匹配度', p.confidence + '%', '', ''],
              ['次要特征', p.secondary ? p.secondary.name : '—', '', '']
            ].concat(p.evidence.map(function (e) {
              return [e.label, feat(e.value, e.fmt), feat(e.center, e.fmt),
                (e.alt === null || e.alt === undefined) ? null : feat(e.alt, e.fmt)];
            })).concat([['特征标签', p.tags.map(function (t) { return t.label; }).join(' · '), '', '']]);
            if (EX.csv(model.name + '-经营特征判定', ['项目', '本公司', '该类型典型', '对照类型'], rows)) {
              toast('已导出判定依据');
            }
          })
        ])
      ]),
      h('div', { class: 'profile-type' }, [
        h('div', { class: 'profile-type-main' }, [
          h('b', { text: p.weak ? '类型待定' : p.primary.name }),
          h('span', { class: 'profile-conf' + (p.weak ? ' dim' : ''), text: p.weak ? '科目不足' : '匹配度 ' + p.confidence + '%' })
        ]),
        (p.secondary && !p.weak) ? h('div', { class: 'profile-type-sub', text: '次要特征：' + p.secondary.name + '（' + Math.round(p.secondary.score * 100) + '%）' }) : null,
        p.weak ? null : h('div', { class: 'match-bar' }, [h('i', { style: { width: Math.max(2, p.confidence) + '%' } })])
      ]),
      h('p', {
        class: 'profile-desc',
        text: p.weak
          ? '可用的明细科目偏少，暂时无法可靠归类。补齐固定资产、存货、应收账款、资本开支等科目后会自动判定；下面的重点科目按通用口径给出。'
          : p.primary.desc
      }),
      h('div', { class: 'tag-row' }, p.tags.map(function (t) {
        return h('span', { class: 'tag t-' + (t.tone || 'neutral'), text: t.label });
      }))
    ]);

    const evList = h('div', { class: 'ev-list' });
    p.evidence.forEach(function (e) {
      evList.appendChild(h('div', { class: 'ev-row' }, [
        h('span', { class: 'ev-label', text: e.label }),
        h('b', { class: 'ev-value', text: feat(e.value, e.fmt) }),
        h('span', { class: 'ev-range', text: '典型 ' + feat(e.center, e.fmt) + (e.alt !== null && e.alt !== undefined ? ' · 对照 ' + feat(e.alt, e.fmt) : '') })
      ]));
    });
    const evCard = h('div', { class: 'fin-card span-2' }, [
      h('div', { class: 'fin-card-head' }, [
        h('strong', { text: '判定依据' }),
        h('span', { text: p.secondary ? '对照 ' + p.secondary.short : '吻合度最高的特征' })
      ]),
      p.evidence.length ? evList : h('p', { class: 'assump-hint', text: '可用科目不足，无法给出区分特征。' })
    ]);

    wrap.appendChild(h('div', { class: 'fin-grid' }, [hero, evCard]));

    const grid = h('div', { class: 'fin-grid' });
    if (!items.length) {
      grid.appendChild(h('div', { class: 'fin-card span-4' }, [
        h('p', { class: 'assump-hint', text: '明细科目不足，无法做重点科目穿透。建议至少补齐应收、存货、固定资产、资本开支中的两项。' })
      ]));
    } else {
      items.forEach(function (item) { grid.appendChild(focusCard(item)); });
    }
    wrap.appendChild(grid);
    return wrap;
  }

  function sparkline(series, status) {
    const arr = (series || []).filter(function (v) { return v !== null && isFinite(v); });
    if (arr.length < 3) return null;
    const W = 68, H = 22, pad = 2.5;
    const min = Math.min.apply(null, arr), max = Math.max.apply(null, arr);
    const span = (max - min) || Math.abs(max) * 0.1 || 1;
    const src = series;
    const n = src.length;
    const pts = [];
    src.forEach(function (v, i) {
      if (v === null || !isFinite(v)) return;
      const x = pad + (W - pad * 2) * (n <= 1 ? 0.5 : i / (n - 1));
      const y = H - pad - (v - min) / span * (H - pad * 2);
      pts.push([x, y]);
    });
    if (pts.length < 2) return null;
    const color = status === 'risk' ? '#B42318' : status === 'watch' ? '#B54708'
      : status === 'good' ? '#067647' : '#6E79F8';
    const last = pts[pts.length - 1];
    const box = h('span', { class: 'spark' });
    box.innerHTML = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' +
      '<polyline points="' + pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') +
      '" fill="none" stroke="' + color + '" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/>' +
      '<circle cx="' + last[0].toFixed(1) + '" cy="' + last[1].toFixed(1) + '" r="2.5" fill="' + color + '"/></svg>';
    return box;
  }

  function focusCard(item) {
    return h('div', { class: 'fin-card span-2 focus-card' }, [
      h('div', { class: 'focus-head' }, [
        h('strong', { text: item.label }),
        h('div', { class: 'focus-head-right' }, [
          h('span', { class: 'st st-' + item.status, text: item.statusText }),
          exportBtn('导出该科目各期数据（CSV）', function () {
            const rows = model.periods.map(function (per, i) {
              const v = (item.series || [])[i];
              return [per, (v === null || v === undefined || !isFinite(v)) ? null : +(+v).toFixed(6)];
            });
            rows.push([]);
            rows.push(['最新值', item.headline]);
            (item.extras || []).forEach(function (e) { rows.push([e.label, e.value]); });
            if (EX.csv(model.name + '-' + item.label, ['期间', item.headlineLabel], rows)) {
              toast('已导出「' + item.label + '」各期数据');
            }
          })
        ])
      ]),
      h('div', { class: 'focus-metric' }, [
        h('div', { class: 'fm-left' }, [
          h('b', { text: item.headline }),
          h('span', { text: item.headlineLabel })
        ]),
        h('div', { class: 'fm-spark' }, [
          sparkline(item.series, item.status),
          h('em', { text: '近 ' + (item.series || []).filter(function (v) { return v !== null; }).length + ' 期' })
        ])
      ]),
      h('div', { class: 'focus-extras' }, item.extras.map(function (e) {
        return h('div', { class: 'fe' }, [
          h('span', { text: e.label }),
          h('b', { text: e.value })
        ]);
      })),
      h('p', { class: 'focus-note', text: item.note })
    ]);
  }

  /* ================= 行业对比 ================= */

  const BAND_KEYS = ['grossMargin', 'netMargin', 'roe', 'revGrowth', 'taTurn', 'invDays', 'arDays', 'debtRatio', 'ocfToNp', 'currentRatio'];

  const ROLE_CLASS = { '龙头': 'lead', '稳健': 'steady', '成长': 'growth', '承压': 'weak' };

  function peersTab() {
    const cmp = analysis.bench;
    const p = analysis.profile;
    const nm = model.name;
    const wrap = h('div', null);

    if (!cmp) {
      wrap.appendChild(h('div', { class: 'fin-card' }, [
        h('p', { class: 'assump-hint', text: '行业基准库未加载。' })
      ]));
      return wrap;
    }

    const sel = h('select', { class: 'unit-select industry-select' }, BEN.INDUSTRIES.map(function (ind) {
      return h('option', { value: ind.key, text: ind.name });
    }));
    sel.value = cmp.key;
    sel.addEventListener('change', function () { setIndustry(sel.value); });

    const auto = p.primary.key === cmp.key;
    const head = h('div', { class: 'fin-card span-4 peer-head' }, [
      h('div', { class: 'peer-head-left' }, [
        h('div', { class: 'peer-title' }, [
          h('b', { text: cmp.name }),
          auto ? h('span', { class: 'tag ' + (p.weak ? 't-neutral' : 't-brand'), text: p.weak ? '默认参照' : '自动识别' })
            : h('span', { class: 'tag t-neutral', text: '手动指定' }),
          cmp.peerSource === 'custom' ? h('span', { class: 'tag t-good', text: '已导入同业样本' }) : null
        ]),
        h('p', { class: 'peer-desc', text: cmp.desc }),
        h('div', { class: 'peer-switch' }, [
          h('span', { text: '参照行业' }), sel,
          h('span', { class: 'peer-auto', text: p.weak ? '科目不足，暂用默认参照行业' : '自动识别：' + p.primary.name + '（' + p.confidence + '%）' })
        ])
      ]),
      h('div', { class: 'peer-score' }, [
        h('span', { text: '经验基准估计分位' }),
        h('b', { text: cmp.overall === null ? '—' : cmp.overall.toFixed(0) }),
        h('em', { text: cmp.rankWord + ' · ' + cmp.betterCount + '/' + cmp.judgedCount + ' 项优于中位 · '+cmp.tieCount+' 项持平' })
      ])
    ]);
    wrap.appendChild(h('div', { class: 'fin-grid' }, [head]));
    wrap.appendChild(peersSampleNote(cmp));

    /* ---------- 1. 行业内企业名单 ---------- */

    if (cmp.companies && cmp.companies.length) {
      const tbody = h('tbody');
      cmp.companies.forEach(function (c) {
        tbody.appendChild(h('tr', null, [
          h('td', null, [h('span', { class: 'comp-name', text: c.name })]),
          h('td', { class: 'code', text: c.code }),
          h('td', null, [h('span', { class: 'role-tag r-' + (ROLE_CLASS[c.role] || 'steady'), text: c.role })]),
          h('td', { class: 'note', text: c.note })
        ]));
      });
      const tbl = h('table', { class: 'fin-table comp-table' }, [
        h('thead', null, [h('tr', null, [
          h('th', { text: '公司' }),
          h('th', { text: '代码' }),
          h('th', { text: '定位' }),
          h('th', { text: '对比时重点看' })
        ])]),
        tbody
      ]);

      wrap.appendChild(h('div', { class: 'fin-grid' }, [
        h('div', { class: 'fin-card span-4' }, [
          h('div', { class: 'fin-card-head' }, [
            h('strong', { text: '行业代表企业' }),
            h('div', { class: 'head-right' }, [
              h('span', { text: '共 ' + cmp.companies.length + ' 家 · 用于确定「跟谁比」' }),
              h('button', {
                class: 'link-btn',
                'data-demo-hide': '1',
                text: cmp.peerSource === 'custom' ? '重设对标数据' : '导入真实对标数据',
                onClick: openPeerImport
              }),
              exportBtn('导出企业名单（CSV）', expTable(nm + '-行业企业名单',
                ['公司', '代码', '定位', '关注点'],
                cmp.companies.map(function (c) { return [c.name, c.code, c.role, c.note]; })))
            ])
          ]),
          h('div', { class: 'ratio-table-wrap' }, [tbl]),
          h('p', { class: 'peer-fine', text: '名单只用于指明对标对象；下方的比率数值是「定位原型」的行业典型水平，不取自这些公司的披露数据。要精确对标，把它们的真实财报数字导入即可。' })
        ])
      ]));
    }

    /* ---------- 2. 分位带 ---------- */

    const bandRows = BAND_KEYS.map(function (k) {
      const row = cmp.rows.filter(function (r) { return r.key === k; })[0];
      if (!row) return null;
      return {
        label: row.label,
        value: row.value,
        p25: row.p25,
        median: row.median,
        p75: row.p75,
        valueText: row.valueText,
        medianText: row.medianText,
        p25Text: BEN.fmt(row.p25, row.fmt),
        p75Text: BEN.fmt(row.p75, row.fmt),
        percentile: row.percentile,
        verdict: row.verdict
      };
    }).filter(Boolean);

    const bandSpec = { type: 'band', rows: bandRows, height: 26 + bandRows.length * 30 + 30 };
    const bandEl = h('div', { class: 'chart-box' });
    pendingCharts([{ el: bandEl, spec: bandSpec }]);
    wrap.appendChild(h('div', { class: 'fin-grid' }, [
      card('内置经验基准定位', '圆点位置为原始数值；颜色按指标方向，不代表真实样本排名', bandEl, 'span-4',
        expChart(nm + '-行业分位定位', bandSpec))
    ]));

    /* ---------- 3. 指标对照 ---------- */

    const tbody = h('tbody');
    cmp.rows.forEach(function (row) {
      tbody.appendChild(h('tr', null, [
        h('td', null, [h('div', { class: 'metric-name', title: term(row.label) }, [
          h('span', { class: 'dot s-' + dotClass(row.verdict) }),
          row.label
        ])]),
        h('td', { class: 'num latest', text: row.valueText }),
        h('td', { class: 'num', text: row.medianText }),
        h('td', { class: 'num range', text: BEN.fmt(row.p25, row.fmt) + ' – ' + BEN.fmt(row.p75, row.fmt) }),
        h('td', { class: 'num', text: row.percentile === null ? '—' : row.percentile.toFixed(0) }),
        h('td', null, [h('span', { class: 'verdict v-' + row.verdict, text: row.verdictText })])
      ]));
    });
    const table = h('table', { class: 'fin-table peer-table' }, [
      h('thead', null, [h('tr', null, [
        h('th', { text: '指标' }),
        h('th', { class: 'num', text: '本公司' }),
        h('th', { class: 'num', text: '经验中位' }),
        h('th', { class: 'num', text: 'P25 – P75' }),
        h('th', { class: 'num', text: '估计分位' }),
        h('th', { text: '判断' })
      ])]),
      tbody
    ]);
    wrap.appendChild(h('div', { class: 'fin-grid' }, [
      card('指标对照', '共 ' + cmp.rows.length + ' 项，分位越高质量越好',
        h('div', { class: 'ratio-table-wrap' }, [table]), 'span-4',
        expTable(nm + '-行业指标对照',
          ['指标', '本公司', 'P25', '经验中位', 'P75', '经验估计分位', '判断','与中位方向比较'],
          cmp.rows.map(function (r) {
            return [r.label, +(+r.value).toFixed(6), +(+r.p25).toFixed(6), +(+r.median).toFixed(6), +(+r.p75).toFixed(6),
              r.percentile === null ? null : +r.percentile.toFixed(1), r.verdictText,r.medianRelationText];
          })))
    ]));

    /* ---------- 4. 可比公司 ---------- */

    const pKeys = cmp.peerKeys;
    const pDefs = pKeys.map(function (k) {
      return BEN.METRICS.filter(function (m) { return m.key === k; })[0] || { label: k, fmt: 'pct' };
    });
    const pHead = h('tr', null, [h('th', { text: '公司 / 定位' })].concat(pDefs.map(function (d) {
      return h('th', { class: 'num', text: d.label });
    })).concat(cmp.peerSource === 'custom' ? [h('th', { text: '' })] : []));
    const pBody = h('tbody');
    cmp.peers.forEach(function (peer) {
      pBody.appendChild(h('tr', { class: peer.isCompany ? 'is-company' : '' }, [
        h('td', null, [
          h('div', { class: 'peer-name' }, [
            h('span', { text: peer.name }),
            h('em', { class: 'peer-tag', text: peer.tag })
          ]),
          peer.code ? h('div', { class: 'peer-ex', text: peer.code }) : null,
          cmp.peerSource==='custom'?h('div',{class:'peer-ex',text:[peer.period||'期间未知',peer.scope||'口径未知',peer.currency||'币种未知',peer.source||'来源未填'].join(' · ')}):null,
          (peer.examples && peer.examples.length) ? h('div', { class: 'peer-ex', text: '≈ ' + peer.examples.join(' / ') }) : null
        ])
      ].concat(pKeys.map(function (k, i) {
        return h('td', { class: 'num' + (peer.isCompany ? ' latest' : ''), text: BEN.fmt(peer.values[k], pDefs[i].fmt) });
      })).concat(cmp.peerSource === 'custom' ? [h('td', null,
        peer.isCompany ? null : h('button', {
          class: 'link-btn peer-del', text: '删除',
          onClick: function () { removePeer(peer.name); }
        })
      )] : [])));
    });

    const peerSub = cmp.peerSource === 'custom'
      ? '你导入的 ' + cmp.peerCount + ' 家可比公司'
      : '定位原型 · 「≈」为近似该定位的代表企业';

    wrap.appendChild(h('div', { class: 'fin-grid' }, [
      card('可比公司对照', peerSub,
        h('div', { class: 'ratio-table-wrap' }, [
          h('table', { class: 'fin-table peer-table' }, [h('thead', null, [pHead]), pBody])
        ]), 'span-4',
        expTable(nm + '-可比公司对照',
          ['公司', '定位','报告期','口径','币种','数据来源'].concat(pDefs.map(function (d) { return d.label; })),
          cmp.peers.map(function (peer) {
            return [peer.name, peer.tag,peer.period||'',peer.scope||'',peer.currency||'',peer.source||cmp.peerLabel].concat(pKeys.map(function (k, i) {
              const v = peer.values[k];
              return (v === null || v === undefined || !isFinite(v)) ? null : +(+v).toFixed(6);
            }));
          })))
    ]));

    if (cmp.peerSource === 'custom') {
      wrap.appendChild(h('div', { class: 'fin-grid' }, [
        h('div', { class: 'fin-card span-4 peer-fine-card' }, [
          h('p', { class: 'peer-fine', text: '当前单独展示你导入的 ' + cmp.peerCount + ' 家样本；经验区间与估计分位不变，同业排名仅使用符合口径的样本。' }),
          h('div', { class: 'peer-actions' }, [
            h('button', { class: 'btn-ghost sm', text: '重新导入', onClick: openPeerImport }),
            h('button', { class: 'btn-ghost sm', text: '恢复内置原型', onClick: clearPeerSet })
          ])
        ])
      ]));
    }

    /* ---------- 4b. 同业横向对比 / 排名 / 管理（使用导入数据时） ---------- */

    if (cmp.peerSource === 'custom' && window.Peer && cmp.peerCount > 0) {
      const peerAn = Peer.analyze(cmp.peers.filter(function (p) { return !p.isCompany; }), cmp.values, cmp.peerContext);
      const meta = model.peerMeta || {};

      /* --- 同业横向对比矩阵 --- */
      const mHead = h('tr', null, [h('th', { text: '指标' })]
        .concat(peerAn.companies.length ? peerAn.companies.map(function (r) {
          return h('th', { class: 'num' + (r.isCompany ? ' comp' : ''), text: r.isCompany ? '本公司' : r.name.slice(0, 9) });
        }) : []));
      const mBody = h('tbody');
      peerAn.metrics.forEach(function (m) {
        mBody.appendChild(h('tr', null, [h('td', null, [h('div', { class: 'metric-name', title: term(m.label) }, [m.label])])]
          .concat(m.rows.map(function (r) {
            let cls = 'num';
            const bV = m.best ? m.best.value : null, wV = m.worst ? m.worst.value : null;
            if (m.mine.rank !== null && r.eligible && r.value!==null && bV !== wV) {
              if (r.value === bV) cls += ' v-good';
              else if (r.value === wV) cls += ' v-bad';
            }
            if (r.isCompany) cls += ' latest';
            return h('td', { class: cls, text: Peer.fmtVal(m, r.value), title:r.reason||'' });
          }))));
      });
      wrap.appendChild(h('div', { class: 'fin-grid' }, [
        card('同业横向对比', '仅可排名指标标色，绿＝方向最优，红＝方向最弱，带底色列为本公司；列为导入的 ' + peerAn.peerCount + ' 家同业',
          h('div', { class: 'ratio-table-wrap' }, [
            h('table', { class: 'fin-table peer-table' }, [h('thead', null, [mHead]), mBody])
          ]), 'span-4',
          expTable(nm + '-同业横向对比',
            Peer.comparisonTable(peerAn).head, Peer.comparisonTable(peerAn).body))
      ]));

      /* --- 本公司排名与差异 --- */
      const rkBody = h('tbody');
      peerAn.metrics.forEach(function (m) {
        const mine = m.mine;
        const pos = mine.rank !== null && m.count > 1 ? (m.count - mine.rank) / (m.count - 1) : null;
        rkBody.appendChild(h('tr', null, [
          h('td', null, [h('div', { class: 'metric-name', title: term(m.label) }, [m.label])]),
          h('td', { class: 'num latest', text: Peer.fmtVal(m, mine.value) }),
          h('td', { class: 'num', text: mine.medianText }),
          h('td', { class: 'num rank-cell' }, [
            mine.rank !== null ? h('span', {
              class: 'rank-badge ' + (pos === null ? 'rb-mid' : pos >= 0.67 ? 'rb-good' : pos >= 0.34 ? 'rb-mid' : 'rb-bad'),
              text: '第 ' + mine.rank + '/' + mine.total
            }) : h('span', { class: 'peer-fine', text: '—' })
          ]),
          h('td', { class: 'num', text: mine.gapText }),
          h('td', null, [h('span', { class: 'verdict v-' + mine.verdict.key, text: mine.verdict.text })])
        ]));
      });
      wrap.appendChild(h('div', { class: 'fin-grid' }, [
        card('本公司同业排名', '按指标方向排名（越高越好 / 越低越好），括号内为「本公司 / 全部」',
          h('div', { class: 'ratio-table-wrap' }, [
            h('table', { class: 'fin-table peer-table' }, [
              h('thead', null, [h('tr', null, [
                h('th', { text: '指标' }), h('th', { class: 'num', text: '本公司' }), h('th', { class: 'num', text: '同业中位' }),
                h('th', { class: 'num', text: '排名' }), h('th', { class: 'num', text: '与中位差' }), h('th', { text: '判断' })
              ])]),
              rkBody
            ])
          ]), 'span-4',
          expTable(nm + '-同业排名',
            ['指标', '本公司', '同业中位', '排名', '排名合计', '与中位差', '与中位差(%)', '判断'],
            peerAn.metrics.map(function (m) {
              return [m.label, m.mine.value === null ? null : +(m.mine.value).toFixed(6),
                m.median === null ? null : +m.median.toFixed(6),
                m.mine.rank, m.mine.total, m.mine.gap === null ? null : +m.mine.gap.toFixed(6),
                m.mine.gapPct === null ? null : +(m.mine.gapPct * 100).toFixed(2),
                m.mine.verdict.text];
            })))
      ]));

      /* --- 与同业差异分析 --- */
      wrap.appendChild(h('div', { class: 'fin-grid' }, [
        h('div', { class: 'fin-card span-4 peer-note-card' }, [
          h('div', { class: 'fin-card-head' }, [
            h('strong', { text: '与同业差异分析' }),
            h('div', { class: 'head-right' }, [
              h('span', { text: '基于导入数据自动生成' }),
              exportBtn('导出差异分析（CSV）', function () {
                if (EX.csv(nm + '-与同业差异分析', ['序号', '结论'], peerAn.summary.map(function (t, i) { return [i + 1, t]; }))) toast('已导出差异分析');
              })
            ])
          ]),
          h('div', { class: 'peer-notes' }, peerAn.summary.map(function (t) { return h('p', { text: t }); }))
        ])
      ]));

      /* --- 管理 --- */
      const perText = (meta.periods || []).filter(Boolean).join(' / ');
      const metaText = (meta.importedAt
        ? new Date(meta.importedAt).toLocaleString('zh-CN') + ' · ' + (meta.source === 'file' ? '文件导入' : '粘贴导入') + ' · '
        : '') + cmp.peerCount + ' 家' + (perText ? ' · 数据期间 ' + perText : ' · 数据期间未填写');
      wrap.appendChild(h('div', { class: 'fin-grid' }, [
        h('div', { class: 'fin-card span-4 peer-fine-card' }, [
          h('div', { class: 'fin-card-head' }, [
            h('strong', { text: '已导入同业数据' }),
            h('div', { class: 'head-right' }, [h('span', { text: metaText })])
          ]),
          h('p', { class: 'peer-fine', text: '分位仍按行业区间换算；排名与横向对比完全基于你导入的数据。数据保存在本模型里，可与模型一起导出。' }),
          h('div', { class: 'peer-actions' }, [
            h('button', { class: 'btn-ghost sm', text: '查看 / 编辑 / 删除', onClick: openPeerManage }),
            h('button', { class: 'btn-ghost sm', text: '重新导入', onClick: openPeerImport }),
            h('button', {
              class: 'btn-ghost sm', text: '导出同业数据（CSV）',
              onClick: function () {
                const labels = Peer.KEYS.map(function (k) { return peerFieldLabel(k); });
                EX.csv(nm + '-已导入同业数据', PEER_COLS, peerTemplateRows());
                toast('已导出同业数据');
              }
            }),
            h('button', { class: 'btn-ghost sm', text: '恢复内置原型', onClick: clearPeerSet })
          ])
        ])
      ]));
    }

    /* ---------- 5. 结论 ---------- */

    const notes = BEN.narrate(cmp);
    wrap.appendChild(h('div', { class: 'fin-grid' }, [
      h('div', { class: 'fin-card span-4 peer-note-card' }, [
        h('div', { class: 'fin-card-head' }, [
          h('strong', { text: '对标结论' }),
          h('div', { class: 'head-right' }, [
            h('span', { text: '自动生成' }),
            exportBtn('导出对标结论（CSV）', function () {
              if (EX.csv(nm + '-对标结论', ['序号', '结论'], notes.map(function (t, i) { return [i + 1, t]; }))) {
                toast('已导出对标结论');
              }
            })
          ])
        ]),
        h('div', { class: 'peer-notes' }, notes.map(function (t) { return h('p', { text: t }); }))
      ])
    ]));

    return wrap;
  }

  async function clearPeerSet() {
    model.peerSet = null;
    model.peerMeta = null;
    analysis = F.analyze(model);
    render();
    try { await save(model); toast('已恢复内置定位原型'); } catch (e) { toast('切换失败：' + e.message, true); }
  }

  /* ================= 可比公司导入与管理 ================= */

  const PEER_COLS = ['公司名称', '代码', '定位','报告期','报表口径','币种','来源', '毛利率(%)', '净利率(%)', 'ROE(%)', '营收增速(%)', '资产负债率(%)', '总资产周转率'];
  const PEER_LABELS = { grossMargin: '毛利率', netMargin: '净利率', roe: 'ROE', revGrowth: '营收增速', debtRatio: '资产负债率', taTurn: '总资产周转率' };

  function pctCell(v) {
    if (v === null || v === undefined || !isFinite(v)) return '';
    return String(Number((v*100).toPrecision(15)));
  }

  function peerTemplateRows() {
    const cmp = analysis.bench;
    if (!cmp) return [];
    if(cmp.peerSource!=='custom') return [['','','','','','','','','','','','','']];
    return cmp.peers.filter(function (x) { return !x.isCompany; }).map(function (x) {
      const t = x.values.taTurn;
      return [x.name, x.code || '', x.tag,x.period||'',x.scope||'',x.currency||'',x.source||'',
        pctCell(x.values.grossMargin), pctCell(x.values.netMargin), pctCell(x.values.roe),
        pctCell(x.values.revGrowth), pctCell(x.values.debtRatio),
        (t === null || t === undefined) ? '' : t];
    });
  }

  function peerFieldLabel(k) {
    if (k === 'name') return '公司名称';
    if (k === 'code') return '代码';
    if (k === 'tag') return '定位';
    const f = Peer.INFO_FIELDS.concat(Peer.METRIC_FIELDS).find(x=>x.key===k);
    return f ? f.label : k;
  }

  /* --- 解析报告与预览渲染 --- */

  function renderPeerReport(box, r) {
    box.innerHTML = '';
    if (!r) {
      box.appendChild(h('p', { class: 'assump-hint', text: '点击「解析预览」检查字段映射与数据质量，确认无误后再写入。' }));
      return;
    }
    box.appendChild(h('div', { class: 'peer-rpt-stats' }, [
      h('span', { class: r.ok ? 'prs ok' : 'prs bad', text: (r.ok ? '✓ 可导入 ' : '✗ 无法导入 ') + r.stats.parsed + ' 家' }),
      r.stats.blocked ? h('span', { class: 'prs bad', text: '阻断 ' + r.stats.blocked + ' 行' }) : null,
      r.stats.warnCount ? h('span', { class: 'prs warn', text: '提示 ' + r.stats.warnCount + ' 条' }) : null,
      r.duplicates.length ? h('span', { class: 'prs warn', text: '重复 ' + r.duplicates.length + ' 处' }) : null
    ]));

    const mapRows = [];
    Object.keys(r.mapping || {}).forEach(function (k) {
      mapRows.push(h('div', { class: 'peer-map-row ok' }, [
        h('span', { text: '✓ ' + peerFieldLabel(k) }),
        h('em', { text: '← 第 ' + (r.mapping[k] + 1) + ' 列' })
      ]));
    });
    (r.unmapped || []).forEach(function (u) {
      mapRows.push(h('div', { class: 'peer-map-row skip' }, [
        h('span', { text: '· 「' + String(u.header || '').slice(0, 20) + '」' }),
        h('em', { text: u.reason || '未识别，已忽略' })
      ]));
    });
    if (r.nameFallback) mapRows.unshift(h('div', { class: 'peer-map-row warn' }, [
      h('span', { text: '⚠ 表头没有认出公司名称列' }), h('em', { text: '已按首个未占用列回退' })
    ]));
    box.appendChild(h('div', { class: 'peer-map' }, [h('b', { text: '字段映射' })].concat(mapRows)));

    r.errors.forEach(function (e) {
      box.appendChild(h('p', { class: 'peer-rpt-err', text: '✗ 第 ' + e.line + ' 行：' + e.reason + (e.snippet ? '（' + e.snippet.slice(0, 44) + '）' : '') }));
    });
    r.warnings.forEach(function (w) {
      box.appendChild(h('p', { class: 'peer-rpt-warn', text: '⚠ ' + (w.name ? w.name + '：' : '第 ' + w.line + ' 行：') + w.reason }));
    });
    r.duplicates.forEach(function (d) {
      box.appendChild(h('p', { class: 'peer-rpt-dup', text: '⇄ 「' + d.name + '」与' + d.where + '重复 → ' + d.action }));
    });
    if (!r.errors.length && !r.warnings.length && !r.duplicates.length) {
      box.appendChild(h('p', { class: 'peer-rpt-ok', text: '✓ 未发现数据问题' }));
    }

    if (r.peers.length) {
      const shown = r.peers.slice(0, 8);
      const body = h('tbody');
      shown.forEach(function (p) {
        body.appendChild(h('tr', null, [h('td', { text: p.name })].concat(
          Peer.KEYS.map(function (k) {
            return h('td', { class: 'num', text: Peer.fmtVal({ type: k === 'taTurn' ? 'x' : 'pct' }, p.values[k]) });
          }))));
      });
      box.appendChild(h('div', { class: 'ratio-table-wrap' }, [
        h('table', { class: 'fin-table peer-table' }, [
          h('thead', null, [h('tr', null, [h('th', { text: '公司' })].concat(Peer.KEYS.map(function (k) { return h('th', { class: 'num', text: PEER_LABELS[k] }); })))]),
          body
        ])
      ]));
      if (r.peers.length > 8) box.appendChild(h('p', { class: 'peer-fine', text: '仅预览前 8 家，其余 ' + (r.peers.length - 8) + ' 家确认导入后可在「同业横向对比」里查看。' }));
    }
  }

  /* --- 文件读取（csv / tsv / txt / xlsx） --- */

  function readPeerFile(file, cb) {
    const m = file.name.match(/\.([a-z0-9]+)$/i);
    const ext = m ? m[1].toLowerCase() : '';
    if ('xlsx xlsm'.indexOf(ext) >= 0 && ext !== '') {
      if (!window.ImpXlsx || !ImpXlsx.supported()) { cb('当前浏览器不支持读取 .xlsx（需要 Chrome/Edge 103+），请改用 CSV 或直接粘贴', null); return; }
      const fr = new FileReader();
      fr.onload = function () {
        try {
          const wb = ImpXlsx.parse(fr.result);
          const sh = wb.sheets.filter(function (s) { return s.table.rows.length; })[0];
          if (!sh) throw new Error('工作簿里没有数据行');
          cb(null, { header: sh.table.columns.map(function (c) { return c.name; }), rows: sh.table.rows, sheetName: sh.name });
        } catch (e) { cb(e.message || String(e), null); }
      };
      fr.onerror = function () { cb('文件读取失败', null); };
      fr.readAsArrayBuffer(file);
      return;
    }
    const fr2 = new FileReader();
    fr2.onload = function () {
      try {
        const text = decodeBuffer(fr2.result).text;
        const lines = text.split(/\r?\n/).filter(function (l) { return l.trim() !== ''; });
        if (lines.length < 2) throw new Error('文件里没有足够的数据行（需要表头 + 至少一行数据）');
        cb(null, { header: Peer.splitLine(lines[0], Peer.sniffDelimiter(lines)), rows: lines.slice(1).map(function (l) { return Peer.splitLine(l, Peer.sniffDelimiter(lines)); }) });
      } catch (e) { cb(e.message || String(e), null); }
    };
    fr2.onerror = function () { cb('文件读取失败', null); };
    fr2.readAsArrayBuffer(file);
  }

  /* --- 导入弹窗 --- */

  function openPeerImport() {
    const ta = h('textarea', {
      class: 'peer-import-area',
      placeholder: '可直接从 Excel 粘贴，第一行为表头…',
      rows: '9', spellcheck: 'false', wrap: 'off'
    });
    const fileInput = h('input', { type: 'file', accept: '.csv,.tsv,.txt,.xlsx,.xlsm', hidden: 'hidden' });
    const fileInfo = h('span', { class: 'peer-file-info' });
    const pastePane = h('div', { class: 'pane active' }, [
      h('div', { class: 'field' }, [ta]),
      h('div', { class: 'import-actions' }, [
        h('button', { class: 'link-btn', text: '重新填入导入模板', onClick: function () { ta.value = template(); } }),
        h('button', {
          class: 'link-btn', text: '下载模板 CSV',
          onClick: function () {
            EX.csv(model.name + '-可比公司模板', PEER_COLS, peerTemplateRows());
            toast('模板已下载');
          }
        })
      ])
    ]);
    const filePane = h('div', { class: 'pane', style: { display: 'none' } }, [
      h('div', { class: 'dz-mini', id: 'peerFileDrop' }, [
        h('strong', { text: '选择文件' }),
        h('span', { text: '.csv / .tsv / .txt / .xlsx（第一张工作表），第一行为表头' })
      ]),
      h('p', { class: 'peer-file-info', text: '' })
    ]);

    const dupSel = h('select', { class: 'peer-select' }, [
      h('option', { value: 'overwrite', text: '覆盖已有' }),
      h('option', { value: 'skip', text: '跳过重复' })
    ]);
    const modeSel = h('select', { class: 'peer-select' }, [
      h('option', { value: 'replace', text: '覆盖全部（替换已导入数据）' }),
      h('option', { value: 'merge', text: '追加合并（同名同代码覆盖，其余保留）' })
    ]);
    modeSel.value = (model.peerSet && model.peerSet.length) ? 'merge' : 'replace';
    // 选填：这批同业比率对应的报告期，用于提示与本公司最近一期是否同期
    const periodInput = h('input', {
      type: 'text', class: 'peer-period-input', maxlength: '20',
      placeholder: '选填，如 2025 年报', title: '仅补充本批无报告期的行；旧样本不会被追溯修改'
    });


    const reportBox = h('div', { class: 'peer-report' });
    const err = h('div', { class: 'err' });
    let parsed = null;
    let srcTag = 'paste';
    let lastData = null;   // {header, rows} 或 null

    const template = function () {
      return [PEER_COLS.join(',')].concat(peerTemplateRows().map(function (r) {
        return r.map(function (v) {
          const t = String(v === null || v === undefined ? '' : v);
          return /[",]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
        }).join(',');
      })).join('\n');
    };
    ta.value = template();

    function currentOpts() {
      return {
        existing: (modeSel.value === 'merge' && model.peerSet && model.peerSet.length) ? model.peerSet : null,
        mode: modeSel.value,
        dup: dupSel.value, defaultPeriod:periodInput.value.trim()
      };
    }

    function doParse() {
      err.textContent = '';
      try {
        const o = currentOpts();
        parsed = lastData
          ? Peer.parseSheet(lastData.header, lastData.rows, o)
          : Peer.parseText(ta.value, o);
        renderPeerReport(reportBox, parsed);
      } catch (e) {
        parsed = null;
        renderPeerReport(reportBox, null);
        err.textContent = e.message || String(e);
      }
    }

    function bindDrop(el) {
      ['dragover', 'dragenter'].forEach(function (ev) {
        el.addEventListener(ev, function (e) { e.preventDefault(); el.classList.add('drag'); });
      });
      ['dragleave', 'drop'].forEach(function (ev) {
        el.addEventListener(ev, function (e) { e.preventDefault(); el.classList.remove('drag'); });
      });
      el.addEventListener('drop', function (e) {
        if (e.dataTransfer.files && e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]);
      });
      el.addEventListener('click', function () { fileInput.click(); });
    }

    function onFile(file) {
      err.textContent = '';
      readPeerFile(file, function (eMsg, data) {
        if (eMsg) { err.textContent = eMsg; return; }
        srcTag = 'file';
        lastData = data;
        fileInfo.textContent = '已读取：' + file.name + (data.sheetName ? '（工作表 ' + data.sheetName + '）' : '') + '，' + data.rows.length + ' 行数据';
        doParse();
      });
    }

    const tabs = h('div', { class: 'tabs' }, [
      h('button', { class: 'tab active', text: '粘贴数据', onClick: function (ev) {
        Array.from(tabs.children).forEach(function (b) { b.classList.remove('active'); });
        ev.currentTarget.classList.add('active');
        pastePane.style.display = ''; filePane.style.display = 'none';
        lastData = null; srcTag = 'paste';
      } }),
      h('button', { class: 'tab', text: '从文件导入', onClick: function (ev) {
        Array.from(tabs.children).forEach(function (b) { b.classList.remove('active'); });
        ev.currentTarget.classList.add('active');
        pastePane.style.display = 'none'; filePane.style.display = '';
      } })
    ]);

    const modal = h('div', { class: 'modal modal-wide' }, [
      h('div', { class: 'modal-head' }, [
        h('div', null, [
          h('h3', { text: '导入同行业企业数据' }),
          h('p', { text: '导入真实财报比率与期间、口径、币种；经验基准保持不变' })
        ]),
        h('button', { class: 'icon-btn', onClick: closeModal, html: ICON_X })
      ]),
      tabs,
      h('div', { class: 'modal-body' }, [
        pastePane,
        filePane,
        fileInput,
        h('div', { class: 'import-actions peer-opt-row' }, [
          h('span', { class: 'peer-opt-label', text: '数据期间' }), periodInput,
          h('span', { class: 'peer-opt-label', text: '写入方式' }), modeSel,
          h('span', { class: 'peer-opt-label', text: '重复处理' }), dupSel,
          h('button', { class: 'btn-ghost sm', text: '解析预览', onClick: doParse })
        ]),
        reportBox,
        err
      ]),
      h('div', { class: 'modal-foot' }, [
        h('div', { class: 'btns' }, [
          h('button', { class: 'btn-ghost', text: '取消', onClick: closeModal }),
          h('button', {
            class: 'btn-solid', text: '确认导入',
            onClick: function () {
              err.textContent = '';
              if (!parsed || !parsed.ok) { err.textContent = '请先「解析预览」，并解决阻断问题后再导入'; return; }
              const r = lastData
                ? Peer.parseSheet(lastData.header, lastData.rows, currentOpts())
                : Peer.parseText(ta.value, currentOpts());
              if (!r.ok) { err.textContent = r.errors.length ? r.errors[0].reason : '解析失败'; return; }
              // 追加合并时保留原有的数据期间记录（必须在新数据写入前判断）
              model.peerSet = r.peers;
              const perList = Array.from(new Set(r.peers.map(p=>p.period).filter(Boolean)));
              model.peerMeta = {
                source: srcTag === 'file' ? 'file' : 'paste',
                importedAt: Date.now(), count: r.peers.length,
                periods: perList
              };
              closeModal();
              analysis = F.analyze(model);
              render();
              save(model).catch(()=>{});
              toast('已导入 ' + r.peers.length + ' 家同业数据' + (r.warnings.length ? '（' + r.warnings.length + ' 条提示）' : ''));
            }
          })
        ])
      ])
    ]);

    bindDrop(filePane.querySelector('#peerFileDrop') || filePane);
    fileInput.addEventListener('change', function () { if (fileInput.files && fileInput.files[0]) onFile(fileInput.files[0]); fileInput.value = ''; });
    modal.appendChild(fileInput);
    renderPeerReport(reportBox, null);
    openModal(modal);
  }

  /* --- 管理：查看 / 编辑 / 删除 --- */

  function removePeer(name) {
    model.peerSet = (model.peerSet || []).filter(function (p) { return p.name !== name; });
    if (!model.peerSet.length) { model.peerSet = null; model.peerMeta = null; }
    analysis = F.analyze(model);
    render();
    save(model).then(function () { toast('已删除「' + name + '」'); }).catch(()=>{});
  }

  function peerInput(kind, value) {
    return h('input', { class: 'peer-in ' + kind, value: value === null || value === undefined ? '' : String(value), spellcheck: 'false' });
  }

  function openPeerManage() {
    const err = h('div', { class: 'err' });
    const gridBox = h('div', { class: 'ratio-table-wrap' });

    function readRow(tr) {
      const inputs = tr.querySelectorAll('input.peer-in');
      const order = ['name','tag','period','scope','currency','source'].concat(Peer.KEYS);
      const row = { name: '', tag: '', values: {} };
      order.forEach(function (k, i) {
        const v = inputs[i] ? inputs[i].value : '';
        if(Peer.KEYS.includes(k)) row.values[k]=v; else row[k]=v;
      });
      row.code = tr.getAttribute('data-code') || '';
      return row;
    }

    function addRow(p) {
      const tr = h('tr', { 'data-code': p ? (p.code || '') : '' }, [
        h('td', null, [peerInput('name', p ? p.name : '')]),
        h('td', null, [peerInput('tag', p ? p.tag : '')]),
        ...['period','scope','currency','source'].map(k=>h('td',null,[peerInput('tag',p?.[k]||'')]))
      ].concat(Peer.KEYS.map(function (k) {
        const f = Peer.METRIC_FIELDS.filter(function (x) { return x.key === k; })[0];
        const v = p ? p.values[k] : null;
        return h('td', { class: 'num' }, [peerInput('num', v === null || v === undefined ? '' : (f.type === 'pct' ? pctCell(v)+'%' : String(v)))]);
      })).concat([
        h('td', null, [h('button', {
          class: 'link-btn peer-del', text: '删除',
          onClick: function (ev) { ev.currentTarget.closest('tr').remove(); }
        })])
      ]));
      gridBox.querySelector('tbody').appendChild(tr);
    }

    const modal = h('div', { class: 'modal modal-wide' }, [
      h('div', { class: 'modal-head' }, [
        h('div', null, [
          h('h3', { text: '管理已导入同业数据' }),
          h('p', { text: '直接编辑数值（百分比请填写带 % 的数值，例如 0.5%），可删除行或添加新同业' })
        ]),
        h('button', { class: 'icon-btn', onClick: closeModal, html: ICON_X })
      ]),
      h('div', { class: 'modal-body' }, [
        gridBox,
        h('div', { class: 'import-actions' }, [
          h('button', { class: 'link-btn', text: '＋ 添加同业', onClick: function () { addRow(null); } }),
          h('span', { class: 'peer-fine', text: '留空的指标按缺失处理，不参与该项排名' })
        ]),
        err
      ]),
      h('div', { class: 'modal-foot' }, [
        h('div', { class: 'btns' }, [
          h('button', { class: 'btn-ghost', text: '取消', onClick: closeModal }),
          h('button', {
            class: 'btn-solid', text: '保存修改',
            onClick: function () {
              err.textContent = '';
              const rows = [];
              Array.from(gridBox.querySelectorAll('tbody tr')).forEach(function (tr) { rows.push(readRow(tr)); });
              const r = Peer.validateRows(rows);
              if (!r.ok) {
                err.textContent = r.errors.slice(0, 3).map(function (e) { return e.reason; }).join('；') +
                  (r.errors.length > 3 ? ' 等 ' + r.errors.length + ' 个问题' : '');
                return;
              }
              model.peerSet = r.peers;
              if (model.peerMeta) model.peerMeta.count = r.peers.length;
              closeModal();
              analysis = F.analyze(model);
              render();
              save(model).catch(()=>{});
              toast('已保存 ' + r.peers.length + ' 家同业数据' + (r.warnings.length ? '（' + r.warnings.length + ' 条提示）' : ''));
            }
          })
        ])
      ])
    ]);

    const tbody = h('tbody');
    const table = h('table', { class: 'fin-table peer-manage-table' }, [
      h('thead', null, [h('tr', null, [h('th', { text: '公司名称' }), h('th', { text: '定位' }),...['报告期','报表口径','币种','来源'].map(l=>h('th',{text:l}))]
        .concat(['毛利率', '净利率', 'ROE', '营收增速', '资产负债率', '周转率'].map(function (l) { return h('th', { class: 'num', text: l }); }))
        .concat([h('th', { text: '' })]))]),
      tbody
    ]);
    gridBox.appendChild(table);
    (model.peerSet || []).forEach(function (p) { addRow(p); });
    if (!(model.peerSet || []).length) addRow(null);
    openModal(modal);
  }


  function dotClass(verdict) {
    return verdict === 'good' ? '4' : verdict === 'ok' ? '3' : verdict === 'soft' ? '2' : verdict === 'bad' ? '1' : '0';
  }

  async function setIndustry(key) {
    model.industry = key;
    analysis = F.analyze(model);
    render();
    try {
      await save(model);
      toast('已切换到「' + (BEN.industry(key) || {}).name + '」参照系');
    } catch (e) { toast('切换失败：' + e.message, true); }
  }

  function valuationTab() {
    const wrap = h('div', null);

    const grid = h('div', { class: 'assump-grid' });
    FIELDS.forEach(function (f) {
      grid.appendChild(assumpField(f));
    });

    wrap.appendChild(h('div', { class: 'fin-card' }, [
      h('div', { class: 'fin-card-head' }, [
        h('strong', { text: '估值假设' }),
        h('div', { class: 'head-right' }, [
          h('button', { class: 'link-btn', text: '恢复自动值', onClick: resetAssumptions }),
          exportBtn('计算过程文档（.md）', downloadCalcDoc),
          exportBtn('导出估值假设（CSV）', function () {
            const rows = F.assumptionRows(F.resolveAssumptions(model));
            if (EX.csv(model.name + '-估值假设', ['假设项','取值（比率为小数）','来源','推导基期','说明'], rows)) toast('已导出估值假设');
          })
        ])
      ]),
      h('div', { class: 'assump-hint', text: '留空使用自动值（灰色提示），0 为手动零值，无效输入不保存。历史财务指标不会因修改预测假设而改变。' }),
      grid,
      h('label', {class:'assump-hint'}, [
        h('input',{type:'checkbox',checked:model.assumptions.useBorrowingsProxy===true,onChange:function(e){
          model.assumptions.useBorrowingsProxy=e.target.checked;
          (model.assumptionMeta ||= {}).useBorrowingsProxy={kind:'user',value:e.target.checked};
          recompute(); scheduleSave();
        }}),
        ' 确认估值使用短期借款 + 长期借款代理值（可能遗漏债券、租赁负债）'
      ])
    ]));

    const dcfBox = h('div', { class: 'fin-grid' });
    wrap.appendChild(dcfBox);
    const sensBox = h('div');
    wrap.appendChild(sensBox);
    const relBox = h('div', { class: 'fin-grid' });
    wrap.appendChild(relBox);

    paintValuation(dcfBox, sensBox, relBox);
    return wrap;
  }

  function assumpField(f) {
    const resolved=F.resolveAssumptions(model), v=resolved.assumptions[f.key], meta=resolved.assumptionMeta[f.key];
    const source=({user:'手动',derived:'历史推导',default:'默认'}[meta.kind]);
    const shown=v===null||v===undefined?'':String(f.type==='pct'?Number((v*100).toPrecision(15)):v);
    const input=h('input',{type:'number',step:f.type==='int'?'1':'any',
      value:meta.kind==='user'?shown:'',placeholder:meta.kind==='user'?'':shown||'自动'});
    const error=h('small',{class:'warn-text',text:''});
    input.addEventListener('input',function(){input.setCustomValidity('');error.textContent='';});
    input.addEventListener('change',function(){
      const result=input.validity.badInput?{ok:false,reason:'请输入有限数值'}:F.assumptionInput(f.key,input.value,f.type);
      if(!result.ok){error.textContent=result.reason;input.setCustomValidity(result.reason);input.reportValidity();return;}
      model.assumptions[f.key]=result.value;
      (model.assumptionMeta ||= {})[f.key]={kind:'user',value:result.value};
      recompute();scheduleSave();
    });
    return h('label',{class:'assump-field'},[
      h('span',{text:f.label+' · '+source+(meta.kind!=='user'&&shown?'：'+shown+(f.type==='pct'?'%':''):'')}),
      h('div',{class:'assump-input'},[input,f.suffix||(f.type==='pct'?h('em',{text:'%'}):null)]),error
    ]);
  }

  function resetAssumptions() {
    const keep = { price: model.assumptions.price, shares: model.assumptions.shares };
    const clone = Object.assign({}, model, { assumptions: keep, assumptionMeta:{} });
    const resolved=F.resolveAssumptions(clone);
    model.assumptions=resolved.assumptions;
    model.assumptionMeta=resolved.assumptionMeta;
    recompute();
    scheduleSave();
    render();
    toast('已恢复自动推算的假设');
  }

  function recompute() {
    analysis = F.analyze(model);
    render();
  }

  function paintValuation(dcfBox, sensBox, relBox) {
    const d = analysis.dcf;

    if (!d.ok) {
      dcfBox.appendChild(h('div', { class: 'fin-card span-4 warn-card' }, [
        h('div', { class: 'fin-card-head' }, [h('strong', { text: 'DCF 估值不可用' })]),
        h('p', { class: 'warn-text', text: d.reason || '缺少必要数据。' }),
        exportBtn('导出估值状态（CSV）',()=>EX.csv(model.name+'-估值状态',['项目','取值'],F.valuationRows(d)))
      ]));
    } else {
      const upside = d.upside;
      const verdict = upside === null ? '—' : Math.abs(upside) < 0.1 ? '基本合理' : upside > 0 ? '低估' : '高估';
      dcfBox.appendChild(h('div', { class: 'fin-card span-2' }, [
        h('div', { class: 'fin-card-head' }, [
          h('strong', { text: 'DCF 内在价值 · 基准 '+d.basePeriod+(d.debtCoverage==='borrowingsOnly'?' · 借款代理口径':'') }),
          h('div', { class: 'head-right' }, [
            h('span', { text: 'WACC ' + fmt.pct(d.wacc, 2) + '（Ke ' + fmt.pct(d.ke, 2) + ' / Kd ' + fmt.pct(d.kd, 2) + '）' }),
            exportBtn('导出 DCF 测算明细（CSV）', function () {
              const cols = ['期间', '营业收入', 'EBIT', 'NOPAT', '折旧摊销', '资本开支', '营运资本增加', 'FCFF', '现值'];
              const rows = d.rows.map(function (x) {
                return [x.year, x.revenue, x.ebit, x.nopat, x.da, x.capex, x.dnwc, x.fcff, x.pv];
              });
              rows.push([]);
              rows.push(['WACC', d.wacc]);
              rows.push(['基准期',d.basePeriod],['输出级别',d.level],['永续增速 g', d.assumptions.g]);
              rows.push(['企业价值 EV', d.ev]);
              rows.push(['股权价值', d.equityValue]);
              rows.push(['每股内在价值', d.perShare],[],...F.valuationRows(d),[],['假设','取值','来源','基期','说明'],...F.assumptionRows(d));
              if (EX.csv(model.name + '-DCF测算', cols, rows)) toast('已导出 DCF 测算明细');
            })
          ])
        ]),
        h('div', { class: 'dcf-main' }, [
          h('div', { class: 'dcf-per' }, [
            h('span', { text: d.level==='ev'?'企业价值 EV':d.level==='equityValue'?'股权价值':'每股价值' }),
            h('b', { text: d.perShare!==null?d.perShare.toFixed(2):fmt.money(d[d.level]) }),
            h('em', { text: '元' })
          ]),
          h('div', { class: 'dcf-verdict ' + (upside === null ? '' : upside > 0.1 ? 'good' : upside < -0.1 ? 'bad' : 'ok') }, [
            h('b', { text: verdict }),
            h('span', { text: upside === null ? (d.level==='ev'?'净债务待核验，仅 EV 可算':'缺少可比股价或股数') : '较现价 ' + fmt.signed(upside) })
          ])
        ]),
        h('div', { class: 'dcf-grid' }, [
          dcfCell('企业价值 EV', fmt.money(d.ev)),
          dcfCell('股权价值', fmt.money(d.equityValue)),
          dcfCell('净债务', fmt.money(d.netDebt)),
          dcfCell('终值占比', fmt.pct(d.tvShare)),
          dcfCell('预测期 FCFF 现值', fmt.money(d.pvFcff)),
          dcfCell('终值现值', fmt.money(d.pvTv))
        ]),
        dcfStepsNode(d)
      ]));

      const rows = d.rows;
      const fcffSpec = {
        type: 'bar',
        categories: rows.map(function (r) { return '第 ' + r.year + ' 年'; }),
        series: [{ name: 'FCFF', data: rows.map(function (r) { return r.fcff; }) }],
        valueLabels: true,
        yFormat: 'number',
        height: 240
      };
      const fcffChart = h('div', { class: 'chart-box' });
      pendingCharts([{ el: fcffChart, spec: fcffSpec }]);
      dcfBox.appendChild(card('预测期自由现金流', '单位自动换算', fcffChart, 'span-2',
        expChart(model.name + '-预测期FCFF', fcffSpec)));
    }

    // 敏感性
    if (analysis.sensitivity) {
      sensBox.appendChild(sensitivityCard(analysis.sensitivity));
    }

    // 相对估值
    const rel = analysis.relative;
    relBox.appendChild(relativeCard(rel));
  }

  function dcfCell(label, value) {
    return h('div', { class: 'dcf-cell' }, [
      h('span', { text: label, title:term(label) }),
      h('b', { text: value })
    ]);
  }

  function sensitivityCard(sens) {
    const perShare = sens.metric === 'perShare';
    const head = h('tr', null, [h('th', { text: 'WACC \\ g' })].concat(
      sens.gs.map(function (g) { return h('th', { class: 'num', text: fmt.pct(g, 1) }); })
    ));
    const rows = sens.matrix.map(function (row, i) {
      return h('tr', null, [h('td', { class: 'axis', text: fmt.pct(sens.waccs[i], 1) })].concat(
        row.map(function (v, j) {
          const base = i === sens.baseRow && j === sens.baseCol;
          const txt = v === null || v === undefined ? '—' : (perShare ? v.toFixed(2) : fmt.money(v));
          return h('td', { class: 'num' + (base ? ' hl' : '') }, [h('span', { text: txt })]);
        })
      ));
    });
    return h('div', { class: 'fin-card' }, [
      h('div', { class: 'fin-card-head' }, [
        h('strong', { text: '敏感性分析' }),
        h('div', { class: 'head-right' }, [
          h('span', { text: perShare ? '每股价值（元）随 WACC 与永续增速变化' : (sens.metric==='ev'?'企业价值 EV':'股权价值')+'（元）随 WACC 与永续增速变化' }),
          exportBtn('导出敏感性矩阵（CSV）', function () {
            const cols = ['WACC \\ g'].concat(sens.gs.map(function (g) { return +(g * 100).toFixed(2) + '%'; }));
            const body = sens.matrix.map(function (row, i) {
              return [+(sens.waccs[i] * 100).toFixed(2) + '%'].concat(row.map(function (v) {
                return (v === null || v === undefined) ? null : +v.toFixed(4);
              }));
            });
            if (EX.csv(model.name + '-敏感性分析', cols, body)) toast('已导出敏感性矩阵');
          })
        ])
      ]),
      h('div', { class: 'ratio-table-wrap' }, [
        h('table', { class: 'fin-table sens-table' }, [h('thead', null, [head]), h('tbody', null, rows)])
      ])
    ]);
  }

  const REF = {
    pe: { range: [15, 25], label: 'PE' },
    pb: { range: [1.5, 3], label: 'PB' },
    ps: { range: [1, 3], label: 'PS' },
    evEbitda: { range: [8, 15], label: 'EV/EBITDA' }
  };

  function relativeCard(rel) {
    const items = [
      { key: 'pe', label: 'PE', v: rel.pe, suffix: 'x' },
      { key: 'pb', label: 'PB', v: rel.pb, suffix: 'x' },
      { key: 'ps', label: 'PS', v: rel.ps, suffix: 'x' },
      { key: 'evEbitda', label: 'EV/EBITDA', v: rel.evEbitda, suffix: 'x' }
    ];
    const body = h('div', { class: 'rel-grid' });
    items.forEach(function (it) {
      const ref = REF[it.key];
      let tag = null, cls = '';
      if (it.v !== null && it.v !== undefined) {
        if (it.v > ref.range[1]) { tag = '高于参考区间'; cls = 'high'; }
        else if (it.v < ref.range[0]) { tag = '低于参考区间'; cls = 'low'; }
        else { tag = '处于参考区间'; cls = 'mid'; }
      }
      body.appendChild(h('div', { class: 'rel-item' }, [
        h('span', { class: 'rel-label', text: it.label, title: term(it.label) }),
        h('b', { class: 'rel-value', text: it.v === null || it.v === undefined ? '—' : it.v.toFixed(1) + it.suffix }),
        h('span', { class: 'rel-ref', text: ref.range[0] + '–' + ref.range[1] + 'x' }),
        tag ? h('span', { class: 'rel-tag ' + cls, text: tag }) : null
      ]));
    });

    return h('div', { class: 'fin-card span-4' }, [
      h('div', { class: 'fin-card-head' }, [
        h('strong', { text: '相对估值' }),
        h('div', { class: 'head-right' }, [
          h('span', { text: rel.marketCap ? '市值 ' + fmt.money(rel.marketCap) : '未提供股价与股本' }),
          exportBtn('导出相对估值（CSV）', function () {
            const rows = items.map(function (it) {
              return [it.label, (it.v === null || it.v === undefined) ? null : +it.v.toFixed(4),
                REF[it.key].range[0], REF[it.key].range[1]];
            });
            if (rel.marketCap) {
              rows.push(['市值', rel.marketCap, '', '']);
              rows.push(['股价', model.assumptions.price || null, '', '']);
              rows.push(['股本（亿股）', model.assumptions.shares || null, '', '']);
            }
            if (EX.csv(model.name + '-相对估值', ['指标', '取值（x）', '参考下限', '参考上限'], rows)) toast('已导出相对估值');
          })
        ])
      ]),
      body,
      h('p', { class: 'rel-note', text: '参考区间为通用经验值，非行业特定；成长性、ROE 与商业模式不同的公司，合理倍数差异很大，仅作横向定价的起点。' })
    ]);
  }

  /* ================= 报告 ================= */

  function reportTab() {
    const wrap = h('div', { class: 'report-wrap' });
    const bar = h('div', { class: 'report-bar' }, [
      h('div', { class: 'report-title' }, [
        h('strong', { text: model.name + ' · 财务分析与估值' }),
        h('span', { text: model.periods[0] + '–' + model.periods[model.periods.length - 1] + ' · 自动生成，请结合业务判断' })
      ]),
      h('div', { class: 'report-actions' }, [
        h('button', { class: 'btn-ghost sm', text: '复制全文', onClick: copyReport }),
        h('button', { class: 'btn-ghost sm', text: '下载 Markdown', onClick: downloadReport }),
        h('button', { class: 'btn-ghost sm', text: '下载 Word', onClick: downloadReportWord })
      ])
    ]);
    wrap.appendChild(bar);

    const body = h('div', { class: 'report-body' });
    analysis.sections.forEach(function (sec) {
      body.appendChild(h('section', { class: 'report-sec' }, [
        h('h3', { text: sec.title }),
        h('div', null, sec.paras.map(function (p) { return h('p', { text: p }); }))
      ]));
    });
    wrap.appendChild(body);
    return wrap;
  }

  function toMarkdown() {
    const n = model.periods.length;
    let md = '# ' + model.name + ' · 财务分析与估值\n\n';
    md += '- 期间：' + model.periods[0] + ' – ' + model.periods[n - 1] + '\n';
    md += '- 原表单位：' + model.unit + '（计算与展示统一折算为元）\n';
    md += '- 综合评分：' + (analysis.ratios.overall === null ? '—' : analysis.ratios.overall.toFixed(0)) + '（' + (analysis.ratios.grade || '—') + '）\n\n';
    analysis.sections.forEach(function (sec) {
      md += '## ' + sec.title + '\n\n';
      sec.paras.forEach(function (p) { md += p + '\n\n'; });
    });
    md += '---\n\n> 本报告由模型按公开财务逻辑自动生成，假设与结论仅供参考，不构成投资建议。\n';
    return md;
  }

  function copyReport() {
    const text = toMarkdown();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('已复制到剪贴板'); }, function () { fallbackCopy(text); });
    } else fallbackCopy(text);
  }

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('已复制到剪贴板'); } catch (e) { toast('复制失败，请手动选择', true); }
    document.body.removeChild(ta);
  }

  /* ================= 计算过程展示 ================= */

  function downloadCalcDoc() {
    if (!window.CalcDoc) { toast('计算过程模块未加载', true); return; }
    const md = CalcDoc.build(model, analysis, analysis.bench || null);
    if (EX.text(model.name + '-计算过程说明书', md, 'md', 'text/markdown')) toast('已下载计算过程说明书');
    else toast('下载失败，请重试', true);
  }

  /** DCF 卡内联「计算过程」折叠块：假设 → WACC → 逐年 FCFF → 估值链（数字与卡片同源） */
  function dcfStepsNode(d) {
    const a = d.assumptions;
    const row = function (label, val) {
      return h('div', { class: 'calc-row' }, [h('span', { text: label, title:term(label) }), h('b', { text: val })]);
    };
    // 净债务为负（净现金）时在减式里加括号，避免出现「1785 亿 − -12 亿」这样连写的两个负号
    const paren = function (v) { const t = fmt.money(v); return v < 0 ? '（' + t + '）' : t; };
    const fcffTable = h('table', { class: 'fin-table calc-mini' }, [
      h('thead', null, [h('tr', null, ['年', '营收', 'NOPAT', '+折旧摊销', '−资本开支', '−ΔNWC', 'FCFF', '现值 PV'].map(function (l) { return h('th', { class: 'num', text: l }); }))]),
      h('tbody', null, d.rows.map(function (r) {
        return h('tr', null, [
          h('td', { text: '第 ' + r.year + ' 年' }),
          h('td', { class: 'num', text: fmt.money(r.revenue) }),
          h('td', { class: 'num', text: fmt.money(r.nopat) }),
          h('td', { class: 'num', text: fmt.money(r.da) }),
          h('td', { class: 'num', text: fmt.money(r.capex) }),
          h('td', { class: 'num', text: fmt.money(r.dnwc) }),
          h('td', { class: 'num', text: fmt.money(r.fcff) }),
          h('td', { class: 'num', text: fmt.money(r.pv) })
        ]);
      }))
    ]);
    return h('details', { class: 'calc-details' }, [
      h('summary', { text: '查看计算过程（假设 → WACC → 逐年 FCFF → 估值链）' }),
      h('div', { class: 'calc-body' }, [
        h('p', { class: 'calc-note', text: '以下数字与上方卡片同源（Fin.analyze 实时计算），显示值为四舍五入结果、逐项复算可能有尾差；完整逐项代入（含 20 项比率的公式与代入值）请下载「计算过程说明书」。' }),
        row('预测期营收增速（'+d.assumptionMeta.growth.kind+'）', fmt.pct(a.growth)),
        row('预测 EBIT 利润率', fmt.pct(a.ebitMargin)),
        row('预测税率（不影响历史 ROIC）', fmt.pct(a.taxRate)),
        row('永续增长率 g（终值用）', fmt.pct(a.g)),
        h('div', { class: 'calc-sec', text: '折现率 WACC（CAPM）' }),
        row('Ke = rf + β × ERP', fmt.pct(a.rf, 1) + ' + ' + a.beta.toFixed(2) + ' × ' + fmt.pct(a.erp, 1) + ' = ' + fmt.pct(d.ke, 2)),
        row('Kd（税后）= kd × (1 − t)', fmt.pct(a.kd, 1) + ' × (1 − ' + fmt.pct(a.taxRate, 1) + ') = ' + fmt.pct(d.kd, 2)),
        row('资本权重 E / D', fmt.pct(d.we, 1) + ' / ' + fmt.pct(d.wd, 1)),
        row(d.waccSource==='user'?'手动 WACC':'WACC = Ke×We + Kd×Wd', d.waccSource==='user'?fmt.pct(d.wacc,2):fmt.pct(d.ke, 2) + ' × ' + fmt.pct(d.we, 1) + ' + ' + fmt.pct(d.kd, 2) + ' × ' + fmt.pct(d.wd, 1) + ' = ' + fmt.pct(d.wacc, 2)),
        h('div', { class: 'calc-sec', text: '逐年 FCFF = EBIT×(1−t) + 折旧摊销 − 资本开支 − ΔNWC；折现因子 = 1/(1+WACC)^t' }),
        fcffTable,
        h('div', { class: 'calc-sec', text: '估值链' }),
        row('终值 TV = FCFF_H × (1+g) ÷ (WACC−g)', fmt.money(d.rows[d.rows.length - 1].fcff) + ' × (1 + ' + fmt.pct(a.g, 1) + ') ÷ (' + fmt.pct(d.wacc, 2) + ' − ' + fmt.pct(a.g, 1) + ') = ' + fmt.money(d.tv)),
        row('终值现值 PV(TV) = TV ÷ (1+WACC)^H', fmt.money(d.tv) + ' ÷ ' + Math.pow(1 + d.wacc, d.horizon).toFixed(4) + ' = ' + fmt.money(d.pvTv)),
        row('企业价值 EV = ΣPV(FCFF) + PV(TV)', fmt.money(d.pvFcff) + ' + ' + fmt.money(d.pvTv) + ' = ' + fmt.money(d.ev)),
        row('净债务 = ' + F.debtInputLabel(model) + ' − 货币资金', fmt.money(d.debtValue) + ' − ' + fmt.money(d.cashValue) + ' = ' + paren(d.netDebt)),
        row('股权价值 = EV − 净债务', fmt.money(d.ev) + ' − ' + paren(d.netDebt) + ' = ' + fmt.money(d.equityValue)),
        d.perShare !== null
          ? row('每股价值 = 股权价值 ÷ 股本', d.perShare.toFixed(2) + ' 元' + (d.price
            ? '（现价 ' + d.price.toFixed(2) + ' 元，空间 ' + fmt.signed(d.upside) + '）'
            : '（未填股价，暂不计算较现价空间）'))
          : h('p', { class: 'calc-note', text: d.level==='ev'?'净债务未知，股权及每股价值不可计算。':'未填有效股本，页面按股权价值展示。' })
      ])
    ]);
  }

  function downloadReport() {
    const blob = new Blob([toMarkdown()], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = model.name + '-财务分析.md';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
  }

  function downloadReportWord() {
    const n = model.periods.length;
    const meta = [
      '期间 ' + model.periods[0] + '–' + model.periods[n - 1],
      '数值单位 元（原表 ' + model.unit + '）',
      '综合评分 ' + (analysis.ratios.overall === null ? '—' : analysis.ratios.overall.toFixed(0)) + '（' + (analysis.ratios.grade || '—') + '）',
      '企业类型 ' + (analysis.profile.weak ? '待定' : analysis.profile.primary.name)
    ];
    const html = EX.wordHTML(
      model.name + ' · 财务分析与估值',
      meta,
      analysis.sections,
      '本报告由系统按公开财务逻辑自动生成，行业基准为内置经验区间，假设与结论仅供参考，不构成投资建议。'
    );
    if (EX.text(model.name + '-财务分析', html, 'doc', 'application/msword')) toast('已下载 Word 文档');
    else toast('下载失败，请重试', true);
  }

  /* ================= 导入 ================= */

  function decodeBuffer(buf) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e) {
      try { return new TextDecoder('gbk').decode(buf); } catch (e2) { return new TextDecoder('utf-8').decode(buf); }
    }
  }

  function openImport() {
    if(!canLeave())return;
    const nameInput = h('input', { type: 'text', placeholder: '例如：某某股份 2025 年报', value: '' });
    const unitSel = h('select', null, ['万元', '元', '千元', '亿元'].map(function (u) {
      return h('option', { value: u, text: u });
    }));
    const area = h('textarea', {
      placeholder: '示例格式（可直接从 Excel 复制粘贴）：\n科目\t2021\t2022\t2023\n营业收入\t120000\t145000\t178000\n营业成本\t78000\t92000\t111000\n净利润\t18190\t24310\t32300',
      rows: '10'
    });
    const err = h('div', { class: 'err' });
    const fileBtn = h('button', { class: 'btn-ghost sm', text: '从文件读取（CSV）' });

    fileBtn.addEventListener('click', function () {
      const fi = h('input', { type: 'file', accept: '.csv,.tsv,.txt' });
      fi.addEventListener('change', function () {
        const file = fi.files[0];
        if (!file) return;
        const fr = new FileReader();
        fr.onload = function () { area.value = decodeBuffer(fr.result); if (!nameInput.value) nameInput.value = file.name.replace(/\.[^.]+$/, ''); };
        fr.readAsArrayBuffer(file);
      });
      fi.click();
    });

    const submit = h('button', {
      class: 'btn-solid', text: '解析并分析',
      onClick: function () {
        err.textContent = '';
        try {
          const text = area.value.trim();
          if (!text) { err.textContent = '请粘贴报表内容，或点击「从文件读取」'; return; }
          const delim = U.detectDelimiter(text);
          const matrix = U.parseDelimited(text, delim).filter(function (r) {
            return r.some(function (c) { return String(c).trim() !== ''; });
          });
          const name = nameInput.value.trim() || '未命名公司';
          const res = F.parseTable(name, matrix, { unit: unitSel.value, source: { kind: 'table', label: '手动导入（粘贴 / 录入）', detail: '原表单位：' + unitSel.value } });
          closeModal();
          save(res.model).then(function () {
            show(res.model);
            if (res.warnings.length) toast('已导入，但有 ' + res.warnings.length + ' 条提示', true);
            else toast('已导入「' + name + '」，共 ' + res.model.periods.length + ' 个期间');
          }).catch(e=>toast(e.message,true));
        } catch (e) {
          err.textContent = e.message || '解析失败';
        }
      }
    });

    const modal = h('div', { class: 'modal' }, [
      h('div', { class: 'modal-head' }, [
        h('div', null, [
          h('h3', { text: '导入财务报表' }),
          h('p', { text: '第一列是会计科目，后面每列是一个期间' })
        ]),
        h('button', {
          class: 'icon-btn', onClick: closeModal,
          html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
        })
      ]),
      h('div', { class: 'modal-body' }, [
        h('div', { class: 'import-row' }, [
          h('div', { class: 'field', style: { flex: '1', marginBottom: '0' } }, [h('label', { text: '公司 / 报表名称' }), nameInput]),
          h('div', { class: 'field', style: { width: '120px', marginBottom: '0' } }, [h('label', { text: '报表单位' }), unitSel])
        ]),
        h('div', { class: 'field', style: { marginTop: '13px' } }, [
          h('label', { text: '报表内容' }),
          area
        ]),
        h('div', { class: 'import-actions' }, [fileBtn,
          h('button', {
            class: 'link-btn', text: '载入示例数据',
            onClick: function () {
              const m = F.sampleMatrix();
              area.value = m.map(function (r) { return r.join('\t'); }).join('\n');
              nameInput.value = '星海智造（示例）';
            }
          })
        ])
      ]),
      h('div', { class: 'modal-foot' }, [err, h('div', { class: 'btns' }, [
        h('button', { class: 'btn-ghost', text: '取消', onClick: closeModal }),
        submit
      ])])
    ]);

    openModal(modal);
  }

  function openModal(node) {
    const rootEl = document.getElementById('modalRoot');
    rootEl.innerHTML = '';
    rootEl.appendChild(node);
    rootEl.hidden = false;
    rootEl.onclick = function (e) { if (e.target === rootEl) closeModal(); };
    document.getElementById('scrim').classList.add('show');
  }

  function closeModal() {
    const rootEl = document.getElementById('modalRoot');
    rootEl.hidden = true;
    rootEl.innerHTML = '';
    document.getElementById('scrim').classList.remove('show');
  }

  /* ================= 持久化 ================= */

  const writeQueues=new WeakMap();
  function save(m) {
    m.type='financial';
    const existing=m===model, incoming=JSON.parse(JSON.stringify(m));
    const earlier=writeQueues.get(m)||Promise.resolve();
    const pending=earlier.then(async()=>{
      if(S.token)incoming._insightRevision=S.token(m);
      // A newly created financial dataset must not be mistaken for an existing one.
      if(!existing&&incoming._insightRevision===null)delete incoming._insightRevision;
      const row=await S.saveDataset(incoming,{existing});
      if(row?._insightRevision)m._insightRevision=row._insightRevision;
      if(row?.modeling)m.modeling=row.modeling;
      if(hooks.onChange)hooks.onChange();
      return m;
    });
    writeQueues.set(m,pending);
    pending.catch(e=>toast('保存失败：'+e.message,true)).finally(()=>{if(writeQueues.get(m)===pending)writeQueues.delete(m);});
    return pending;
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    const target=model;
    saveTimer=setTimeout(function(){
      saveTimer=null;
      if(target===model)save(target).catch(()=>{});
    },700);
  }

  function rename() {
    if(!canLeave())return;
    const input = h('input', { type: 'text', value: model.name });
    const err = h('div', { class: 'err' });
    openModal(h('div', { class: 'modal' }, [
      h('div', { class: 'modal-head' }, [
        h('div', null, [h('h3', { text: '重命名' }), h('p', { text: '只改显示名称，不影响数据' })]),
        h('button', {
          class: 'icon-btn', onClick: closeModal,
          html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
        })
      ]),
      h('div', { class: 'modal-body' }, [h('div', { class: 'field' }, [h('label', { text: '名称' }), input])]),
      h('div', { class: 'modal-foot' }, [err, h('div', { class: 'btns' }, [
        h('button', { class: 'btn-ghost', text: '取消', onClick: closeModal }),
        h('button', {
          class: 'btn-solid', text: '保存',
          onClick: async function () {
            const v = input.value.trim();
            if (!v) { err.textContent = '名称不能为空'; return; }
            model.name = v;
            try{await save(model);}catch(e){err.textContent=e.message;return;}
            closeModal();
            render();
          }
        })
      ])])
    ]));
    setTimeout(function () { input.focus(); input.select(); }, 60);
  }

  function remove() {
    if(!canLeave())return;
    const target=model;
    openModal(h('div', { class: 'modal' }, [
      h('div', { class: 'modal-head' }, [
        h('div', null, [h('h3', { text: '删除财务模型' }), h('p', { text: '「' + model.name + '」及其假设、'+(model.modeling?.scenarios.length||0)+' 个修订与 '+(model.modeling?.snapshots.length||0)+' 个冻结基准将被删除' })]),
        h('button', {
          class: 'icon-btn', onClick: closeModal,
          html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
        })
      ]),
      h('div', { class: 'modal-body' }, [h('p', { class: 'warn-text', text: '删除后无法恢复。' })]),
      h('div', { class: 'modal-foot' }, [h('div', { class: 'err' }), h('div', { class: 'btns' }, [
        h('button', { class: 'btn-ghost', text: '取消', onClick: closeModal }),
        h('button', {
          class: 'btn-solid', text: '确认删除',
          style: { background: 'linear-gradient(180deg,#F2555A,#E23B41)' },
          onClick: async function () {
            try{await S.deleteDataset(target.id,{expectedRevision:S.token?S.token(target):null});}catch(e){toast(e.message,true);return;}
            leave();closeModal();
            model = null;
            analysis = null;
            if (hooks.onChange) hooks.onChange();
            render();
          }
        })
      ])])
    ]));
  }

  return {
    term,
    mount: mount,
    show: show,
    render: render,
    openImport: openImport,
    renderEmpty: function () { if(!canLeave())return;leave();model = null; analysis = null; render(); },
    current: current, canLeave, leave, cancelPending
  };
})();
