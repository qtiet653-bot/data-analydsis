/* get-ui.js — Get 数据获取中心：多文件识别 / 基础分析 / 财报 PDF 解析 / 网络抓取
 *
 * 依赖：Kit、Detect、ImpParse、ImpXlsx、TextAnalysis、ImpAnalyze、ImpPdf、Get(imp-fetch)、
 *       Charts、DataUtil(U)、Fin、Store（由 app.js 注入动作）。
 */
window.GetUI = (function () {
  'use strict';

  const K = window.Kit;
  const $ = function (id) { return document.getElementById(id); };
  let hooks = { createDataset: null, createFinancial: null, toast: K.toast };
  let toastFn = function (m, e) { (hooks.toast || K.toast)(m, e); };

  const state = {
    open: false,
    files: [],
    activeId: null,
    busy: false,
    tab: 'file' // file | url | stock
  };

  /* ================= 主面板 ================= */

  function mount(rootEl) {
    const overlay = K.h('div', { class: 'get-overlay', id: 'getOverlay', hidden: true });
    const wrap = K.h('div', { class: 'get-wrap' });
    wrap.appendChild(K.h('div', { class: 'get-head' }, [
      K.h('div', { class: 'get-title' }, [
        K.h('b', { text: '获取数据' }),
        K.h('span', { text: '多文件识别 · 财报 PDF · A股财报抓取' })
      ]),
      K.h('button', {
        class: 'icon-btn', 'aria-label': '关闭', onClick: close,
        html: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
      })
    ]));
    const intake = K.h('div', { class: 'get-intake', id: 'getIntake' });
    const batch = K.h('div', { class: 'get-batch', id: 'getBatch', hidden: true });
    const work = K.h('div', { class: 'get-work', id: 'getWork', hidden: true }, [
      K.h('aside', { class: 'get-side' }, [
        K.h('div', { class: 'get-side-head' }, [
          K.h('b', { text: '已识别文件' }),
          K.h('button', { class: 'link-btn', text: '清空', onClick: function () { state.files = []; state.activeId = null; render(); } })
        ]),
        K.h('div', { class: 'get-list', id: 'getList' })
      ]),
      K.h('div', { class: 'get-detail', id: 'getDetail' })
    ]);
    wrap.appendChild(intake);
    wrap.appendChild(batch);
    wrap.appendChild(work);
    overlay.appendChild(wrap);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.open && $('modalRoot').hidden) close();
    });
    rootEl.appendChild(overlay);

    buildIntake(intake);
  }

  function buildIntake(box) {
    K.clear(box);
    const has = state.files.length > 0;
    box.classList.toggle('compact', has);

    const drop = K.h('div', { class: 'get-drop' + (has ? ' mini' : ''), id: 'getDrop' }, [
      K.h('div', { class: 'get-drop-ico', html: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M12 16V4M12 4L7.5 8.5M12 4l4.5 4.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 15v3.5A2.5 2.5 0 006.5 21h11a2.5 2.5 0 002.5-2.5V15" stroke="currentColor" stroke-width="1.9"/></svg>' }),
      K.h('div', null, [
        K.h('b', { text: has ? '继续添加文件' : '拖拽文件到这里，或' }),
        has ? null : K.h('span', { class: 'link', text: '点击选择' }),
        K.h('span', { class: 'get-drop-sub', text: 'CSV / TSV / TXT / MD / LOG / JSON / XML / XLSX / PDF，可一次多选；逐个识别并分析' })
      ])
    ]);
    const input = K.h('input', { type: 'file', multiple: true, accept: '.csv,.tsv,.txt,.md,.log,.json,.jsonl,.ndjson,.xml,.html,.htm,.xlsx,.xlsm,.pdf', hidden: true });
    drop.appendChild(input);

    drop.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function () { if (input.files && input.files.length) addFiles(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); drop.classList.add('drag'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) {
        e.preventDefault(); e.stopPropagation();
        if (ev === 'dragleave' && e.target !== drop) return;
        drop.classList.remove('drag');
      });
    });
    drop.addEventListener('drop', function (e) {
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) addFiles(files);
    });

    const btns = K.h('div', { class: 'get-actions' }, [
      K.h('button', { class: 'btn-ghost', text: '粘贴文本', onClick: openPaste }),
      K.h('button', { class: 'btn-ghost', text: '从网址导入', onClick: openUrl }),
      K.h('button', { class: 'btn-ghost accent', text: '抓取 A 股财报', onClick: openStock }),
      K.h('button', { class: 'btn-ghost', text: '载入示例（4 种类型）', onClick: loadSamples })
    ]);

    box.appendChild(drop);
    box.appendChild(btns);
    box.appendChild(flowNote([
      '拖入或选择的文件全部在本机浏览器内解析，不会上传到应用服务器。',
      '只有「从网址导入」和「抓取 A 股财报」会访问外部站点，具体请求目标见各自弹窗里的说明。'
    ]));
  }

  /** 数据流向说明：明确请求发往哪里、哪些数据不离开本机 */
  function flowNote(items) {
    return K.h('div', { class: 'flow-note' }, [
      K.h('b', { text: '数据流向' }),
      K.h('ul', null, items.map(function (t) { return K.h('li', { text: t }); }))
    ]);
  }

  function open(files) {
    state.open = true;
    $('getOverlay').hidden = false;
    document.body.style.overflow = 'hidden';
    render();
    if (files && files.length) addFiles(files);
  }

  function close() {
    state.open = false;
    const ov = $('getOverlay');
    if (ov) ov.hidden = true;
    document.body.style.overflow = '';
  }

  /* ================= 文件接入 ================= */

  async function addFiles(fileList) {
    const list = Array.prototype.slice.call(fileList || []);
    if (!list.length) return;
    if (state.busy) { toastFn('正在处理，请稍候', true); return; }
    state.busy = true;
    for (let i = 0; i < list.length; i++) await handleOne(list[i]);
    state.busy = false;
    if (!state.activeId && state.files.length) state.activeId = state.files[0].id;
    render();
  }

  async function handleOne(file) {
    const rec = {
      id: K.uid('f'),
      name: file.name || '未命名',
      size: file.size || 0,
      status: 'reading',
      kind: 'unknown', kindLabel: '', badge: '?', reason: '', note: null, error: null,
      encoding: null
    };
    state.files.push(rec);
    if (!state.activeId) state.activeId = rec.id;
    render();

    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const isTexty = !looksBinaryContainer(bytes);
      let headText = '';
      if (isTexty) headText = K.decodeBuffer(buf.slice(0, Math.min(buf.byteLength, 65536))).text;

      const det = Detect.of({ name: rec.name, size: rec.size, headText: headText, bytes: bytes });
      rec.kind = det.kind; rec.kindLabel = det.label; rec.badge = Detect.badge(det.kind); rec.reason = det.reason;

      if (det.kind === 'legacy') throw new Error('这是 .xls 旧版二进制格式，浏览器无法直接读取。请用 Excel 另存为 .xlsx 或 .csv 后重新导入。');
      if (det.kind === 'binary') throw new Error('看起来是二进制文件，无法按文本或表格读取。当前支持 CSV / TSV / TXT / MD / LOG / JSON / JSONL / XML / XLSX / PDF。');

      if (det.kind === 'pdf') {
        if (!ImpPdf.supported()) throw new Error('pdf.js 未加载，无法解析 PDF');
        rec.progress = '解析中…';
        render();
        const res = await ImpPdf.extract(buf, {
          onProgress: function (i, total) { rec.progress = '第 ' + i + ' / ' + total + ' 页'; }
        });
        delete rec.progress;
        rec.pdf = res;
        rec.company = res.company || rec.name.replace(/\.[^.]+$/, '');
        if (res.okStatements.length) {
          rec.status = 'ok';
          try {
            const built = ImpPdf.buildModel([{ company: res.company, fileName: rec.name, picked: res.picked }]);
            rec.finMatrixOk = built.model.data && Object.keys(built.model.data).length;
            rec.finPeriods = built.model.periods.slice();
          } catch (e) { rec.finMatrixOk = 0; }
        } else if (res.text && res.text.replace(/\s/g, '').length > 60) {
          // 非财报 PDF：退化为文本分析（提取的文字层仍然有价值）
          rec.status = 'ok';
          rec.kindLabel = 'PDF 文档（未含财务报表，按文本分析）';
          rec.text = TextAnalysis.analyze(res.text, rec.name);
        } else {
          rec.status = 'error';
          rec.error = '没有在这份 PDF 里提取到有效文字。若是扫描件/图片型 PDF，当前版本不支持（无 OCR）；若是年报摘要，请换完整年报。';
        }
      } else if (det.kind === 'xlsx') {
        const wb = await ImpXlsx.parse(buf);
        rec.sheets = wb.sheets
          .map(function (s) { return { name: s.name, table: s.table, analysis: s.table.rows.length ? ImpAnalyze.analyze(s.table) : null }; })
          .filter(function (s) { return s.analysis; });
        if (!rec.sheets.length) throw new Error('工作簿里没有可分析的数据行');
        rec.sheetIndex = 0;
        rec.table = rec.sheets[0].table;
        rec.analysis = rec.sheets[0].analysis;
        rec.status = 'ok';
      } else if (det.kind === 'csv' || det.kind === 'tsv') {
        const dec = K.decodeBuffer(buf);
        rec.encoding = dec.encoding;
        const parsed = ImpParse.parseDelimited(dec.text, { delimiter: det.delimiter || (det.kind === 'tsv' ? '\t' : ',') });
        rec.table = parsed.table;
        rec.analysis = ImpAnalyze.analyze(parsed.table);
        rec.note = parsed.note;
        rec.status = 'ok';
      } else if (det.kind === 'json' || det.kind === 'jsonl') {
        const dec = K.decodeBuffer(buf);
        const parsed = det.kind === 'jsonl' ? ImpParse.parseJSONL(dec.text) : ImpParse.parseJSON(dec.text);
        if (!parsed.ok) throw new Error(parsed.error);
        rec.structure = parsed.structure;
        if (parsed.kind === 'table') {
          rec.table = parsed.table;
          rec.analysis = ImpAnalyze.analyze(parsed.table);
        }
        rec.status = 'ok';
      } else if (det.kind === 'xml') {
        const dec = K.decodeBuffer(buf);
        const parsed = ImpParse.parseXML(dec.text);
        if (!parsed.ok) throw new Error(parsed.error);
        rec.structure = parsed.structure;
        if (parsed.kind === 'table') {
          rec.table = parsed.table;
          rec.analysis = ImpAnalyze.analyze(parsed.table);
        }
        rec.status = 'ok';
      } else if (det.kind === 'html') {
        const dec = K.decodeBuffer(buf);
        const parsed = ImpParse.parseHTML(dec.text);
        if (!parsed.ok) throw new Error(parsed.error || '页面里没有可提取的数据表格');
        rec.structure = parsed.structure;
        rec.tables = parsed.tables;
        rec.tableIndex = 0;
        if (parsed.tables.length) {
          rec.table = parsed.tables[0];
          rec.analysis = ImpAnalyze.analyze(parsed.tables[0]);
        }
        rec.status = 'ok';
      } else {
        const dec = K.decodeBuffer(buf);
        rec.encoding = dec.encoding;
        rec.text = TextAnalysis.analyze(dec.text, rec.name);
        rec.status = 'ok';
      }
    } catch (e) {
      rec.status = 'error';
      delete rec.progress;
      rec.error = (e && e.message) ? e.message : String(e);
    }
    render();
  }

  function looksBinaryContainer(bytes) {
    return bytes && bytes.length > 4 && (
      (bytes[0] === 0x50 && bytes[1] === 0x4B) ||
      (bytes[0] === 0xD0 && bytes[1] === 0xCF) ||
      (bytes[0] === 0x25 && bytes[1] === 0x50)
    );
  }

  /* ================= 渲染 ================= */

  function render() {
    buildIntake($('getIntake'));
    const has = state.files.length > 0;
    $('getBatch').hidden = !has;
    $('getWork').hidden = !has;
    if (has) { renderBatch(); renderList(); renderDetail(); }
  }

  function renderBatch() {
    const bar = $('getBatch');
    K.clear(bar);
    const ok = state.files.filter(function (f) { return f.status === 'ok'; });
    const tables = ok.filter(function (f) { return f.analysis; });
    const texts = ok.filter(function (f) { return f.text; });
    const pdfs = ok.filter(function (f) { return f.pdf && f.pdf.okStatements.length; });
    const errs = state.files.filter(function (f) { return f.status === 'error'; }).length;
    const rows = ok.reduce(function (a, f) { return a + (f.analysis ? f.analysis.rows : 0); }, 0);

    bar.appendChild(chip(String(state.files.length), '个文件', 'accent'));
    if (tables.length) bar.appendChild(chip(String(tables.length), '个表格 / 结构化'));
    if (pdfs.length) bar.appendChild(chip(String(pdfs.length), '份财报 PDF'));
    if (texts.length) bar.appendChild(chip(String(texts.length), '个文本'));
    if (rows) bar.appendChild(chip(K.fmtInt(rows), '行表格数据'));
    if (errs) bar.appendChild(chip(String(errs), '个未识别', 'err'));

    if (pdfs.length >= 2) {
      bar.appendChild(K.h('span', { style: { flex: '1' } }));
      bar.appendChild(K.h('button', {
        class: 'btn-solid sm', text: '合并 ' + pdfs.length + ' 份年报 → 多期财务模型',
        onClick: function () { buildPdfModels(pdfs, true); }
      }));
    }
  }

  function chip(n, label, tone) {
    return K.h('span', { class: 'get-chip' + (tone ? ' ' + tone : '') }, [
      K.h('b', { text: n }), document.createTextNode(' ' + label)
    ]);
  }

  function renderList() {
    const box = $('getList');
    K.clear(box);
    state.files.forEach(function (f) {
      box.appendChild(K.h('button', {
        class: 'get-item' + (f.id === state.activeId ? ' active' : ''),
        onClick: function () { state.activeId = f.id; render(); }
      }, [
        K.h('span', { class: 'get-badge k-' + Detect.kindClass(f.kind), text: f.badge || '?' }),
        K.h('span', { class: 'get-item-main' }, [
          K.h('b', { class: 'get-item-name', title: f.name, text: f.name }),
          K.h('span', { class: 'get-item-sub' + (f.status === 'error' ? ' err' : ''), text: metaLine(f) })
        ])
      ]));
    });
  }

  function metaLine(f) {
    if (f.status === 'reading') return f.progress || '读取中…';
    if (f.status === 'error') return cut(f.error, 26);
    if (f.pdf && f.pdf.okStatements.length) return f.finPeriods ? '财报 ' + f.finPeriods.join('~') + ' · ' + f.finMatrixOk + ' 科目' : '财报 PDF · 已定位报表';
    if (f.analysis) return f.analysis.rows + ' 行 × ' + f.analysis.cols + ' 列';
    if (f.text) return K.fmtInt(f.text.chars) + ' 字符';
    if (f.structure) return f.structure.shape;
    return f.kindLabel;
  }

  function cut(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; }

  function renderDetail() {
    const box = $('getDetail');
    K.clear(box);
    const f = state.files.filter(function (x) { return x.id === state.activeId; })[0];
    if (!f) { box.appendChild(K.h('div', { class: 'get-empty', text: '从左侧选择一个文件查看分析结果' })); return; }

    box.appendChild(headerPanel(f));
    if (f.status === 'reading') { box.appendChild(panel('正在读取并识别文件…', null)); return; }
    if (f.status === 'error') { box.appendChild(errorPanel(f)); return; }

    if (f.pdf && f.pdf.okStatements.length) {
      box.appendChild(pdfStatementPanel(f));
      const pp = pdfPreviewPanel(f);
      if (pp) box.appendChild(pp);
      box.appendChild(pdfActionPanel(f));
    } else if (f.text) {
      box.appendChild(textKpiPanel(f.text));
      box.appendChild(insightPanel(f.text.insights));
      if (f.text.charts.length) box.appendChild(chartsPanel(f));
      box.appendChild(textFeaturePanel(f.text));
      box.appendChild(textSamplePanel(f.text));
      box.appendChild(textActionPanel(f));
    } else if (f.analysis) {
      if (f.sheets && f.sheets.length > 1) box.appendChild(sheetPanel(f));
      if (f.tables && f.tables.length > 1) box.appendChild(htmlTablePanel(f));
      box.appendChild(kpiPanel(f));
      box.appendChild(insightPanel(f.analysis.insights));
      if (f.analysis.charts.length) box.appendChild(chartsPanel(f));
      if (f.structure) box.appendChild(structurePanel(f.structure));
      box.appendChild(columnsPanel(f.analysis));
      box.appendChild(previewPanel(f.analysis));
      box.appendChild(tableActionPanel(f));
    } else if (f.structure) {
      box.appendChild(structurePanel(f.structure, true));
    }
  }

  /* ---------- 面板构件 ---------- */

  function panel(title, sub, bodyNode, extraHead) {
    return K.h('div', { class: 'get-panel' }, [
      K.h('div', { class: 'get-panel-head' }, [
        K.h('div', null, [K.h('h3', { text: title }), sub ? K.h('p', { class: 'get-sub', text: sub }) : null]),
        extraHead || null
      ]),
      K.h('div', { class: 'get-panel-body' }, [bodyNode])
    ]);
  }

  function headerPanel(f) {
    const tags = [K.h('span', { class: 'get-tag ok', text: f.kindLabel || '识别中' })];
    tags.push(K.h('span', { class: 'get-tag plain', text: K.bytes(f.size) }));
    if (f.encoding) tags.push(K.h('span', { class: 'get-tag plain', text: f.encoding }));
    if (f.note) tags.push(K.h('span', { class: 'get-tag warn', text: f.note }));
    if (f.company) tags.push(K.h('span', { class: 'get-tag plain', text: f.company }));
    return K.h('div', { class: 'get-hero' }, [
      K.h('div', { class: 'get-hero-badge k-' + Detect.kindClass(f.kind), text: f.badge || '?' }),
      K.h('div', null, [
        K.h('h2', { title: f.name, text: f.name }),
        K.h('div', { class: 'get-tags' }, tags),
        K.h('p', { class: 'get-reason', text: '识别依据：' + (f.reason || '按扩展名与内容特征判断') + '。全部解析在本机完成，文件不会上传。' })
      ])
    ]);
  }

  function errorPanel(f) {
    return K.h('div', { class: 'get-panel' }, [
      K.h('div', { class: 'get-panel-head' }, [K.h('div', null, [K.h('h3', { text: '这个文件没能解析' })])]),
      K.h('div', { class: 'get-panel-body' }, [
        K.h('p', { class: 'get-err-text', text: f.error }),
        K.h('p', { class: 'get-reason', text: '建议：表格类文件另存为 UTF-8 的 CSV；Excel 保存为 .xlsx；财报 PDF 请用完整年报（含三大报表），摘要类文件无法提取。' })
      ])
    ]);
  }

  function kpiPanel(f) {
    const a = f.analysis;
    const nums = a.stats.filter(function (s) { return s.type === 'number'; }).length;
    const dates = a.stats.filter(function (s) { return s.type === 'date'; }).length;
    const miss = a.stats.length ? a.stats.reduce(function (x, s) { return x + s.missing; }, 0) / (a.rows * a.cols || 1) : 0;
    return K.h('div', { class: 'get-kpis' }, [
      kpi('数据行', K.fmtInt(a.rows), '行'),
      kpi('字段', String(a.cols), '列'),
      kpi('数值列', String(nums), dates ? '含 ' + dates + ' 个日期列' : '无日期列'),
      kpi('缺失率', K.fmtPct(miss, 1), miss > 0.1 ? '偏高' : '总体可控')
    ]);
  }

  function kpi(label, value, note) {
    return K.h('div', { class: 'get-kpi' }, [
      K.h('span', { text: label }),
      K.h('b', null, [String(value), note ? K.h('i', { text: note }) : null])
    ]);
  }

  function insightPanel(insights) {
    return panel('分析结论', '由字段统计与分布自动生成，可直接引用到汇报里',
      K.h('div', { class: 'get-insights' }, insights.map(function (it, i) {
        return K.h('div', { class: 'get-insight' }, [
          K.h('span', { class: 'n', text: String(i + 1) }),
          K.h('div', null, [K.h('b', { text: it.head + '：' }), document.createTextNode(it.text)])
        ]);
      })));
  }

  function structurePanel(s, standalone) {
    const grid = K.h('div', { class: 'get-struct' }, [
      K.h('div', null, [K.h('b', { text: '形态' }), K.h('span', { text: s.shape || '—' })]),
      K.h('div', null, [K.h('b', { text: '层级 / 节点' }), K.h('span', { text: '最大深度 ' + (s.depth || 0) + '，共 ' + K.fmtInt(s.nodes || 0) + ' 个节点' })]),
      s.keys && s.keys.length ? K.h('div', null, [K.h('b', { text: '顶层字段' }), K.h('span', { text: s.keys.join(' · ') })]) : null,
      s.note ? K.h('div', null, [K.h('b', { text: '说明' }), K.h('span', { text: s.note })]) : null
    ]);
    return panel(standalone ? '原始结构' : '展平前结构', standalone ? '没有找到可成表的数组，仅展示结构' : '展平成表格前的结构摘要', grid);
  }

  function columnsPanel(a) {
    const grid = K.h('div', { class: 'get-cols' });
    a.stats.forEach(function (s) {
      const typeTxt = s.type === 'number' ? (s.percent ? '数值 %' : '数值') : (s.type === 'date' ? '日期' : '文本');
      let stat = '';
      if (s.type === 'number') {
        stat = '区间 ' + K.fmtNum(s.min) + ' ~ ' + K.fmtNum(s.max) + ' · 中位 ' + K.fmtNum(s.median);
        if (s.outliers && s.outliers.length) stat += ' · 异常 ' + s.outliers.length + ' 个';
      } else if (s.type === 'date') {
        stat = K.fmtDate(s.min) + ' ~ ' + K.fmtDate(s.max);
      } else if (s.top.length) {
        stat = s.top.slice(0, 3).map(function (t) { return t.v + '×' + t.n; }).join(' · ');
      } else stat = '无有效取值';
      grid.appendChild(K.h('div', { class: 'get-col-card' }, [
        K.h('div', null, [K.h('b', { title: s.name, text: cut(s.name, 16) }), K.h('span', { class: 'get-pill t-' + s.type, text: typeTxt })]),
        K.h('span', { class: 'get-col-stat', text: stat }),
        K.h('span', { class: 'get-col-stat', text: '唯一值 ' + K.fmtInt(s.distinct) + ' · 缺失 ' + K.fmtPct(s.missingRate, 1) }),
        K.h('div', { class: 'get-miss-bar' }, [K.h('i', { style: { width: Math.min(100, Math.round(s.missingRate * 100)) + '%' } })])
      ]));
    });
    return panel('字段画像', '类型由取值自动推断；进度条为缺失比例', grid);
  }

  function previewPanel(a) {
    const table = K.h('table', { class: 'get-table' });
    const trh = K.h('tr');
    a.preview.columns.forEach(function (c) { trh.appendChild(K.h('th', { text: c.name })); });
    table.appendChild(K.h('thead', null, [trh]));
    const tbody = K.h('tbody');
    a.preview.rows.forEach(function (r) {
      const tr = K.h('tr');
      r.forEach(function (v) { tr.appendChild(K.h('td', { text: v === '' ? '—' : String(v) })); });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    return panel('数据预览', '前 12 行' + (a.preview.more ? '，其余 ' + K.fmtInt(a.preview.more) + ' 行未展示' : ''),
      K.h('div', { class: 'get-table-wrap' }, [table]));
  }

  function chartsPanel(f) {
    const charts = (f.analysis && f.analysis.charts) || (f.text && f.text.charts) || [];
    const grid = K.h('div', { class: 'get-charts' });
    charts.forEach(function (c, i) {
      const holder = K.h('div', { 'data-gchart': String(i) });
      grid.appendChild(K.h('div', { class: 'get-chart-card' }, [
        K.h('b', { text: c.title }),
        c.caption ? K.h('span', { class: 'get-cap', text: c.caption }) : null,
        holder
      ]));
    });
    const p = panel('图表', '按数据形态自动选择：时间序列用折线，分类用条形，数值用分箱', grid);
    setTimeout(function () {
      p.querySelectorAll('[data-gchart]').forEach(function (el) {
        const c = charts[+el.getAttribute('data-gchart')];
        if (c) Charts.render(el, c);
      });
    }, 0);
    return p;
  }

  function sheetPanel(f) {
    const body = K.h('div', { class: 'get-sheet-row' });
    f.sheets.forEach(function (s, i) {
      body.appendChild(K.h('button', {
        class: 'btn-ghost sm' + (i === f.sheetIndex ? ' solid' : ''),
        text: s.name + ' · ' + s.analysis.rows + ' 行',
        onClick: function () {
          f.sheetIndex = i; f.table = s.table; f.analysis = s.analysis; render();
        }
      }));
    });
    return panel('工作表', '共 ' + f.sheets.length + ' 个可分析工作表，点击切换', body);
  }

  function htmlTablePanel(f) {
    const body = K.h('div', { class: 'get-sheet-row' });
    f.tables.forEach(function (t, i) {
      body.appendChild(K.h('button', {
        class: 'btn-ghost sm' + (i === f.tableIndex ? ' solid' : ''),
        text: '表 ' + (i + 1) + ' · ' + t.rows.length + ' 行',
        onClick: function () {
          f.tableIndex = i; f.table = t; f.analysis = ImpAnalyze.analyze(t); render();
        }
      }));
    });
    return panel('页面表格', 'HTML 里找到 ' + f.tables.length + ' 个数据表，点击切换', body);
  }

  function textKpiPanel(t) {
    return K.h('div', { class: 'get-kpis' }, [
      kpi('字符数', K.fmtInt(t.chars), '含标点'),
      kpi('行 / 段', K.fmtInt(t.lines) + ' / ' + K.fmtInt(t.paragraphs), '空行占 ' + K.fmtPct(t.blankRate, 1)),
      kpi('平均句长', t.avgSentence.toFixed(1), '字'),
      kpi('重复词形', K.fmtInt(t.uniqueWords), '中文按二元词')
    ]);
  }

  function textFeaturePanel(t) {
    const rows = [
      ['汉字 / 英文词', K.fmtInt(t.cjk) + ' / ' + K.fmtInt(t.latinWords)],
      ['句式', '约 ' + K.fmtInt(t.sentences) + ' 句 · 最长行 ' + K.fmtInt(t.longestLine) + ' 字'],
      ['结构', '标题 ' + t.features.headings + ' · 列表 ' + t.features.bullets + ' · 链接 ' + t.features.urls + ' · 邮箱 ' + t.features.emails],
      ['日志级别', 'ERROR ' + t.levels.ERROR + ' · WARN ' + t.levels.WARN + ' · INFO ' + t.levels.INFO + ' · DEBUG ' + t.levels.DEBUG]
    ];
    const table = K.h('table', { class: 'get-table' }, [
      K.h('thead', null, [K.h('tr', null, [K.h('th', { text: '维度' }), K.h('th', { text: '结果' })])]),
      K.h('tbody', null, rows.map(function (r) {
        return K.h('tr', null, [K.h('td', { text: r[0] }), K.h('td', { text: r[1] })]);
      }))
    ]);
    return panel('文本特征', '不依赖外部词典，全部按字符与正则统计', K.h('div', { class: 'get-table-wrap' }, [table]));
  }

  function textSamplePanel(t) {
    return panel('内容摘录', '前 30 个非空行，仅在本机展示',
      K.h('pre', { class: 'get-pre', text: t.sample.join('\n') }));
  }

  /* ---------- PDF 专属 ---------- */

  function pdfStatementPanel(f) {
    const res = f.pdf;
    const list = K.h('div', { class: 'get-stmt-list' });
    res.statements.forEach(function (s) {
      const isPicked = res.okStatements.indexOf(s) >= 0;
      list.appendChild(K.h('div', { class: 'get-stmt' + (isPicked ? ' picked' : '') }, [
        K.h('b', { text: s.title }),
        K.h('span', { text: '第 ' + s.page + ' 页 · ' + s.periods.join(' / ') + ' · ' + s.rows + ' 行 · ' + s.unit }),
        isPicked ? K.h('span', { class: 'get-tag ok', text: '用于建模' }) : K.h('span', { class: 'get-tag plain', text: '参考' })
      ]));
    });
    if (!res.statements.length) list.appendChild(K.h('p', { class: 'get-reason', text: '没有定位到标准报表标题。' }));
    return panel('定位到的报表', '自动识别合并 / 母公司口径，建模优先使用「合并」三张报表', list);
  }

  function pdfPreviewPanel(f) {
    const s = f.pdf.picked.balance || f.pdf.okStatements[0];
    if (!s) return null;
    const cols = s.matrix[0];
    const table = K.h('table', { class: 'get-table' });
    table.appendChild(K.h('thead', null, [K.h('tr', null, cols.map(function (c) { return K.h('th', { text: c }); }))]));
    const tbody = K.h('tbody');
    const keyRows = s.matrix.slice(1).filter(function (r) { return window.Fin && Fin.matchItem(r[0]); }).slice(0, 12);
    keyRows.forEach(function (r) {
      tbody.appendChild(K.h('tr', null, r.map(function (v, i) {
        return K.h('td', { class: i > 0 ? 'num' : '', text: v === '' ? '—' : String(v) });
      })));
    });
    table.appendChild(tbody);
    return panel('科目预览（' + s.title + '）', '识别为标准会计科目的行，金额单位 ' + s.unit,
      K.h('div', { class: 'get-table-wrap' }, [table]));
  }

  function pdfActionPanel(f) {
    const pdfs = state.files.filter(function (x) { return x.status === 'ok' && x.pdf && x.pdf.okStatements.length; });
    const others = pdfs.filter(function (x) { return x.id !== f.id; });
    let hint = '将生成「' + f.company + '」' + (f.finPeriods ? f.finPeriods.join('–') : '') + ' 的财务模型，进入估值与画像分析。';
    if (others.length) {
      const names = others.slice(0, 3).map(function (x) { return x.company || x.name; });
      hint += ' 已导入 ' + others.length + ' 份其他年报 PDF：生成时将自动合并为多期模型（' + names.join('、') + (others.length > 3 ? ' 等' : '') + '）。';
    }
    return K.h('div', { class: 'get-actions-bar' }, [
      K.h('span', { class: 'get-hint', text: hint }),
      K.h('button', {
        class: 'btn-solid', text: '生成财务模型',
        onClick: function () {
          const same = state.files.filter(function (x) { return x.status === 'ok' && x.pdf && (x.company || x.name) === (f.company || f.name); });
          buildPdfModels(same.length ? same : [f]);
        }
      }),
      K.h('button', { class: 'btn-ghost', text: '导出科目 CSV', onClick: function () { exportPdfCsv(f); } })
    ]);
  }

  function tableActionPanel(f) {
    const finOk = window.Fin && f.table && (function () {
      try {
        const matrix = tableToMatrix(f.table);
        return Fin.looksFinancial(matrix);
      } catch (e) { return false; }
    })();
    const unitSel = K.h('select', { class: 'get-unit-select' }, ['元', '万元', '亿元'].map(function (u) {
      return K.h('option', { value: u, text: u });
    }));
    return K.h('div', { class: 'get-actions-bar' }, [
      K.h('span', { class: 'get-hint', text: finOk ? '识别到多个标准会计科目，可以用财务分析模式打开（请确认报表单位）。' : '转为数据集后即可用自然语言提问分析。' }),
      finOk ? unitSel : null,
      finOk ? K.h('button', { class: 'btn-solid', text: '按财务报表分析', onClick: function () { actTable(f, true, unitSel.value); } }) : null,
      K.h('button', { class: 'btn-ghost', text: '创建数据集' + (finOk ? '（普通表格）' : ''), onClick: function () { actTable(f, false); } })
    ]);
  }

  function textActionPanel(f) {
    return K.h('div', { class: 'get-actions-bar' }, [
      K.h('span', { class: 'get-hint', text: '文本文件提供结构分析，可直接导出 Markdown 报告。' }),
      K.h('button', {
        class: 'btn-solid', text: '导出分析报告',
        onClick: function () {
          const md = TextAnalysis.toMarkdown(f.name, f.kindLabel, f.text);
          K.download(K.safeName(f.name) + '-文本分析.md', md, 'text/markdown');
          toastFn('已导出 Markdown 报告');
        }
      })
    ]);
  }

  /* ---------- 动作 ---------- */

  function tableToMatrix(table) {
    const matrix = [table.columns.map(function (c) { return c.name; })];
    table.rows.forEach(function (r) {
      matrix.push(r.map(function (v, i) {
        const col = table.columns[i] || {};
        if (v === null || v === undefined) return '';
        if (col.type === 'date') return Kit.fmtDate(v, col.precision || 'day');  // 日期以文本回填，保住日期语义
        return v;
      }));
    });
    return matrix;
  }

  function actTable(f, asFin, unit) {
    const matrix = tableToMatrix(f.table);
    const name = f.name.replace(/\.[^.]+$/, '').slice(0, 40) || '导入数据';
    close();
    if (asFin && hooks.createFinancial) hooks.createFinancial(name, matrix, { unit: unit || '元' });
    else if (hooks.createDataset) hooks.createDataset(name, matrix);
  }

  async function buildPdfModels(pdfRecs) {
    if (!pdfRecs.length) return;
    // 按公司分组：不同公司各自成模型；同公司多份年报合并为多期模型
    const groups = Object.create(null);
    pdfRecs.forEach(function (f, i) {
      const key = f.pdf.company ? 'company:' + f.pdf.company : 'unknown:' + i;
      (groups[key] = groups[key] || []).push(f);
    });
    const keys = Object.keys(groups);
    close();
    let created = 0;
    for (let i = 0; i < keys.length; i++) {
      try {
        const group = groups[keys[i]];
        const built = ImpPdf.buildModel(group.map(function (f) { return {
          company: f.pdf.company, fileName: f.name, picked: f.pdf.picked
        }; }), group[0].company);
        if (hooks.createFinancialModel) hooks.createFinancialModel(built.model, built);
        created++;
        toastFn(group.length > 1
          ? '已合并 ' + group.length + ' 份年报：' + built.model.periods.length + ' 个期间 · ' + Object.keys(built.model.data).length + ' 个科目'
          : '已解析 ' + built.model.periods.length + ' 个期间 · ' + Object.keys(built.model.data).length + ' 个科目');
      } catch (e) {
        toastFn((e && e.message) || '建模失败', true);
      }
    }
    return created;
  }

  function exportPdfCsv(f) {
    const s = f.pdf.picked.balance || f.pdf.okStatements[0];
    if (!s) return;
    const esc = window.Export.escCell;
    const lines = s.matrix.map(function (r) { return r.map(esc).join(','); });
    K.download(K.safeName(f.company || f.name) + '-' + s.title + '.csv', lines.join('\r\n'), 'text/csv');
    toastFn('已导出 ' + s.title);
  }

  /* ---------- 弹窗：粘贴 / 网址 / A股 ---------- */

  function openModal(node) {
    const root = $('modalRoot');
    K.clear(root);
    root.appendChild(node);
    root.hidden = false;
    root.onclick = function (e) { if (e.target === root) closeModal(); };
    const scrim = $('scrim');
    if (scrim) scrim.classList.add('show');
  }
  function closeModal() {
    const root = $('modalRoot');
    root.hidden = true;
    K.clear(root);
    const scrim = $('scrim');
    if (scrim) scrim.classList.remove('show');
  }

  function modalShell(title, desc, body, okText, onOk) {
    const errLine = K.h('div', { class: 'err' });
    const okBtn = K.h('button', { class: 'btn-solid', text: okText });
    okBtn.addEventListener('click', async function () {
      errLine.textContent = '';
      okBtn.disabled = true;
      try { const done = await onOk(okBtn, errLine); if (done !== false) closeModal(); }
      catch (e) { errLine.textContent = (e && e.message) || String(e); }
      okBtn.disabled = false;
    });
    return K.h('div', { class: 'modal' }, [
      K.h('div', { class: 'modal-head' }, [
        K.h('div', null, [K.h('h3', { text: title }), desc ? K.h('p', { text: desc }) : null]),
        K.h('button', {
          class: 'icon-btn', onClick: closeModal,
          html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
        })
      ]),
      K.h('div', { class: 'modal-body' }, body),
      K.h('div', { class: 'modal-foot' }, [errLine, K.h('div', { class: 'btns' }, [
        K.h('button', { class: 'btn-ghost', text: '取消', onClick: closeModal }), okBtn
      ])])
    ]);
  }

  function openPaste() {
    const ta = K.h('textarea', { rows: '8', placeholder: '把 CSV / JSON / XML / 表格文本粘贴到这里…会自动识别类型' });
    const nameInput = K.h('input', { type: 'text', value: '粘贴数据.txt' });
    openModal(modalShell('粘贴文本', '不知道是什么类型也没关系，会自动识别后分类分析', [
      K.h('div', { class: 'field' }, [K.h('label', { text: '内容' }), ta]),
      K.h('div', { class: 'field' }, [K.h('label', { text: '文件名（用于判断扩展名，可改）' }), nameInput])
    ], '识别并分析', async function () {
      const text = ta.value;
      if (!text.trim()) throw new Error('内容为空，请先粘贴一些数据');
      const name = (nameInput.value || '粘贴数据.txt').trim();
      await addFiles([new File([text], name, { type: 'text/plain' })]);
    }));
  }

  function openUrl() {
    const input = K.h('input', { type: 'url', placeholder: 'https://example.com/data.csv' });
    openModal(modalShell('从网址导入', '直接抓取公开链接上的文件；对方服务器需允许跨域（CORS）', [
      K.h('div', { class: 'field' }, [K.h('label', { text: '文件地址' }), input]),
      K.h('div', { class: 'field' }, [K.h('div', { class: 'hint', text: '说明：浏览器只能读取允许跨域的公开链接。若提示跨域失败，请在浏览器下载后把文件拖进来，效果相同。' })]),
      flowNote([
        '浏览器会直接向你填写的网址所在服务器发起请求并下载文件，不经过本应用的服务器。',
        '发出去的只有这个网址（对方服务器能看到你的 IP 和浏览器标识）；你本机已有的数据不会被发送。',
        '下载到的文件只在本机浏览器内解析，结果保存在本机，不会上传到任何应用后端。'
      ])
    ], '抓取并分析', async function () {
      const url = (input.value || '').trim();
      if (!/^https?:\/\//i.test(url)) throw new Error('请输入以 http:// 或 https:// 开头的完整地址');
      if (window.InsightGateway?.offline) throw new Error('严格离线模式已关闭联网抓取');
      const file = await Get.fetchUrl(url);
      await addFiles([file]);
    }));
  }

  function openStock() {
    const input = K.h('input', { type: 'text', placeholder: '股票代码（600519）或名称（茅台）' });
    const hits = K.h('div', { class: 'get-hits' });
    const statusLine = K.h('div', { class: 'hint' });
    let picked = null;
    let searchSeq = 0;

    function renderHits(list) {
      K.clear(hits);
      list.forEach(function (s) {
        hits.appendChild(K.h('button', {
          class: 'get-hit' + (picked && picked.c === s.c ? ' on' : ''),
          onClick: function () { picked = s; input.value = s.n + '（' + s.c + '）'; renderHits(list); }
        }, [
          K.h('b', { text: s.n }),
          K.h('span', { text: s.c + (String(s.c)[0] === '6' ? ' · 沪' : /^(0|3)/.test(String(s.c)) ? ' · 深' : ' · 北') })
        ]));
      });
    }

    let lastList = [];
    input.addEventListener('input', async function () {
      const q = input.value.trim();
      const seq = ++searchSeq;
      if (!q) { picked = null; K.clear(hits); return; }
      try {
        const list = await Get.search(q, 6);
        if (seq !== searchSeq) return;
        lastList = list;
        picked = list.length ? list[0] : null;   // 输入变化时重置，避免残留旧选择
        renderHits(list);
      } catch (e) { K.clear(hits); }
    });
    input.dispatchEvent(new Event('input'));

    openModal(modalShell('抓取 A 股财报', '自动拉取最近 5 年三大报表与最新行情，直接进入财务分析（数据来自东方财富公开接口）', [
      K.h('div', { class: 'field' }, [K.h('label', { text: '搜索股票' }), input, hits]),
      K.h('div', { class: 'field' }, [statusLine]),
      flowNote([
        '会请求东方财富的两个公开接口：datacenter-web.eastmoney.com（三大报表）与 push2.eastmoney.com（行情、股本）。',
        '只发送股票代码和报表类型，不包含你的任何本地数据。',
        '返回的数据只保存在本机浏览器，不上传到应用服务器；数据口径与接口可用性由对方决定。'
      ])
    ], '抓取并分析', async function (okBtn) {
      const q = input.value.trim();
      if (!q) throw new Error('请输入股票代码或名称');
      if (!picked) {
        const list = lastList.length ? lastList : await Get.search(q, 1);
        if (!list.length) throw new Error('没有找到匹配的股票');
        picked = list[0];
      }
      statusLine.textContent = '正在拉取 ' + picked.n + ' 的财报数据…';
      if (window.InsightGateway?.offline) throw new Error('严格离线模式已关闭联网抓取');
      const r = await Get.fetchModel(picked, function (t) { statusLine.textContent = t; });
      openFinancialModel(r.model);
      closeModal();
    }));
  }

  function openFinancialModel(model) {
    close();
    if (hooks.createFinancialModel) hooks.createFinancialModel(model);
  }

  /* ---------- 示例 ---------- */

  async function loadSamples() {
    if (state.busy) { toastFn('正在处理，请稍候', true); return; }
    const list = ['区域销售.csv', '订单数据.json', '服务日志.log', '门店经营.xlsx'];
    state.busy = true;
    toastFn('正在载入 4 个示例文件…');
    try {
      for (let i = 0; i < list.length; i++) {
        const res = await fetch('samples/' + encodeURIComponent(list[i]));
        if (!res.ok) throw new Error('示例文件缺失：' + list[i]);
        const blob = await res.blob();
        await handleOne(new File([blob], list[i]));
      }
      if (!state.activeId && state.files.length) state.activeId = state.files[0].id;
      toastFn('已载入 4 个示例，覆盖表格 / 结构化 / 文本 / 工作簿');
    } catch (e) {
      toastFn(e.message || '示例载入失败', true);
    } finally {
      state.busy = false;
      render();
    }
  }

  return {
    mount: mount,
    open: open,
    close: close,
    isOpen: function () { return state.open; },
    init: function (h) { hooks = Object.assign(hooks, h || {}); }
  };
})();
