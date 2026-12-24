import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// No browser, network, tile fetches or AI: run the real modules against deterministic DOM/map doubles.
const root = new URL('../src/', import.meta.url);
function harness() {
  const observers = [], timers = new Map();
  let clock = 0, timerId = 0;
  const mutations = [];
  const matches = (node, selector) => {
    const attr = selector.match(/\[([^=\]]+)(?:="([^"]*)")?\]/);
    if (attr && (node.getAttribute(attr[1]) == null || (attr[2] != null && node.getAttribute(attr[1]) !== attr[2]))) return false;
    const id = selector.match(/#([\w-]+)/);
    if (id && node.id !== id[1]) return false;
    const classes = [...selector.matchAll(/\.([\w-]+)/g)].map(m => m[1]);
    if (!classes.every(c => node.classList.contains(c))) return false;
    const tag = selector.match(/^[a-z]+/i)?.[0];
    return !tag || node.tagName === tag.toUpperCase();
  };
  class Node {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null;
      this.attrs = {}; this.dataset = {}; this.style = {}; this.listeners = {}; this.value = '';
      this._text = ''; this.baseRect = { left: 400, top: 120, width: 360, height: 420 };
      this.classList = {
        contains: c => (this.attrs.class || '').split(/\s+/).includes(c),
        add: (...cs) => this.setAttribute('class', [...new Set([...(this.attrs.class || '').split(/\s+/).filter(Boolean), ...cs])].join(' ')),
        remove: (...cs) => this.setAttribute('class', (this.attrs.class || '').split(/\s+/).filter(c => !cs.includes(c)).join(' ')),
        toggle: (c, on) => { const yes = on ?? !this.classList.contains(c); this.classList[yes ? 'add' : 'remove'](c); return yes; }
      };
    }
    setAttribute(k, v) {
      const oldValue = this.attrs[k]; this.attrs[k] = String(v);
      if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v);
      if (oldValue !== String(v)) mutations.push({ target: this, type: 'attributes', attributeName: k, oldValue });
    }
    getAttribute(k) { return this.attrs[k] ?? null; }
    removeAttribute(k) { delete this.attrs[k]; }
    get id() { return this.attrs.id; } set id(v) { this.setAttribute('id', v); }
    get className() { return this.attrs.class || ''; } set className(v) { this.setAttribute('class', v); }
    get textContent() { return this._text + this.children.map(n => n.textContent).join(''); }
    set textContent(v) { this._text = v == null ? '' : String(v); this.children = []; mutations.push({ target: this, type: 'childList', addedNodes: [], removedNodes: [] }); }
    get innerHTML() { return this._text; }
    set innerHTML(v) { const removedNodes = this.children; this.children = []; this._text = v; mutations.push({ target: this, type: 'childList', addedNodes: [], removedNodes }); }
    appendChild(node) { this.children.push(node); node.parentNode = this; mutations.push({ target: this, type: 'childList', addedNodes: [node], removedNodes: [] }); return node; }
    append(...nodes) { nodes.forEach(n => this.appendChild(n)); }
    prepend(node) { this.insertBefore(node, this.children[0]); }
    insertBefore(node, ref) { const i = this.children.indexOf(ref); if (i < 0) return this.appendChild(node); this.children.splice(i, 0, node); node.parentNode = this; return node; }
    querySelectorAll(s) { return this.children.flatMap(c => [...(matches(c, s) ? [c] : []), ...c.querySelectorAll(s)]); }
    querySelector(s) { return this.querySelectorAll(s)[0] || null; }
    closest(s) { return matches(this, s) ? this : this.parentNode?.closest(s) || null; }
    contains(n) { return n === this || this.children.some(c => c.contains(n)); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(f => f !== fn); }
    dispatch(type, extra = {}) {
      const e = { target: this, currentTarget: this, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...extra };
      for (let n = this; n; n = n.parentNode) { e.currentTarget = n; for (const fn of n.listeners[type] || []) fn(e); if (e.stopped) break; }
      return e;
    }
    click() { if (!this.disabled) this.dispatch('click'); }
    focus() { document.activeElement = this; this.dispatch('focus'); }
    blur() { document.activeElement = null; this.dispatch('blur'); }
    setPointerCapture() {} releasePointerCapture() {} scrollIntoView() {}
    getBoundingClientRect() {
      const b = this.baseRect;
      const width = Math.min(parseFloat(this.style.width) || b.width, parseFloat(this.style.maxWidth) || Infinity);
      const height = Math.min(parseFloat(this.style.height) || b.height, parseFloat(this.style.maxHeight) || Infinity);
      const left = Number.isFinite(parseFloat(this.style.left)) ? parseFloat(this.style.left) : b.left;
      const top = Number.isFinite(parseFloat(this.style.top)) ? parseFloat(this.style.top) : b.top;
      return { left, top, width, height, right: left + width, bottom: top + height };
    }
    get offsetWidth() { return this.getBoundingClientRect().width; }
    get offsetHeight() { return this.getBoundingClientRect().height; }
  }
  const document = new Node('document'); document.body = document.appendChild(new Node('body'));
  document.createElement = tag => new Node(tag);
  document.createTextNode = text => { const n = new Node('text'); n.textContent = text; return n; };
  document.getElementById = id => document.querySelector(`#${id}`);
  document.visibilityState = 'visible'; document.hidden = false;
  const appNode = document.body.appendChild(new Node()); appNode.id = 'app';
  for (const id of ['route-list', 'theater-list', 'context-card', 'route-controls', 'route-progress', 'route-prev', 'route-next', 'route-play', 'route-exit', 'search-input', 'search-results', 'compare-controls', 'toast']) {
    const n = appNode.appendChild(new Node(id.includes('input') ? 'input' : 'div')); n.id = id;
    if (['context-card', 'route-controls', 'search-results'].includes(id)) n.classList.add('hidden');
  }
  for (const panel of ['routes', 'theaters']) { const n = appNode.appendChild(new Node('button')); n.className = 'sidebar-tab'; n.setAttribute('data-panel', `panel-${panel}`); }
  const tools = appNode.appendChild(new Node()); tools.className = 'tools'; tools.setAttribute('aria-label', '地图工具');
  const searchBox = appNode.appendChild(new Node()); searchBox.className = 'search-box';
  for (const id of ['search-input', 'search-results']) {
    const n = document.getElementById(id); appNode.children = appNode.children.filter(c => c !== n); searchBox.appendChild(n);
  }
  const window = new Node(); window.innerWidth = 1280; window.innerHeight = 900; window.matchMedia = () => ({ matches: true });
  const setTimeout = (fn, ms = 0) => { timers.set(++timerId, { fn, at: clock + ms }); return timerId; };
  const clearTimeout = id => timers.delete(id);
  async function settle() { for (let i = 0; i < 12; i++) await Promise.resolve(); }
  async function tick(ms) {
    const end = clock + ms;
    while (true) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      timers.delete(next[0]); clock = next[1].at; next[1].fn(); await settle();
    }
    clock = end; await settle();
  }
  function flushMutations() {
    for (let i = 0; mutations.length && i < 10; i++) {
      const batch = mutations.splice(0);
      for (const obs of observers) {
        const rows = batch.filter(m => m.target === obs.target && ((m.type === 'childList' && obs.options.childList) || (m.type === 'attributes' && obs.options.attributes && (!obs.options.attributeFilter || obs.options.attributeFilter.includes(m.attributeName)))));
        if (rows.length) obs.fn(rows);
      }
    }
  }
  class MapDouble {
    constructor() { this.sources = {}; this.layers = {}; this.events = {}; this.loaded = true; }
    on(type, layer, fn) { (this.events[type] ||= []).push({ layer: typeof layer === 'string' ? layer : null, fn: fn || layer }); }
    once(type, fn) { (this.events[type] ||= []).push({ fn, once: true }); }
    off(type, fn) { this.events[type] = (this.events[type] || []).filter(e => e.fn !== fn); }
    emit(type, data = {}) { if (type === 'load') this.loaded = true; for (const e of [...(this.events[type] || [])]) { if (e.once) this.off(type, e.fn); e.fn(data); } }
    getSource(id) { return this.sources[id]; } getLayer(id) { return this.layers[id]; }
    addSource(id, source) { if (!this.loaded) throw new Error('style not loaded'); this.sources[id] = { ...source, setData(data) { this.data = data; } }; }
    addLayer(layer) { this.layers[layer.id] = layer; }
    removeLayer(id) { delete this.layers[id]; } removeSource(id) { delete this.sources[id]; }
    getStyle() { return {}; } getCanvas() { return { style: {} }; }
    areTilesLoaded() { return true; } isMoving() { return false; }
    getZoom() { return this.zoom ?? 10; }
  }
  const calls = [], voyager = { visible: false, show() { this.visible = true; }, hide() { this.visible = false; }, moveTo() {} };
  const learning = { observe: '观察线索', evidence: '判读证据', caution: '解释边界', question: '思考问题' };
  const stops = [0, 1, 2].map(i => ({ name: `站${i}`, coords: [100 + i, 30], zoom: 8, compare: i !== 1, year: 1400 + i, story: `站点原文${i}`, learning }));
  stops[0].chapters = [0, 1].map(i => ({ ...stops[i], name: `细读${i}` }));
  const app = {
    routes: [{ id: 'test', name: '路线甲', nameEn: 'Route A', period: '1400', summary: '路线原文', grade: 'full', color: '#fff', stops, learning }],
    theaters: ['a', 'b'].map((id, i) => ({ id, region: 'china', name: `剧场${id}`, nameEn: id, coords: [110 + i, 35], focusSpan: [1, 1], zoom: 8, narration: '剧场原文', knowledge: { title: '知识标题', text: '知识原文' }, task: { prompt: '任务原文', hint: '任务提示' }, learning, sources: [{ title: '来源标题', url: 'https://example.org/evidence' }] })),
    releases: [0, 1, 2, 3].map(n => ({ n, d: `202${n}-01-01` })), theaterMeta: { earlyRelease: 0, lateRelease: 3 }, gazetteer: [{ name: 'Alpha', alias: [], coords: [100, 30] }],
    state: { mode: 'explore', releaseIdx: 3, compare: { earlyIdx: 0, lateIdx: 3, split: .5 }, activeRoute: null, activeTheater: null, follow: null, detailParent: null },
    map: new MapDouble(), mapB: new MapDouble(), mapBLoaded: true,
    exitDeepTime() { calls.push('deep-exit'); this.state.mode = 'explore'; },
    enterCompare(opts = {}) { calls.push('compare-enter'); Object.assign(this.state.compare, opts); this.state.mode = 'compare'; this.setMeasure(false); },
    exitCompare() { calls.push('compare-exit'); this.state.mode = 'explore'; },
    setRelease(idx) { calls.push(`release:${idx}`); this.state.releaseIdx = idx; },
    setMeasure(on) { calls.push(`measure:${on}`); this.measuring = on; },
    enterFocus() {}, leaveFocus() {}, beginPrefetchSession() { calls.push('prefetch-begin'); }, cancelPrefetch() { calls.push('prefetch-cancel'); }, prefetchStop() { calls.push('prefetch'); },
    invalidateAnalysis() { calls.push('invalidate'); }, cancelAI() { calls.push('cancel-ai'); }, aiCommentary() { calls.push('ai'); }, diffScan() { calls.push('scan'); }
  };
  const requests = [];
  const context = vm.createContext({ console, document, window, AbortController, AbortSignal, URL, setTimeout, clearTimeout,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: fn => setTimeout(() => fn(clock), 16), cancelAnimationFrame: clearTimeout, performance: { now: () => clock },
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe(target, options) { Object.assign(this, { target, options }); observers.push(this); } },
    ResizeObserver: class { constructor(fn) { this.fn = fn; } observe() {} },
    fetch: (url, options) => new Promise((resolve, reject) => requests.push({ url, options, resolve, reject })),
    flyTo: () => {}, fitBounds: () => {}, subjectOffset: () => [0, 0], greatCircle: (a, b) => [a, b], haversine: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]),
    markerFor: () => ({ label: '标记', glyph: '' }), createVoyager: () => voyager
  });
  function load(file, exported) {
    const code = readFileSync(new URL(file, root), 'utf8').replace(/^import .*?;\s*$/gm, '').replace(/\bexport /g, '');
    vm.runInContext(`{ ${code}\nObject.assign(globalThis, { ${exported.join(', ')} }); }`, context, { filename: file });
  }
  load('ui.js', ['el', 'show', 'hide', 'pad2', 'fmtCoords', 'toast', 'debounce']);
  function init(file, name) { load(file, [name]); context[name](app); }
  const byId = id => document.getElementById(id);
  const button = text => byId('context-card').querySelectorAll('button').find(n => n.textContent === text);
  return { app, calls, document, window, init, byId, button, tick, settle, flushMutations, voyager, requests, Node, ctx: context, expose: (file, names) => load(file, names) };
}

function navigation() { const h = harness(); h.init('theaters.js', 'initTheaters'); h.init('routes.js', 'initRoutes'); return h; }
function search() {
  const h = navigation();
  h.expose('cities.js', ['setCities', 'lookupCity', 'searchCities', 'citiesReady']);
  h.init('search.js', 'initSearch');
  return h;
}
const photon = features => ({ ok: true, json: async () => ({ features }) });

test('old same-word requests cannot overwrite a new query session or reopen after outside click', async () => {
  const h = search(), input = h.byId('search-input'), results = h.byId('search-results');
  input.value = 'Alpha'; input.focus(); await h.tick(350);
  input.value = 'Beta'; input.dispatch('input'); await h.tick(350);
  input.value = 'Alpha'; input.dispatch('input'); await h.tick(350);
  h.requests[2].resolve(photon([feature('Latest Alpha', [10, 20])])); await h.settle();
  h.requests[0].resolve(photon([feature('Stale Alpha', [11, 20])])); h.requests[1].resolve(photon([feature('Stale Beta', [12, 20])])); await h.settle();
  assert.match(results.textContent, /Latest Alpha/); assert.doesNotMatch(results.textContent, /Stale/);
  h.document.body.click(); assert.equal(input.getAttribute('aria-expanded'), 'false'); assert.equal(input.getAttribute('aria-activedescendant'), null);
  input.dispatch('keydown', { key: 'Enter' }); assert.equal(h.app.state.mode, 'explore');
});

test('local six plus remote five retain eight total and preserve mouse selection', async () => {
  const h = search(), input = h.byId('search-input'), results = h.byId('search-results');
  h.app.gazetteer = Array.from({ length: 9 }, (_, i) => ({ name: `Place local ${i}`, alias: [], coords: [i, 20] }));
  input.value = 'Place'; input.focus(); await h.tick(350); assert.equal(results.querySelectorAll('.search-item').length, 6);
  assert.match(h.requests[0].url, /limit=5/);
  h.requests[0].resolve(photon(Array.from({ length: 7 }, (_, i) => feature(`Place remote ${i}`, [i, 30])))); await h.settle();
  const options = results.querySelectorAll('.search-item'); assert.equal(options.length, 8);
  assert.equal(options[5].textContent.includes('local 5'), true); assert.equal(options[7].textContent.includes('remote 1'), true);
  let chosen; h.app.gotoPlace = item => chosen = item;
  const down = options[7].dispatch('pointerdown'); assert.equal(down.defaultPrevented, true); options[7].click();
  assert.equal(chosen.name, 'Place remote 1'); assert.equal(results.classList.contains('hidden'), true);
});

test('search timeout, HTTP error and malformed response show recoverable state with local results', async () => {
  const h = search(), input = h.byId('search-input'), results = h.byId('search-results');
  input.value = 'Alpha'; input.focus(); await h.tick(350);
  const first = h.requests[0]; first.options.signal.addEventListener('abort', () => first.reject(new Error('aborted')), { once: true });
  await h.tick(8000); assert.equal(first.options.signal.aborted, true); assert.match(results.textContent, /网络/); assert.equal(results.querySelectorAll('.search-item').length, 1);
  input.dispatch('input'); await h.tick(350); h.requests[1].resolve({ ok: false }); await h.settle(); assert.match(results.textContent, /网络/);
  input.dispatch('input'); await h.tick(350); h.requests[2].resolve({ ok: true, json: async () => ({ invalid: true }) }); await h.settle(); assert.match(results.textContent, /网络/);
  assert.equal(results.getAttribute('aria-busy'), 'false');
});

test('invalid coordinates never become destinations and blur/empty input cancel the request', async () => {
  const h = search(), input = h.byId('search-input'), results = h.byId('search-results');
  input.value = 'Place'; input.focus(); await h.tick(350);
  h.requests[0].resolve(photon([feature('NaN', [NaN, 0]), feature('Infinite', [0, Infinity]), feature('West', [-181, 0]), feature('Missing', [0]), feature('Pole', [180, -90]), { properties: {}, geometry: { type: 'Polygon', coordinates: [0, 0] } }])); await h.settle();
  assert.equal(results.querySelectorAll('.search-item').length, 1); assert.match(results.textContent, /Pole/);
  h.app.gotoPlace({ name: 'bad', coords: [0, 91] }); assert.equal(h.app.state.mode, 'explore');
  input.dispatch('input'); await h.tick(350); input.blur(); assert.equal(h.requests[1].options.signal.aborted, true);
  h.requests[1].resolve(photon([feature('Late', [0, 0])])); await h.settle(); assert.equal(results.classList.contains('hidden'), true);
  input.value = ''; input.dispatch('input'); await h.tick(350); assert.equal(h.requests.length, 2);
});

test('automatic travel advances then stops at end; exit leaves no running route chain', async () => {
  const h = navigation(); h.app.startFollow('test'); h.byId('route-play').click(); await h.tick(9000); assert.equal(h.app.state.follow.idx, 1);
  await h.tick(18000); assert.equal(h.app.state.follow.idx, 2); assert.equal(h.byId('route-play').classList.contains('playing'), false);
  h.app.startFollow('test'); h.byId('route-play').click(); h.app.exitFollow(); await h.tick(27000);
  assert.equal(h.app.state.follow, null); assert.equal(h.app.state.activeRoute, null); assert.equal(h.voyager.visible, false);
});

test('clearing routes cancels pending idle prefetch; theater transitions do not cancel their fresh preheat', async () => {
  const h = navigation(); h.app.map.areTilesLoaded = () => false;
  h.app.startFollow('test'); h.app.clearRouteState(); h.calls.length = 0; h.app.map.emit('idle');
  assert.equal(h.calls.includes('prefetch'), false);
  h.app.beginPrefetchSession(); h.app.prefetchStop(); h.app.showTheater('a'); h.app.showTheater('b');
  assert.equal(h.calls.includes('prefetch-cancel'), false);
  await h.tick(500); assert.equal(h.app.map.getSource('focus').data.features[0].geometry.coordinates[0][0][0], 110);
});

test('focus and route load callbacks reject cleared sessions even if a callback was already queued', () => {
  const h = navigation(); h.app.mapB.loaded = false; h.app.mapBLoaded = false;
  h.app.showTheater('a'); const oldFocus = h.app.mapB.events.load[0].fn;
  h.app.clearContext(); h.app.showTheater('a'); h.app.mapB.loaded = true; oldFocus();
  assert.equal(h.app.mapB.getSource('focus'), undefined);
  h.app.startFollow('test'); const oldRoute = h.app.mapB.events.load[0].fn;
  h.app.clearRouteState(); h.app.startFollow('test', 1); oldRoute();
  assert.equal(h.app.mapB.getSource('route'), undefined);
  h.app.mapB.emit('load'); assert.ok(h.app.mapB.getSource('route'));
});

test('already queued stale load callbacks cannot detach cancellation tracking for the new session', () => {
  const h = navigation(); h.app.mapB.loaded = false; h.app.mapBLoaded = false;
  h.app.showTheater('a'); const staleFocus = h.app.mapB.events.load[0].fn;
  h.app.showTheater('b'); staleFocus(); h.app.clearContext();
  assert.equal(h.app.mapB.events.load.length, 0);
  h.app.startFollow('test'); const staleRoute = h.app.mapB.events.load[0].fn;
  h.app.startFollow('test', 1); staleRoute(); h.app.clearRouteState();
  assert.equal(h.app.mapB.events.load.length, 0);
});

test('optional learning uses route, stop and chapter values independently and remains optional', () => {
  const h = navigation(), card = h.byId('context-card');
  const route = h.app.routes[0];
  for (const [obj, label] of [[route, '路线'], [route.stops[0], '站点'], [route.stops[0].chapters[0], '章节']]) {
    obj.learning = Object.fromEntries(['observe', 'evidence', 'caution', 'question'].map(k => [k, `${label}-${k}`]));
  }
  h.app.showRoute('test'); for (const k of ['observe', 'evidence', 'caution', 'question']) assert.ok(card.textContent.includes(`路线-${k}`));
  h.app.startFollow('test'); for (const k of ['observe', 'evidence', 'caution', 'question']) assert.ok(card.textContent.includes(`站点-${k}`));
  h.app.enterDetail('test', 0); for (const k of ['observe', 'evidence', 'caution', 'question']) assert.ok(card.textContent.includes(`章节-${k}`));
  delete h.app.theaters[0].learning; delete h.app.theaters[0].sources; h.app.showTheater('a');
  assert.equal(card.querySelectorAll('[role="tabpanel"]').length, 2); assert.ok(h.button('单图量测早期')); assert.match(card.textContent, /知识原文.*任务原文/);
});

test('scene cleanup works without optional analysis/AI hooks and closes theater measurement on navigation', () => {
  const h = search(); delete h.app.invalidateAnalysis; delete h.app.cancelAI;
  h.app.showTheater('a'); h.button('单图量测早期').click(); assert.equal(h.app.measuring, true);
  h.app.startFollow('test', 1); assert.equal(h.app.measuring, false);
  h.app.gotoPlace({ name: 'place', coords: [0, 0] }); assert.equal(h.app.state.activeTheater, null); assert.equal(h.app.state.activeRoute, null);
});

test('card pointer shrink/restore remains available and restore after viewport shrink stays inside', () => {
  const h = harness(), card = h.byId('context-card'); card.className = 'moved'; h.init('cardresize.js', 'initCardResize'); h.flushMutations();
  const grip = h.byId('card-chrome').querySelector('.grip-sw');
  grip.dispatch('pointerdown', { clientX: 400, clientY: 120, pointerId: 1 }); grip.dispatch('pointermove', { clientX: 500, clientY: -150 }); grip.dispatch('pointerup'); h.flushMutations();
  assert.equal(card.classList.contains('collapsed'), true);
  h.window.innerWidth = 280; h.window.innerHeight = 240; h.window.dispatch('resize'); h.document.querySelector('.card-restore').click(); h.flushMutations();
  assert.equal(card.classList.contains('collapsed'), false);
  const r = card.getBoundingClientRect(); assert.ok(r.left >= 0 && r.top >= 0 && r.right <= 280 && r.bottom <= 240);
});
const feature = (name, coords) => ({ properties: { name, country: '测试国' }, geometry: { type: 'Point', coordinates: coords } });

test('exitFollow clears active route and both map mirrors, but detail returns to its parent', () => {
  const h = navigation();
  h.app.startFollow('test'); h.app.enterDetail('test', 0); h.app.exitFollow();
  assert.equal(h.app.state.follow.routeId, 'test'); assert.equal(h.app.state.follow.idx, 0);
  h.app.exitFollow();
  assert.equal(h.app.state.activeRoute, null); assert.equal(h.app.state.detailParent, null);
  assert.equal(h.voyager.visible, false);
  assert.equal(h.app.map.getSource('route'), undefined); assert.equal(h.app.mapB.getSource('route'), undefined);
});

test('direct follow exits deep time and clears theater, analysis and measurement without losing detail parent', () => {
  const h = navigation(); h.app.showTheater('a'); h.app.state.mode = 'deeptime'; h.app.measuring = true; h.calls.length = 0;
  h.app.startFollow('test', 1);
  assert.ok(h.calls.includes('deep-exit')); assert.equal(h.app.state.activeTheater, null); assert.equal(h.app.measuring, false);
  assert.ok(h.calls.includes('invalidate')); assert.ok(h.calls.includes('cancel-ai'));
  h.app.enterDetail('test', 0); assert.equal(h.app.state.detailParent.routeId, 'test');
  h.app.startFollow('test', 1); assert.equal(h.app.state.detailParent, null);
});

test('manual jump, pauseRoute and hidden page stop automatic chain while pause preserves navigation', async () => {
  const h = navigation(); h.app.startFollow('test'); h.byId('route-play').click(); h.byId('route-next').click(); await h.tick(10000);
  assert.equal(h.app.state.follow.idx, 1);
  h.byId('route-play').click(); h.app.pauseRoute(); await h.tick(10000);
  assert.equal(h.app.state.follow.idx, 1); h.byId('route-next').click(); assert.equal(h.app.state.follow.idx, 2);
  h.app.startFollow('test'); h.byId('route-play').click(); h.document.hidden = true; h.document.visibilityState = 'hidden'; h.document.dispatch('visibilitychange'); await h.tick(20000);
  assert.equal(h.app.state.follow.idx, 0);
});

test('late map load cannot restore cleared route or voyager', () => {
  const h = navigation(); h.app.mapB.loaded = false; h.app.mapBLoaded = false;
  h.app.startFollow('test'); h.app.clearRouteState(); h.app.mapB.emit('load');
  assert.equal(h.app.mapB.getSource('route'), undefined); assert.equal(h.voyager.visible, false);
});

test('clearing theater cancels delayed focus and stale load callbacks', async () => {
  const h = navigation(); h.app.mapB.loaded = false; h.app.mapBLoaded = false;
  h.app.showTheater('a'); h.app.clearContext(); await h.tick(500); h.app.mapB.emit('load');
  assert.equal(h.app.map.getSource('focus')?.data.features.length || 0, 0);
  assert.equal(h.app.mapB.getSource('focus')?.data.features.length || 0, 0);
});

test('only current theater paints unloaded map B; show clears before starting new scene', async () => {
  const h = navigation(); h.app.mapB.loaded = false; h.app.mapBLoaded = false;
  h.app.showTheater('a'); h.app.showTheater('b'); await h.tick(500); h.app.mapB.emit('load');
  assert.equal(h.app.mapB.getSource('focus').data.features[0].geometry.coordinates[0][0][0], 110);
  assert.ok(h.calls.indexOf('invalidate') < h.calls.indexOf('compare-enter'));
});

test('every theater task measures selected early/late versions without destroying card, then restores compare', () => {
  const h = navigation();
  for (const theater of h.app.theaters) {
    h.app.showTheater(theater.id); h.button('判读小任务').click();
    h.app.state.compare.earlyIdx = 1; h.app.state.compare.lateIdx = 2;
    const card = h.byId('context-card'), panel = card.querySelector('.task[role="tabpanel"]');
    h.calls.length = 0;
    const early = h.button('单图量测早期'); assert.ok(early); early.click();
    assert.equal(h.app.state.mode, 'explore'); assert.equal(h.app.state.activeTheater, theater.id);
    assert.equal(card.querySelector('.task[role="tabpanel"]'), panel); assert.equal(panel.classList.contains('hidden'), false);
    assert.deepEqual(h.calls.filter(c => /^(compare-exit|release:|measure:true)/.test(c)), ['compare-exit', 'release:1', 'measure:true']);
    h.button('单图量测晚期').click(); assert.equal(h.app.state.releaseIdx, 2);
    h.button('返回双期对比').click(); assert.equal(h.app.measuring, false); assert.equal(h.app.state.mode, 'compare');
    assert.equal(h.app.state.compare.earlyIdx, 1); assert.equal(h.app.state.compare.lateIdx, 2);
    assert.match(card.textContent, /距离.*非面积|距离.*不.*面积/);
  }
});

test('optional learning and sources enrich existing tabs and route/stop/chapter cards without replacing narration', () => {
  const h = navigation(); h.app.showTheater('a');
  const card = h.byId('context-card'); assert.equal(card.querySelectorAll('[role="tab"]').length, 2);
  for (const text of ['剧场原文', '知识原文', '任务原文', '观察线索', '判读证据', '解释边界', '思考问题', '来源标题']) assert.ok(card.textContent.includes(text), text);
  h.button('抽样寻找变化').click(); assert.ok(h.calls.includes('scan'));
  h.app.showRoute('test'); for (const text of ['路线原文', '观察线索', '判读证据', '解释边界', '思考问题']) assert.ok(card.textContent.includes(text), text);
  h.app.startFollow('test', 1); assert.match(card.textContent, /本站以单期现代底图定位，历史轨迹为复原示意/); assert.match(card.textContent, /拍摄日期/);
  h.app.enterDetail('test', 0); for (const text of ['观察线索', '判读证据', '解释边界', '思考问题']) assert.ok(card.textContent.includes(text), text);
});

test('editing query immediately invalidates visible results and aborts previous fetch before debounce', async () => {
  const h = search(), input = h.byId('search-input'), results = h.byId('search-results');
  input.value = 'Alpha'; input.focus(); input.dispatch('input'); await h.tick(350);
  assert.equal(results.querySelectorAll('.search-item').length, 1);
  let selected = 0; h.app.gotoPlace = () => selected++;
  input.value = 'Beta'; input.dispatch('input'); input.dispatch('keydown', { key: 'Enter' });
  assert.equal(selected, 0); assert.equal(h.requests[0].options.signal.aborted, true);
  h.requests[0].resolve(photon([feature('Alpha old', [1, 2])])); await h.settle(); assert.equal(results.textContent.includes('Alpha old'), false);
});

test('Escape consumes keyboard event, clears query session, and late same-query responses cannot reopen it', async () => {
  const h = search(), input = h.byId('search-input'), results = h.byId('search-results');
  input.value = 'Alpha'; input.focus(); await h.tick(350);
  const e = input.dispatch('keydown', { key: 'Escape' }); assert.equal(e.stopped, true); assert.equal(e.defaultPrevented, true);
  h.requests[0].resolve(photon([feature('Old remote', [1, 2])])); await h.settle();
  assert.equal(results.classList.contains('hidden'), true);
  let selected = false; h.app.gotoPlace = () => selected = true; input.dispatch('keydown', { key: 'Enter' }); assert.equal(selected, false);
});

test('search reports loading, empty and offline; validates coordinates, deduplicates by name+coords and exposes keyboard ARIA', async () => {
  const h = search(), input = h.byId('search-input'), results = h.byId('search-results');
  input.value = 'Alpha'; input.focus(); await h.tick(350);
  assert.equal(input.getAttribute('role'), 'combobox'); assert.equal(results.getAttribute('aria-busy'), 'true');
  h.requests[0].resolve(photon([feature('Alpha', [100, 30]), feature('Alpha', [101, 30]), feature('Alpha', [101, 30]), feature('Invalid', [181, 91]), feature('String coords', ['1', 2])])); await h.settle();
  assert.equal(results.querySelectorAll('.search-item').length, 2); assert.match(results.textContent, /Photon.*OSM/);
  input.dispatch('keydown', { key: 'ArrowDown' }); assert.ok(input.getAttribute('aria-activedescendant'));
  input.dispatch('keydown', { key: 'ArrowDown' }); let chosen; h.app.gotoPlace = p => chosen = p;
  input.dispatch('keydown', { key: 'Enter' }); assert.equal(chosen.coords[0], 101);
  input.value = 'Unknown'; input.dispatch('input'); await h.tick(350); h.requests[1].resolve(photon([])); await h.settle(); assert.match(results.textContent, /未找到|没有找到/);
  input.value = 'Offline'; input.dispatch('input'); await h.tick(350); h.requests[2].reject(new Error('network')); await h.settle(); assert.match(results.textContent, /离线|网络/);
});

test('gotoPlace leaves deep time and clears route/context before compare; instant actions remain', () => {
  const h = search(); h.app.showTheater('a'); h.app.state.mode = 'deeptime'; h.calls.length = 0;
  h.app.gotoPlace({ name: '地点', coords: [100, 30] });
  assert.ok(h.calls.indexOf('deep-exit') >= 0); assert.ok(h.calls.indexOf('invalidate') < h.calls.indexOf('compare-enter'));
  assert.equal(h.app.map.getSource('focus')?.data.features.length || 0, 0);
  assert.match(h.byId('context-card').textContent, /发布日期.*不是.*拍摄日期/);
  h.button('抽样寻找变化').click(); h.button('AI 解说').click(); assert.ok(h.calls.includes('scan')); assert.ok(h.calls.includes('ai'));
});

test('viewport shrink limits card dimensions before clamping its position', () => {
  const h = harness(); const card = h.byId('context-card'); card.className = 'moved'; card.style.width = '650px'; card.style.height = '700px'; card.style.left = '400px'; card.style.top = '100px';
  h.init('cardresize.js', 'initCardResize'); h.window.innerWidth = 320; h.window.innerHeight = 260; h.window.dispatch('resize');
  const r = card.getBoundingClientRect(); assert.ok(r.width <= 320 && r.height <= 260); assert.ok(r.left >= 0 && r.top >= 0); assert.ok(r.right <= 320 && r.bottom <= 260);
});

test('new card children expand collapsed content but user can still fold; card keyboard move/resize/reset are available', () => {
  const h = harness(), card = h.byId('context-card'); card.className = ''; h.init('cardresize.js', 'initCardResize'); h.flushMutations();
  card.classList.add('collapsed'); h.flushMutations(); assert.equal(card.classList.contains('collapsed'), true);
  card.innerHTML = ''; card.appendChild(new h.Node('p')); h.flushMutations(); assert.equal(card.classList.contains('collapsed'), false);
  const chrome = h.byId('card-chrome'), grip = chrome.querySelector('.card-grip');
  assert.equal(card.getAttribute('tabindex'), '0'); assert.match(card.getAttribute('aria-label'), /方向键移动/);
  assert.equal(grip.getAttribute('tabindex'), '0'); assert.match(grip.getAttribute('aria-label'), /方向键缩放/);
  const left = card.getBoundingClientRect().left; card.dispatch('keydown', { key: 'ArrowLeft' }); assert.ok(card.getBoundingClientRect().left < left);
  const width = card.offsetWidth; grip.dispatch('keydown', { key: 'ArrowLeft' }); assert.ok(card.offsetWidth > width);
  const reset = chrome.querySelector('[aria-label="复位布局"]'); assert.ok(reset); reset.click(); assert.equal(card.classList.contains('moved'), false); assert.equal(card.style.width, '');
  chrome.querySelector('.card-fold').click(); h.flushMutations(); assert.equal(card.classList.contains('folded'), true);
});

test('tools container supports keyboard movement/reset while retaining pointer docking and restore', () => {
  const h = harness(); h.init('toolsdrag.js', 'initToolsDrag'); h.init('toolsdrag.js', 'initCompareDrag');
  const target = h.document.querySelector('.tools'), left = target.getBoundingClientRect().left;
  assert.equal(target.getAttribute('tabindex'), '0'); assert.equal(target.getAttribute('aria-label'), '地图工具'); assert.match(target.title, /方向键移动/);
  target.dispatch('keydown', { key: 'ArrowLeft' }); assert.ok(target.getBoundingClientRect().left < left);
  target.dispatch('keydown', { key: 'Home' }); assert.equal(target.classList.contains('floating'), false);
  const reset = target.querySelector('[aria-label="复位布局"]'); assert.ok(reset); assert.ok(reset.getAttribute('title'));
  target.dispatch('pointerdown', { clientX: 400, clientY: 120, pointerId: 1 });
  target.dispatch('pointermove', { clientX: 0, clientY: 120, pointerId: 1 });
  target.dispatch('pointerup', { clientX: 0, clientY: 120, pointerId: 1 });
  assert.equal(target.classList.contains('docked'), true);
  h.document.querySelector('.tools-tab').click(); assert.equal(target.classList.contains('floating'), true);
  reset.click(); assert.equal(target.classList.contains('floating'), false);
  assert.equal(h.byId('compare-controls').classList.contains('floating'), false, 'fixed compare controls remain stationary');
});

/* ---- 目录外小城市地理编码（千问球 geo 导航） ---- */
const geoFeature = (name, coords, osm_key, osm_value) => ({ properties: { name, osm_key, osm_value, country: '中国' }, geometry: { type: 'Point', coordinates: coords } });
const geocodeHarness = () => { const h = search(); h.expose('search.js', ['geocodePlace']); return h; };

test('geocodePlace picks the city itself, not the same-name railway station or motorway junction', async () => {
  const h = geocodeHarness();
  const pending = h.ctx.geocodePlace('商丘');
  assert.match(h.requests[0].url, /limit=20/);
  h.requests[0].resolve(photon([
    geoFeature('商丘', [115.6518, 34.446], 'railway', 'station'),
    geoFeature('商丘', [115.5658, 34.3667], 'highway', 'motorway_junction'),
    geoFeature('商丘市', [115.6507, 34.4168], 'place', 'city'),
  ]));
  const hit = await pending;
  assert.equal(hit.name, '商丘市');
  assert.deepEqual(hit.coords, [115.6507, 34.4168]);
  assert.equal(h.requests.length, 1);
});

test('multilingual OSM names match on their Chinese part, so the city beats the county centroid', async () => {
  const h = geocodeHarness();
  const pending = h.ctx.geocodePlace('库尔勒');
  h.requests[0].resolve(photon([
    geoFeature('库尔勒市', [85.716, 41.673], 'place', 'county'),
    geoFeature('库尔勒市 كورلا', [86.174, 41.724], 'place', 'city'),
  ]));
  const hit = await pending;
  assert.equal(hit.name, '库尔勒市');
  assert.deepEqual(hit.coords, [86.174, 41.724]);
});

test('when no administrative place is recalled, geocodePlace retries with the 市 suffix', async () => {
  const h = geocodeHarness();
  const pending = h.ctx.geocodePlace('香格里拉');
  h.requests[0].resolve(photon([
    geoFeature('香格里拉', [121.413, 28.665], 'landuse', 'residential'),
    geoFeature('香格里拉', [117.326, 31.879], 'place', 'neighbourhood'),
  ]));
  await h.settle();
  assert.equal(h.requests.length, 2);
  assert.equal(new URL(h.requests[1].url).searchParams.get('q'), '香格里拉市');
  h.requests[1].resolve(photon([geoFeature('香格里拉市 སེམས་ཀྱི་ཉི་ཟླ།', [99.704, 27.836], 'place', 'city')]));
  const hit = await pending;
  assert.equal(hit.name, '香格里拉市');
  assert.deepEqual(hit.coords, [99.704, 27.836]);
});

test('a same-name road is refused rather than used as a destination', async () => {
  const h = geocodeHarness();
  const pending = h.ctx.geocodePlace('剑桥');
  h.requests[0].resolve(photon([geoFeature('剑桥路', [115.77, 28.213], 'highway', 'primary')]));
  await h.settle();
  h.requests[1].resolve(photon([]));
  await h.settle();
  h.requests[2].resolve(photon([]));
  assert.equal(await pending, null);
  assert.equal(h.requests.length, 3);
});

test('a named scenic area counts as a destination even without an administrative place', async () => {
  const h = geocodeHarness();
  const pending = h.ctx.geocodePlace('阆中古城');
  h.requests[0].resolve(photon([
    geoFeature('阆中古城', [105.96, 31.58], 'railway', 'station'),
    geoFeature('阆中古城', [105.965, 31.577], 'tourism', 'theme_park'),
  ]));
  const hit = await pending;
  assert.deepEqual(hit.coords, [105.965, 31.577]);
});

/* ---- 内置中国行政区划离线索引（第一级地名解析） ---- */
const citiesData = JSON.parse(readFileSync(new URL('../src/data/cities-cn.json', import.meta.url), 'utf8'));
const indexed = () => { const h = geocodeHarness(); h.ctx.setCities(citiesData.places); return h; };

test('offline index covers the county-level cities the guide ball used to miss, with sane WGS-84 coordinates', () => {
  assert.ok(citiesData.places.length > 3000, `条目过少：${citiesData.places.length}`);
  assert.equal(citiesData.crs, 'WGS-84');
  assert.match(citiesData.source, /AreaCity/);
  for (const p of citiesData.places) {
    assert.ok(p.name.length >= 2 && !p.alias.includes(p.name), `名称异常：${p.name}`);
    const [lng, lat] = p.coords;
    assert.ok(Number.isFinite(lng) && Number.isFinite(lat) && lng > 70 && lng < 140 && lat > 3 && lat < 55,
      `坐标不在中国范围内：${p.name} ${p.coords}`);
  }
  for (const probe of ['商丘', '丽江', '香格里拉', '婺源', '阆中', '敦煌', '瑞金', '库尔勒']) {
    assert.ok(citiesData.places.some(p => p.name === probe || p.alias.includes(probe)), `缺少小城市：${probe}`);
  }
});

test('domestic city resolves from the index without any network request', async () => {
  const h = indexed();
  const hit = await h.ctx.geocodePlace('商丘');
  assert.equal(h.requests.length, 0, '离线命中不应请求 Photon');
  assert.equal(hit.name, '商丘');
  assert.match(hit.sub, /地级 · 商丘市/);
  assert.deepEqual(hit.coords, [115.6508, 34.4165]);
});

test('suffix, full name and pinyin spellings of one city all land on the same point', () => {
  const h = indexed();
  const coords = ['商丘', '商丘市', 'shangqiu', ' Shang Qiu '].map(q => h.ctx.lookupCity(q)?.coords.join());
  assert.equal(new Set(coords).size, 1, JSON.stringify(coords));
  assert.ok(coords[0], '存在未命中的写法');
});

test('the index prefers the city over a same-named district or county and refuses substring matches', () => {
  const h = indexed();
  assert.match(h.ctx.lookupCity('西安').sub, /地级/, '「西安」不该落到辽源市的西安区');
  assert.equal(h.ctx.lookupCity('伊宁').name, '伊宁市', '「伊宁」不该落到二十公里外的伊宁县');
  for (const notAPlace of ['南京路', '去商丘', '朝阳区', '鼓楼区']) {
    assert.equal(h.ctx.lookupCity(notAPlace), null, `${notAPlace} 不该被本地猜测`);
  }
});

test('an ambiguous name falls through to online geocoding instead of guessing a city', async () => {
  const h = indexed();
  const pending = h.ctx.geocodePlace('朝阳区');
  assert.match(h.requests[0].url, /limit=20/);
  h.requests[0].resolve(photon([geoFeature('朝阳区', [116.486, 39.921], 'place', 'county')]));
  assert.deepEqual((await pending).coords, [116.486, 39.921]);
});

test('the search box offers index hits for small cities before the network answers', async () => {
  const h = search();
  h.ctx.setCities(citiesData.places);
  const input = h.byId('search-input'), results = h.byId('search-results');
  input.value = '商丘'; input.focus(); await h.tick(350);
  assert.match(results.textContent, /商丘/, '等待 Photon 期间就该给出本地候选');
  assert.match(results.textContent, /内置索引/);
  h.requests[0].reject(new Error('network')); await h.settle();
  let chosen; h.app.gotoPlace = p => chosen = p;
  results.querySelectorAll('.search-item')[0].click();
  assert.equal(chosen.name, '商丘');
});
