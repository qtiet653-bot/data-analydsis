/* export.js — 导出工具
 *
 * 三类能力：
 *   1. 表格 → CSV（带 BOM，Excel 打开中文不乱码）
 *   2. 图表 spec → 结构化表格（所有图形都能还原成可计算的数字）
 *   3. 报告 → Markdown / Word
 */
window.Export = (function () {
  'use strict';

  /* ================= 基础 ================= */

  function escCell(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') {
      if (!isFinite(v)) return '';
      return String(v);
    }
    var s = String(v);
    if (/^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(s) &&
        !/^-\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(s)) s = "'" + s;
    if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function toCSV(columns, rows) {
    var out = [(columns || []).map(escCell).join(',')];
    (rows || []).forEach(function (r) { out.push((r || []).map(escCell).join(',')); });
    return out.join('\r\n');
  }

  function save(filename, content, mime, bom) {
    try {
      var parts = bom ? ['\ufeff', content] : [content];
      var blob = new Blob(parts, { type: (mime || 'text/plain') + ';charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
      return true;
    } catch (e) {
      return false;
    }
  }

  function safeName(s) {
    return String(s || '导出').replace(/[\\/:*?"<>|\r\n]/g, '-').slice(0, 60);
  }

  function csv(filename, columns, rows) {
    return save(safeName(filename) + '.csv', toCSV(columns, rows), 'text/csv', true);
  }

  function text(filename, content, ext, mime) {
    return save(safeName(filename) + '.' + (ext || 'txt'), content, mime || 'text/plain', false);
  }

  /* 多段数据合成一个 CSV：每段前加一行标题，便于 Excel 里分块查看 */
  function blocks(filename, list) {
    var lines = [];
    (list || []).forEach(function (b, i) {
      if (!b) return;
      if (i > 0) lines.push('');
      lines.push(escCell('## ' + b.title));
      if (b.note) lines.push(escCell('# ' + b.note));
      lines.push(toCSV(b.columns, b.rows));
    });
    return save(safeName(filename) + '.csv', lines.join('\r\n'), 'text/csv', true);
  }

  /* ================= 图表 → 表格 ================= */

  function pctName(name, on) { return on ? name + '（%）' : name; }

  function num(v, pct) {
    if (v === null || v === undefined || typeof v !== 'number' || !isFinite(v)) return null;
    return pct ? +(v * 100).toFixed(4) : +v.toFixed(6);
  }

  /** 任意图表 spec → { columns, rows } */
  function chartTable(spec) {
    if (!spec) return null;
    var t = spec.type || 'line';

    if (t === 'pie') {
      var items = spec.items || [];
      var total = items.reduce(function (a, b) { return a + (typeof b.value === 'number' ? b.value : 0); }, 0);
      return {
        columns: ['分组', '数值', '占比（%）'],
        rows: items.map(function (it) {
          return [it.name, num(it.value, false),
            total ? +((it.value / total) * 100).toFixed(2) : null];
        })
      };
    }

    if (t === 'radar') {
      var series = spec.series || [];
      return {
        columns: ['维度'].concat(series.map(function (s) { return s.name; })),
        rows: (spec.indicators || []).map(function (ind, i) {
          return [ind.name].concat(series.map(function (s) { return num(s.values[i], false); }));
        })
      };
    }

    if (t === 'scatter') {
      return {
        columns: [spec.xName || 'X', spec.yName || 'Y', '分组'],
        rows: (spec.points || []).map(function (p) { return [p.x, p.y, p.label || p.name || '']; })
      };
    }

    if (t === 'band') {
      return {
        columns: ['指标', '本公司', 'P25', '中位数', 'P75', '分位'],
        rows: (spec.rows || []).map(function (r) {
          return [r.label, num(r.value, false), num(r.p25, false), num(r.median, false), num(r.p75, false),
            r.percentile === null || r.percentile === undefined ? null : +r.percentile.toFixed(1)];
        })
      };
    }

    // line / bar / hbar
    var cats = spec.categories || [];
    var ss = spec.series || [];
    var pct = !!spec.percent;
    return {
      columns: [spec.xName || '分类'].concat(ss.map(function (s) { return pctName(s.name, pct); })),
      rows: cats.map(function (c, i) {
        return [c].concat(ss.map(function (s) { return num(s.data[i], pct); }));
      })
    };
  }

  function chartCSV(filename, spec, sub) {
    var tb = chartTable(spec);
    if (!tb) return false;
    return csv(filename, tb.columns, tb.rows);
  }

  /** 多次调用 chartCSV 合成一条 CSV */
  function chartsCSV(filename, items, valuationStatus) {
    var list = [];
    (items || []).forEach(function (it) {
      if (!it || !it.spec) return;
      var tb = chartTable(it.spec);
      if (!tb) return;
      list.push({ title: it.title, columns: tb.columns, rows: tb.rows });
    });
    if (valuationStatus) list.push({title:'估值状态',columns:['项目','取值'],rows:valuationStatus});
    if (!list.length) return false;
    return blocks(filename, list);
  }

  /* ================= 图表 → SVG / 图片 ================= */

  /** 把页面里的 svg 变成可下载的 svg 文件（样式内联，脱离页面也能看） */
  function chartSVG(filename, container) {
    var svg = container && container.querySelector ? container.querySelector('svg') : null;
    if (!svg) return false;
    var clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('style', 'background:#fff;font-family:-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif');
    var w = svg.getAttribute('width'), h = svg.getAttribute('height');
    if (w && h) {
      clone.setAttribute('width', w);
      clone.setAttribute('height', h);
    }
    var xml = new XMLSerializer().serializeToString(clone);
    return text(filename, '<?xml version="1.0" encoding="UTF-8"?>\n' + xml, 'svg', 'image/svg+xml');
  }

  /* ================= 报告 → Markdown / Word ================= */

  function markdown(title, meta, sections, footer) {
    var md = '# ' + title + '\n\n';
    (meta || []).forEach(function (m) { md += '- ' + m + '\n'; });
    md += '\n';
    (sections || []).forEach(function (sec) {
      md += '## ' + sec.title + '\n\n';
      (sec.paras || []).forEach(function (p) { md += p + '\n\n'; });
    });
    if (footer) md += '---\n\n> ' + footer + '\n';
    return md;
  }

  function escHtml(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /** Word 能直接打开的 HTML（.doc） */
  function wordHTML(title, meta, sections, footer) {
    var css = ''
      + 'body{font-family:"Microsoft YaHei","PingFang SC",serif;font-size:10.5pt;color:#1D2939;line-height:1.75;}'
      + 'h1{font-size:17pt;font-weight:700;margin:0 0 6pt;}'
      + '.meta{font-size:9pt;color:#667085;margin-bottom:14pt;padding-bottom:8pt;border-bottom:1pt solid #E4E7EC;}'
      + 'h2{font-size:12pt;font-weight:700;margin:16pt 0 6pt;color:#101828;}'
      + 'p{margin:0 0 8pt;text-align:justify;}'
      + '.foot{font-size:8.5pt;color:#98A2B3;margin-top:16pt;border-top:1pt solid #E4E7EC;padding-top:8pt;}';

    var html = '<html xmlns:o="urn:schemas-microsoft-com:office:office" '
      + 'xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">'
      + '<head><meta charset="utf-8"><title>' + escHtml(title) + '</title>'
      + '<style>' + css + '</style></head><body>'
      + '<h1>' + escHtml(title) + '</h1>'
      + '<div class="meta">' + (meta || []).map(escHtml).join(' ｜ ') + '</div>';

    (sections || []).forEach(function (sec) {
      html += '<h2>' + escHtml(sec.title) + '</h2>';
      (sec.paras || []).forEach(function (p) { html += '<p>' + escHtml(p) + '</p>'; });
    });
    if (footer) html += '<div class="foot">' + escHtml(footer) + '</div>';
    html += '</body></html>';
    return html;
  }

  function scenario(filename,content,ext) {
    if(!['csv','md','json'].includes(ext))return false;
    const mime={csv:'text/csv',md:'text/markdown',json:'application/json'}[ext];
    return save(safeName(filename)+'.'+ext,content,mime,ext==='csv');
  }

  return {
    scenario,
    escCell: escCell,
    toCSV: toCSV,
    csv: csv,
    text: text,
    blocks: blocks,
    chartTable: chartTable,
    chartCSV: chartCSV,
    chartsCSV: chartsCSV,
    chartSVG: chartSVG,
    markdown: markdown,
    wordHTML: wordHTML,
    safeName: safeName
  };
})();
