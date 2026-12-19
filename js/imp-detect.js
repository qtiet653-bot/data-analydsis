/* imp-detect.js — 文件类型识别：扩展名 + 魔数 + 内容嗅探（表格 / Excel / 结构化 / 文本 / PDF） */
window.Detect = (function () {
  'use strict';

  const LABEL = {
    csv: 'CSV 表格',
    tsv: 'TSV 表格',
    xlsx: 'Excel 工作簿',
    json: 'JSON 结构化数据',
    jsonl: 'JSON Lines',
    xml: 'XML 结构化数据',
    html: 'HTML 页面',
    pdf: 'PDF 文档',
    text: '纯文本',
    markdown: 'Markdown 文本',
    log: '日志文本',
    legacy: '旧版 Excel（不支持）',
    binary: '二进制文件',
    unknown: '未知类型'
  };

  const EXT = {
    csv: 'csv', tsv: 'tsv', tab: 'tsv',
    xlsx: 'xlsx', xlsm: 'xlsx',
    xls: 'legacy',
    json: 'json', jsonl: 'jsonl', ndjson: 'jsonl',
    xml: 'xml', rss: 'xml', atom: 'xml', svg: 'xml',
    htm: 'html', html: 'html',
    pdf: 'pdf',
    txt: 'text', text: 'text', log: 'log', md: 'markdown', markdown: 'markdown'
  };

  function extOf(name) {
    const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : '';
  }

  function labelOf(kind) { return LABEL[kind] || '未知类型'; }

  function isBinary(bytes) {
    if (!bytes || !bytes.length) return false;
    const n = Math.min(bytes.length, 800);
    let ctrl = 0;
    for (let i = 0; i < n; i++) {
      const b = bytes[i];
      if (b === 0) return true;
      if (b < 9 || (b > 13 && b < 32)) ctrl++;
    }
    return ctrl / n > 0.12;
  }

  function looksZip(bytes) {
    return bytes && bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4B;
  }

  function looksOle(bytes) {
    return bytes && bytes.length > 8 && bytes[0] === 0xD0 && bytes[1] === 0xCF &&
      bytes[2] === 0x11 && bytes[3] === 0xE0;
  }

  function looksPdf(bytes) {
    return bytes && bytes.length > 5 && bytes[0] === 0x25 && bytes[1] === 0x50 &&
      bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
  }

  /** 在文本里判断是否像固定分隔符的表格 */
  function sniffDelimited(text) {
    const lines = String(text || '').split(/\r?\n/).filter(function (l) { return l.trim() !== ''; }).slice(0, 12);
    if (lines.length < 2) return null;

    const candidates = [',', '\t', ';', '|'];
    let best = null;
    candidates.forEach(function (d) {
      const counts = lines.map(function (l) { return countOutsideQuotes(l, d); });
      const first = counts[0];
      if (first < 1) return;
      const same = counts.filter(function (c) { return c === first; }).length;
      const ratio = same / counts.length;
      if (ratio >= 0.8 && first >= 1) {
        const score = ratio * 100 + first;
        if (!best || score > best.score) best = { delimiter: d, cols: first + 1, ratio: ratio, score: score };
      }
    });
    return best;
  }

  function countOutsideQuotes(line, d) {
    let q = false, n = 0;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        if (q && line[i + 1] === '"') i++;
        else q = !q;
      } else if (c === d && !q) n++;
    }
    return n;
  }

  function sniffJSONL(text) {
    const lines = String(text || '').split(/\r?\n/).filter(function (l) { return l.trim() !== ''; }).slice(0, 6);
    if (lines.length < 2) return false;
    let ok = 0;
    lines.forEach(function (l) {
      const s = l.trim();
      if ((s[0] === '{' && s[s.length - 1] === '}') || (s[0] === '[' && s[s.length - 1] === ']')) {
        try { JSON.parse(s); ok++; } catch (e) { /* ignore */ }
      }
    });
    return ok >= Math.min(2, lines.length);
  }

  function sniffHTML(text) {
    const head = String(text || '').slice(0, 4096).toLowerCase();
    return /<html[\s>]|<!doctype\s+html|<body[\s>]|<table[\s>]/i.test(head);
  }

  /**
   * @param {{name:string, size?:number, headText?:string, bytes?:Uint8Array}} input
   * @returns {{kind, label, ext, delimiter?, reason}}
   */
  function of(input) {
    const name = input.name || '';
    const ext = extOf(name);
    const headText = input.headText || '';
    const bytes = input.bytes;

    if (looksPdf(bytes)) return { kind: 'pdf', label: LABEL.pdf, ext: 'pdf', reason: '文件头为 %PDF' };
    if (looksZip(bytes)) return { kind: 'xlsx', label: LABEL.xlsx, ext: 'xlsx', reason: '文件头为 ZIP（Office 容器）' };
    if (looksOle(bytes)) return { kind: 'legacy', label: LABEL.legacy, ext: 'xls', reason: '文件头为 OLE 复合文档（.xls 旧格式）' };
    if (isBinary(bytes)) return { kind: 'binary', label: LABEL.binary, ext: ext, reason: '包含大量不可打印字节' };

    if (ext === 'xlsx') return { kind: 'xlsx', label: LABEL.xlsx, ext: ext, reason: '扩展名 .xlsx' };
    if (ext === 'csv') return finish('csv', ext, '扩展名 .csv', ',');
    if (ext === 'tsv' || ext === 'tab') return finish('tsv', ext, '扩展名 .' + ext, '\t');
    if (ext === 'json') return { kind: 'json', label: LABEL.json, ext: ext, reason: '扩展名 .json' };
    if (ext === 'jsonl' || ext === 'ndjson') return { kind: 'jsonl', label: LABEL.jsonl, ext: ext, reason: '扩展名 .' + ext };
    if (ext === 'xml' || ext === 'rss' || ext === 'atom') return { kind: 'xml', label: LABEL.xml, ext: 'xml', reason: '扩展名 .' + ext };
    if (ext === 'pdf') return { kind: 'pdf', label: LABEL.pdf, ext: ext, reason: '扩展名 .pdf' };
    if (ext === 'htm' || ext === 'html') return { kind: 'html', label: LABEL.html, ext: ext, reason: '扩展名 .' + ext };

    const text = String(headText || '');
    const trimmed = text.replace(/^\ufeff/, '').trimStart();

    if (trimmed[0] === '{' || trimmed[0] === '[') {
      try {
        const obj = JSON.parse(trimmed.length > 200000 ? trimmed.slice(0, 200000) : trimmed);
        if (obj && typeof obj === 'object') return { kind: 'json', label: LABEL.json, ext: ext || 'json', reason: '内容以 { 或 [ 开头且可解析为 JSON' };
      } catch (e) {
        if (sniffJSONL(text)) return { kind: 'jsonl', label: LABEL.jsonl, ext: ext || 'jsonl', reason: '每行都是独立 JSON 对象' };
      }
      if (sniffJSONL(text)) return { kind: 'jsonl', label: LABEL.jsonl, ext: ext || 'jsonl', reason: '每行都是独立 JSON 对象' };
    }

    if (trimmed[0] === '<') {
      if (/^<\?xml/i.test(trimmed) || /^<([a-zA-Z_][\w.-]*)[\s>]/.test(trimmed)) {
        if (sniffHTML(text) && /<html|<body|<table/i.test(trimmed.slice(0, 2000))) {
          return { kind: 'html', label: LABEL.html, ext: ext || 'html', reason: '内容为 HTML 页面' };
        }
        return { kind: 'xml', label: LABEL.xml, ext: ext || 'xml', reason: '内容以 XML 声明或根元素开头' };
      }
    }

    const d = sniffDelimited(text);
    if (d && d.cols >= 2) {
      const kind = d.delimiter === '\t' ? 'tsv' : 'csv';
      return {
        kind: kind,
        label: d.delimiter === '\t' ? LABEL.tsv : LABEL.csv,
        ext: kind,
        delimiter: d.delimiter,
        reason: '前几行按「' + (d.delimiter === '\t' ? '制表符' : d.delimiter) + '」稳定分成 ' + d.cols + ' 列'
      };
    }

    if (ext === 'md' || ext === 'markdown') return { kind: 'markdown', label: LABEL.markdown, ext: ext, reason: '扩展名 .' + ext };
    if (ext === 'log') return { kind: 'log', label: LABEL.log, ext: ext, reason: '扩展名 .log' };
    if (ext === 'txt' || ext === 'text') return { kind: 'text', label: LABEL.text, ext: ext, reason: '扩展名 .' + ext };

    if (sniffHTML(text)) return { kind: 'html', label: LABEL.html, ext: ext || 'html', reason: '内容含 HTML 标记' };
    if (sniffJSONL(text)) return { kind: 'jsonl', label: LABEL.jsonl, ext: 'jsonl', reason: '每行都是独立 JSON 对象' };
    return { kind: 'text', label: LABEL.text, ext: ext || 'txt', reason: '未见表格或结构化特征，按纯文本处理' };
  }

  function finish(kind, ext, reason, delimiter) {
    return { kind: kind, label: LABEL[kind], ext: ext, delimiter: delimiter, reason: reason };
  }

  function kindClass(kind) {
    if (kind === 'xlsx') return 'xlsx';
    if (kind === 'json' || kind === 'jsonl' || kind === 'xml' || kind === 'html') return 'json';
    if (kind === 'pdf') return 'pdf';
    if (kind === 'text' || kind === 'markdown' || kind === 'log') return 'text';
    if (kind === 'csv' || kind === 'tsv') return 'table';
    return 'other';
  }

  function badge(kind) {
    if (kind === 'xlsx') return 'XLSX';
    if (kind === 'csv') return 'CSV';
    if (kind === 'tsv') return 'TSV';
    if (kind === 'json') return 'JSON';
    if (kind === 'jsonl') return 'JSONL';
    if (kind === 'xml') return 'XML';
    if (kind === 'html') return 'HTML';
    if (kind === 'pdf') return 'PDF';
    if (kind === 'markdown') return 'MD';
    if (kind === 'log') return 'LOG';
    return 'TXT';
  }

  return { of: of, labelOf: labelOf, extOf: extOf, sniffDelimited: sniffDelimited, kindClass: kindClass, badge: badge };
})();
