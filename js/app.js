/* app.js — 界面逻辑与交互 */
(function () {
  'use strict';

  const U = window.DataUtil;
  const E = window.Engine;
  const S = window.Store;

  const $ = function (id) { return document.getElementById(id); };

  const state = {
    list: [],
    finList: [],
    ds: null,
    finId: null,
    messages: [],
    busy: false,
    page: 0,
    mode: 'data'
  };

  /* ---------------- DOM 辅助 ---------------- */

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

  const ICON = {
    chev: '<svg class="chev" width="11" height="11" viewBox="0 0 24 24" fill="none"><path d="M9 6l6 6-6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    plan: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M4 6h16M4 12h10M4 18h13" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    dl: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function toast(msg, isErr) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(t._tid);
    t._tid = setTimeout(function () { t.className = 'toast'; }, 2600);
  }

  /* ---------------- 侧边栏 ---------------- */

  let workbench;
  function renderSidebar() {
    workbench?.render();
    const list = $('dsList');
    list.innerHTML = '';

    if (state.mode === 'fin') {
      if (!state.finList.length) {
        list.appendChild(placeholderItem('还没有财务模型', '点上方按钮导入财报'));
        return;
      }
      state.finList.forEach(function (m) {
        const active = state.finId === m.id;
        const n = m.periods ? m.periods.length : 0;
        list.appendChild(h('div', {
          class: 'ds-item' + (active ? ' active' : ''),
          onClick: function () { openFinModel(m.id); }
        }, [
          h('span', { class: 'ds-dot' }),
          h('div', { class: 'ds-item-body' }, [
            h('div', { class: 'ds-item-name', text: m.name, title: m.name }),
            h('div', { class: 'ds-item-sub', text: (m.periods ? m.periods[0] + '–' + m.periods[n - 1] : '') + ' · ' + n + ' 期' })
          ])
        ]));
      });
      return;
    }

    if (!state.list.length) {
      list.appendChild(placeholderItem('还没有数据集', '点上方按钮开始'));
      return;
    }
    state.list.forEach(function (m) {
      const active = state.ds && state.ds.id === m.id;
      const item = h('div', {
        class: 'ds-item' + (active ? ' active' : ''),
        onClick: function () { selectDataset(m.id); }
      }, [
        h('span', { class: 'ds-dot' }),
        h('div', { class: 'ds-item-body' }, [
          h('div', { class: 'ds-item-name', text: m.name, title: m.name }),
          h('div', { class: 'ds-item-sub', text: m.rowCount.toLocaleString('zh-CN') + ' 行 · ' + m.colCount + ' 列' })
        ])
      ]);
      list.appendChild(item);
    });
  }

  function placeholderItem(title, sub) {
    return h('div', { class: 'ds-item', style: { cursor: 'default' } }, [
      h('span', { class: 'ds-dot' }),
      h('div', { class: 'ds-item-body' }, [
        h('div', { class: 'ds-item-name', text: title }),
        h('div', { class: 'ds-item-sub', text: sub })
      ])
    ]);
  }

  /* ---------------- 数据集管理 ---------------- */

  function toMeta(ds) {
    return {
      id: ds.id,
      name: ds.name,
      rowCount: ds.rowCount || (ds.rows ? ds.rows.length : 0),
      colCount: ds.colCount || (ds.columns ? ds.columns.length : 0),
      createdAt: ds.createdAt
    };
  }

  async function refreshList() {
    const all = await S.listDatasets();
    state.list = all.filter(function (d) { return d.type !== 'financial'; }).map(toMeta);
    state.finList = all.filter(function (d) { return d.type === 'financial'; }).map(toFinMeta);
    renderSidebar();
  }

  function toFinMeta(m) {
    return {
      id: m.id,
      name: m.name,
      periods: m.periods || (m.meta && m.meta.periods) || [],
      revisions: m.modeling?.scenarios?.length || 0,
      restricted: !!(m.localOnly || m.sensitive),
      createdAt: m.createdAt
    };
  }

  /* ---------------- 模式切换 ---------------- */

  function switchMode(mode, targetId) {
    workbench?.exit();
    if (state.mode === mode) return;
    if(state.mode==='fin'&&window.FinUI){if(!FinUI.canLeave())return;FinUI.leave();}
    state.mode = mode;
    Array.prototype.forEach.call($('modeSwitch').querySelectorAll('.mode-btn'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-mode') === mode);
    });
    $('dataView').hidden = mode !== 'data';
    $('finView').hidden = mode !== 'fin';
    $('newBtnText').textContent = mode === 'fin' ? '新建财务模型' : '新建数据集';
    $('sideLabel').textContent = mode === 'fin' ? '财务模型' : '我的数据集';
    closeSidebar();
    renderSidebar();
    if (mode === 'fin') {
      if (window.FinUI) {
        if (state.finList.length) return openFinModel(targetId || state.finId || state.finList[0].id);
        else FinUI.renderEmpty();
      }
    } else if (state.ds) {
      renderWorkspace();
    }
  }

  let finOpenSeq=0;
  async function openFinModel(id) {
    const seq=++finOpenSeq;
    const m = await S.getDataset(id);
    if(seq!==finOpenSeq||state.mode!=='fin')return;
    if (!m) { toast('财务模型不存在，可能已被删除', true); return; }
    if(window.FinUI&&!FinUI.show(m))return;
    state.finId = id;
    renderSidebar();
  }

  async function selectDataset(id) {
    if (state.busy) return;
    const ds = await S.getDataset(id);
    if (!ds) { toast('数据集不存在', true); return; }
    window.InsightGateway?.invalidate();
    state.ds = ds;
    state.messages = (await S.getMessages(id)) || [];
    state.page = 0;
    closeSidebar();
    await refreshList();
    renderWorkspace();
    $('drawer').hidden = true;
  }

  async function createDataset(ds) {
    await S.saveDataset(ds);
    await refreshList();
    await selectDataset(ds.id);
    toast('已创建「' + ds.name + '」，' + ds.rowCount.toLocaleString('zh-CN') + ' 行数据');
  }

  /* ---------------- 财务表自动识别 ---------------- */

  let pendingChoice = null;

  function askFinancial() {
    return new Promise(function (resolve) {
      pendingChoice = resolve;
      const choose = function (v) {
        const r = pendingChoice;
        pendingChoice = null;
        closeModal();
        if (r) r(v);
      };
      openModal([
        h('div', { class: 'modal-head' }, [
          h('div', null, [
            h('h3', { text: '这看起来是一张财务报表' }),
            h('p', { text: '识别到多个标准会计科目，可以用专门的财务分析模式打开' })
          ]),
          h('button', {
            class: 'icon-btn', onClick: function () { choose(false); },
            html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
          })
        ]),
        h('div', { class: 'modal-body' }, [
          h('p', { style: { fontSize: '12.5px', color: 'var(--text-2)', lineHeight: '1.8' }, text: '财务分析模式会自动计算毛利率、ROE、偿债与周转指标，做杜邦分解，并给出 DCF 估值与敏感性分析。普通表格模式则用于自由问答式分析。' })
        ]),
        h('div', { class: 'modal-foot' }, [h('div', { class: 'err' }), h('div', { class: 'btns' }, [
          h('button', { class: 'btn-ghost', text: '按普通表格分析', onClick: function () { choose(false); } }),
          h('button', { class: 'btn-solid', text: '按财务报表分析', onClick: function () { choose(true); } })
        ])])
      ]);
    });
  }

  async function routeDataset(name, matrix, opts) {
    opts = opts || {};
    if (!opts.noAsk && window.Fin && Fin.looksFinancial(matrix)) {
      const asFin = await askFinancial();
      if (asFin) {
        const res = Fin.parseTable(name, matrix, { unit: '元', source: { kind: 'table', label: '表格导入后按财务报表解析', detail: '数值按「元」读取' } });
        await S.saveDataset(res.model);
        await refreshList();
        switchMode('fin');
        if(FinUI.show(res.model)){state.finId=res.model.id;finOpenSeq++;renderSidebar();}
        toast('已按财务报表解析：' + res.model.periods.length + ' 个期间、' + Object.keys(res.model.data).length + ' 个科目');
        return;
      }
    }
    const dataset = U.buildDataset(name, matrix);
    if (state.mode === 'fin') {
      switchMode('data');
      if (state.mode !== 'data') throw Error('已取消切换，保留原草稿');
    }
    await createDataset(dataset);
  }

  function showEmpty() {
    window.InsightGateway?.invalidate();
    state.ds = null;
    $('emptyState').hidden = false;
    $('workspace').hidden = true;
    $('drawer').hidden = true;
  }

  function renderWorkspace() {
    const ds = state.ds;
    if (!ds) { showEmpty(); return; }
    $('emptyState').hidden = true;
    $('workspace').hidden = false;

    $('dsTitle').textContent = ds.name;
    const nums = U.numericColumns(ds).length;
    const dates = U.dateColumns(ds).length;
    const meta = $('dsMeta');
    meta.innerHTML = '';
    [[ds.rowCount.toLocaleString('zh-CN') + ' 行', true], [ds.columns.length + ' 列', true],
      ['数值 ' + nums, false], ['时间 ' + dates, false]].forEach(function (pair, i) {
      if (i > 0) meta.appendChild(h('span', { text: '·' }));
      meta.appendChild(h(pair[1] ? 'b' : 'span', { text: pair[0] }));
    });

    renderChat();
    updateSuggest();
    renderDrawer();
  }

  /* ---------------- 对话渲染 ---------------- */

  function renderChat() {
    const chat = $('chat');
    chat.innerHTML = '';
    const inner = h('div', { class: 'chat-inner' });
    chat.appendChild(inner);

    if (!state.messages.length) inner.appendChild(welcomeNode());

    state.messages.forEach(function (msg) { inner.appendChild(messageNode(msg)); });

    requestAnimationFrame(function () {
      inner.querySelectorAll('.chart-box').forEach(function (box) {
        const mid = box.getAttribute('data-mid');
        const msg = state.messages.find(function (m) { return m.id === mid; });
        if (msg && msg.result && msg.result.chart) Charts.render(box, msg.result.chart);
      });
      chat.scrollTop = chat.scrollHeight;
    });
  }

  function welcomeNode() {
    const ds = state.ds;
    const nums = U.numericColumns(ds);
    const cats = U.stringColumns(ds);
    const dates = U.dateColumns(ds);
    const span = dates.length ? dateSpan(ds, dates[0]) : null;

    const cards = [
      { b: ds.rowCount.toLocaleString('zh-CN'), s: '数据行数' },
      { b: String(ds.columns.length), s: '字段数量' }
    ];
    if (nums.length) cards.push({ b: String(nums.length), s: '可分析数值列' });
    if (span) cards.push({ b: span, s: '时间跨度', span2: true });

    const qs = quickQuestions(ds);

    return h('div', { class: 'welcome' }, [
      h('h2', { text: '「' + ds.name + '」已就绪' }),
      h('p', { text: '我已读取全部字段并完成类型推断。你可以直接用中文提问——分组统计、排名对比、时间趋势、异常排查都可以。' }),
      h('div', { class: 'welcome-cols' }, cards.map(function (c) {
        return h('div', { class: 'wc' + (c.span2 ? ' span-2' : '') }, [
          h('b', { text: c.b }), h('span', { text: c.s })
        ]);
      })),
      h('div', { class: 'suggest', style: { paddingTop: '16px', paddingBottom: '0' } },
        qs.slice(0, 3).map(function (q) {
          return h('button', { class: 'suggest-chip', text: q, onClick: function () { send(q); } });
        }))
    ]);
  }

  function dateSpan(ds, col) {
    const ts = ds.rows.map(function (r) { return r[col.name]; }).filter(function (v) { return typeof v === 'number'; });
    if (!ts.length) return null;
    const a = U.formatDate(Math.min.apply(null, ts), col.precision);
    const b = U.formatDate(Math.max.apply(null, ts), col.precision);
    return a + ' → ' + b;
  }

  function quickQuestions(ds) {
    const nums = U.numericColumns(ds).filter(function (c) { return !U.isIdLike(c.name); });
    const cats = U.stringColumns(ds);
    const dates = U.dateColumns(ds);
    const m = nums[0] ? nums[0].name : null;
    const c = cats[0] ? cats[0].name : null;
    const out = [];
    if (c && m) out.push('按' + c + '统计' + m + '并排名');
    if (dates.length && m) out.push(m + '的月度趋势');
    if (m) out.push('找出' + m + '的异常点');
    if (c && m) out.push(c + '对' + m + '的贡献占比');
    if (dates.length && m) out.push('最近3个月' + m + '表现如何');
    out.push('数据整体概况');
    return out;
  }

  function messageNode(msg) {
    if (msg.role === 'user') {
      return h('div', { class: 'msg user' }, [
        h('div', { class: 'bubble-user', text: msg.text }),
        h('div', { class: 'bubble-time', text: fmtTime(msg.ts) })
      ]);
    }
    return h('div', { class: 'msg' }, [answerCard(msg)]);
  }

  function fmtTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return U.pad(d.getHours()) + ':' + U.pad(d.getMinutes());
  }

  const INTENT_LABEL = {
    trend: '趋势分析', anomaly: '异常识别', compare: '指标对比', distribution: '结构分布',
    aggregate: '分组统计', filter: '条件查询', summary: '数据概览', correlation: '相关性'
  };

  function answerCard(msg) {
    const r = msg.result || {};
    const card = h('div', { class: 'answer' });

    /* 头部 */
    card.appendChild(h('div', { class: 'ans-head' }, [
      h('div', { class: 'ans-head-main' }, [
        h('div', { class: 'ans-title' }, [
          h('span', { text: r.title || '分析结果' }),
          h('span', { class: 'badge t-' + (r.intent || 'summary'), text: INTENT_LABEL[r.intent] || '分析' }),
          (r.meta && r.meta.engine === 'llm') ? h('span', { class: 'ans-model', text: '大模型解析' }) : null
        ]),
        r.subtitle ? h('div', { class: 'ans-sub', text: r.subtitle }) : null
      ])
    ]));

    const body = h('div', { class: 'ans-body' });

    /* 结论 */
    if (r.conclusions && r.conclusions.length) {
      const box = h('div', { class: 'conclusion-box' });
      r.conclusions.forEach(function (c, i) {
        box.appendChild(h('div', { class: 'concl-item' + (i === 0 ? ' lead' : '') }, [
          h('span', { class: 'concl-mark', text: i === 0 ? '1' : String(i + 1) }),
          h('span', { text: c })
        ]));
      });
      body.appendChild(box);
    }

    /* 图表 */
    if (r.chart) {
      const box = h('div', { class: 'chart-box' });
      box.setAttribute('data-mid', msg.id);
      const typeLabel = r.chart.type === 'pie' ? '环形图'
        : r.chart.type === 'scatter' ? '散点图'
          : r.chart.type === 'line' ? '折线图' : '柱状图';
      body.appendChild(h('div', { class: 'chart-wrap' }, [
        h('div', { class: 'chart-caption' }, [
          h('span', { text: r.chartTitle || chartCaption(r) }),
          h('span', { class: 'cap-right' }, [
            h('button', {
              class: 'cap-btn', title: '导出这张图的数据（CSV）',
              onClick: function () {
                if (!window.Export) return;
                const ok = Export.chartCSV((r.title || '图表数据'), r.chart);
                toast(ok ? '已导出图表数据' : '导出失败，请重试', !ok);
              }
            }, [h('span', { html: ICON.dl }), h('span', { text: 'CSV' })]),
            h('span', { class: 'cap-type', text: typeLabel })
          ])
        ]),
        box
      ]));
    }

    card.appendChild(body);

    /* 数据表 */
    if (r.table && r.table.rows && r.table.rows.length) {
      const det = h('details', { class: 'ans-table' });
      det.appendChild(h('summary', {}, [
        h('span', { html: ICON.chev }),
        h('span', { text: '数据明细' }),
        h('span', { class: 'cnt', text: '（' + (r.table.caption || r.table.rows.length + ' 行') + '）' })
      ]));
      det.appendChild(dataTable(r.table, 320));
      card.appendChild(det);
    }

    /* 底部：思路 + 追问 */
    const foot = h('div', { class: 'ans-foot' });
    const planBox = h('div', { class: 'plan-list' });
    planLines(r.plan || {}).forEach(function (pair) {
      planBox.appendChild(h('div', {}, [
        h('b', { text: pair[0] + '：' }), document.createTextNode(pair[1])
      ]));
    });

    const toggle = h('button', {
      class: 'plan-toggle',
      onClick: function () {
        planBox.classList.toggle('show');
        toggle.classList.toggle('open');
      }
    }, [h('span', { html: ICON.plan }), h('span', { text: '分析思路' }), h('span', { html: ICON.chev })]);

    const fu = h('div', { class: 'followups' });
    (r.followups || []).slice(0, 2).forEach(function (q) {
      fu.appendChild(h('button', { class: 'fu-chip', text: q, title: q, onClick: function () { send(q); } }));
    });

    const tableExport = (r.table && r.table.rows && r.table.rows.length && window.Export)
      ? h('button', {
        class: 'cap-btn foot-btn', title: '导出明细数据（CSV）',
        onClick: function () {
          const ok = Export.csv((r.title || '分析结果') + '-明细',
            r.table.columns.map(function (c) { return c.name; }), r.table.rows);
          toast(ok ? '已导出数据明细' : '导出失败，请重试', !ok);
        }
      }, [h('span', { html: ICON.dl }), h('span', { text: '导出明细' })])
      : null;

    foot.appendChild(toggle);
    if (tableExport) foot.appendChild(tableExport);
    foot.appendChild(fu);
    foot.appendChild(planBox);
    card.appendChild(foot);

    return card;
  }

  function chartCaption(r) {
    const t = r.chart && r.chart.type;
    if (t === 'pie') return '构成占比';
    if (t === 'scatter') return '散点分布与拟合线';
    if (t === 'line') return '时间序列走势';
    return '分组数值对比';
  }

  function planLines(plan) {
    const lines = [];
    lines.push(['识别意图', INTENT_LABEL[plan.intent] || '综合概览']);
    if (plan.metrics && plan.metrics.length) {
      lines.push(['分析指标', plan.metrics.map(function (m) { return m.name + '（' + E.AGG_LABEL[plan.agg] + '）'; }).join('、')]);
    } else {
      lines.push(['分析指标', '记录数（计数）']);
    }
    if (plan.groupBy) lines.push(['分组维度', plan.groupBy]);
    if (plan.timeCol) lines.push(['时间字段', plan.timeCol.name + (plan.grain ? '（' + grainCn(plan.grain) + '聚合）' : '')]);
    if (plan.filters && plan.filters.length) {
      lines.push(['筛选条件', plan.filters.map(function (f) { return f.label; }).join('；')]);
    }
    if (plan.limit) lines.push(['结果截断', '仅展示前 ' + plan.limit + ' 项']);
    lines.push(['数据来源', '「' + (state.ds ? state.ds.name : '') + '」共 ' + (state.ds ? state.ds.rowCount.toLocaleString('zh-CN') : 0) + ' 行']);
    if (plan.notes && plan.notes.length) lines.push(['自动补全', plan.notes.join('；')]);
    return lines;
  }

  function grainCn(g) {
    return { year: '年度', quarter: '季度', month: '月度', week: '周', day: '日' }[g] || g;
  }

  function dataTable(tbl, maxH) {
    const wrap = h('div', { class: 'tbl-scroll', style: maxH ? { maxHeight: maxH + 'px' } : null });
    const table = h('table', { class: 'data' });
    const thead = h('thead');
    const tr = h('tr');
    (tbl.columns || []).forEach(function (c) {
      tr.appendChild(h('th', { class: c.align === 'right' ? 'num' : '', text: c.name }));
    });
    thead.appendChild(tr);
    table.appendChild(thead);
    const tbody = h('tbody');
    (tbl.rows || []).forEach(function (row) {
      const r = h('tr');
      row.forEach(function (cell, i) {
        const col = (tbl.columns || [])[i] || {};
        r.appendChild(h('td', { class: col.align === 'right' ? 'num' : '', text: String(cell) }));
      });
      tbody.appendChild(r);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  /* ---------------- 提问 ---------------- */

  function updateSuggest() {
    const box = $('suggest');
    box.innerHTML = '';
    if (!state.ds) return;
    const last = state.messages.slice().reverse().find(function (m) { return m.role === 'assistant' && m.result; });
    let qs = [];
    if (last && last.result.followups && last.result.followups.length) {
      qs = last.result.followups.slice();
      quickQuestions(state.ds).forEach(function (q) { if (qs.indexOf(q) < 0) qs.push(q); });
    } else {
      qs = quickQuestions(state.ds);
    }
    qs.slice(0, 6).forEach(function (q) {
      box.appendChild(h('button', { class: 'suggest-chip', text: q, onClick: function () { send(q); } }));
    });
  }

  async function send(text) {
    const q = String(text || '').trim();
    if (!q || !state.ds || state.busy) return;
    state.busy = true;
    $('sendBtn').disabled = true;

    const input = $('qInput');
    input.value = '';
    autoResize(input);

    const inner = $('chat').querySelector('.chat-inner');
    const welcome = inner.querySelector('.welcome');
    if (welcome) welcome.remove();

    const userMsg = { id: 'm' + Date.now(), role: 'user', text: q, ts: Date.now() };
    state.messages.push(userMsg);
    const un = messageNode(userMsg);
    inner.appendChild(un);
    scrollBottom();

    const thinking = h('div', { class: 'msg' }, [
      h('div', { class: 'thinking' }, [
        h('span', { class: 'dots', html: '<i></i><i></i><i></i>' }),
        h('span', { text: '正在解析问题并计算…' })
      ])
    ]);
    inner.appendChild(thinking);
    scrollBottom();

    let result;
    try {
      await delay(180);
      result = await analyzeQuestion(q);
      await delay(200);
    } catch (err) {
      result = {
        ok: false, intent: 'summary', title: '分析失败', subtitle: '',
        chart: null, table: null,
        conclusions: ['执行分析时出错：' + (err && err.message ? err.message : '未知错误'), '可以换一种问法，或点击「数据概览」重新开始。'],
        followups: ['数据整体概况']
      };
    }

    thinking.remove();

    const aiMsg = { id: 'a' + Date.now(), role: 'assistant', result: result, ts: Date.now() };
    state.messages.push(aiMsg);
    const node = messageNode(aiMsg);
    inner.appendChild(node);

    if (result.chart) {
      const box = node.querySelector('.chart-box');
      if (box) requestAnimationFrame(function () { Charts.render(box, result.chart); });
    }

    scrollBottom();
    updateSuggest();
    try { await S.saveMessages(state.ds.id, state.messages); } catch (e) { /* 忽略配额错误 */ }

    state.busy = false;
    $('sendBtn').disabled = false;
    input.focus();
  }

  function scrollBottom() {
    const chat = $('chat');
    requestAnimationFrame(function () { chat.scrollTop = chat.scrollHeight; });
  }

  function autoResize(el) {
    el.style.height = 'auto';
    el.style.height = Math.min(132, el.scrollHeight) + 'px';
  }

  /* ---------------- 数据预览抽屉 ---------------- */

  const PAGE_SIZE = 40;

  function renderDrawer() {
    const ds = state.ds;
    if (!ds) return;
    $('drawerSub').textContent = ds.name + ' · ' + ds.rowCount.toLocaleString('zh-CN') + ' 行';

    const cols = $('drawerCols');
    cols.innerHTML = '';
    ds.columns.forEach(function (c) {
      const tag = c.type === 'number' ? 'N' : c.type === 'date' ? 'D' : 'S';
      cols.appendChild(h('span', { class: 'col-chip ' + c.type }, [
        h('i', { text: tag }),
        document.createTextNode(c.name)
      ]));
    });

    renderDrawerTable();
  }

  function renderDrawerTable() {
    const ds = state.ds;
    const wrap = $('drawerTable');
    wrap.innerHTML = '';
    const start = state.page * PAGE_SIZE;
    const slice = ds.rows.slice(start, start + PAGE_SIZE);
    const tbl = {
      columns: ds.columns.map(function (c) { return { name: c.name, align: c.type === 'number' ? 'right' : 'left' }; }),
      rows: slice.map(function (r) {
        return ds.columns.map(function (c) {
          const v = r[c.name];
          if (c.type === 'number') return U.formatNum(v);
          if (c.type === 'date') return U.formatDate(v, c.precision);
          return v === '' ? '—' : String(v);
        });
      })
    };
    if (!slice.length) {
      wrap.appendChild(h('div', { style: { padding: '24px', textAlign: 'center', color: 'var(--text-3)', fontSize: '12px' }, text: '暂无数据' }));
    } else {
      wrap.appendChild(dataTable(tbl, null));
    }

    const totalPages = Math.max(1, Math.ceil(ds.rowCount / PAGE_SIZE));
    const pager = $('drawerPager');
    pager.innerHTML = '';
    pager.appendChild(h('span', { text: '第 ' + (state.page + 1) + ' / ' + totalPages + ' 页' }));
    pager.appendChild(h('div', { class: 'pager-btns' }, [
      h('button', {
        disabled: state.page === 0,
        onClick: function () { state.page = Math.max(0, state.page - 1); renderDrawerTable(); }
      }, [h('span', { html: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M15 6l-6 6 6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' })]),
      h('button', {
        disabled: state.page >= totalPages - 1,
        onClick: function () { state.page = Math.min(totalPages - 1, state.page + 1); renderDrawerTable(); }
      }, [h('span', { html: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M9 6l6 6-6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' })])
    ]));
  }

  /* ---------------- 文件读取（统一走 Get 获取中心） ---------------- */

  /* 旧的 handleFile 已由 GetUI 承接：多文件识别（表格/Excel/文本/结构化/PDF 财报）
     都在获取中心完成后再决定「数据集」或「财务模型」。 */

  /* ---------------- Modal ---------------- */

  function openModal(content) {
    const root = $('modalRoot');
    root.innerHTML = '';
    const modal = h('div', { class: 'modal' }, content);
    root.appendChild(modal);
    root.hidden = false;
    root.onclick = function (e) { if (e.target === root) closeModal(); };
    $('scrim').classList.add('show');
    return modal;
  }

  function closeModal() {
    $('modalRoot').hidden = true;
    $('modalRoot').innerHTML = '';
    const drawerOverlay = !$('drawer').hidden && window.innerWidth <= 1180;
    if (!drawerOverlay) $('scrim').classList.remove('show');
    if (pendingChoice) {
      const r = pendingChoice;
      pendingChoice = null;
      r(false);
    }
  }

  function openNewDataset(tab) {
    tab = tab || 'file';

    const nameInput = h('input', { type: 'text', placeholder: '例如：2026 年销售明细', value: '' });
    const pasteArea = h('textarea', { placeholder: '直接从 Excel / 飞书表格复制，粘贴到这里。\n支持逗号、制表符、分号分隔。' });
    const headerCheck = h('input', { type: 'checkbox', checked: 'checked' });
    const errLine = h('div', { class: 'err' });

    /* 手动录入网格 */
    const grid = buildGridEditor();

    const panes = {
      file: h('div', { class: 'pane' + (tab === 'file' ? ' active' : '') }, [
        h('div', { class: 'dz-mini', id: 'modalDrop' }, [
          h('div', { class: 'dz-icon', style: { width: '38px', height: '38px', marginBottom: '6px' }, html: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M12 16V4M12 4L7.5 8.5M12 4l4.5 4.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 15v3.5A2.5 2.5 0 006.5 21h11a2.5 2.5 0 002.5-2.5V15" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>' }),
          h('strong', { text: '在获取中心打开' }),
          h('span', { text: 'CSV / TSV / TXT / MD / LOG / JSON / XML / XLSX / PDF 财报，多选逐个识别' })
        ]),
        h('div', { class: 'field', style: { marginTop: '12px', marginBottom: '0' } }, [
          h('label', { text: '数据集名称（可选）' }), nameInput
        ])
      ]),
      paste: h('div', { class: 'pane' + (tab === 'paste' ? ' active' : '') }, [
        h('div', { class: 'field' }, [h('label', { text: '粘贴表格内容' }), pasteArea]),
        h('div', { class: 'field' }, [
          h('label', { text: '数据集名称' }),
          h('input', { type: 'text', placeholder: '例如：粘贴数据', id: 'pasteName' })
        ]),
        h('label', { class: 'check-row' }, [headerCheck, h('span', { text: '第一行是表头' })])
      ]),
      manual: h('div', { class: 'pane' + (tab === 'manual' ? ' active' : '') }, [
        h('div', { class: 'field' }, [
          h('label', { text: '数据集名称' }),
          h('input', { type: 'text', placeholder: '例如：手动录入数据', id: 'manualName' })
        ]),
        h('div', { class: 'field' }, [
          h('label', { text: '表格内容（首行为字段名）' }),
          grid.el,
          h('div', { class: 'grid-add' }, [
            h('button', { class: 'btn-ghost sm', text: '+ 添加行', onClick: grid.addRow }),
            h('button', { class: 'btn-ghost sm', text: '+ 添加列', onClick: grid.addCol })
          ])
        ])
      ])
    };

    const tabs = h('div', { class: 'tabs' }, [
      tabBtn('file', '上传文件'), tabBtn('paste', '粘贴数据'), tabBtn('manual', '手动录入')
    ]);

    function tabBtn(key, label) {
      return h('button', {
        class: 'tab' + (tab === key ? ' active' : ''),
        onClick: function (ev) {
          Array.from(tabs.children).forEach(function (b) { b.classList.remove('active'); });
          ev.currentTarget.classList.add('active');
          Object.keys(panes).forEach(function (k) { panes[k].classList.remove('active'); });
          panes[key].classList.add('active');
          current = key;
        }
      }, label);
    }

    let current = tab;

    const createBtn = h('button', {
      class: 'btn-solid', text: '创建并开始分析',
      onClick: async function () {
        errLine.textContent = '';
        try {
          let matrix = null, nm = '';
          if (current === 'paste') {
            const txt = pasteArea.value;
            if (!txt.trim()) { errLine.textContent = '请先粘贴数据内容'; return; }
            nm = ($('pasteName') && $('pasteName').value.trim()) || nameInput.value.trim() || '粘贴数据';
            matrix = pastedMatrix(txt, headerCheck.checked);
          } else if (current === 'manual') {
            matrix = grid.matrix();
            if (matrix.length < 2) { errLine.textContent = '请至少填写一行数据'; return; }
            nm = ($('manualName') && $('manualName').value.trim()) || '手动录入数据';
          } else {
            // file 页签：转到 Get 获取中心（多文件识别 / 财报 PDF / A股抓取）
            closeModal();
            if (window.GetUI) GetUI.open();
            return;
          }
          closeModal();
          await routeDataset(nm, matrix);
        } catch (e) {
          errLine.textContent = e.message || '创建失败';
        }
      }
    });

    const modal = openModal([
      h('div', { class: 'modal-head' }, [
        h('div', {}, [
          h('h3', { text: '新建数据集' }),
          h('p', { text: '支持任意行列的结构化数据，字段类型会自动识别' })
        ]),
        h('button', { class: 'icon-btn', html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>', onClick: closeModal })
      ]),
      tabs,
      h('div', { class: 'modal-body' }, [panes.file, panes.paste, panes.manual]),
      h('div', { class: 'modal-foot' }, [errLine, h('div', { class: 'btns' }, [
        h('button', { class: 'btn-ghost', text: '取消', onClick: closeModal }),
        createBtn
      ])])
    ]);

    // 文件入口：跳转到 Get 获取中心（统一承接多文件识别 / 财报 PDF / A股抓取）
    const drop = modal.querySelector('#modalDrop');
    const toGetCenter = function (files) {
      closeModal();
      if (window.GetUI) GetUI.open(files && files.length ? files : null);
    };
    drop.addEventListener('click', function () { toGetCenter(); });
    ['dragover', 'dragenter'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('drag'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('drag'); });
    });
    drop.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) toGetCenter(e.dataTransfer.files);
    });

    setTimeout(function () {
      const el = current === 'paste' ? pasteArea : (current === 'manual' ? null : nameInput);
      if (el) el.focus();
    }, 80);
  }

  function pastedMatrix(text, hasHeader) {
    const delim = U.detectDelimiter(text);
    const matrix = U.parseDelimited(text, delim).filter(function (r) {
      return r.some(function (c) { return String(c).trim() !== ''; });
    });
    if (matrix.length < 2) throw new Error('至少需要一行表头和一行数据');
    if (!hasHeader) {
      matrix.unshift(matrix[0].map(function (_, i) { return '列' + (i + 1); }));
    }
    return matrix;
  }

  function buildGridEditor() {
    const COLS = 4, ROWS = 6;
    const el = h('div', { class: 'grid-editor' });
    const table = h('table');
    const thead = h('thead');
    const tbody = h('tbody');
    table.appendChild(thead);
    table.appendChild(tbody);
    el.appendChild(table);

    function headerRow() {
      const tr = h('tr');
      for (let i = 0; i < COLS; i++) {
        const th = h('th');
        th.appendChild(h('input', { type: 'text', value: '字段' + (i + 1), placeholder: '字段名' }));
        tr.appendChild(th);
      }
      return tr;
    }

    function bodyRow() {
      const tr = h('tr');
      for (let i = 0; i < COLS; i++) {
        const td = h('td');
        td.appendChild(h('input', { type: 'text', placeholder: '' }));
        tr.appendChild(td);
      }
      return tr;
    }

    thead.appendChild(headerRow());
    for (let i = 0; i < ROWS; i++) tbody.appendChild(bodyRow());

    function addRow() { tbody.appendChild(bodyRow()); }
    function addCol() {
      thead.firstChild.appendChild(h('th', {}, [h('input', { type: 'text', value: '字段' + (thead.firstChild.children.length + 1), placeholder: '字段名' })]));
      Array.from(tbody.children).forEach(function (tr) {
        tr.appendChild(h('td', {}, [h('input', { type: 'text', placeholder: '' })]));
      });
    }

    function matrix() {
      const headers = Array.from(thead.firstChild.children).map(function (th) {
        return th.querySelector('input').value.trim();
      });
      const rows = [];
      Array.from(tbody.children).forEach(function (tr) {
        const vals = Array.from(tr.children).map(function (td) { return td.querySelector('input').value.trim(); });
        if (vals.some(function (v) { return v !== ''; })) rows.push(vals);
      });
      if (!rows.length) return [];
      return [headers].concat(rows);
    }

    return { el: el, addRow: addRow, addCol: addCol, matrix: matrix };
  }

  /* ---------------- 菜单 / 重命名 / 删除 ---------------- */

  function openMenu(anchor) {
    const old = document.querySelector('.pop-menu');
    if (old) old.remove();

    const demo = !!(window.Demo && Demo.enabled());
    const items = demo ? [
      { label: '导出为 CSV', fn: exportCSV },
      { label: '查看演示说明', fn: showDemoNote }
    ] : [
      { label: '重命名数据集', fn: openRename },
      { label: '导出为 CSV', fn: exportCSV },
      { label: '打包为演示（只读分享）', fn: exportDemoPack },
      { label: '删除数据集', fn: confirmDelete, danger: true }
    ];

    const menu = h('div', {
      class: 'pop-menu',
      style: {
        position: 'absolute', top: '50px', right: '20px', zIndex: '50',
        background: '#fff', border: '1px solid var(--line)', borderRadius: '11px',
        boxShadow: 'var(--sh-3)', padding: '5px', minWidth: '160px'
      }
    });

    items.forEach(function (it) {
      menu.appendChild(h('button', {
        class: 'menu-item',
        style: {
          display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px',
          fontSize: '12.5px', borderRadius: '7px',
          color: it.danger ? '#B42318' : 'var(--text-2)'
        },
        onMouseenter: function (e) { e.currentTarget.style.background = it.danger ? '#FEF2F2' : '#F6F7FB'; },
        onMouseleave: function (e) { e.currentTarget.style.background = 'transparent'; },
        onClick: function () { menu.remove(); it.fn(); }
      }, it.label));
    });

    anchor.parentNode.appendChild(menu);
    setTimeout(function () {
      document.addEventListener('click', function close(ev) {
        if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('click', close); }
      });
    }, 0);
  }

  function openRename() {
    if (!state.ds) return;
    const input = h('input', { type: 'text', value: state.ds.name });
    const err = h('div', { class: 'err' });

    openModal([
      h('div', { class: 'modal-head' }, [
        h('div', {}, [h('h3', { text: '重命名数据集' }), h('p', { text: '仅修改显示名称，不影响数据' })]),
        h('button', { class: 'icon-btn', html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>', onClick: closeModal })
      ]),
      h('div', { class: 'modal-body' }, [h('div', { class: 'field' }, [h('label', { text: '名称' }), input])]),
      h('div', { class: 'modal-foot' }, [err, h('div', { class: 'btns' }, [
        h('button', { class: 'btn-ghost', text: '取消', onClick: closeModal }),
        h('button', {
          class: 'btn-solid', text: '保存',
          onClick: async function () {
            const v = input.value.trim();
            if (!v) { err.textContent = '名称不能为空'; return; }
            state.ds.name = v;
            await S.saveDataset(state.ds);
            await refreshList();
            renderWorkspace();
            closeModal();
            toast('已重命名');
          }
        })
      ])])
    ]);
    setTimeout(function () { input.focus(); input.select(); }, 60);
  }

  async function confirmDelete() {
    if (!state.ds) return;
    const ds = state.ds;
    openModal([
      h('div', { class: 'modal-head' }, [
        h('div', {}, [h('h3', { text: '删除数据集' }), h('p', { text: '「' + ds.name + '」及其对话记录将被永久删除' })]),
        h('button', { class: 'icon-btn', html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>', onClick: closeModal })
      ]),
      h('div', { class: 'modal-body' }, [
        h('p', { style: { fontSize: '12.5px', color: 'var(--text-2)', lineHeight: '1.7' }, text: '删除后无法恢复。如果只是暂时不用，可以保留它，随时回来继续分析。' })
      ]),
      h('div', { class: 'modal-foot' }, [h('div', { class: 'err' }), h('div', { class: 'btns' }, [
        h('button', { class: 'btn-ghost', text: '取消', onClick: closeModal }),
        h('button', {
          class: 'btn-solid', text: '确认删除',
          style: { background: 'linear-gradient(180deg,#F2555A,#E23B41)' },
          onClick: async function () {
            await S.deleteDataset(ds.id);
            closeModal();
            state.ds = null;
            state.messages = [];
            await refreshList();
            if (state.list.length) await selectDataset(state.list[0].id);
            else showEmpty();
            toast('已删除');
          }
        })
      ])])
    ]);
  }

  function exportCSV() {
    if (!state.ds) return;
    const ds = state.ds;
    const esc = window.Export.escCell;
    const lines = [ds.columns.map(function (c) { return esc(c.name); }).join(',')];
    ds.rows.forEach(function (r) {
      lines.push(ds.columns.map(function (c) {
        const v = r[c.name];
        return esc(c.type === 'date' ? U.formatDate(v, c.precision) : v);
      }).join(','));
    });
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = ds.name + '.csv';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
    toast('已导出 CSV');
  }

  /* ---------------- 侧边栏 / 抽屉开关 ---------------- */

  function exportDemoPack() {
    const all = state.list.concat(state.finList || []);
    const current = state.mode === 'fin' ? state.finId : (state.ds ? state.ds.id : null);
    const choices = [];
    if (current) {
      const cur = all.filter(function (d) { return d.id === current; })[0];
      choices.push({
        label: '仅当前数据集',
        hint: (cur ? cur.name : '当前数据集') + ' · 推荐用于对外演示',
        ids: [current]
      });
    }
    choices.push({
      label: '全部数据集（' + all.length + ' 个）',
      hint: '会把本机所有数据都打进包里，注意是否含敏感内容',
      ids: all.map(function (d) { return d.id; })
    });

    openModal([
      h('div', { class: 'modal-head' }, [
        h('div', null, [
          h('h3', { text: '导出演示包' }),
          h('p', { text: '生成只读 JSON 快照，仅包含所选数据集；不含建模修订、历史问题和凭据字段' })
        ]),
        h('button', { class: 'icon-btn', text: '关闭', onClick: closeModal })
      ]),
      h('div', { class: 'modal-body' }, choices.map(function (c) {
        return h('button', {
          class: 'menu-item',
          style: {
            display: 'block', width: '100%', textAlign: 'left',
            padding: '12px 14px', marginBottom: '8px',
            border: '1px solid var(--line)', borderRadius: '10px', background: '#fff'
          },
          onClick: async function () {
            closeModal();
            await doExportDemo(c.ids, c.label);
          }
        }, [
          h('b', { style: { display: 'block', fontSize: '13px', color: 'var(--text-1)' }, text: c.label }),
          h('span', { style: { display: 'block', fontSize: '11.5px', color: 'var(--text-3)', marginTop: '3px' }, text: c.hint })
        ]);
      }))
    ]);
  }

  async function doExportDemo(ids, label) {
    try {
      const res = await window.Demo.exportPack('演示 · ' + (label || ''), ids);
      Export.text(Export.safeName(res.json.title) + '-演示包', res.text, 'json', 'application/json');
      toast('已导出（' + Math.max(1, Math.round(res.size / 1024)) + ' KB）：把 JSON 放进 demo/ 目录，分享 ?demo=文件名');
    } catch (e) {
      toast(e.message || '导出失败', true);
    }
  }

  /* ---------------- 备份与恢复 ---------------- */

  const NOTE_STYLE = { fontSize: '12.5px', lineHeight: '1.75', color: 'var(--text-2)' };

  async function openBackup() {
    if (window.Demo && Demo.enabled()) { toast('演示模式只展示只读快照，没有可备份的本机数据', true); return; }

    let summary = null;
    try { summary = (await Backup.build()).summary; } catch (e) { /* 读不到就先不显示统计 */ }

    const err = h('div', { class: 'err' });
    let pending = null;
    const summaryBox = h('div');
    const restoreBox = h('div', { hidden: true, style: { marginTop: '10px', display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' } });

    const fileInput = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
    const pickBtn = h('button', { class: 'btn-ghost sm', text: '选择备份文件' });
    pickBtn.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', async function () {
      err.textContent = '';
      pending = null;
      restoreBox.hidden = true;
      summaryBox.innerHTML = '';
      const f = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!f) return;
      try {
        if(f.size>128*1024*1024)throw Error('备份文件超过 128 MiB');
        pending = await Backup.validate(Backup.parseText(await f.text()));
        const when = pending.createdAt ? new Date(pending.createdAt).toLocaleString('zh-CN') : '未知时间';
        summaryBox.appendChild(h('p', { style: NOTE_STYLE },
          '备份文件：' + pending.datasets.length + ' 个数据集 · ' + Object.keys(pending.messages).length + ' 组问答记录 · 备份于 ' + when +
          (pending.skipped.length ? ' · 有 ' + pending.skipped.length + ' 条无效记录将被跳过' : '')));
        restoreBox.hidden = false;
      } catch (e) {
        err.textContent = e.message || '无法读取这个文件';
      }
    });

    const refreshAll = async function (r) {
      if(window.FinUI)FinUI.leave();
      await loadWorkspace();
      if(state.mode==='fin'){if(state.finList.length)await openFinModel(state.finList.some(x=>x.id===state.finId)?state.finId:state.finList[0].id);else FinUI.renderEmpty();}
      toast('恢复完成：' + r.datasets + ' 个数据集' + (r.replaced ? '（已替换原有 ' + r.replaced + ' 个）' : '') + '，' + r.messages + ' 组问答记录');
      closeModal();
    };

    const mergeBtn = h('button', { class: 'btn-solid', text: '合并恢复（推荐）' });
    mergeBtn.addEventListener('click', async function () {
      err.textContent = '';
      if(window.FinUI&&!FinUI.canLeave())return;
      if(!confirm('合并会覆盖同 ID 项目的原有内容（包括建模修订）。建议先导出完整备份。确认继续？'))return;
      if(window.FinUI)FinUI.cancelPending();
      mergeBtn.disabled = true;
      try { await refreshAll(await Backup.restore(pending, 'merge')); }
      catch (e) { err.textContent = e.message || '恢复失败'; }
      mergeBtn.disabled = false;
    });

    const replaceBtn = h('button', { class: 'btn-ghost sm', text: '清空现有数据后恢复' });
    replaceBtn.addEventListener('click', function () { confirmReplaceRestore(pending); });
    restoreBox.appendChild(mergeBtn);
    restoreBox.appendChild(replaceBtn);

    const exportBtn = h('button', { class: 'btn-solid', text: '导出备份文件' });
    exportBtn.addEventListener('click', async function () {
      err.textContent = '';
      exportBtn.disabled = true;
      try {
        const json = await Backup.build();
        Export.text('Insight-备份-' + Backup.stamp(), JSON.stringify(json), 'json', 'application/json');
        toast('已导出备份：' + json.summary.datasets + ' 个数据集、' + json.summary.messages + ' 条问答记录');
      } catch (e) { err.textContent = e.message || '导出失败'; }
      exportBtn.disabled = false;
    });

    openModal([
      h('div', { class: 'modal-head' }, [
        h('div', null, [
          h('h3', { text: '备份与恢复' }),
          h('p', { text: '数据只存在当前浏览器，清缓存、换设备或重装浏览器都会丢失——请定期把备份另存到浏览器之外' })
        ]),
        h('button', { class: 'icon-btn', title: '关闭', onClick: closeModal }, '关闭')
      ]),
      h('div', { class: 'modal-body' }, [
        h('div', { class: 'field' }, [
          h('label', { text: '导出备份' }),
          h('p', { style: NOTE_STYLE, text: summary
            ? '本机现有 ' + summary.datasets + ' 个数据集（财务模型 ' + summary.financial + ' 个、表格 ' + summary.tabular + ' 个）、' + summary.messages + ' 条问答记录，将全部写入备份文件。'
            : '将把本机全部数据集与问答记录写入一个 JSON 文件。' }),
          h('div', { style: { marginTop: '8px' } }, [exportBtn])
        ]),
        h('div', { class: 'field' }, [
          h('label', { text: '从备份恢复' }),
          h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' } }, [pickBtn, fileInput]),
          summaryBox,
          restoreBox
        ]),
        h('p', { style: Object.assign({}, NOTE_STYLE, { color: 'var(--text-3)' }) },
          '注意：「打包为演示」导出的是只读演示包，只含你当时选中的数据，用于对外展示，不能用来恢复。日常备份请使用这里导出的备份文件。'),
        err
      ])
    ]);
  }

  function confirmReplaceRestore(pending) {
    const err = h('div', { class: 'err' });
    openModal([
      h('div', { class: 'modal-head' }, [
        h('div', null, [
          h('h3', { text: '确认清空现有数据？' }),
          h('p', { text: '校验备份后，在同一事务内替换现有数据' })
        ]),
        h('button', { class: 'icon-btn', title: '取消', onClick: closeModal }, '取消')
      ]),
      h('div', { class: 'modal-body' }, [
        h('p', { style: Object.assign({}, NOTE_STYLE, { fontWeight: '600', color: '#B42318' }) },
          '⚠️ 此操作非常危险：本机现有的全部数据集和问答记录都会被删除，且无法撤销。'),
        h('p', { style: NOTE_STYLE, text: '作为保险，程序会先自动导出一份当前数据的备份文件，请妥善保存。' }),
        err
      ]),
      h('div', { class: 'modal-foot' }, [
        h('div', { class: 'btns' }, [
          h('button', { class: 'btn-ghost', text: '取消', onClick: closeModal }),
          h('button', {
            class: 'btn-solid', text: '先导出当前数据，再清空并恢复',
            style: { background: 'linear-gradient(180deg,#F2555A,#E23B41)' },
            onClick: async function (ev) {
              err.textContent = '';
              const btn = ev.currentTarget;
              btn.disabled = true;
              try {
                // 先留后路：把现有数据导出成备份，再执行清空
                if(window.FinUI&&!FinUI.canLeave()){btn.disabled=false;return;}
                if(window.FinUI)FinUI.cancelPending();
                const safety = await Backup.build();
                if (safety.datasets.length) {
                  if(!Export.text('Insight-清空前自动备份-' + Backup.stamp(), JSON.stringify(safety), 'json', 'application/json'))throw Error('自动备份导出失败，恢复已取消');
                }
                const r = await Backup.restore(pending, 'replace');
                if(window.FinUI)FinUI.leave();
                await loadWorkspace();
                if(state.mode==='fin'){if(state.finList.length)await openFinModel(state.finList.some(x=>x.id===state.finId)?state.finId:state.finList[0].id);else FinUI.renderEmpty();}
                closeModal();
                toast('恢复完成：已替换 ' + r.replaced + ' 个、写入 ' + r.datasets + ' 个数据集；清空前的数据已自动另存为备份');
              } catch (e) { err.textContent = e.message || '恢复失败'; }
              btn.disabled = false;
            }
          })
        ])
      ])
    ]);
  }

  function showDemoNote() {
    openModal([
      h('div', { class: 'modal-head' }, [
        h('div', null, [
          h('h3', { text: '这是演示模式' }),
          h('p', { text: '数据来自打包好的只读快照，任何修改都不会写入本机' })
        ]),
        h('button', { class: 'icon-btn', text: '关闭', onClick: closeModal })
      ]),
      h('div', { class: 'modal-body' }, [
        h('p', { style: { fontSize: '13px', lineHeight: '1.8', color: 'var(--text-2)' } },
          '演示包由本地版「更多 → 打包为演示」导出，只包含你主动选中的数据集，不包含建模修订和问答记录。'),
        h('p', { style: { fontSize: '13px', lineHeight: '1.8', color: 'var(--text-2)', marginTop: '8px' } },
          '需要完整功能（导入、抓取、编辑）时，请打开本地版：双击「启动应用.bat」，或在项目目录执行 node server.js。')
      ])
    ]);
  }

  function openSidebar() {
    $('sidebar').classList.add('open');
    if (window.innerWidth <= 1000) $('scrim').classList.add('show');
  }
  function closeSidebar() {
    $('sidebar').classList.remove('open');
    if ($('modalRoot').hidden && ($('drawer').hidden || window.innerWidth > 1180)) $('scrim').classList.remove('show');
  }

  /* ---------------- 初始化 ---------------- */

  /* ================= 问答：规则引擎（纯本地，无大模型） ================= */

  /** 问题解析：规则引擎解析意图并确定性计算；数值全部在本机得出 */
  function analyzeQuestion(q) {
    const rulePlan = E.parse(q, state.ds);
    const r = E.run(rulePlan);
    r.meta = { engine: 'rule' };
    return r;
  }

  async function init() {
    renderSampleCards();

    // 演示模式：?demo=xxx.json 时加载只读快照（失败则按普通本地模式继续）
    let demoOn = false;
    if (window.Demo) {
      try { demoOn = await Demo.init(); } catch (e) { demoOn = false; }
    }

    if (document.documentElement.dataset.demoOnly && !demoOn) {
      document.body.textContent = '演示包不可用，请返回演示入口。';
      return;
    }

    // 事件绑定
    if (window.FinUI) {
      FinUI.mount($('finView'), {
        onChange: function () { return refreshList(); },
        toast: toast
      });
    }
    if (window.GetUI) {
      GetUI.mount(document.body);
      GetUI.init({
        toast: toast,
        createDataset: async function (name, matrix) {
          await routeDataset(name, matrix, { noAsk: true });
        },
        createFinancial: async function (name, matrix, opts) {
          // 表格类文件显式选择「按财务报表分析」：不弹询问框，按所选单位直接建模
          const u = (opts && opts.unit) || '元';
          const res = Fin.parseTable(name, matrix, { unit: u, source: { kind: 'table', label: '表格文件导入', detail: '文件：' + name } });
          await S.saveDataset(res.model);
          await refreshList();
          switchMode('fin');
          if(FinUI.show(res.model)){state.finId=res.model.id;finOpenSeq++;renderSidebar();}
          toast('已按财务报表解析：' + res.model.periods.length + ' 个期间、' + Object.keys(res.model.data).length + ' 个科目');
        },
        createFinancialModel: async function (model, built) {
          await S.saveDataset(model);
          await refreshList();
          switchMode('fin');
          if(FinUI.show(model)){state.finId=model.id;finOpenSeq++;renderSidebar();}
          toast(built && built.merged
            ? '已合并 ' + (built.sources || 0) + ' 份年报：' + model.periods.length + ' 个期间 · ' + Object.keys(model.data).length + ' 个科目'
            : '已导入「' + model.name + '」：' + model.periods.length + ' 个期间');
        }
      });
    }
    Array.prototype.forEach.call($('modeSwitch').querySelectorAll('.mode-btn'), function (b) {
      b.addEventListener('click', function () { switchMode(b.getAttribute('data-mode')); });
    });

    $('newDsBtn').addEventListener('click', function () {
      if (state.mode === 'fin' && window.FinUI) FinUI.openImport();
      else openNewDataset('file');
    });
    $('pasteBtn').addEventListener('click', function () { openNewDataset('paste'); });
    $('manualBtn').addEventListener('click', function () { openNewDataset('manual'); });
    if ($('getBtn')) $('getBtn').addEventListener('click', function () { GetUI.open(); });
    if ($('getBtn2')) $('getBtn2').addEventListener('click', function () { GetUI.open(); });
    if ($('getCenterBtn')) $('getCenterBtn').addEventListener('click', function () { GetUI.open(); });

    const dz = $('dropZone');
    const fi = $('fileInput');
    dz.addEventListener('click', function () { fi.click(); });
    // 首页拖拽/选择：多文件统一进 Get 中心逐个识别（表格 / Excel / 文本 / 结构化 / 财报 PDF）
    const toGet = function (files) {
      if (window.Demo && Demo.enabled()) {
        toast('演示模式为只读，不能导入新文件', true);
        return;
      }
      const list = Array.prototype.slice.call(files || []);
      if (!list.length) return;
      if (window.GetUI) GetUI.open(list);
      else toast('导入中心未加载', true);
    };
    fi.addEventListener('change', function () { toGet(fi.files); fi.value = ''; });
    ['dragover', 'dragenter'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('drag'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('drag'); });
    });
    dz.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files) toGet(e.dataTransfer.files);
    });

    // 全局拖拽（Get 中心打开时由它自己接收，这里只在关闭时兜底）
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) {
      e.preventDefault();
      if (window.GetUI && GetUI.isOpen()) return;
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) toGet(e.dataTransfer.files);
    });

    const input = $('qInput');
    input.addEventListener('input', function () { autoResize(input); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input.value); }
    });
    $('sendBtn').addEventListener('click', function () { send(input.value); });

    $('previewBtn').addEventListener('click', function () {
      const d = $('drawer');
      d.hidden = !d.hidden;
      if (!d.hidden) {
        state.page = 0;
        renderDrawer();
        if (window.innerWidth <= 1180) $('scrim').classList.add('show');
      } else if ($('modalRoot').hidden) {
        $('scrim').classList.remove('show');
      }
    });
    $('drawerClose').addEventListener('click', function () {
      $('drawer').hidden = true;
      if ($('modalRoot').hidden) $('scrim').classList.remove('show');
    });
    $('menuBtn').addEventListener('click', openSidebar);
    if ($('backupBtn')) $('backupBtn').addEventListener('click', openBackup);
    $('renameBtn').addEventListener('click', openRename);
    $('moreBtn').addEventListener('click', function (e) { e.stopPropagation(); openMenu($('moreBtn')); });

    $('scrim').addEventListener('click', function () {
      if (!$('modalRoot').hidden) closeModal();
      $('drawer').hidden = true;
      closeSidebar();
      $('scrim').classList.remove('show');
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && window.GetUI && GetUI.isOpen()) {
        // Get 中心自己处理 Esc；这里只关它上面的弹窗
        if (!$('modalRoot').hidden) closeModal();
        return;
      }
      if (e.key === 'Escape') {
        if (!$('modalRoot').hidden) closeModal();
        else if (!$('drawer').hidden) { $('drawer').hidden = true; $('scrim').classList.remove('show'); }
        else closeSidebar();
        const pm = document.querySelector('.pop-menu');
        if (pm) pm.remove();
      }
    });

    // 纯本地模式：数据存 IndexedDB，无需登录，直接进入工作区
    await loadWorkspace();

    if (!demoOn && window.InsightWorkbench && location.hash !== '#demo') {
      try {
        workbench = InsightWorkbench.mount({
          projects: () => state.finList.map(p => ({...p, mode:'fin'}))
            .concat(state.list.map(p => ({...p, mode:'data'}))),
          current: () => state.mode === 'fin'
            ? {id: FinUI.current()?.id, status: window.ModelingUI?.summary?.()}
            : {id: state.ds?.id},
          open: async p => {
            if (state.busy) return toast('请等待当前问答完成');
            if (p.mode === 'fin') {
              if (state.mode === 'fin') return openFinModel(p.id);
              return switchMode('fin',p.id);
            }
            switchMode('data');
            if (state.mode === 'data') await selectDataset(p.id);
          },
          openSidebar, closeSidebar, toast
        });
      } catch (error) {
        $('app').classList.remove('wb','wb-home');
        $('wbHome').hidden = true;
        toast('新版工作台加载失败，已保留经典界面',true);
      }
    }
    if (demoOn) {
      Demo.enterUI();
      // 演示包只有财务模型时，直接进入财务分析页
      if (!state.list.length && state.finList.length) {
        switchMode('fin');
        openFinModel(state.finList[0].id);
      }
      toast('演示模式：只读快照，共 ' + Demo.list().length + ' 个数据集');
    }
  }

  async function loadWorkspace() {
    try {
      await refreshList();
      if (state.list.length) await selectDataset(state.list[0].id);
      else showEmpty();
      if (location.hash === '#fin') {
        switchMode('fin');
      } else if (location.hash === '#demo') {
        if (!state.ds) {
          const data = U.SAMPLES[0].make();
          await createDataset(U.buildDataset(data.name, data.matrix));
        }
        setTimeout(function () { send('按地区统计销售额并排名'); }, 260);
      }
    } catch (e) {
      showEmpty();
      console.error(e);
    }
  }

  function renderSampleCards() {
    const grid = $('sampleGrid');
    U.SAMPLES.forEach(function (s, i) {
      const mark = ['售', '流', '店'][i];
      grid.appendChild(h('button', {
        class: 'sample-card',
        onClick: async function () {
          try {
            const data = s.make();
            const ds = U.buildDataset(data.name, data.matrix);
            await createDataset(ds);
            if (i === 0) send('按地区统计销售额并排名');
          } catch (e) {
            toast(e.message || '示例加载失败', true);
          }
        }
      }, [
        h('div', { class: 'sc-top' }, [h('div', { class: 'sc-ico', text: mark }), h('strong', { text: s.title })]),
        h('span', { text: s.desc }),
        h('em', { text: '一键载入 →' })
      ]));
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
