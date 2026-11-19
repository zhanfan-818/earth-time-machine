import { fmtCoords, el, show, hide, debounce, toast } from './ui.js';

export function initSearch(app) {
  const input = document.getElementById('search-input');
  const results = document.getElementById('search-results');

  function searchGazetteer(q) {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return app.gazetteer
      .filter(p => p.name.toLowerCase().includes(s) || p.alias.some(a => a.toLowerCase().includes(s)))
      .slice(0, 6)
      .map(p => ({ name: p.name, sub: '内置索引', coords: p.coords }));
  }

  async function searchPhoton(q) {
    try {
      const res = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return [];
      const j = await res.json();
      return (j.features || []).map(f => ({
        name: f.properties.name || q,
        sub: [f.properties.state, f.properties.country].filter(Boolean).join(' · '),
        coords: f.geometry.coordinates
      }));
    } catch { return []; }
  }

  const run = debounce(async () => {
    const q = input.value.trim();
    if (!q) { hide(results); return; }
    const local = searchGazetteer(q);
    render(local);
    const remote = await searchPhoton(q);
    const seen = new Set(local.map(x => x.name));
    const merged = [...local, ...remote.filter(x => !seen.has(x.name))].slice(0, 8);
    // 远程结果迟到时，若用户已离开搜索框则不再弹出
    if (input.value.trim() === q && document.activeElement === input) render(merged);
  }, 350);

  function render(items) {
    results.innerHTML = '';
    if (!items.length) { hide(results); return; }
    for (const it of items) {
      const node = el('button', { class: 'search-item' }, [
        el('span', { class: 'search-name', text: it.name }),
        el('span', { class: 'search-sub', text: it.sub || '' })
      ]);
      node.addEventListener('click', () => {
        hide(results); input.value = it.name; input.blur();
        app.gotoPlace(it);
      });
      results.appendChild(node);
    }
    show(results);
  }

  input.addEventListener('input', run);
  input.addEventListener('focus', () => { if (input.value.trim()) run(); });
  document.addEventListener('click', e => {
    if (!e.target.closest('.search-box')) hide(results);
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { const first = results.querySelector('.search-item'); if (first) first.click(); }
    if (e.key === 'Escape') hide(results);
  });

  app.gotoPlace = function ({ name, coords }) {
    app.clearRouteState?.();
    app.state.activeTheater = null; app.state.activeRoute = null;
    app.exitCompare();
    const earlyIdx = 0, lateIdx = app.releases.length - 1;
    app.enterCompare({ earlyIdx, lateIdx, center: coords, zoom: 12 });
    app.showInstantCard(name, coords);
    app.enterFocus();
  };

  app.showInstantCard = function (name, coords) {
    const card = document.getElementById('context-card');
    card.innerHTML = '';
    card.appendChild(el('div', { class: 'card-head' }, [
      el('div', {}, [
        el('div', { class: 'card-kicker', text: '现场搜索 · 即时生成' }),
        el('div', { class: 'card-title', text: name }),
        el('div', { class: 'card-sub', text: fmtCoords(coords).join(' ') })
      ]),
      el('button', { class: 'card-close', title: '关闭', 'aria-label': '关闭', html: '&times;', onclick: () => { app.exitCompare(); app.clearContext(); } })
    ]));
    card.appendChild(el('p', { class: 'card-narration', text: `已为「${name}」生成最早（${app.releases[0].d}）与最新（${app.releases[app.releases.length - 1].d}）两期影像对比。拖动滑杆查看变迁，或用下方工具深入判读。` }));
    card.appendChild(el('div', { class: 'card-actions' }, [
      el('button', { class: 'btn', text: '找变化最大时刻', onclick: () => app.diffScan() }),
      el('button', { class: 'btn', text: 'AI 解说', onclick: () => app.aiCommentary() })
    ]));
    card.appendChild(el('div', { class: 'card-note', text: '可在顶部手动调整任意两期影像。' }));
    show(card);
  };
}