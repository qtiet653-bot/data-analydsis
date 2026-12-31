// PR10: navigation only. Dataset access stays with the original app controller.
window.InsightWorkbench = (() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const key = 'insight.ui.workbench.v1';
  function node(tag, cls, text) {
    const el = document.createElement(tag);
    el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function mount({projects, current, open, openSidebar, closeSidebar, toast}) {
    const app = byId('app'), home = byId('wbHome'), toggle = byId('wbToggle');
    const list = byId('wbList'), search = byId('wbSearch');
    const gw = window.InsightGateway;
    const network = gw?.offline ? '严格离线' : '允许手动联网取数';
    const cloud = gw?.cloud ? '云端助手需逐次授权' : '云端助手关闭';
    byId('connText').textContent = network + ' · ' + cloud;
    byId('connBadge').lastChild.textContent = '浏览器存储';
    byId('wbNetwork').textContent = network;
    byId('wbCloud').textContent = cloud;
    byId('wbOrigin').textContent = location.host || '本地文件';
    Store.usage().then(info => {
      byId('wbStorage').textContent = info.mode === 'IndexedDB' ? 'IndexedDB' : '降级存储 · 无法保存建模修订';
    }).catch(() => { byId('wbStorage').textContent = '存储状态未知'; });
    const glass = byId('wbGlass'), glassKey = 'insight.ui.glass.v1';
    const reduced = matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)');
    let preferGlass = true;
    try { preferGlass = localStorage.getItem(glassKey) !== '0'; } catch {}
    function updateGlass() {
      const on = preferGlass && !reduced.matches;
      app.classList.toggle('wb-glass', on);
      glass.setAttribute('aria-pressed',String(on));
      glass.disabled = reduced.matches;
      glass.title = reduced.matches ? '已遵循系统显示设置' : on ? '关闭玻璃效果' : '开启玻璃效果';
    }
    glass.onclick = () => {
      preferGlass = !preferGlass;
      updateGlass();
      try { localStorage.setItem(glassKey, preferGlass ? '1' : '0'); }
      catch { toast('本次切换有效，浏览器未保存显示偏好',true); }
    };
    reduced.addEventListener('change', updateGlass);
    updateGlass();
    let filter = 'all', enabled = false, loading = false, lastFocus;
    function showHome(on) {
      if (on && home.hidden) {
        lastFocus = document.activeElement;
        if (!byId('drawer').hidden) byId('drawerClose').click();
      }
      closeSidebar();
      app.classList.toggle('wb-home', on);
      home.hidden = !on;
      byId('wbGo').setAttribute('aria-pressed', String(on));
      if (on) {
        render();
        byId('wbTitle').focus();
      } else if (lastFocus?.isConnected && lastFocus.getClientRects().length) lastFocus.focus();
      else byId('wbGo').focus();
    }
    function layout(on, startHome) {
      enabled = on;
      app.classList.toggle('wb', on);
      toggle.textContent = on ? '切回经典界面' : '试用新版工作台';
      byId('wbGo').hidden = !on;
      showHome(on && startHome);
      if (!on) toggle.focus();
    }
    function render() {
      if (!enabled || home.hidden) return;
      const rows = projects().sort((a,b) => (b.createdAt || 0) - (a.createdAt || 0));
      const active = current();
      const here = rows.find(x => x.id === active.id);
      byId('wbResume').hidden = !here;
      byId('wbRecent').textContent = here?.name || (rows.length ? '选择一个项目继续' : '从第一份数据开始');
      byId('wbState').textContent = here ? (active.status || describe(here)) :
        rows.length ? '选择下方项目打开原工作区' : '导入本机表格或财报，或从旧版备份恢复';
      const q = search.value.trim().toLowerCase();
      const found = rows.filter(p => (filter === 'all' || p.mode === filter) && String(p.name).toLowerCase().includes(q));
      byId('wbCount').textContent = found.length === rows.length ? rows.length : found.length + ' / ' + rows.length;
      list.replaceChildren();
      for (const p of found) {
        const btn = node('button','wb-row');
        const fin = p.mode === 'fin';
        const name = node('span','wb-name',p.name);
        name.title = p.name;
        btn.append(node('span',fin?'wb-tag fin':'wb-tag',fin?'财务':'数据'),name,
          node('span','wb-meta',describe(p)),node('span','wb-date',p.createdAt ? new Date(p.createdAt).toLocaleDateString('zh-CN') : '—'),
          node('span','wb-enter','打开'));
        btn.onclick = async () => {
          if (loading) return;
          loading = true;
          showHome(false);
          try { if (current().id !== p.id) await open(p); }
          catch { toast('打开失败，请检查浏览器存储',true); }
          finally { loading = false; }
        };
        list.append(btn);
      }
      if (!found.length) list.append(node('p','wb-empty',rows.length?'没有匹配的项目，请调整分类或搜索词。':'当前浏览器下还没有项目。以前使用过 Insight？请先核对本机环境中的入口。'));
    }
    function describe(p) {
      return p.mode === 'fin' ? p.periods.length + ' 期 · ' + p.revisions + ' 个已存修订' + (p.restricted?' · 禁用云端':'')
        : p.rowCount + ' 行 · ' + p.colCount + ' 列';
    }
    toggle.onclick = () => {
      layout(!enabled,true);
      try { localStorage.setItem(key,enabled?'1':'0'); }
      catch { toast('本次切换有效，浏览器未保存界面偏好',true); }
    };
    byId('wbGo').onclick = () => showHome(home.hidden);
    byId('wbResume').onclick = () => showHome(false);
    byId('wbMenu').onclick = openSidebar;
    byId('wbTop').onclick = () => showHome(true);
    search.oninput = render;
    const tabs = home.querySelectorAll('[data-wb-filter]');
    for (const tab of tabs) tab.onclick = () => {
      filter = tab.dataset.wbFilter;
      for (const t of tabs) t.setAttribute('aria-pressed',String(t === tab));
      render();
    };
    for (const btn of home.querySelectorAll('[data-wb-target]')) btn.onclick = () => {
      showHome(false);
      byId(btn.dataset.wbTarget).click();
    };
    const exit = () => { if (!home.hidden) showHome(false); };
    byId('sidebar').addEventListener('click', e => {
      if (e.target.closest('.mode-btn,.ds-item,#newDsBtn,#backupBtn,#labOpen')) exit();
    },true);
    let saved = false;
    try { saved = localStorage.getItem(key) === '1'; } catch {}
    byId('wbCompact').hidden = false;
    byId('wbCompact').onclick = () => toggle.click();
    toggle.hidden = false;
    if (saved) layout(true,!location.hash && !location.search.includes('sessionCheck'));
    return {render,exit};
  }
  return {mount};
})();
