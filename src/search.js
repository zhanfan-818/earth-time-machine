import { fmtCoords, el, show, hide, toast } from './ui.js';

const validCoords = coords => Array.isArray(coords) && coords.length >= 2
  && Number.isFinite(coords[0]) && Number.isFinite(coords[1])
  && Math.abs(coords[0]) <= 180 && Math.abs(coords[1]) <= 90;
const placeKey = place => `${place.name.trim().toLowerCase()}|${place.coords[0]},${place.coords[1]}`;
const uniquePlaces = items => {
  const seen = new Set();
  return items.filter(item => {
    const key = placeKey(item);
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
};

export function initSearch(app) {
  const input = document.getElementById('search-input');
  const results = document.getElementById('search-results');

  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', results.id);
  input.setAttribute('aria-expanded', 'false');
  results.setAttribute('role', 'listbox');
  results.setAttribute('aria-label', '地点搜索结果');

  let queryId = 0, open = false, query = '', selected = -1, items = [];
  let debounceTimer = null, timeoutTimer = null, controller = null;
  const isCurrent = (id, q) => open && id === queryId && q === query && input.value.trim() === q;

  // 输入事件就失效旧结果，而不是等防抖结束；同词重搜也必须有独立代号。
  function close() {
    queryId++; open = false; query = ''; selected = -1; items = [];
    clearTimeout(debounceTimer); clearTimeout(timeoutTimer);
    debounceTimer = timeoutTimer = null;
    controller?.abort(); controller = null;
    results.innerHTML = '';
    results.setAttribute('aria-busy', 'false');
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    hide(results);
  }

  function searchGazetteer(q) {
    const s = q.toLowerCase();
    return app.gazetteer
      .filter(p => p.name.toLowerCase().includes(s) || (p.alias || []).some(a => a.toLowerCase().includes(s)))
      .filter(p => validCoords(p.coords))
      .slice(0, 6)
      .map(p => ({ name: p.name, sub: '内置索引', coords: p.coords }));
  }

  async function searchPhoton(q, signal) {
    const res = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5`, { signal });
    if (!res.ok) throw new Error('搜索服务不可用');
    const json = await res.json();
    if (!Array.isArray(json.features)) throw new Error('搜索响应无效');
    return json.features.filter(f => f?.geometry?.type === 'Point' && validCoords(f.geometry.coordinates)).slice(0, 5).map(f => ({
      name: typeof f.properties?.name === 'string' && f.properties.name.trim() ? f.properties.name.trim() : q,
      sub: [...[f.properties?.state, f.properties?.country].filter(Boolean), 'Photon / OSM'].join(' · '),
      coords: f.geometry.coordinates.slice(0, 2)
    }));
  }

  function select(index) {
    selected = index;
    const nodes = results.querySelectorAll('.search-item');
    nodes.forEach((node, i) => {
      node.setAttribute('aria-selected', String(i === selected));
      node.classList.toggle('active', i === selected);
      // 复用既有样式、不改样式文件，同时为键盘选项提供可见焦点。
      node.style.outline = i === selected ? '2px solid var(--accent)' : '';
      node.style.outlineOffset = i === selected ? '-2px' : '';
    });
    if (nodes[selected]) {
      input.setAttribute('aria-activedescendant', nodes[selected].id);
      nodes[selected].scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function choose(item, id, q) {
    if (!isCurrent(id, q) || results.classList.contains('hidden') || !items.includes(item)) return;
    close(); input.value = item.name; input.blur();
    app.gotoPlace(item);
  }

  function render(nextItems, status, id, q) {
    if (!isCurrent(id, q)) return;
    const selectedKey = items[selected] && placeKey(items[selected]);
    items = nextItems;
    results.innerHTML = '';
    for (const [i, item] of items.entries()) {
      const node = el('button', { class: 'search-item', type: 'button', id: `search-option-${id}-${i}`, role: 'option', tabindex: '-1', 'aria-selected': 'false' }, [
        el('span', { class: 'search-name', text: item.name }),
        el('span', { class: 'search-sub', text: item.sub || '' })
      ]);
      node.addEventListener('click', () => choose(item, id, q));
      results.appendChild(node);
    }
    results.setAttribute('aria-busy', String(status === 'loading'));
    const message = status === 'loading' ? '正在搜索 Photon / OSM…'
      : status === 'offline' ? '网络离线或搜索服务不可用；可使用内置结果，或稍后重试。'
        : !items.length ? '未找到地点，请尝试其他名称。' : '';
    if (message) results.appendChild(el('div', { class: 'search-sub', role: 'status', 'aria-live': 'polite', text: message }));
    show(results); input.setAttribute('aria-expanded', 'true');
    select(selectedKey ? items.findIndex(item => placeKey(item) === selectedKey) : -1);
  }

  function run() {
    close();
    const q = input.value.trim();
    if (!q) return;
    query = q; open = true;
    const id = queryId, local = uniquePlaces(searchGazetteer(q));
    render(local, 'loading', id, q);
    debounceTimer = setTimeout(async () => {
      debounceTimer = null;
      if (!isCurrent(id, q)) return;
      const request = new AbortController(); controller = request;
      timeoutTimer = setTimeout(() => request.abort(), 8000);
      try {
        const remote = await searchPhoton(q, request.signal);
        render(uniquePlaces([...local, ...remote]).slice(0, 8), 'ready', id, q);
      } catch {
        if (isCurrent(id, q)) render(local, 'offline', id, q);
      } finally {
        if (controller === request) {
          clearTimeout(timeoutTimer); timeoutTimer = null; controller = null;
        }
      }
    }, 350);
  }

  input.addEventListener('input', run);
  input.addEventListener('focus', () => { if (input.value.trim()) run(); });
  input.addEventListener('blur', e => { if (!results.contains(e.relatedTarget)) close(); });
  // 鼠标选择保留输入焦点，避免 blur 先关闭列表吞掉 click。
  results.addEventListener('pointerdown', e => { if (e.target.closest('.search-item')) e.preventDefault(); });
  document.addEventListener('click', e => { if (!e.target.closest('.search-box')) close(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (!isCurrent(queryId, query) || results.classList.contains('hidden')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      if (items.length) select(selected < 0 ? (e.key === 'ArrowDown' ? 0 : items.length - 1)
        : (selected + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
    }
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      const item = items[selected < 0 ? 0 : selected];
      if (item) choose(item, queryId, query);
    }
  });

  app.gotoPlace = function ({ name, coords }) {
    if (!validCoords(coords)) { toast('地点坐标无效'); return; }
    close();
    if (app.state.mode === 'deeptime') app.exitDeepTime();
    app.clearRouteState?.();
    app.clearContext();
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
      el('button', { class: 'btn', text: '抽样寻找变化', onclick: () => app.diffScan() }),
      el('button', { class: 'btn', text: 'AI 解说', onclick: () => app.aiCommentary() })
    ]));
    card.appendChild(el('div', { class: 'card-note', text: '可在顶部手动调整任意两期影像。日期为影像版本发布日期，不是当地影像拍摄日期。' }));
    show(card);
  };
}