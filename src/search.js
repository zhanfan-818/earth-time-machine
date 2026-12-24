import { fmtCoords, el, show, hide, toast } from './ui.js';
import { lookupCity, searchCities } from './cities.js';

const validCoords = coords => Array.isArray(coords) && coords.length >= 2
  && Number.isFinite(coords[0]) && Number.isFinite(coords[1])
  && Math.abs(coords[0]) <= 180 && Math.abs(coords[1]) <= 90;
const placeKey = place => `${place.name.trim().toLowerCase()}|${place.coords[0]},${place.coords[1]}`;

/* Photon 对中文小城市常把火车站/高速枢纽/同名住宅小区排在首位，直接取第一条会跳错地方。
   这里按「地物类型 + 名称匹配」重排，并在召回不到行政中心时用「市/县」变体补查。 */
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;
const ADMIN_SUFFIX = /(市|县|区|地区|自治州|自治县|盟|旗)$/;
const ADMIN_TYPES = new Set(['city', 'county', 'town', 'district', 'region', 'municipality', 'borough',
  'suburb', 'quarter', 'village', 'hamlet', 'island', 'islet', 'locality']);
const TYPE_SCORE = {
  city: 100, county: 96, town: 92, district: 88, region: 86, municipality: 84, borough: 80,
  suburb: 74, quarter: 72, village: 62, hamlet: 56, island: 60, islet: 54, locality: 50,
  attraction: 78, nature_reserve: 66, park: 58, castle: 56, ruins: 54, museum: 46, viewpoint: 44,
  peak: 40, volcano: 40, lake: 42, river: 38, beach: 44,
  station: 24, train_station: 24, halt: 20, aerodrome: 22, airport: 22, bus_stop: 12, motorway_junction: 8,
  residential: 10, commercial: 10, industrial: 8, retail: 8, hotel: 14, university: 20,
};
const osmType = f => [f.properties?.osm_key, f.properties?.osm_value];
const isAdmin = f => {
  const [k, v] = osmType(f);
  return (k === 'place' && ADMIN_TYPES.has(v)) || (k === 'boundary' && v === 'administrative');
};
const isNamedSpot = f => ['tourism', 'historic', 'leisure', 'natural'].includes(osmType(f)[0]);
const typeScore = f => {
  const [k, v] = osmType(f);
  if (k === 'place') return ADMIN_TYPES.has(v) ? (TYPE_SCORE[v] ?? 50) : 30;
  if (k === 'boundary' && v === 'administrative') return 84;
  if (k === 'tourism' || k === 'leisure' || k === 'natural') return TYPE_SCORE[v] ?? 30;
  if (k === 'historic') return 54;
  return TYPE_SCORE[v] ?? 12;
};
const cleanName = s => String(s || '').toLowerCase().replace(/[\s·・.,，。'’]/g, '');
// OSM 名字常带蒙/藏/维文后缀（「库尔勒市 كورلا」），中文查询只比对中文部分
const cjkHead = s => (String(s || '').match(/^[\u3400-\u4dbf\u4e00-\u9fff]+/) || [''])[0];
function nameScore(f, q) {
  const target = cleanName(q).replace(ADMIN_SUFFIX, '');
  if (!target) return 0;
  const rawName = f.properties?.name;
  let best = 0;
  for (const cand of [cleanName(rawName), cleanName(cjkHead(rawName))]) {
    const n = cand.replace(ADMIN_SUFFIX, '');
    if (!n) continue;
    if (n === target) best = Math.max(best, 60);
    else if (n.startsWith(target) || target.startsWith(n)) best = Math.max(best, 34);
    else if (n.includes(target) || target.includes(n)) best = Math.max(best, 16);
  }
  return best;
}
const scoreFeature = (f, q) => typeScore(f) + nameScore(f, q);
const rankFeatures = (feats, q) => feats.map((f, i) => ({ f, i, s: scoreFeature(f, q) }))
  .sort((a, b) => b.s - a.s || a.i - b.i);
// 只接受行政居民点或名称对得上的景区/自然地物；「剑桥路」这类同名道路宁可报失败也不乱跳
const acceptable = (f, q) => isAdmin(f) || (isNamedSpot(f) && nameScore(f, q) >= 34) || scoreFeature(f, q) >= 100;
const displayName = (f, q) => {
  const n = String(f.properties?.name || '').trim();
  if (!n) return q;
  if (CJK.test(q)) {
    const head = cjkHead(n);
    if (head && head.length < n.length) return head;
  }
  return n;
};
const toPlace = (f, q) => ({
  name: displayName(f, q),
  sub: [...[f.properties?.state, f.properties?.country].filter(Boolean), 'Photon / OSM'].join(' · '),
  coords: f.geometry.coordinates.slice(0, 2)
});

async function photonFeatures(q, signal, limit) {
  signal?.throwIfAborted();
  const res = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=${limit}`, { signal });
  if (!res.ok) throw new Error('搜索服务不可用');
  const json = await res.json();
  if (!Array.isArray(json.features)) throw new Error('搜索响应无效');
  return json.features.filter(f => f?.geometry?.type === 'Point' && validCoords(f.geometry.coordinates));
}
async function searchPhoton(q, signal) {
  const ranked = rankFeatures(await photonFeatures(q, signal, 5), q);
  return ranked.slice(0, 5).map(({ f }) => toPlace(f, q));
}
// 导览向导导航目录外地点（如中小城市）：先查 main.js 启动时预热的内置区划索引，
// 未命中再走 Photon；走 Photon 时比下拉搜索取更多候选，并保证落到城市本身而不是同名车站
export async function geocodePlace(q, signal) {
  const local = lookupCity(q);
  if (local) return local;
  const first = rankFeatures(await photonFeatures(q, signal, 20), q);
  if (first.length && acceptable(first[0].f, q)) return toPlace(first[0].f, q);
  if (CJK.test(q) && !ADMIN_SUFFIX.test(q)) {
    for (const variant of [`${q}市`, `${q}县`]) {
      const ranked = rankFeatures(await photonFeatures(variant, signal, 20), q);
      if (ranked.length && acceptable(ranked[0].f, q)) return toPlace(ranked[0].f, variant);
    }
  }
  return null;
}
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
    const curated = app.gazetteer
      .filter(p => p.name.toLowerCase().includes(s) || (p.alias || []).some(a => a.toLowerCase().includes(s)))
      .filter(p => validCoords(p.coords))
      .map(p => ({ name: p.name, sub: '内置索引', coords: p.coords }));
    // 内置区划索引补齐中小城市；同名以精选条目为准，避免一处两候选
    const taken = new Set(curated.map(p => p.name));
    return [...curated, ...searchCities(q, 6).filter(p => !taken.has(p.name) && validCoords(p.coords))].slice(0, 6);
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