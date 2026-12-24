import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { initTimeline } from '../src/timeline.js';
import { initPrefetch } from '../src/prefetch.js';

// Only the WebGL/asset boundary is replaced. map.js itself, ui.js, prefetch.js
// and the three-host tile resolver run unchanged; no real network is permitted.
const glBoundary = `
  export function setWorkerUrl() {}
  export function addProtocol() {}
  export class Map {
    constructor(options) { this.options = options; this.events = new globalThis.Map(); }
    on(name, fn) { this.events.set(name, fn); }
    setProjection(projection) { this.projection = projection; }
  }
`;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    let source;
    if (specifier === 'maplibre-gl') source = glBoundary;
    else if (specifier === 'maplibre-gl/dist/maplibre-gl.css') source = 'export {};';
    else if (specifier.endsWith('maplibre-gl-worker.mjs?worker&url')) source = 'export default "offline-worker.js";';
    if (source !== undefined) return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
    return next(specifier, context);
  }
});
const maps = await import('../src/map.js');
hooks.deregister();
const releases = JSON.parse(await readFile(new URL('../src/data/releases.json', import.meta.url), 'utf8'));

const originalGlobals = new WeakMap();
function globalValue(t, key, value) {
  if (!originalGlobals.has(t)) {
    const originals = new Map();
    originalGlobals.set(t, originals);
    t.after(() => {
      for (const [name, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    });
  }
  const originals = originalGlobals.get(t);
  if (!originals.has(key)) originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

class Node extends EventTarget {
  constructor(tag = 'div') {
    super();
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = new Map();
    this.className = '';
    this.dataset = {};
    this._text = '';
    this.innerHTML = '';
    this.value = '';
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      add: name => { if (!this.classList.contains(name)) this.className += ` ${name}`; },
      remove: name => { this.className = this.className.split(/\s+/).filter(v => v !== name).join(' '); },
      toggle: (name, on) => { const yes = on ?? !this.classList.contains(name); this.classList[yes ? 'add' : 'remove'](name); return yes; }
    };
  }
  get firstChild() { return this.children[0] || null; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this._text = value == null ? '' : String(value); this.children = []; }
  animate() { return { finished: Promise.resolve() }; }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'value') this.value = String(value);
    if (name === 'class') this.className = String(value);
  }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  appendChild(child) { this.children.push(child); return child; }
  append(...children) { this.children.push(...children); }
  fire(type) { this.dispatchEvent(new Event(type)); }
}

function documentFixture(t) {
  const document = new EventTarget();
  const nodes = new Map(['timeline-bar', 'toast'].map(id => [id, new Node()]));
  Object.assign(document, {
    hidden: false,
    visibilityState: 'visible',
    getElementById: id => nodes.get(id),
    createElement: tag => new Node(tag),
    createTextNode: text => Object.assign(new Node(), { textContent: text }),
    visibility(hidden) {
      this.hidden = hidden;
      this.visibilityState = hidden ? 'hidden' : 'visible';
      this.dispatchEvent(new Event('visibilitychange'));
    }
  });
  globalValue(t, 'document', document);
  globalValue(t, 'matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  return document;
}

function descendants(node) { return [node, ...node.children.flatMap(descendants)]; }
function timelineFixture(t) {
  const document = documentFixture(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 0 });
  const calls = [];
  const app = {
    releases, state: { releaseIdx: 0 },
    map: { loaded: true, moving: false, areTilesLoaded() { return this.loaded; }, isMoving() { return this.moving; } },
    setRelease(idx) { calls.push(idx); this.state.releaseIdx = idx; this.timeline.sync(); }
  };
  initTimeline(app);
  const elements = descendants(document.getElementById('timeline-bar'));
  const byClass = name => elements.find(node => node.classList.contains(name));
  const advance = ms => { for (let left = ms; left > 0; left -= 25) t.mock.timers.tick(Math.min(25, left)); };
  return { app, calls, document, advance, slider: byClass('timeline-slider'), play: byClass('timeline-play'), date: byClass('timeline-date') };
}

for (const blockedBy of ['tiles', 'movement']) {
  test(`playback waits for ${blockedBy} instead of issuing periodic release requests`, t => {
    const f = timelineFixture(t);
    if (blockedBy === 'tiles') f.app.map.loaded = false;
    else f.app.map.moving = true;
    f.play.fire('click');
    f.advance(3000);
    assert.deepEqual(f.calls, []);
    f.app.timeline.stopPlay();
    f.advance(3000);
    assert.deepEqual(f.calls, []);
  });
}

test('playback requires a settled dwell, survives sync, and waits again for the new release', t => {
  const f = timelineFixture(t);
  f.app.map.loaded = false;
  f.play.fire('click');
  assert.equal(f.play.getAttribute('aria-pressed'), 'true');
  assert.match(f.play.getAttribute('aria-label'), /暂停/);
  assert.match(f.play.getAttribute('title'), /暂停/);
  f.advance(500);
  f.app.map.loaded = true;
  f.app.timeline.sync();
  f.advance(649);
  assert.equal(f.calls.length, 0);
  f.advance(251);
  assert.deepEqual(f.calls, [1]);
  f.app.map.loaded = false;
  f.advance(3000);
  assert.deepEqual(f.calls, [1]);
  f.app.map.loaded = true;
  f.advance(900);
  assert.deepEqual(f.calls, [1, 2]);
  f.app.timeline.stopPlay();
  assert.equal(f.play.getAttribute('aria-pressed'), 'false');
  assert.match(f.play.getAttribute('title'), /播放/);
  assert.match(f.play.getAttribute('aria-label'), /播放/);
});

test('all 198 releases remain playable and wrap without sync cancelling the loop', t => {
  const f = timelineFixture(t);
  assert.equal(releases.length, 198);
  f.play.fire('click');
  for (let elapsed = 0; f.calls.length < 198 && elapsed < 198000; elapsed += 25) f.advance(25);
  assert.deepEqual(f.calls, Array.from({ length: 198 }, (_, i) => (i + 1) % 198));
  f.app.timeline.stopPlay();
  f.advance(10000);
  assert.equal(f.calls.length, 198);
});

test('an 8-second unready frame stops and announces a manual retry', t => {
  const f = timelineFixture(t);
  f.app.map.loaded = false;
  f.play.fire('click');
  f.advance(8000);
  assert.equal(f.play.getAttribute('aria-pressed'), 'false');
  assert.match(f.document.getElementById('toast').textContent, /重试/);
  assert.equal(f.calls.length, 0);
  f.app.map.loaded = true;
  f.advance(2000);
  assert.equal(f.calls.length, 0);
  f.play.fire('click');
  f.advance(900);
  assert.deepEqual(f.calls, [1]);
});

for (const action of ['stopPlay', 'hide']) {
  test(`${action} cancels both playback and a pending range submission`, t => {
    const f = timelineFixture(t);
    f.play.fire('click');
    f.advance(300);
    f.app.timeline[action]();
    f.advance(2000);
    assert.equal(f.calls.length, 0);
    f.app.timeline.show();
    f.slider.value = '30';
    f.slider.fire('input');
    assert.equal(f.calls.length, 0);
    f.app.timeline[action]();
    f.advance(2000);
    assert.equal(f.calls.length, 0);
  });
}

test('hidden cancels play and range work, never resumes on visibility, and blocks hidden input', t => {
  const f = timelineFixture(t);
  f.play.fire('click');
  f.advance(200);
  f.document.visibility(true);
  f.advance(1000);
  f.document.visibility(false);
  f.advance(1000);
  assert.equal(f.calls.length, 0);
  assert.equal(f.play.getAttribute('aria-pressed'), 'false');
  f.slider.value = '19';
  f.slider.fire('input');
  f.document.visibility(true);
  f.slider.fire('change');
  f.play.fire('click');
  f.advance(1000);
  f.document.visibility(false);
  f.advance(1000);
  assert.equal(f.calls.length, 0);
});

test('range previews immediately, throttles live commits, and change flushes the final keyboard value once', t => {
  const f = timelineFixture(t);
  for (let idx = 1; idx <= 10; idx++) {
    f.slider.value = String(idx);
    f.slider.fire('input');
    assert.match(f.date.textContent, new RegExp(releases[idx].d));
    assert.match(f.date.textContent, /版本发布/);
    assert.match(f.slider.getAttribute('aria-valuetext'), new RegExp(releases[idx].d));
  }
  assert.equal(f.calls.length, 0);
  f.advance(120);
  assert.deepEqual(f.calls, [10]);
  f.slider.value = '11';
  f.slider.fire('input');
  f.advance(60);
  f.slider.value = '12';
  f.slider.fire('input');
  f.advance(60);
  assert.deepEqual(f.calls, [10, 12]);
  f.slider.value = '13';
  f.slider.fire('input');
  f.slider.fire('change');
  assert.deepEqual(f.calls, [10, 12, 13]);
  f.advance(1000);
  assert.deepEqual(f.calls, [10, 12, 13]);
  // Keyboard range controls use the same native input/change events.
  f.slider.value = '14';
  f.slider.fire('input');
  f.slider.fire('change');
  f.slider.fire('change');
  assert.deepEqual(f.calls, [10, 12, 13, 14]);
});

const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
let nextRelease = 100000;
function prefetchFixture(t, navigator = {}, size = [1280, 800]) {
  const document = documentFixture(t);
  globalValue(t, 'navigator', navigator);
  const requests = [], metadata = [];
  globalValue(t, 'fetch', (url, options = {}) => {
    const href = String(url);
    if (href.includes('/tilemap/')) {
      metadata.push(href);
      const [release, z, top, left, width] = href.split('/tilemap/')[1].split('/').map(Number);
      return Promise.resolve({ ok: true, json: async () => ({ location: { left, top, width } }) });
    }
    assert.match(href, /^https:\/\/wayback-(usw2|a|b)\.maptiles\.arcgis\.com\//);
    const [release, z, y, x] = href.split('/tile/')[1].split('/').map(Number);
    return new Promise((resolve, reject) => {
      const request = {
        href, options, release, z, y, x, settled: false,
        succeed(body = Promise.resolve(new ArrayBuffer(4))) {
          this.settled = true;
          resolve({ ok: true, status: 200, arrayBuffer: () => body });
        },
        fail() { this.settled = true; reject(new Error('offline failure')); },
        notFound() { this.settled = true; resolve({ ok: false, status: 404 }); }
      };
      // Controlled late callbacks deliberately exercise abort/completion races.
      requests.push(request);
    });
  });
  const app = { map: { getContainer: () => ({ clientWidth: size[0], clientHeight: size[1] }) } };
  initPrefetch(app);
  t.after(() => app.cancelPrefetch());
  const drain = async () => {
    for (let i = 0; i < 1000; i++) {
      await flush();
      const pending = requests.filter(r => !r.settled && !r.options.signal.aborted);
      if (!pending.length) return;
      pending.forEach(r => r.succeed());
    }
    assert.fail('prefetch queue did not drain');
  };
  return { app, requests, metadata, document, drain, release: nextRelease++ };
}
const stop = { coords: [20, 20], zoom: 5 };
const world = { coords: [0, 0], zoom: -1 };

test('normal prefetch has four slots and queue replacement never duplicates an in-flight key', async t => {
  const f = prefetchFixture(t);
  f.app.prefetchStop(stop, [f.release, f.release]);
  await flush();
  assert.equal(f.requests.length, 4);
  f.app.prefetchStop(stop, [f.release]);
  await flush();
  assert.equal(f.requests.length, 4);
  f.requests[0].succeed();
  await flush();
  assert.equal(f.requests.length, 5);
  await f.drain();
  assert.equal(new Set(f.requests.map(r => r.href)).size, f.requests.length);
  assert.equal(new Set(f.requests.map(r => new URL(r.href).hostname)).size, 3);
  assert.ok(f.requests.every(r => r.options.priority === 'low' && r.options.mode === 'cors'));
});

for (const [label, navigator, slots] of [
  ['saveData', { connection: { saveData: true } }, 1],
  ['slow-2g', { connection: { effectiveType: 'slow-2g' } }, 1],
  ['4GB memory', { deviceMemory: 4 }, 2],
  ['2GB memory', { deviceMemory: 2 }, 1]
]) {
  test(`${label} reduces concurrency without disabling prefetch`, async t => {
    const f = prefetchFixture(t, navigator);
    f.app.prefetchStop(stop, [f.release, f.release + 10000]);
    await flush();
    assert.equal(f.requests.length, slots);
    await f.drain();
    assert.ok(f.requests.length >= 2);
    if (navigator.connection) assert.ok(f.requests.length <= 8, 'restricted connection only warms a few central tiles');
  });
}

test('hidden prefetch sends no metadata or tiles, aborts active jobs and requires an explicit new target', async t => {
  const f = prefetchFixture(t);
  f.document.visibility(true);
  f.app.prefetchStop(stop, [f.release]);
  await flush();
  assert.equal(f.metadata.length, 0);
  assert.equal(f.requests.length, 0);
  f.document.visibility(false);
  await flush();
  assert.equal(f.requests.length, 0);
  f.app.prefetchStop(stop, [f.release]);
  await flush();
  assert.equal(f.requests.length, 4);
  f.document.visibility(true);
  assert.ok(f.requests.every(r => r.options.signal.aborted));
  f.requests.forEach(r => r.fail());
  await flush();
  f.document.visibility(false);
  await flush();
  assert.equal(f.requests.length, 4);
  f.app.prefetchStop(stop, [f.release]);
  await flush();
  assert.equal(f.requests.length, 8);
});

test('hiding during tilemap resolution prevents the subsequent tile download', async t => {
  const f = prefetchFixture(t);
  f.app.prefetchStop(stop, [f.release]);
  assert.ok(f.metadata.length > 0);
  f.document.visibility(true);
  await flush();
  assert.equal(f.requests.length, 0);
  f.document.visibility(false);
  await flush();
  assert.equal(f.requests.length, 0);
  f.app.prefetchStop(stop, [f.release]);
  await flush();
  assert.equal(f.requests.length, 4);
});

test('replacing a target drops stale queued jobs and starts at the new center after current slots finish', async t => {
  const f = prefetchFixture(t);
  f.app.prefetchStop(stop, [f.release]);
  await flush();
  const previous = [...f.requests];
  f.app.prefetchStop({ coords: [0, 0], zoom: 8 }, [f.release + 10000]);
  await flush();
  assert.equal(f.requests.length, 4);
  previous.forEach(request => request.succeed());
  await flush();
  assert.equal(f.requests.length, 8);
  assert.deepEqual([f.requests[4].x, f.requests[4].y, f.requests[4].z], [256, 256, 9]);
  assert.ok(f.requests.slice(4).every(request => request.release === f.release + 10000));
  await f.drain();
  assert.equal(f.requests.filter(request => request.release === f.release).length, 4);
});

test('reset separates in-flight work, and late old failures cannot evict a new completion', async t => {
  const f = prefetchFixture(t);
  f.app.prefetchStop(world, [f.release]);
  await flush();
  const old = f.requests[0];
  f.app.beginPrefetchSession();
  assert.equal(old.options.signal.aborted, true);
  f.app.prefetchStop(world, [f.release]);
  await flush();
  assert.equal(f.requests.length, 2, 'aborted work was not completed cache');
  f.requests[1].succeed();
  await flush();
  old.fail();
  await flush();
  f.app.prefetchStop(world, [f.release]);
  await flush();
  assert.equal(f.requests.length, 2, 'old catch must not erase a new generation cache hit');
});

test('late old successes do not become cache hits and failures remain retryable', async t => {
  const f = prefetchFixture(t);
  f.app.prefetchStop(world, [f.release]);
  await flush();
  let releaseBody;
  f.requests[0].succeed(new Promise(resolve => { releaseBody = resolve; }));
  await flush();
  f.app.cancelPrefetch();
  releaseBody(new ArrayBuffer(4));
  await flush();
  f.app.prefetchStop(world, [f.release]);
  await flush();
  assert.equal(f.requests.length, 2);
  f.requests[1].notFound();
  await flush();
  f.app.prefetchStop(world, [f.release]);
  await flush();
  assert.equal(f.requests.length, 3);
});

test('old generation finalizers cannot open extra slots in a current four-request batch', async t => {
  const f = prefetchFixture(t);
  f.app.prefetchStop(stop, [f.release]);
  await flush();
  const old = [...f.requests];
  f.app.cancelPrefetch();
  f.app.prefetchStop(stop, [f.release]);
  await flush();
  assert.equal(f.requests.length, 8);
  old.forEach(r => r.fail());
  await flush();
  assert.equal(f.requests.length, 8);
  f.requests[4].succeed();
  await flush();
  assert.equal(f.requests.length, 9);
});

test('completed cache is a 400-entry LRU, not an unbounded set or an in-flight cache', async t => {
  const f = prefetchFixture(t);
  const base = 200000;
  for (let start = 0; start < 400; start += 100) {
    f.app.prefetchStop(world, Array.from({ length: 100 }, (_, i) => base + start + i));
    await f.drain();
  }
  assert.equal(f.requests.length, 400);
  f.app.prefetchStop(world, [base]); // Touch oldest; the second key must now be evicted first.
  await flush();
  assert.equal(f.requests.length, 400);
  f.app.prefetchStop(world, [base + 400]);
  await f.drain();
  f.app.prefetchStop(world, [base, base + 400]);
  await flush();
  assert.equal(f.requests.length, 401);
  f.app.prefetchStop(world, [base + 1]);
  await flush();
  assert.equal(f.requests.length, 402);
});

test('prefetch queue is bounded and center-first even on a large viewport', async t => {
  const f = prefetchFixture(t, {}, [4000, 3000]);
  f.app.prefetchStop({ coords: [0, 0], zoom: 8 }, [f.release, f.release + 10000, f.release + 20000]);
  await f.drain();
  assert.ok(f.requests.length >= 128 && f.requests.length <= 256);
  assert.deepEqual(f.requests.slice(0, 3).map(r => [r.x, r.y]), [[256, 256], [256, 256], [256, 256]]);
});

test('date-line neighborhoods wrap x instead of dropping tiles', async t => {
  const f = prefetchFixture(t, {}, [256, 256]);
  f.app.prefetchStop({ coords: [179.999, 0], zoom: 3 }, [f.release]);
  await f.drain();
  assert.deepEqual([f.requests[0].x, f.requests[0].y], [15, 8]);
  assert.ok(f.requests.some(r => r.x === 0));
  assert.ok(f.requests.every(r => r.x >= 0 && r.x < 16 && r.y >= 0 && r.y < 16));
});

for (const [coords, zoom, expectedZ, expectedY] of [
  [[540, 90], 3, 4, 0], [[-540, -90], 3, 4, 15], [[181, 0], -5, 0, 0], [[181, 0], 100, 19, 262144]
]) {
  test(`coordinates ${coords} and zoom ${zoom} produce legal, unique, center-first tiles`, async t => {
    const f = prefetchFixture(t, {}, [256, 256]);
    f.app.prefetchStop({ coords, zoom }, [f.release]);
    await f.drain();
    assert.ok(f.requests.length > 0);
    assert.equal(f.requests[0].z, expectedZ);
    assert.equal(f.requests[0].y, expectedY);
    assert.equal(new Set(f.requests.map(r => r.href)).size, f.requests.length);
    assert.ok(f.requests.every(r => Number.isInteger(r.x) && Number.isInteger(r.y) && r.x >= 0 && r.x < 2 ** r.z && r.y >= 0 && r.y < 2 ** r.z));
  });
}

test('low-end maps cap pixel ratio, while high-end and unknown devices retain the default DPR', t => {
  globalValue(t, 'devicePixelRatio', 3);
  for (const navigator of [{ deviceMemory: 4 }, { hardwareConcurrency: 4 }, { deviceMemory: 8, hardwareConcurrency: 2 }]) {
    globalValue(t, 'navigator', navigator);
    const map = maps.createMap('map', 10, { mapOptions: { pixelRatio: 3 } });
    assert.equal(map.options.pixelRatio, 1.5);
    assert.ok(map.options.maxTileCacheSize > 0 && map.options.maxTileCacheSize <= 512);
    assert.equal(map.options.cancelPendingTileRequestsWhileZooming, true);
    map.events.get('style.load')();
    assert.deepEqual(map.projection, { type: 'globe' });
    assert.equal(map.options.style.sources.wayback.tiles[0], 'wayback://10/{z}/{y}/{x}');
    assert.equal(map.options.style.sources['wayback-base'].maxzoom, 3);
  }
  for (const navigator of [{ deviceMemory: 8, hardwareConcurrency: 8 }, {}, { deviceMemory: 0, hardwareConcurrency: 0 }]) {
    globalValue(t, 'navigator', navigator);
    const map = maps.createMap('map', 10);
    assert.equal(map.options.pixelRatio, undefined, 'MapLibre must retain native devicePixelRatio on these devices');
    assert.ok(map.options.maxTileCacheSize > 0 && map.options.maxTileCacheSize <= 512);
  }
});

test('release deduplication inspects both current sources and notices external tile/style replacement', () => {
  let writes = 0;
  const source = release => ({
    tiles: [`wayback://${release}/{z}/{y}/{x}`],
    serialize() { return { tiles: this.tiles }; },
    setTiles(tiles) { writes++; this.tiles = tiles; }
  });
  const sources = { wayback: source(10), 'wayback-base': source(10) };
  const map = { getSource: id => sources[id] };
  maps.setMapRelease(map, 10);
  assert.equal(writes, 0);
  maps.setMapRelease(map, 20);
  maps.setMapRelease(map, 20);
  assert.equal(writes, 2);
  sources.wayback.tiles = ['external://style'];
  maps.setMapRelease(map, 20);
  assert.equal(writes, 3);
  sources['wayback-base'] = source(30);
  maps.setMapRelease(map, 20);
  assert.equal(writes, 4);
});

test('motionDuration is import-safe and camera helpers obey live reduced-motion preferences', t => {
  assert.equal(typeof maps.motionDuration, 'function');
  globalValue(t, 'matchMedia', undefined);
  assert.equal(maps.motionDuration(1200), 1200);
  let reduce = true;
  globalValue(t, 'matchMedia', query => {
    assert.equal(query, '(prefers-reduced-motion: reduce)');
    return { matches: reduce };
  });
  const calls = [];
  const map = { flyTo: options => calls.push(options), fitBounds: (bounds, options) => calls.push(options) };
  assert.equal(maps.motionDuration(1200), 0);
  maps.flyTo(map, { coords: [0, 0], zoom: 5 });
  maps.fitBounds(map, [[0, 0], [1, 1]]);
  assert.ok(calls.every(options => options.duration === 0 && options.essential !== true));
  reduce = false;
  assert.equal(maps.motionDuration(1200), 1200);
  maps.flyTo(map, { coords: [0, 0], zoom: 5 }, 1400);
  maps.fitBounds(map, [[0, 0], [1, 1]], 80, 1700);
  assert.deepEqual(calls.slice(2).map(options => options.duration), [1400, 1700]);
});
