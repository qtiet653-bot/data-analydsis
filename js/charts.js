/* charts.js — 轻量 SVG 图表渲染（折线 / 柱状 / 条形 / 环形 / 散点 / 直方图） */
window.Charts = (function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const PALETTE = ['#4E5BF2', '#FF8A3D', '#14B8A6', '#8B5CF6', '#F43F5E', '#0EA5E9', '#EAB308', '#64748B', '#EC4899', '#10B981'];
  const F = window.DataUtil;

  function el(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    if (parent) parent.appendChild(n);
    return n;
  }

  function fmtTick(v) {
    if (v === 0) return '0';
    const a = Math.abs(v);
    if (a >= 1e8) return F.formatNum(v / 1e8) + '亿';
    if (a >= 1e4) return F.formatNum(v / 1e4) + '万';
    if (a >= 1000) return F.formatNum(v);
    if (a < 1 && a > 0) return (v).toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
    return F.formatNum(v);
  }

  function fmtAxis(v, pct) {
    if (pct) {
      const p = v * 100;
      return (Math.abs(p) < 1 && p !== 0 ? p.toFixed(2) : p.toFixed(1)) + '%';
    }
    return fmtTick(v);
  }

  function fmtVal(v, pct) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    if (pct) return (v * 100).toFixed(2) + '%';
    return F.formatNum(v);
  }

  function niceNum(range, round) {
    const exp = Math.floor(Math.log10(range || 1));
    const f = (range || 1) / Math.pow(10, exp);
    let nf;
    if (round) {
      if (f < 1.5) nf = 1; else if (f < 3) nf = 2; else if (f < 7) nf = 5; else nf = 10;
    } else {
      if (f <= 1) nf = 1; else if (f <= 2) nf = 2; else if (f <= 5) nf = 5; else nf = 10;
    }
    return nf * Math.pow(10, exp);
  }

  function niceScale(min, max, maxTicks) {
    if (!isFinite(min) || !isFinite(max)) { min = 0; max = 1; }
    if (min === max) { min = min - 1; max = max + 1; }
    const range = niceNum(max - min, false);
    const step = niceNum(range / Math.max(2, (maxTicks || 5) - 1), true);
    const nMin = Math.floor(min / step) * step;
    const nMax = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = nMin; v <= nMax + step * 0.5; v += step) ticks.push(+v.toFixed(10));
    return { min: nMin, max: nMax, step: step, ticks: ticks };
  }

  function smoothPath(pts) {
    if (!pts.length) return '';
    if (pts.length === 1) return 'M' + pts[0][0] + ',' + pts[0][1];
    let d = 'M' + pts[0][0].toFixed(2) + ',' + pts[0][1].toFixed(2);
    const t = 0.16;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2] || p2;
      const c1x = p1[0] + (p2[0] - p0[0]) * t;
      const c1y = p1[1] + (p2[1] - p0[1]) * t;
      const c2x = p2[0] - (p3[0] - p1[0]) * t;
      const c2y = p2[1] - (p3[1] - p1[1]) * t;
      d += ' C' + c1x.toFixed(2) + ',' + c1y.toFixed(2) + ' ' + c2x.toFixed(2) + ',' + c2y.toFixed(2) + ' ' + p2[0].toFixed(2) + ',' + p2[1].toFixed(2);
    }
    return d;
  }

  function truncate(s, n) {
    s = String(s);
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  /* ---------------- 主渲染 ---------------- */

  function render(container, spec) {
    container._spec = spec;
    container.innerHTML = '';
    container.classList.add('chart-box');
    if (!spec) return;
    const w = container.clientWidth || 640;
    if (w < 60) return;
    draw(container, spec, w);
    if (!container._ro) {
      let last = w, timer = null;
      container._ro = new ResizeObserver(function () {
        const nw = container.clientWidth;
        if (Math.abs(nw - last) < 10) return;
        last = nw;
        clearTimeout(timer);
        timer = setTimeout(function () {
          if (container._spec) render(container, container._spec);
        }, 160);
      });
      container._ro.observe(container);
    }
  }

  function draw(container, spec, W) {
    const H = spec.height || (spec.type === 'pie' ? 300 : 292);
    const svg = el('svg', {
      width: W, height: H, viewBox: '0 0 ' + W + ' ' + H,
      class: 'chart-svg', role: 'img'
    });
    container.appendChild(svg);

    const tip = document.createElement('div');
    tip.className = 'chart-tip';
    container.appendChild(tip);

    if (spec.type === 'pie') drawPie(svg, spec, W, H, tip, container);
    else if (spec.type === 'radar') drawRadar(svg, spec, W, H, tip);
    else if (spec.type === 'scatter') drawScatter(svg, spec, W, H, tip);
    else if (spec.type === 'band') drawBand(svg, spec, W, H, tip);
    else if (spec.type === 'hbar') drawBar(svg, spec, W, H, tip, true);
    else if (spec.type === 'bar') drawBar(svg, spec, W, H, tip, false);
    else drawLine(svg, spec, W, H, tip);
  }

  /* ---------------- 坐标辅助 ---------------- */

  function computeScale(spec, keys) {
    let min = Infinity, max = -Infinity;
    spec.series.forEach(function (s) {
      s.data.forEach(function (v) {
        if (typeof v === 'number' && isFinite(v)) {
          if (v < min) min = v;
          if (v > max) max = v;
        }
      });
    });
    if (min === Infinity) { min = 0; max = 1; }
    if (spec.type === 'bar' && min > 0) min = 0;
    if (min > 0) min = 0;
    return niceScale(min, max, 5);
  }

  function axisAndGrid(svg, spec, W, H, m, scale, showRight) {
    const plotW = W - m.l - m.r;
    const plotH = H - m.t - m.b;
    const g = el('g', {}, svg);

    scale.ticks.forEach(function (t) {
      const y = m.t + plotH - (t - scale.min) / (scale.max - scale.min) * plotH;
      el('line', { x1: m.l, x2: m.l + plotW, y1: y, y2: y, stroke: '#EDEFF5', 'stroke-width': t === 0 ? 1.2 : 1 }, g);
      el('text', {
        x: m.l - 10, y: y + 4, 'text-anchor': 'end',
        fill: '#98A2B3', 'font-size': '11', 'font-family': 'inherit', text: fmtAxis(t, spec.percent)
      }, g);
    });
    return { g: g, plotW: plotW, plotH: plotH };
  }

  function xLabels(svg, cats, xOf, m, H, maxLabels) {
    const g = el('g', {}, svg);
    const n = cats.length;
    const max = maxLabels || Math.max(3, Math.floor((W_of(svg) - m.l - m.r) / 62));
    const step = Math.max(1, Math.ceil(n / max));
    const idx = [];
    for (let i = 0; i < n; i += step) idx.push(i);
    if (idx.length && idx[idx.length - 1] !== n - 1) {
      if (n - 1 - idx[idx.length - 1] < step * 0.62) idx.pop();
      idx.push(n - 1);
    }
    idx.forEach(function (i) {
      el('text', {
        x: xOf(i), y: H - m.b + 20, 'text-anchor': 'middle',
        fill: '#98A2B3', 'font-size': '11', 'font-family': 'inherit',
        text: truncate(cats[i], 12)
      }, g);
    });
    return g;
  }

  function W_of(svg) { return parseFloat(svg.getAttribute('width')); }

  function legend(svg, series, W, top) {
    const g = el('g', {}, svg);
    let x = 0;
    const items = [];
    series.forEach(function (s, i) {
      const label = s.name;
      const width = Math.min(160, 16 + label.length * 11.5);
      items.push({ label: label, w: width, color: s.color || PALETTE[i % PALETTE.length] });
    });
    const total = items.reduce(function (a, it) { return a + it.w + 14; }, 0);
    x = Math.max(0, (W - total) / 2);
    items.forEach(function (it) {
      el('rect', { x: x, y: top - 8, width: 9, height: 9, rx: 2.5, fill: it.color }, g);
      el('text', { x: x + 14, y: top, fill: '#667085', 'font-size': '11.5', 'font-family': 'inherit', text: it.label }, g);
      x += it.w + 14;
    });
  }

  /* ---------------- 折线 / 面积图 ---------------- */

  function drawLine(svg, spec, W, H, tip) {
    const hasLegend = spec.series.length > 1;
    const m = { l: 58, r: 22, t: hasLegend ? 40 : 20, b: 36 };
    const scale = computeScale(spec);
    const ax = axisAndGrid(svg, spec, W, H, m, scale);
    const plotW = ax.plotW, plotH = ax.plotH;
    const cats = spec.categories || [];
    const n = cats.length;
    const xOf = function (i) { return n <= 1 ? m.l + plotW / 2 : m.l + (i / (n - 1)) * plotW; };
    const yOf = function (v) { return m.t + plotH - (v - scale.min) / (scale.max - scale.min) * plotH; };

    // 均值±标准差 区间
    if (spec.bands && spec.bands.length) {
      const b = spec.bands[0];
      const y1 = yOf(b.mean + 2 * b.std), y2 = yOf(b.mean - 2 * b.std);
      el('rect', { x: m.l, y: Math.max(m.t, y1), width: plotW, height: Math.min(plotH, y2 - y1), fill: '#4E5BF2', opacity: 0.06 }, svg);
      el('line', { x1: m.l, x2: m.l + plotW, y1: yOf(b.mean), y2: yOf(b.mean), stroke: '#4E5BF2', 'stroke-width': 1.2, 'stroke-dasharray': '5 4', opacity: 0.55 }, svg);
      el('text', { x: m.l + plotW - 4, y: yOf(b.mean) - 6, 'text-anchor': 'end', fill: '#4E5BF2', 'font-size': '10', 'font-family': 'inherit', opacity: 0.8, text: '均值 ' + fmtAxis(b.mean, spec.percent) }, svg);
    }

    xLabels(svg, cats, xOf, m, H);

    spec.series.forEach(function (s, si) {
      const color = s.color || PALETTE[si % PALETTE.length];
      const pts = [];
      s.data.forEach(function (v, i) {
        if (typeof v === 'number' && isFinite(v)) pts.push([xOf(i), yOf(v), i, v]);
      });
      if (!pts.length) return;
      const d = smoothPath(pts.map(function (p) { return [p[0], p[1]]; }));
      if (spec.area !== false) {
        const areaD = d + ' L' + pts[pts.length - 1][0].toFixed(2) + ',' + (m.t + plotH) + ' L' + pts[0][0].toFixed(2) + ',' + (m.t + plotH) + ' Z';
        const gradId = 'grad_' + Math.random().toString(36).slice(2, 8);
        const defs = el('defs', {}, svg);
        const lg = el('linearGradient', { id: gradId, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
        el('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': 0.22 }, lg);
        el('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': 0.01 }, lg);
        el('path', { d: areaD, fill: 'url(#' + gradId + ')', class: 'chart-area' }, svg);
      }
      el('path', {
        d: d, fill: 'none', stroke: color, 'stroke-width': 2.2,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round'
      }, svg);

      // 末点强调
      const lastP = pts[pts.length - 1];
      el('circle', { cx: lastP[0], cy: lastP[1], r: 3.6, fill: '#fff', stroke: color, 'stroke-width': 2.4 }, svg);
    });

    // 拟合趋势线
    if (spec.fitLine && spec.fitLine.slope !== undefined) {
      const f = spec.fitLine;
      const y1 = yOf(f.intercept + f.slope * f.from);
      const y2 = yOf(f.intercept + f.slope * f.to);
      el('line', {
        x1: xOf(f.from), y1: y1, x2: xOf(f.to), y2: y2,
        stroke: '#98A2B3', 'stroke-width': 1.4, 'stroke-dasharray': '6 5', opacity: 0.85
      }, svg);
    }

    // 标注点
    (spec.annotations || []).forEach(function (a) {
      const list = spec.series[0].data;
      const v = list[a.idx];
      if (typeof v !== 'number') return;
      const cx = xOf(a.idx), cy = yOf(v);
      const color = a.anomaly ? '#F04438' : '#4E5BF2';
      const avg = spec.series[0].data.filter(function (x) { return typeof x === 'number'; });
      const mean = avg.reduce(function (p, q) { return p + q; }, 0) / (avg.length || 1);
      const below = v < mean;
      if (a.anomaly) {
        el('circle', { cx: cx, cy: cy, r: 9, fill: '#F04438', opacity: 0.12 }, svg);
        el('circle', { cx: cx, cy: cy, r: 4.6, fill: '#fff', stroke: color, 'stroke-width': 2.4 }, svg);
      } else {
        el('circle', { cx: cx, cy: cy, r: 3.4, fill: color }, svg);
      }
      if (a.label) {
        const anchor = cx > W * 0.8 ? 'end' : 'middle';
        el('text', {
          x: anchor === 'end' ? cx - 6 : cx, y: below ? cy + 18 : cy - 11, 'text-anchor': anchor,
          fill: color, 'font-size': '10.5', 'font-family': 'inherit', 'font-weight': 600, text: a.label
        }, svg);
      }
    });

    // 交互层
    const hover = el('g', { opacity: 0 }, svg);
    const vline = el('line', { y1: m.t, y2: m.t + plotH, stroke: '#C7CEE0', 'stroke-width': 1, 'stroke-dasharray': '4 3' }, hover);
    const dots = spec.series.map(function (s, i) {
      return el('circle', { r: 4.2, fill: '#fff', stroke: s.color || PALETTE[i % PALETTE.length], 'stroke-width': 2.4 }, hover);
    });
    const hit = el('rect', { x: m.l, y: m.t, width: plotW, height: plotH, fill: 'transparent', style: 'cursor:crosshair' }, svg);

    function onMove(ev) {
      const rect = svg.getBoundingClientRect();
      const px = ev.clientX - rect.left;
      let idx = Math.round((px - m.l) / (plotW || 1) * (n - 1));
      idx = Math.max(0, Math.min(n - 1, idx));
      hover.setAttribute('opacity', 1);
      const x = xOf(idx);
      vline.setAttribute('x1', x); vline.setAttribute('x2', x);
      spec.series.forEach(function (s, i) {
        const v = s.data[idx];
        if (typeof v === 'number' && isFinite(v)) {
          dots[i].setAttribute('cx', x);
          dots[i].setAttribute('cy', yOf(v));
          dots[i].setAttribute('opacity', 1);
        } else dots[i].setAttribute('opacity', 0);
      });
      tip.innerHTML = '<div class="tip-head">' + cats[idx] + '</div>' + spec.series.map(function (s, i) {
        const v = s.data[idx];
        return '<div class="tip-row"><span class="tip-dot" style="background:' + (s.color || PALETTE[i % PALETTE.length]) + '"></span>' +
          '<span class="tip-name">' + s.name + '</span><span class="tip-val">' + fmtVal(v, spec.percent) + '</span></div>';
      }).join('');
      tip.style.opacity = 1;
      const tw = tip.offsetWidth || 160;
      let left = x + 14;
      if (left + tw > W - 8) left = x - tw - 14;
      tip.style.left = left + 'px';
      tip.style.top = Math.max(4, m.t + 6) + 'px';
    }

    hit.addEventListener('mousemove', onMove);
    hit.addEventListener('mouseleave', function () {
      hover.setAttribute('opacity', 0);
      tip.style.opacity = 0;
    });

    if (hasLegend) legend(svg, spec.series, W, 20);
  }

  /* ---------------- 柱状 / 条形 ---------------- */

  function drawBar(svg, spec, W, H, tip, horizontal) {
    const hasLegend = spec.series.length > 1;
    const cats = spec.categories || [];
    const n = cats.length;

    if (horizontal) {
      const m = { l: Math.min(140, Math.max(70, Math.max.apply(null, cats.map(function (c) { return String(c).length; })) * 12 + 16)), r: 58, t: 16, b: 26 };
      const plotW = W - m.l - m.r, plotH = H - m.t - m.b;
      let max = 0;
      spec.series.forEach(function (s) { s.data.forEach(function (v) { if (typeof v === 'number' && v > max) max = v; }); });
      const rowH = plotH / Math.max(1, n);
      const barH = Math.min(22, rowH * 0.62);
      cats.forEach(function (c, i) {
        const y = m.t + i * rowH + (rowH - barH) / 2;
        el('text', { x: m.l - 10, y: y + barH / 2 + 4, 'text-anchor': 'end', fill: '#667085', 'font-size': '11.5', 'font-family': 'inherit', text: truncate(c, 12) }, svg);
        el('rect', { x: m.l, y: y, width: plotW, height: barH, rx: 4, fill: '#F4F6FA' }, svg);
        const v = spec.series[0].data[i];
        const wpx = max ? Math.max(2, (v / max) * plotW) : 0;
        const r = el('rect', { x: m.l, y: y, width: 0, height: barH, rx: 4, fill: spec.series[0].color || PALETTE[0] }, svg);
        r.style.transition = 'width 700ms cubic-bezier(.4,0,.2,1) ' + (i * 40) + 'ms';
        requestAnimationFrame(function () { r.setAttribute('width', wpx); });
        el('text', {
          x: m.l + wpx + 8, y: y + barH / 2 + 4, fill: '#344054', 'font-size': '11', 'font-weight': 600,
          'font-family': 'inherit', text: fmtVal(v, spec.percent)
        }, svg);
        const hit = el('rect', { x: m.l, y: m.t + i * rowH, width: plotW, height: rowH, fill: 'transparent' }, svg);
        hit.addEventListener('mouseenter', function () {
          r.setAttribute('opacity', 0.82);
          tip.innerHTML = '<div class="tip-head">' + c + '</div><div class="tip-row"><span class="tip-name">' + spec.series[0].name + '</span><span class="tip-val">' + fmtVal(v, spec.percent) + '</span></div>';
          tip.style.opacity = 1;
          tip.style.left = Math.min(W - 170, m.l + 20) + 'px';
          tip.style.top = (y - 6) + 'px';
        });
        hit.addEventListener('mouseleave', function () {
          r.setAttribute('opacity', 1);
          tip.style.opacity = 0;
        });
      });
      return;
    }

    const m = { l: 58, r: 22, t: hasLegend ? 40 : 22, b: 38 };
    const scale = computeScale(spec);
    const ax = axisAndGrid(svg, spec, W, H, m, scale);
    const plotW = ax.plotW, plotH = ax.plotH;
    const yOf = function (v) { return m.t + plotH - (v - scale.min) / (scale.max - scale.min) * plotH; };
    const nSer = spec.series.length;
    const slot = plotW / Math.max(1, n);
    const gap = Math.min(14, slot * 0.22);
    const groupW = slot - gap;
    const barW = Math.max(3, Math.min(38, groupW / nSer - (nSer > 1 ? 3 : 0)));

    xLabels(svg, cats, function (i) { return m.l + slot * i + slot / 2; }, m, H);

    spec.series.forEach(function (s, si) {
      const color = s.color || PALETTE[si % PALETTE.length];
      s.data.forEach(function (v, i) {
        if (typeof v !== 'number' || !isFinite(v)) return;
        const x = m.l + slot * i + gap / 2 + si * (barW + 3) + (nSer > 1 ? (groupW - (barW * nSer + 3 * (nSer - 1))) / 2 : (groupW - barW) / 2);
        const y0 = yOf(Math.max(0, scale.min));
        const y1 = yOf(v);
        const h = Math.abs(y0 - y1) || 1;
        const g = el('g', { class: 'bar-g' }, svg);
        const r = el('rect', {
          x: x, y: v >= 0 ? y1 : y0, width: barW, height: h, rx: Math.min(4, barW / 2),
          fill: color, opacity: nSer > 1 ? 0.95 : 1
        }, g);
        if (spec.valueLabels && nSer === 1 && n <= 12) {
          el('text', {
            x: x + barW / 2, y: y1 - 7, 'text-anchor': 'middle', fill: '#475467',
            'font-size': '10.5', 'font-weight': 600, 'font-family': 'inherit', text: fmtAxis(v, spec.percent)
          }, g);
        }
        const hit = el('rect', { x: m.l + slot * i, y: m.t, width: slot, height: plotH, fill: 'transparent' }, svg);
        hit.addEventListener('mouseenter', function () {
          r.setAttribute('opacity', 0.75);
          tip.innerHTML = '<div class="tip-head">' + cats[i] + '</div>' + spec.series.map(function (ss, k) {
            return '<div class="tip-row"><span class="tip-dot" style="background:' + (ss.color || PALETTE[k % PALETTE.length]) + '"></span><span class="tip-name">' + ss.name + '</span><span class="tip-val">' + fmtVal(ss.data[i], spec.percent) + '</span></div>';
          }).join('');
          tip.style.opacity = 1;
          const tw = tip.offsetWidth || 160;
          let left = m.l + slot * i + slot / 2 + 10;
          if (left + tw > W - 8) left = m.l + slot * i - tw - 10;
          tip.style.left = Math.max(4, left) + 'px';
          tip.style.top = Math.max(4, y1 - 10) + 'px';
        });
        hit.addEventListener('mouseleave', function () {
          r.setAttribute('opacity', nSer > 1 ? 0.95 : 1);
          tip.style.opacity = 0;
        });
      });
    });

    if (hasLegend) legend(svg, spec.series, W, 20);
  }

  /* ---------------- 环形图 ---------------- */

  function drawPie(svg, spec, W, H, tip, container) {
    const items = spec.items || [];
    const total = items.reduce(function (a, b) { return a + b.value; }, 0) || 1;
    const longest = items.reduce(function (a, it) { return Math.max(a, Math.min(10, String(it.name).length)); }, 4);
    const legendW = Math.min(W * 0.46, Math.max(126, longest * 12 + 62));
    const cx = (W - legendW) * 0.47 + 4;
    const cy = H / 2 + 4;
    const R = Math.min((H - 24) * 0.4, (W - legendW) * 0.46);
    const r0 = R * 0.62;

    const g = el('g', {}, svg);
    let start = -Math.PI / 2;

    function arcPath(a0, a1) {
      const x0 = cx + R * Math.cos(a0), y0 = cy + R * Math.sin(a0);
      const x1 = cx + R * Math.cos(a1), y1 = cy + R * Math.sin(a1);
      const x2 = cx + r0 * Math.cos(a1), y2 = cy + r0 * Math.sin(a1);
      const x3 = cx + r0 * Math.cos(a0), y3 = cy + r0 * Math.sin(a0);
      const large = a1 - a0 > Math.PI ? 1 : 0;
      return 'M' + x0.toFixed(2) + ',' + y0.toFixed(2) +
        ' A' + R + ',' + R + ' 0 ' + large + ' 1 ' + x1.toFixed(2) + ',' + y1.toFixed(2) +
        ' L' + x2.toFixed(2) + ',' + y2.toFixed(2) +
        ' A' + r0 + ',' + r0 + ' 0 ' + large + ' 0 ' + x3.toFixed(2) + ',' + y3.toFixed(2) + ' Z';
    }

    items.forEach(function (it, i) {
      const frac = it.value / total;
      const a1 = start + frac * Math.PI * 2;
      const color = it.color || PALETTE[i % PALETTE.length];
      const eligible = a1 - start > 0.0001;
      if (eligible) {
        const p = el('path', {
          d: arcPath(start, a1), fill: color, stroke: '#fff', 'stroke-width': 1.5
        }, g);
        p.addEventListener('mouseenter', function () {
          p.setAttribute('transform', 'translate(' + (Math.cos((start + a1) / 2) * 4).toFixed(2) + ',' + (Math.sin((start + a1) / 2) * 4).toFixed(2) + ')');
          p.setAttribute('opacity', 0.9);
          showTip(it, color);
        });
        p.addEventListener('mouseleave', function () {
          p.removeAttribute('transform');
          p.setAttribute('opacity', 1);
          tip.style.opacity = 0;
        });
      }
      start = a1;
    });

    function showTip(it, color) {
      tip.innerHTML = '<div class="tip-head">' + it.name + '</div>' +
        '<div class="tip-row"><span class="tip-dot" style="background:' + color + '"></span>' +
        '<span class="tip-name">' + F.formatNum(it.value) + '</span><span class="tip-val">' + (it.value / total * 100).toFixed(1) + '%</span></div>';
      tip.style.opacity = 1;
      tip.style.left = Math.min(W - 180, cx + 10) + 'px';
      tip.style.top = (cy - 30) + 'px';
    }

    el('text', { x: cx, y: cy - 4, 'text-anchor': 'middle', fill: '#98A2B3', 'font-size': '11', 'font-family': 'inherit', text: '合计' }, svg);
    el('text', { x: cx, y: cy + 18, 'text-anchor': 'middle', fill: '#101828', 'font-size': '17', 'font-weight': 700, 'font-family': 'inherit', text: fmtTick(total) }, svg);

    // 图例
    const lg = el('g', {}, svg);
    const startX = W - legendW + 8;
    let y = cy - Math.min(items.length, 9) * 11 + 4;
    items.slice(0, 9).forEach(function (it, i) {
      const color = it.color || PALETTE[i % PALETTE.length];
      el('rect', { x: startX, y: y - 8, width: 9, height: 9, rx: 2.5, fill: color }, lg);
      el('text', { x: startX + 15, y: y, fill: '#475467', 'font-size': '11.5', 'font-family': 'inherit', text: truncate(it.name, 8) }, lg);
      el('text', { x: W - 6, y: y, 'text-anchor': 'end', fill: '#98A2B3', 'font-size': '11', 'font-family': 'inherit', text: (it.value / total * 100).toFixed(1) + '%' }, lg);
      y += 21;
    });
  }

  /* ---------------- 雷达图 ---------------- */

  function drawRadar(svg, spec, W, H, tip) {
    const inds = spec.indicators || [];
    if (!inds.length) return;
    const n = inds.length;
    const cx = W / 2, cy = H / 2 + 4;
    const R = Math.min(W * 0.33, (H - 46) * 0.42);
    const rings = 4;
    const color = spec.color || PALETTE[0];

    // 网格
    for (let r = 1; r <= rings; r++) {
      const rr = R * r / rings;
      const pts = [];
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + i * 2 * Math.PI / n;
        pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
      }
      el('polygon', {
        points: pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' '),
        fill: 'none', stroke: '#EDEFF5', 'stroke-width': 1
      }, svg);
    }

    // 轴 + 标签
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + i * 2 * Math.PI / n;
      el('line', {
        x1: cx, y1: cy,
        x2: cx + R * Math.cos(a), y2: cy + R * Math.sin(a),
        stroke: '#EDEFF5', 'stroke-width': 1
      }, svg);
      const lx = cx + (R + 30) * Math.cos(a);
      const ly = cy + (R + 30) * Math.sin(a);
      const anchor = Math.abs(Math.cos(a)) < 0.2 ? 'middle' : (Math.cos(a) > 0 ? 'start' : 'end');
      el('text', {
        x: lx, y: ly + 4, 'text-anchor': anchor,
        fill: '#667085', 'font-size': '11.5', 'font-family': 'inherit',
        text: inds[i].name
      }, svg);
    }

    // 数值区域
    const groups = spec.series || [];
    groups.forEach(function (s, si) {
      const c = s.color || PALETTE[si % PALETTE.length];
      const pts = [];
      inds.forEach(function (ind, i) {
        const a = -Math.PI / 2 + i * 2 * Math.PI / n;
        const v = Math.max(0, Math.min(ind.max || 100, s.values[i] || 0));
        const rr = R * v / (ind.max || 100);
        pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a), v, i]);
      });
      el('polygon', {
        points: pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' '),
        fill: c, 'fill-opacity': 0.16, stroke: c, 'stroke-width': 2,
        'stroke-linejoin': 'round'
      }, svg);

      pts.forEach(function (p) {
        const dot = el('circle', { cx: p[0], cy: p[1], r: 3.2, fill: '#fff', stroke: c, 'stroke-width': 2 }, svg);
        dot.addEventListener('mouseenter', function () {
          dot.setAttribute('r', 5);
          tip.innerHTML = '<div class="tip-head">' + inds[p[3]].name + '</div>' +
            '<div class="tip-row"><span class="tip-dot" style="background:' + c + '"></span>' +
            '<span class="tip-name">得分</span><span class="tip-val">' + p[2].toFixed(0) + '</span></div>';
          tip.style.opacity = 1;
          tip.style.left = Math.min(W - 150, p[0] + 10) + 'px';
          tip.style.top = Math.max(4, p[1] - 42) + 'px';
        });
        dot.addEventListener('mouseleave', function () {
          dot.setAttribute('r', 3.2);
          tip.style.opacity = 0;
        });
      });
    });
  }

  /* ---------------- 行业分位带 ---------------- */

  const BAND_COLOR = { good: '#067647', ok: '#175CD3', soft: '#B54708', bad: '#B42318', na: '#98A2B3' };

  function drawBand(svg, spec, W, H, tip) {
    const rows = spec.rows || [];
    if (!rows.length) return;

    const padT = 22;
    const padB = 30;
    const labelW = Math.min(104, Math.max(64, W * 0.19));
    const valW = 62;
    const dotW = 34;
    const x0 = labelW + 8;
    const x1 = W - valW - dotW;
    const rowH = Math.max(24, Math.min(40, (H - padT - padB) / rows.length));

    rows.forEach(function (r, i) {
      const cy = padT + rowH * i + rowH / 2;
      const iqr = Math.abs(r.p75 - r.p25) || Math.abs(r.median) * 0.4 || 1;
      let lo = r.p25 - iqr * 0.9;
      let hi = r.p75 + iqr * 0.9;
      if (r.value < lo) lo = r.value - iqr * 0.1;
      if (r.value > hi) hi = r.value + iqr * 0.1;
      const xOf = function (t) { return x0 + (t - lo) / (hi - lo) * (x1 - x0); };
      const color = BAND_COLOR[r.verdict] || BAND_COLOR.na;

      el('text', {
        x: 0, y: cy + 4, fill: '#475467', 'font-size': '11.5', 'font-family': 'inherit',
        text: r.label
      }, svg);

      el('line', { x1: x0, x2: x1, y1: cy, y2: cy, stroke: '#F0F2F8', 'stroke-width': 7, 'stroke-linecap': 'round' }, svg);
      el('rect', {
        x: xOf(r.p25), y: cy - 7, width: Math.max(3, xOf(r.p75) - xOf(r.p25)), height: 14, rx: 7,
        fill: '#E5E8FB'
      }, svg);
      el('line', {
        x1: xOf(r.median), x2: xOf(r.median), y1: cy - 8, y2: cy + 8,
        stroke: '#9AA3F0', 'stroke-width': 1.5
      }, svg);
      el('circle', { cx: xOf(r.value), cy: cy, r: 5.2, fill: '#fff', stroke: color, 'stroke-width': 2.6 }, svg);

      el('text', {
        x: x1 + 10, y: cy + 4, 'text-anchor': 'start', fill: '#98A2B3',
        'font-size': '10', 'font-family': 'inherit',
        text: r.percentile === null ? '—' : 'P' + r.percentile.toFixed(0)
      }, svg);
      el('text', {
        x: W, y: cy + 4, 'text-anchor': 'end', fill: '#344054',
        'font-size': '11.5', 'font-weight': 600, 'font-family': 'inherit', text: r.valueText
      }, svg);

      const hit = el('rect', { x: 0, y: cy - rowH / 2, width: W, height: rowH, fill: 'transparent' }, svg);
      hit.addEventListener('mousemove', function (ev) {
        const rect = svg.getBoundingClientRect();
        tip.innerHTML = '<div class="tip-head">' + r.label + '</div>' +
          '<div class="tip-row"><span class="tip-name">本公司</span><span class="tip-val">' + r.valueText + '</span></div>' +
          '<div class="tip-row"><span class="tip-name">行业 P25–P75</span><span class="tip-val">' + r.p25Text + ' – ' + r.p75Text + '</span></div>' +
          '<div class="tip-row"><span class="tip-name">行业中位</span><span class="tip-val">' + r.medianText + '</span></div>' +
          '<div class="tip-row"><span class="tip-name">相对位置</span><span class="tip-val">第 ' + (r.percentile === null ? '—' : r.percentile.toFixed(0)) + ' 百分位</span></div>';
        tip.classList.add('show');
        const tw = tip.offsetWidth || 180;
        let left = ev.clientX - rect.left + 14;
        if (left + tw > W - 8) left = ev.clientX - rect.left - tw - 14;
        tip.style.left = Math.max(4, left) + 'px';
        tip.style.top = Math.max(4, ev.clientY - rect.top - 12) + 'px';
      });
      hit.addEventListener('mouseleave', function () { tip.classList.remove('show'); });
    });

    el('text', {
      x: 0, y: H - 8, fill: '#98A2B3', 'font-size': '10', 'font-family': 'inherit',
      text: '色带 = 行业 P25–P75 · 竖线 = 中位 · 圆点 = 本公司（颜色按指标方向判定优劣）'
    }, svg);
  }

  /* ---------------- 散点图 ---------------- */

  function drawScatter(svg, spec, W, H, tip) {
    const pts = spec.points || [];
    const m = { l: 62, r: 24, t: 22, b: 44 };
    const plotW = W - m.l - m.r, plotH = H - m.t - m.b;
    let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    pts.forEach(function (p) {
      if (p.x < xmin) xmin = p.x; if (p.x > xmax) xmax = p.x;
      if (p.y < ymin) ymin = p.y; if (p.y > ymax) ymax = p.y;
    });
    if (xmin === Infinity) return;
    const xs = niceScale(xmin, xmax, 5), ys = niceScale(ymin, ymax, 5);
    const xOf = function (v) { return m.l + (v - xs.min) / (xs.max - xs.min || 1) * plotW; };
    const yOf = function (v) { return m.t + plotH - (v - ys.min) / (ys.max - ys.min || 1) * plotH; };

    ys.ticks.forEach(function (t) {
      const y = yOf(t);
      el('line', { x1: m.l, x2: m.l + plotW, y1: y, y2: y, stroke: '#EDEFF5' }, svg);
      el('text', { x: m.l - 10, y: y + 4, 'text-anchor': 'end', fill: '#98A2B3', 'font-size': '11', 'font-family': 'inherit', text: fmtTick(t) }, svg);
    });
    xs.ticks.forEach(function (t) {
      el('text', { x: xOf(t), y: H - m.b + 20, 'text-anchor': 'middle', fill: '#98A2B3', 'font-size': '11', 'font-family': 'inherit', text: fmtTick(t) }, svg);
    });

    const color = spec.color || PALETTE[0];
    pts.forEach(function (p) {
      const c = el('circle', {
        cx: xOf(p.x), cy: yOf(p.y), r: 3.4, fill: color, opacity: 0.38, class: 'sc-dot'
      }, svg);
      c.addEventListener('mouseenter', function () {
        c.setAttribute('r', 5.4); c.setAttribute('opacity', 0.9);
        tip.innerHTML = '<div class="tip-head">' + spec.xName + '：' + F.formatNum(p.x) + '</div>' +
          '<div class="tip-row"><span class="tip-name">' + spec.yName + '</span><span class="tip-val">' + F.formatNum(p.y) + '</span></div>';
        tip.style.opacity = 1;
        tip.style.left = Math.min(W - 180, xOf(p.x) + 12) + 'px';
        tip.style.top = Math.max(4, yOf(p.y) - 40) + 'px';
      });
      c.addEventListener('mouseleave', function () {
        c.setAttribute('r', 3.4); c.setAttribute('opacity', 0.38);
        tip.style.opacity = 0;
      });
    });

    if (spec.fit) {
      el('line', {
        x1: xOf(xs.min), y1: yOf(spec.fit.intercept + spec.fit.slope * xs.min),
        x2: xOf(xs.max), y2: yOf(spec.fit.intercept + spec.fit.slope * xs.max),
        stroke: '#F04438', 'stroke-width': 1.6, 'stroke-dasharray': '6 5', opacity: 0.85
      }, svg);
    }

    el('text', { x: m.l + plotW / 2, y: H - 4, 'text-anchor': 'middle', fill: '#98A2B3', 'font-size': '11', 'font-family': 'inherit', text: spec.xName }, svg);
    if (spec.yName) {
      const cyMid = m.t + plotH / 2;
      el('text', {
        x: 13, y: cyMid, transform: 'rotate(-90 13 ' + cyMid + ')', 'text-anchor': 'middle',
        fill: '#98A2B3', 'font-size': '11', 'font-family': 'inherit', text: spec.yName
      }, svg);
    }
  }

  return { render: render, PALETTE: PALETTE };
})();
