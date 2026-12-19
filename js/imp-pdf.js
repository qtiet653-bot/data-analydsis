/* imp-pdf.js — 财报 PDF 解析：pdf.js 提取文字坐标 → 定位三大报表 → 还原科目矩阵
 *
 * 算法（12 份真实年报验证：茅台/平安银行/万科/美的/比亚迪/宁德时代/招行/平安集团/中免/中芯）：
 *  1. 每页取文字项；相邻碎片合并为「单元格」（数字被字体切换拆成多段是常态）；
 *  2. 页眉页脚按「全文档高频文本 + 页码模式」剔除（标题可能贴着页顶，不能用固定比例裁）；
 *  3. 子行（y±2.5pt）→ 视觉行（间距跳变阈值，折行科目与金额行归并）；
 *  4. 标题行精确匹配（允许编号前缀/合并及公司等口径词），到下一个不同标题或签字行；
 *  5. 金额右对齐 → 按「右边缘聚类」发现金额列；表头年份/口径（合并·公司·本集团·本行）
 *     按 x 槽位归属到列；仅保留合并口径列；
 *  6. 每行：强金额（千分位/小数/≥5位）+ 对齐的弱数字/负号/空值符号 → 各列取值；
 *     附注列（「附注」表头下方）剔除；其余拼成科目名（y 降序阅读序）；
 *  7. 期次反转升序，交 Fin.parseTable。
 */
window.ImpPdf = (function () {
  'use strict';

  const MAX_PAGES = 1200;

  function supported() { return typeof window.pdfjsLib !== 'undefined'; }

  function workerSrc() { return 'assets/pdfjs/pdf.worker.min.js'; }

  function docOpts(data) {
    return {
      data: data,
      cMapUrl: 'assets/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'assets/pdfjs/standard_fonts/',
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
      verbosity: 0
    };
  }

  /* ---------- 文本工具 ---------- */

  function norm(s) { return String(s == null ? '' : s).replace(/\s|\u3000/g, ''); }

  const FULLWIDTH = /[\uFF01-\uFF5E]/g;
  function halfWidth(s) {
    return String(s == null ? '' : s).replace(FULLWIDTH, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
    });
  }

  /* ---------- 每页文字项 → 子行 → 单元格 ---------- */

  async function pageSubs(page) {
    const vp = page.getViewport({ scale: 1 });
    const h = vp.height;
    const tc = await page.getTextContent();
    const items = [];
    for (let i = 0; i < tc.items.length; i++) {
      const it = tc.items[i];
      if (!('str' in it) || !it.str || !it.str.trim()) continue;
      items.push({ s: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height || 10 });
    }
    items.sort(function (a, b) { return b.y - a.y || a.x - b.x; });
    const subs = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const last = subs[subs.length - 1];
      if (last && Math.abs(last.y - it.y) <= 2.5) { last.items.push(it); if (it.y > last.y) last.y = it.y; }
      else subs.push({ y: it.y, items: [it] });
    }
    subs.forEach(function (sl) { sl.text = sl.items.map(function (i) { return i.s; }).join(''); });
    const fontN = {};
    items.forEach(function (it) { if (it.h > 4 && it.h < 30) fontN[Math.round(it.h * 2)] = (fontN[Math.round(it.h * 2)] || 0) + 1; });
    let modeFont = 10, best = 0;
    Object.keys(fontN).forEach(function (k) { if (fontN[k] > best) { best = fontN[k]; modeFont = k / 2; } });
    return { h: h, subs: subs, fontH: modeFont };
  }

  /** 子行内：按 x 排序并把相邻碎片合并成单元格 */
  function buildCells(sub) {
    const items = sub.items.slice().sort(function (a, b) { return a.x - b.x; });
    const cells = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const s = it.s;
      if (!s || !s.trim()) continue;
      const last = cells[cells.length - 1];
      if (last) {
        const gap = it.x - last.r;
        const numJoin = gap <= 1.8 && /[\d,.%\-–—+（(]$/.test(last.s) && /^[\d,.%\-–—+）)]/.test(s);
        const glue = gap <= 0.6;
        if (numJoin || glue) {
          last.s += s;
          last.r = Math.max(last.r, it.x + it.w);
          continue;
        }
      }
      cells.push({ s: s, x: it.x, r: it.x + it.w, y: sub.y, w: it.w });
    }
    return cells;
  }

  /* ---------- 视觉行：子行按间距跳变合并（折行科目归一行） ---------- */

  function groupRows(subs, fontH) {
    if (!subs.length) return [];
    // 折行距 ≈ 0.5–0.8×字号，正常行距 ≥ 1.1×字号：用字号做版式无关的阈值
    const thr = Math.max(5, Math.min((fontH || 10) * 0.85, 13));
    const rows = [];
    for (let i = 0; i < subs.length; i++) {
      const sl = subs[i];
      const last = rows[rows.length - 1];
      if (last && last._prevY - sl.y <= thr) {
        last.text += sl.text;
        last.cells = last.cells.concat(buildCells(sl));
        last.subIdxs.push(sl._i);
        last._prevY = sl.y;
      } else {
        rows.push({ y: sl.y, text: sl.text, cells: buildCells(sl), subIdxs: [sl._i], _prevY: sl.y });
      }
    }
    return rows;
  }



  /* ---------- 数字识别 ---------- */

  const NUM_RE = /^[（(]?[-+－]?[\d,]+(?:\.\d+)?%?[）)]?$/;
  const YEAR_RE = /^(19|20)\d{2}$/;
  const DASH_RE = /^[-–—－]+$/;

  function isNumericCell(s) { return NUM_RE.test(halfWidth(s)); }

  function isStrong(s) {
    const t = halfWidth(s).replace(/^[（(]|[）)]$/g, '');
    if (/\d,\d{3}/.test(t)) return true;          // 千分位
    if (/\d\.\d/.test(t)) return true;            // 小数
    const digits = t.replace(/[^\d]/g, '');
    return digits.length >= 5;                     // 长整数
  }

  function parseAmt(s) {
    let t = halfWidth(s).trim();
    let neg = false;
    if (/^[（(]/.test(t) && /[）)]$/.test(t)) { neg = true; t = t.slice(1, -1); }
    if (/^[-+－]/.test(t)) { neg = !neg; t = t.slice(1); }
    t = t.replace(/,/g, '').replace(/%$/, '');
    const v = parseFloat(t);
    if (!isFinite(v)) return null;
    return neg ? -v : v;
  }

  /* ---------- 标题 / 停止行 ---------- */

  const TITLE_RE = /^(?:(?:19|20)\d{2}年(?:\d{1,2}月\d{1,2}日)?(?:度)?)?(?:[一二三四五六七八九十]{1,3}|\d{1,2})?[、.．]?\s*(合并及母公司|合并及公司|合并|母公司|公司|本集团)?(资产负债表|利润表|现金流量表|所有者权益变动表|股东权益变动表)$/;
  const STOP_RE = /^(公司负责人|主管会计工作负责人|法定代表人|会计机构负责人|企业负责人|财务负责人)/;
  const QUALIFIERS = ['合并及母公司', '合并及公司', '合并', '母公司', '公司', '本集团', '本行', '本公司'];

  function titleOf(text) {
    const t = norm(text).replace(/[（(]\s*续\s*[）)]$/, '');
    const m = t.match(TITLE_RE);
    if (!m) return null;
    return { prefix: m[1] || '', kind: m[2], text: t };
  }

  /* ---------- 中期报告识别 ---------- */

  function interimOf(text) {
    const t = halfWidth(norm(text));
    let m;
    const re = /(\d{4})年(\d{1,2})月(?:(\d{1,2})日)?/g;
    while ((m = re.exec(t)) !== null) {
      if (+m[2] !== 12) return true;               // 6月30日 / 3月31日 / 9月30日
    }
    m = t.match(/年1[\/\-—–~至]+(\d{1,2})月/);
    if (m && +m[1] !== 12) return true;            // 2025年1—6月
    return false;
  }

  /* ---------- 单位 ---------- */

  function unitOf(rows) {
    for (let i = 0; i < rows.length; i++) {
      const m = norm(rows[i].text).match(/单位[:：]?\s*[^，。；;）)]*?(人民币)?(百万元|亿元|万元|千元|元)/);
      if (m) return m[2];
    }
    return null;
  }

  /* ---------- 列几何 ---------- */

  /** 右边缘聚类：强金额 → 金额列 */
  function findColumns(strongCells) {
    const edges = strongCells.map(function (c) { return c.r; }).sort(function (a, b) { return a - b; });
    const cols = [];
    for (let i = 0; i < edges.length; i++) {
      const last = cols[cols.length - 1];
      if (last && edges[i] - last.r <= 5) { last.n++; last.r = (last.r * last.n + edges[i]) / (last.n + 1); }
      else cols.push({ r: edges[i], n: 1 });
    }
    return cols.filter(function (c) { return c.n >= 2; });
  }

  function colIndexBySlot(cols, x) {
    for (let i = 0; i < cols.length; i++) if (cols[i].r >= x) return i;
    return cols.length - 1;
  }

  function colIndexByNearest(cols, x) {
    let best = 0, d = Infinity;
    for (let i = 0; i < cols.length; i++) {
      const dd = Math.abs(cols[i].r - x);
      if (dd < d) { d = dd; best = i; }
    }
    return best;
  }

  /* ---------- 提取一份 PDF ---------- */

  async function extract(data, opts) {
    opts = opts || {};
    if (!supported()) throw new Error('当前浏览器没有加载 pdf.js，无法解析 PDF');
    const t0 = Date.now();
    const pdfjsLib = window.pdfjsLib;
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc();

    const doc = await pdfjsLib.getDocument(docOpts(data instanceof Uint8Array ? data : new Uint8Array(data))).promise;
    const total = Math.min(doc.numPages, MAX_PAGES);

    let doc_;
    const pages = [];
    const bandCount = {};   // 高频页眉/页脚文本
    let pageCount = 0;
    const textParts = [];

    for (let i = 1; i <= total; i++) {
      if (opts.onProgress) { try { opts.onProgress(i, total); } catch (e) { /* 忽略 */ } }
      const page = await doc.getPage(i);
      const r = await pageSubs(page);
      const h = r.h;
      const subs = r.subs;
      for (let k = 0; k < subs.length; k++) subs[k]._i = k;
      // 高频文本统计（页顶/页底带）
      for (let k = 0; k < subs.length; k++) {
        const t = norm(subs[k].text);
        if (!t) continue;
        if (subs[k].y > h * 0.88 || subs[k].y < h * 0.12) {
          bandCount[t] = (bandCount[t] || 0) + 1;
        }
      }
      pages.push({ num: i, h: h, subs: subs, fontH: r.fontH });
      pageCount++;
    }
    const frequent = {};
    const freqMin = Math.max(6, Math.floor(pageCount * 0.35));
    Object.keys(bandCount).forEach(function (t) { if (bandCount[t] >= freqMin) frequent[t] = true; });

    // 二次遍历：剔除页眉页脚 → 视觉行
    for (let p = 0; p < pages.length; p++) {
      const pg = pages[p];
      const h = pg.h;
      const kept = [];
      for (let k = 0; k < pg.subs.length; k++) {
        const sl = pg.subs[k];
        const y = sl.y;
        if (y > h * 0.97 || y < h * 0.03) continue;                    // 极边缘
        const t = norm(sl.text);
        if (!t) continue;
        if (/^\d{1,4}(\s*[\/页]\s*\d{1,4})?$/.test(t) && y < h * 0.15) continue;  // 页码
        if ((y > h * 0.88 || y < h * 0.12) && frequent[t]) continue;   // 高频页眉/页脚
        kept.push(sl);
      }
      pg.rows = groupRows(kept, pg.fontH);
      textParts.push(pg.rows.map(function (r) { return r.text; }).join('\n'));
    }

    // 标题定位（子行级精确匹配，相邻同题去重）
    const titles = [];
    for (let p = 0; p < pages.length; p++) {
      const rows = pages[p].rows;
      for (let ri = 0; ri < rows.length; ri++) {
        const row = rows[ri];
        const t = titleOf(row.text);
        if (!t) continue;
        const prev = titles[titles.length - 1];
        if (prev && prev.title.text === t.text && p - prev.page <= 1) continue; // （续）页重复标题
        titles.push({ page: p, row: ri, title: t });
      }
    }

    // 单位众数：只统计各报表标题附近的单位行（附注表的「单位：万元」不得污染报表口径）
    const unitCount = {};
    titles.forEach(function (t) {
      const rows = pages[t.page].rows.slice(Math.max(0, t.row - 4), t.row + 13);
      for (let i = 0; i < rows.length; i++) {
        const m = norm(rows[i].text).match(/单位[:：]?\s*[^，。；;）)]*?(人民币)?(百万元|亿元|万元|千元|元)/);
        if (m) { unitCount[m[2]] = (unitCount[m[2]] || 0) + 1; break; }
      }
    });
    let globalUnit = null, bestN = 0;
    Object.keys(unitCount).forEach(function (k) { if (unitCount[k] > bestN) { bestN = unitCount[k]; globalUnit = k; } });

    const statements = [];
    const debug = { titles: [], skipped: [] };
    let company = null;
    let lastKnownYear = null;

    for (let ti = 0; ti < titles.length; ti++) {
      const start = titles[ti];
      const next = titles[ti + 1] || null;

      // 区域：本页标题行之后 + 后续页，直到下一个不同标题 / 签字行
      const region = [];
      {
        const rows = pages[start.page].rows;
        for (let ri = start.row; ri < rows.length; ri++) {
          if (ri > start.row) {
            const tt = titleOf(rows[ri].text);
            if (tt && (!next || ti + 1 >= titles.length || titles[ti + 1].text !== tt.text || true) && isBoundaryTitle(tt, titles, ti)) break;
            if (STOP_RE.test(norm(rows[ri].text))) break;
          }
          region.push({ page: start.page, row: rows[ri] });
        }
      }
      for (let p = start.page + 1; p < pages.length; p++) {
        const stopHere = next && next.page === p ? next.row : -1;
        const rows = pages[p].rows;
        for (let ri = 0; ri < rows.length; ri++) {
          if (ri === stopHere) break;
          if (STOP_RE.test(norm(rows[ri].text))) break;
          region.push({ page: p, row: rows[ri] });
        }
        if (stopHere >= 0) break;
      }

      // 公司名
      if (!company) {
        for (let i = 0; i < region.length; i++) {
          const m = norm(region[i].row.text).match(/编制单位[:：](.+?)(?:$|币种|金额)/);
          if (m) { company = m[1].replace(/d{4}年.*$/, '').replace(/[（(].*$/, '').trim(); break; }
        }
      }

      const beforeRows = pages[start.page].rows.slice(Math.max(0, start.row - 4), start.row);
      const unit = unitOf(beforeRows.concat(region.slice(0, 12).map(function (r) { return r.row; }))) || globalUnit || '元';

      // 收集强金额 → 列
      const strong = [];
      for (let i = 0; i < region.length; i++) {
        region[i].row.cells.forEach(function (c) {
          if (isNumericCell(c.s) && isStrong(c.s) && !YEAR_RE.test(halfWidth(c.s).replace(/[（）()]/g, ''))) strong.push(c);
        });
      }
      const cols = findColumns(strong);
      debug.titles.push({ text: start.title.text, page: start.page + 1 });
      if (!cols.length) { debug.skipped.push(start.title.text + '@p' + (start.page + 1) + ':无金额列'); continue; }

      // 表头区：标题后到首个有对齐强金额的行为止
      let dataStart = -1;
      for (let i = 1; i < region.length && i < 14; i++) {
        const row = region[i].row;
        const hasAligned = row.cells.some(function (c) {
          return isNumericCell(c.s) && isStrong(c.s) && !YEAR_RE.test(halfWidth(c.s).replace(/[（）()]/g, '')) &&
            colIndexBySlot(cols, c.r) >= 0 && Math.abs(cols[colIndexByNearest(cols, c.r)].r - c.r) <= 3;
        });
        if (hasAligned) { dataStart = i; break; }
      }
      if (dataStart < 0) dataStart = Math.min(region.length, 6);
      const headerRows = region.slice(1, dataStart).map(function (r) { return r.row; });
      const beforeTitle = pages[start.page].rows.slice(Math.max(0, start.row - 4), start.row);

      // 中期报告识别
      const headerText = beforeTitle.concat(headerRows).map(function (r) { return r.text; }).join(' ') + ' ' + region[0].row.text;
      const headerScan = beforeTitle.concat(headerRows);
      const interim = interimOf(headerText);

      // 表头年份 → 列
      const yearTokens = [];
      headerScan.forEach(function (row) {
        row.cells.forEach(function (c) {
          const t = halfWidth(norm(c.s));
          const m = t.match(/^(19|20)\d{2}(?:年(?:\d{1,2}月)?(?:\d{1,2}日)?)?(?:度)?$/);
          if (m) yearTokens.push({ year: t.slice(0, 4), cx: (c.x + c.r) / 2 });
        });
      });
      const colYear = new Array(cols.length).fill(null);
      const tokenDbg = [];
      yearTokens.forEach(function (tok) {
        const i = colIndexBySlot(cols, tok.cx);
        tokenDbg.push(tok.year + "@" + tok.cx.toFixed(0) + "->c" + i);
        if (colYear[i] === null) colYear[i] = tok.year;
      });
      // 兜底：完全没有任何年份 token 时，按列左序 + 标题页日期年推断（期末=当年、期初=前一年）
      const hasAnyYear = yearTokens.length > 0;
      if (colYear.some(function (y) { return y === null; }) && !hasAnyYear) {
        const dateYears = [];
        beforeTitle.concat(headerRows).forEach(function (row) {
          const m = norm(row.text).match(/(?:19|20)\d{2}年/);
          if (m) dateYears.push(m[0].slice(0, 4));
        });
        if (dateYears.length) {
          const y0 = dateYears[0];
          colYear[0] = y0;
          if (cols.length === 2 && colYear[1] === null) colYear[1] = String(parseInt(y0, 10) - 1);
        }
      }

      // 「期末/期初」类表头没有年份：用日期行年份 + 关键词推断（先判上年类，防「上年年末余额」命中「年末」）
      if (colYear.some(function (y) { return y === null; })) {
        const kwYear = {};
        headerScan.forEach(function (row) {
          row.cells.forEach(function (c) {
            const t = norm(c.s);
            let m = t.match(/(期初|年初|上期|上年|以前年度)/);
            if (m) { const i2 = colIndexByNearest(cols, (c.x + c.r) / 2); if (kwYear[i2] === undefined) kwYear[i2] = 'prev'; return; }
            m = t.match(/(期末|年末|本期|本年)(余额|数|金额)?/);
            if (m) { const i2 = colIndexByNearest(cols, (c.x + c.r) / 2); if (kwYear[i2] === undefined) kwYear[i2] = 'cur'; }
          });
        });
        const known = colYear.filter(function (y) { return y; });
        const knownYears = known.map(function (y) { return parseInt(y, 10); });
        // 本语句没有任何年份线索时，用前面成功语句的年份级联（万科把日期行写进页眉会被高频过滤）
        const baseY = knownYears.length ? Math.max.apply(null, knownYears)
          : (lastKnownYear && kwYear && Object.keys(kwYear).length ? lastKnownYear : null);
        if (baseY) {
          colYear.forEach(function (y, i2) {
            if (y !== null) return;
            if (kwYear[i2] === 'prev') colYear[i2] = String(baseY - 1);
            else if (kwYear[i2] === 'cur') colYear[i2] = String(baseY);
          });
        }
        // 两列表且完全无头信息：末列=期初
        if (cols.length === 2 && colYear[0] === null && colYear[1] === null && baseY) {
          colYear[0] = String(baseY); colYear[1] = String(baseY - 1);
        }
      }

      // 口径词 → 列（合并 / 公司 / 本集团 / 本行）
      const colQual = new Array(cols.length).fill(null);
      headerScan.forEach(function (row) {
        row.cells.forEach(function (c) {
          const t = norm(c.s);
          if (QUALIFIERS.indexOf(t) >= 0) {
            const i = colIndexBySlot(cols, (c.x + c.r) / 2);
            if (colQual[i] === null) colQual[i] = t;
          }
        });
      });
      let keep = cols.map(function (_, i) { return i; });
      const hasConsol = colQual.some(function (q) { return q === '合并' || q === '本集团'; });
      const hasParent = colQual.some(function (q) { return q === '公司' || q === '母公司' || q === '本行'; });
      if (hasConsol && hasParent) {
        keep = keep.filter(function (i) { return colQual[i] === '合并' || colQual[i] === '本集团'; });
      }
      // 期次去重（保留最左）
      const seenYear = {};
      keep = keep.filter(function (i) {
        const y = colYear[i];
        if (!y || seenYear[y]) return false;
        seenYear[y] = 1;
        return true;
      });
      if (!keep.length) { debug.skipped.push(start.title.text + '@p' + (start.page + 1) + ':无可用期次[dataStart=' + dataStart + ',headerRows=' + headerRows.length + ',yearTokens=' + yearTokens.length + ',cols=' + cols.length + ']'); continue; }

      // 附注列区域（「附注」表头下方）
      let noteZone = null;
      headerRows.forEach(function (row) {   // 只在表头行找「附注」列（beforeTitle 里的「财务附注中报表的单位为：千元」不是列头）
        row.cells.forEach(function (c) {
          if (/^附注|^注释$/.test(norm(c.s).slice(0, 4)) && !noteZone) noteZone = [c.x - 15, c.r + 30];
        });
      });

      const periods = keep.map(function (i) { return colYear[i] || ('期间' + (i + 1)); });
      const scale = unitScale(unit);

      // 跨行残片修补：跨页/大间距折行会把「标签段」与「金额段」拆成两行。
      // 特征：一段有数值、一段无数值，且带数值段的标签不匹配任何科目 → 拼接。
      function rowHasAmount(row) {
        return row.cells.some(function (c) {
          return isNumericCell(c.s) && !YEAR_RE.test(halfWidth(norm(c.s)).replace(/[（）()]/g, '')) && !DASH_RE.test(halfWidth(norm(c.s)));
        });
      }
      function rowLabel(row) {
        return row.cells.filter(function (c) { return !isNumericCell(halfWidth(norm(c.s))) || YEAR_RE.test(halfWidth(norm(c.s))); })
          .sort(function (a, b) { return b.y - a.y || a.x - b.x; })
          .map(function (c) { return c.s; }).join('').replace(/s|　/g, '');
      }
      for (let i = 1; i < region.length; i++) {
        const cur = region[i].row, prev = region[i - 1].row;
        if (cur._mergedInto || prev._mergedInto) continue;
        const curNum = rowHasAmount(cur), prevNum = rowHasAmount(prev);
        if (curNum === prevNum) continue;
        const withNum = curNum ? cur : prev, noNum = curNum ? prev : cur;
        const lbl = rowLabel(withNum);
        if (window.Fin && Fin.matchItem(lbl)) continue;         // 带数值段已是完整科目行
        const extra = norm(noNum.text);
        if (!extra || extra.length > 40) continue;
        withNum._extraLabel = (curNum ? extra + lbl : lbl + extra);
        noNum._mergedInto = true;
      }

      // 数据行
      const matrix = [['科目'].concat(periods)];
      for (let i = dataStart; i < region.length; i++) {
        const row = region[i].row;
        if (row._mergedInto || !row.cells.length) continue;
        const vals = new Array(periods.length).fill(null);
        const labelParts = [];
        const cells = row.cells.slice().sort(function (a, b) { return a.x - b.x; });
        // 先分类金额（含贴身负号 / 括号）
        for (let ci = 0; ci < cells.length; ci++) {
          const c = cells[ci];
          const t = halfWidth(norm(c.s));
          if (!t) continue;
          if (isNumericCell(t) && !YEAR_RE.test(t.replace(/[（）()]/g, '')) && DASH_RE.test(t) === false) {
            let neg = 0;
            // 贴身负号 / 左括号（右侧为金额）
            if (ci > 0 && /^[-－(（]+$/.test(halfWidth(cells[ci - 1].s).trim()) && c.x - cells[ci - 1].r <= 1.6) neg = -1;
            const near = colIndexByNearest(cols, c.r);
            if (Math.abs(cols[near].r - c.r) <= 3) {
              const ki = keep.indexOf(near);
              if (ki >= 0) {
                let v = parseAmt((neg < 0 ? '-' : '') + t);
                if (v !== null && vals[ki] === null) vals[ki] = scale * v;
                continue;
              }
            }
          }
          if (DASH_RE.test(t) && Math.abs(cols[colIndexByNearest(cols, c.r)].r - c.r) <= 3) continue; // 空值符号
          if (noteZone && (c.x + c.r) / 2 >= noteZone[0] && (c.x + c.r) / 2 <= noteZone[1]) continue; // 附注号
          labelParts.push(c);
        }
        const label = labelParts
          .sort(function (a, b) { return b.y - a.y || a.x - b.x; })
          .map(function (c) { return c.s; }).join('').replace(/\s|\u3000/g, '');
        if (!label) continue;
        if (vals.every(function (v) { return v === null; })) continue;   // 无数值的行（小节头/续行残片）直接丢弃
        matrix.push([label].concat(vals.map(function (v) { return v === null ? '' : v; })));
      }

      // 期次反转升序
      matrix.forEach(function (row) {
        const head = row[0];
        const vals = row.slice(1).reverse();
        row.length = 0;
        row.push(head);
        Array.prototype.push.apply(row, vals);
      });
      periods.reverse();

      const yearsNow = periods.map(function (p) { return parseInt(p, 10) || 0; }).filter(function (y) { return y > 1900; });
      if (yearsNow.length) lastKnownYear = lastKnownYear ? Math.max(lastKnownYear, Math.max.apply(null, yearsNow)) : Math.max.apply(null, yearsNow);

      statements.push({
        title: start.title.text, page: start.page + 1, unit: unit,
        interim: interim, periods: periods.slice(), matrix: matrix, rows: matrix.length - 1
      });
    }

    const pick = function (re) {
      for (let i = 0; i < statements.length; i++) if (re.test(statements[i].title)) return statements[i];
      return null;
    };
    const anyInterim = statements.length > 0 && statements.every(function (s) { return s.interim; });
    const picked = {
      balance: pick(/(合并及(母公司|公司)|合并)资产负债表$/) || pick(/^资产负债表$/) || pick(/母公司资产负债表$/),
      income: pick(/(合并及(母公司|公司)|合并)利润表$/) || pick(/^利润表$/) || pick(/母公司利润表$/),
      cashflow: pick(/(合并及(母公司|公司)|合并)现金流量表$/) || pick(/^现金流量表$/) || pick(/母公司现金流量表$/)
    };
    const okStatements = [picked.balance, picked.income, picked.cashflow].filter(Boolean);

    try { doc.destroy(); } catch (e) { /* 忽略 */ }

    return {
      company: company,
      numPages: doc.numPages,
      ms: Date.now() - t0,
      interim: anyInterim,
      statements: statements,
      picked: picked,
      okStatements: okStatements,
      debug: debug,
      text: textParts.join('\n')
    };
  }

  function isBoundaryTitle(tt, titles, ti) {
    // 与当前标题同名的相邻重复标题不作为边界（续页重复标题）
    const cur = titles[ti];
    if (cur && tt.text === cur.text) return false;
    return true;
  }

  function unitScale(u) {
    if (u === '亿元') return 1e8;
    if (u === '百万元') return 1e6;
    if (u === '万元') return 1e4;
    if (u === '千元') return 1e3;
    return 1;
  }

  /* ---------- 由提取结果构建财务模型 ---------- */

  function buildModel(parsedList, nameOverride) {
    if (!window.Fin) throw new Error('财务引擎未加载');
    const models = [];
    parsedList.forEach(function (res) {
      const p = res.picked || res;
      if (!p.balance) return;
      const matrix = [].concat(p.balance.matrix, p.income ? p.income.matrix : [], p.cashflow ? p.cashflow.matrix : []);
      // 数值已按报表单位折算为元；同时记录每张表的原单位与是否含中期，供页面标注口径
      const stmtUnits = [p.balance && p.balance.unit, p.income && p.income.unit, p.cashflow && p.cashflow.unit]
        .filter(function (u, idx, arr) { return u && arr.indexOf(u) === idx; });
      const interim = [p.balance, p.income, p.cashflow].some(function (x) { return x && x.interim; });
      const r = Fin.parseTable(res.company || '公司', matrix, {
        unit: '元',
        source: {
          kind: 'pdf', label: '年报 PDF 解析',
          detail: 'PDF 报表单位：' + (stmtUnits.join(' / ') || '元') + '，已折算为元' + (interim ? '；含中期数据' : '')
        }
      });
      models.push(r);
    });
    if (!models.length) throw new Error('没有可用的报表矩阵');

    if (models.length === 1) {
      const m = models[0].model;
      if (nameOverride) m.name = nameOverride;
      return { model: m, warnings: models[0].warnings, merged: false };
    }

    models.sort(function (a, b) {
      const ya = Math.max.apply(null, a.model.periods.map(function (p) { return parseInt(p, 10) || 0; }));
      const yb = Math.max.apply(null, b.model.periods.map(function (p) { return parseInt(p, 10) || 0; }));
      return ya - yb;
    });

    const periods = [], seen = {};
    models.forEach(function (r) {
      r.model.periods.forEach(function (per) { if (!seen[per]) { seen[per] = 1; periods.push(per); } });
    });
    periods.sort();

    const data = {};
    const rawMap = {};       // 与 data 同形：true = 该期该科目直接取自原表
    const warnings = [];
    const unmatched = [];
    const srcUnits = [];
    models.forEach(function (r) {
      warnings.push.apply(warnings, r.warnings);
      (r.model.unmatched || []).forEach(function (u) { if (unmatched.indexOf(u) < 0) unmatched.push(u); });
      (r.model.source && r.model.source.detail ? [r.model.source.detail] : []).forEach(function (x) { if (srcUnits.indexOf(x) < 0) srcUnits.push(x); });
      r.model.periods.forEach(function (per, i) {
        const pi = periods.indexOf(per);
        Object.keys(r.model.data).forEach(function (k) {
          const v = r.model.data[k][i];
          if (v !== null && v !== undefined) {
            (data[k] = data[k] || new Array(periods.length).fill(null))[pi] = v;
            if (r.model.rawMap && r.model.rawMap[k] && r.model.rawMap[k][i]) {
              (rawMap[k] = rawMap[k] || new Array(periods.length).fill(false))[pi] = true;
            }
          }
        });
      });
    });

    const model = {
      id: 'fin_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      type: 'financial',
      name: nameOverride || models[0].model.name,
      createdAt: Date.now(),
      unit: '元',
      periods: periods,
      data: data,
      rawMap: rawMap,
      unmatched: unmatched.slice(0, 30),
      source: {
        kind: 'pdf', label: '年报 PDF 解析（' + models.length + ' 份合并）',
        detail: srcUnits.length ? srcUnits.join('；') : 'PDF 报表数值已折算为元'
      },
      assumptions: null
    };
    model.assumptions = Fin.autoAssumptions(model);
    return { model: model, warnings: warnings, merged: true, sources: models.length };
  }

  return { supported: supported, extract: extract, buildModel: buildModel };
})();
