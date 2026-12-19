/* text.js — 文本类文件分析：篇幅、结构、词频与特征 */
window.TextAnalysis = (function () {
  'use strict';

  const STOP_CHARS = '的了是在和与及或也就都而及其这那有为对从到被把让给上下中一个不我你他她它我们你们他们'.split('');
  const STOP_BIGRAMS = { '我们': 1, '他们': 1, '可以': 1, '这个': 1, '那个': 1, '因为': 1, '所以': 1, '但是': 1, '如果': 1, '没有': 1, '已经': 1, '还是': 1, '就是': 1, '不是': 1, '什么': 1, '这些': 1, '那些': 1 };
  const STOP_WORDS = ('the a an and or but if then than that this these those is are was were be been being to of in on at for from with by as it its ' +
    'we you they he she i not no do does did have has had will would can could should may might must about into over after before under').split(' ');

  function count(re, s) {
    const m = String(s).match(re);
    return m ? m.length : 0;
  }

  function tokenize(text) {
    const counts = {};
    const cjkRuns = String(text).match(/[\u4e00-\u9fa5]{2,}/g) || [];
    cjkRuns.forEach(function (run) {
      for (let i = 0; i < run.length - 1; i++) {
        const a = run[i], b = run[i + 1];
        if (STOP_CHARS.indexOf(a) >= 0 || STOP_CHARS.indexOf(b) >= 0) continue;
        const w = a + b;
        if (STOP_BIGRAMS[w]) continue;
        counts[w] = (counts[w] || 0) + 1;
      }
    });
    const en = String(text).toLowerCase().match(/[a-z][a-z'-]{2,}/g) || [];
    en.forEach(function (w) {
      if (STOP_WORDS.indexOf(w) >= 0) return;
      counts[w] = (counts[w] || 0) + 1;
    });
    return Object.keys(counts).map(function (w) { return { w: w, n: counts[w] }; })
      .filter(function (x) { return x.n >= 2; })
      .sort(function (a, b) { return b.n - a.n || a.w.localeCompare(b.w); });
  }

  function analyze(text, name) {
    const src = String(text || '').replace(/^\ufeff/, '');
    const chars = src.length;
    const charsNoSpace = src.replace(/\s/g, '').length;
    const lines = src.split(/\r\n|\n|\r/);
    const nonEmptyLines = lines.filter(function (l) { return l.trim() !== ''; });
    const cjk = count(/[\u4e00-\u9fa5]/g, src);
    const latinWords = count(/[A-Za-z][A-Za-z'-]*/g, src);

    const paras = src.split(/\n\s*\n/).filter(function (p) { return p.trim() !== ''; });
    const sentences = src.split(/[。！？!?；;]+/).filter(function (s) { return s.trim().length > 0; });
    const longestLine = nonEmptyLines.reduce(function (a, l) { return Math.max(a, l.length); }, 0);

    const words = tokenize(src);
    const uniqueWords = words.length;

    const levels = {
      ERROR: count(/\b(ERROR|ERR|FATAL|CRITICAL)\b/g, src),
      WARN: count(/\b(WARN|WARNING)\b/g, src),
      INFO: count(/\bINFO\b/g, src),
      DEBUG: count(/\bDEBUG\b/g, src)
    };
    const levelTotal = levels.ERROR + levels.WARN + levels.INFO + levels.DEBUG;

    const features = {
      urls: count(/https?:\/\/[^\s)>\]]+/g, src),
      emails: count(/[\w.+-]+@[\w-]+\.[\w.-]+/g, src),
      dates: count(/\b\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?/g, src),
      numbers: count(/(?<![\w.])\d+(?:\.\d+)?/g, src),
      headings: (src.match(/^#{1,6}\s+\S/gm) || []).length,
      bullets: (src.match(/^\s*([-*+]|\d+\.)\s+\S/gm) || []).length,
      codeFences: Math.floor(count(/```/g, src) / 2),
      blankRate: lines.length ? (lines.length - nonEmptyLines.length) / lines.length : 0
    };

    const avgSentence = sentences.length ? sentences.reduce(function (a, s) { return a + s.trim().length; }, 0) / sentences.length : 0;
    const insights = [];

    insights.push({
      head: '篇幅',
      text: '共 ' + Kit.fmtInt(chars) + ' 个字符（不含空白 ' + Kit.fmtInt(charsNoSpace) + '），' + Kit.fmtInt(lines.length) + ' 行、' +
        Kit.fmtInt(paras.length) + ' 个段落、约 ' + Kit.fmtInt(sentences.length) + ' 句；平均句长 ' + avgSentence.toFixed(1) +
        ' 字，最长一行 ' + Kit.fmtInt(longestLine) + ' 字。'
    });

    if (cjk || latinWords) {
      const lang = cjk >= latinWords * 2 ? '中文为主' : (latinWords > cjk * 2 ? '英文为主' : '中英混排');
      insights.push({
        head: '语言构成',
        text: '汉字 ' + Kit.fmtInt(cjk) + ' 个、英文词 ' + Kit.fmtInt(latinWords) + ' 个，判断为' + lang + '；' +
          (cjk ? '中文按二元词统计（未分词），' : '') + '共 ' + Kit.fmtInt(uniqueWords) + ' 个重复出现的词形。'
      });
    }

    if (words.length) {
      const top = words.slice(0, 5).map(function (x) { return '「' + x.w + '」×' + x.n; }).join('、');
      insights.push({
        head: '高频词',
        text: '出现最多的是 ' + top + '。' + (words[0].n / Math.max(1, nonEmptyLines.length) > 1.5 ?
          '头名词的密度偏高，主题集中。' : '词频分布较平，主题相对分散。')
      });
    }

    if (levelTotal >= 3) {
      const errRate = levels.ERROR / levelTotal;
      insights.push({
        head: '日志级别',
        text: '识别到 ' + Kit.fmtInt(levelTotal) + ' 条带级别的日志：ERROR ' + levels.ERROR + '、WARN ' + levels.WARN +
          '、INFO ' + levels.INFO + '、DEBUG ' + levels.DEBUG + '。' +
          (levels.ERROR ? '错误占比 ' + Kit.fmtPct(errRate, 1) + '，建议先按错误行定位。' : '没有发现 ERROR 级别记录。')
      });
    }

    const structural = [];
    if (features.headings) structural.push('Markdown 标题 ' + features.headings + ' 个');
    if (features.bullets) structural.push('列表项 ' + features.bullets + ' 个');
    if (features.codeFences) structural.push('代码块 ' + features.codeFences + ' 段');
    if (features.urls) structural.push('链接 ' + features.urls + ' 条');
    if (features.emails) structural.push('邮箱 ' + features.emails + ' 个');
    if (features.dates) structural.push('日期 ' + features.dates + ' 处');
    if (features.numbers) structural.push('数字 ' + Kit.fmtInt(features.numbers) + ' 个');
    if (structural.length) {
      insights.push({
        head: '可提取信息',
        text: '文中包含 ' + structural.join('、') + '；空行占比 ' + Kit.fmtPct(features.blankRate, 1) + '。' +
          (features.dates && features.numbers ? '这些内容可以进一步做成时间线或指标表。' : '')
      });
    }

    const sample = nonEmptyLines.slice(0, 30);

    return {
      chars: chars,
      charsNoSpace: charsNoSpace,
      cjk: cjk,
      latinWords: latinWords,
      lines: lines.length,
      nonEmpty: nonEmptyLines.length,
      paragraphs: paras.length,
      sentences: sentences.length,
      avgSentence: avgSentence,
      longestLine: longestLine,
      uniqueWords: uniqueWords,
      topWords: words.slice(0, 10),
      levels: levels,
      features: features,
      blankRate: features.blankRate,
      insights: insights,
      sample: sample,
      charts: words.length ? [{
        type: 'hbar',
        title: '高频词 Top 10',
        caption: '中文按相邻两字切分（未分词），已过滤常见虚词',
        labels: words.slice(0, 10).map(function (x) { return x.w; }),
        series: [{ name: '出现次数', data: words.slice(0, 10).map(function (x) { return x.n; }) }]
      }] : []
    };
  }

  function toMarkdown(fileName, kindLabel, r) {
    const lines = [];
    lines.push('# ' + fileName + ' 文本分析');
    lines.push('');
    lines.push('- 文件类型：' + kindLabel);
    lines.push('- 规模：' + Kit.fmtInt(r.chars) + ' 字符 / ' + Kit.fmtInt(r.lines) + ' 行 / ' + Kit.fmtInt(r.paragraphs) + ' 段');
    lines.push('');
    lines.push('## 主要结论');
    lines.push('');
    r.insights.forEach(function (it) { lines.push('- **' + it.head + '**：' + it.text); });
    if (r.topWords.length) {
      lines.push('');
      lines.push('## 高频词');
      lines.push('');
      r.topWords.forEach(function (w, i) { lines.push((i + 1) + '. ' + w.w + ' — ' + w.n + ' 次'); });
    }
    lines.push('');
    lines.push('## 内容摘录（前 30 行）');
    lines.push('');
    lines.push('```');
    lines.push(r.sample.join('\n'));
    lines.push('```');
    lines.push('');
    lines.push('> 由 Insight 在本机解析生成，数据未经上传。');
    return lines.join('\n');
  }

  return { analyze: analyze, toMarkdown: toMarkdown };
})();
