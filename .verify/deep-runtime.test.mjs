import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

import puppeteer from 'puppeteer-core';

const root = new URL('../', import.meta.url);
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

function clock() {
  let now = 0, next = 1;
  const jobs = new Map();
  return {
    performance: { now: () => now },
    setTimeout(fn, delay = 0) { const id = next++; jobs.set(id, { fn, at: now + delay }); return id; },
    clearTimeout(id) { jobs.delete(id); },
    setInterval(fn, delay) { const id = next++; jobs.set(id, { fn, at: now + delay, interval: delay }); return id; },
    clearInterval(id) { jobs.delete(id); },
    requestAnimationFrame(fn) { const id = next++; jobs.set(id, { fn: () => fn(now), at: now + 1000 / 60 }); return id; },
    cancelAnimationFrame(id) { jobs.delete(id); },
    async tick(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...jobs].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, j] = due; now = j.at; jobs.delete(id); j.fn();
        if (j.interval) { j.at += j.interval; jobs.set(id, j); }
        await flush();
      }
      now = end; await flush();
    },
    get size() { return jobs.size; }
  };
}

async function moduleInContext(path, globals, imports = {}) {
  const context = vm.createContext({ console, AbortController, DOMException, URL, ...globals });
  const mod = new vm.SourceTextModule(await readFile(new URL(path, root), 'utf8'), { context });
  await mod.link(spec => {
    const exports = imports[spec];
    if (!exports) throw new Error(`Unexpected import: ${spec}`);
    return new vm.SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, { context });
  });
  await mod.evaluate();
  return mod.namespace;
}

async function tileRuntime(options = {}) {
  const time = clock(), fetches = [], bitmaps = [];
  let live = 0, peak = 0, draws = 0;
  const api = await moduleInContext('src/paleo-tiles.js', {
    ...time,
    fetch: async (url, opts) => {
      fetches.push({ url, signal: opts?.signal });
      if (options.fetch) return options.fetch(url, opts);
      return { ok: true, blob: async () => ({}) };
    },
    createImageBitmap: async blob => {
      if (options.decode) await options.decode(blob);
      live++; peak = Math.max(peak, live);
      const bitmap = { width: 2048, height: 2048, closed: false, close() { assert.equal(this.closed, false); this.closed = true; live--; } };
      bitmaps.push(bitmap); return bitmap;
    },
    document: { createElement: () => ({
      getContext: () => ({ drawImage(bitmap) { assert.equal(bitmap.closed, false, 'cannot draw a closed bitmap'); draws++; } }),
      toBlob(cb) { options.toBlob ? options.toBlob(cb) : cb({ arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }); }
    }) }
  }, { 'maplibre-gl': { addProtocol() {} } });
  const tile = (key, controller = new AbortController()) => api.loadPaleoTile({ url: `paleo://${key}` }, controller);
  return { api, time, fetches, bitmaps, tile, get peak() { return peak; }, get live() { return live; }, get draws() { return draws; } };
}

test('共享母图不绑定首位调用者的取消信号', async () => {
  const gate = deferred();
  const r = await tileRuntime({ fetch: (_, { signal }) => new Promise((resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    gate.promise.then(() => resolve({ ok: true, blob: async () => ({}) }));
  }) });
  const a = new AbortController(), b = new AbortController();
  const first = r.api.loadMaster('shared', a.signal);
  const second = r.api.loadMaster('shared', b.signal);
  const cancelled = assert.rejects(first, { name: 'AbortError' });
  a.abort(); gate.resolve();
  await cancelled;
  assert.ok(await second);
  assert.equal(r.fetches.length, 1);
  assert.notEqual(r.fetches[0].signal, a.signal);
});

test('已取消调用不启动母图或瓦片任务', async () => {
  const r = await tileRuntime(), c = new AbortController(); c.abort();
  await assert.rejects(r.api.loadMaster('unused', c.signal), { name: 'AbortError' });
  await assert.rejects(r.tile('unused/0/0/0', c), { name: 'AbortError' });
  assert.equal(r.fetches.length, 0);
});

test('瓦片在途去重，单个取消不影响其他调用，传输不分离缓存', async () => {
  const gate = deferred();
  const r = await tileRuntime({ toBlob: cb => gate.promise.then(() => cb({ arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer })) });
  const c = new AbortController();
  const cancelledTile = r.tile('shared/1/0/0', c);
  const otherTile = r.tile('shared/1/0/0');
  const cancelled = assert.rejects(cancelledTile, { name: 'AbortError' });
  c.abort(); gate.resolve(); await cancelled;
  const first = await otherTile;
  assert.equal(r.draws, 1);
  structuredClone(first.data, { transfer: [first.data] });
  const cached = await r.tile('shared/1/0/0');
  assert.deepEqual([...new Uint8Array(cached.data)], [1, 2, 3]);
  assert.equal(r.draws, 1);
});

test('瓦片编码超时清除在途任务，迟到结果不覆盖重试缓存', async () => {
  let delayed, attempts = 0;
  const r = await tileRuntime({ toBlob: cb => {
    if (++attempts === 1) delayed = cb;
    else cb({ arrayBuffer: async () => new Uint8Array([9]).buffer });
  } });
  const pending = r.tile('slow/0/0/0');
  const failed = assert.rejects(pending, { name: 'TimeoutError' });
  await flush(); await r.time.tick(30000); await failed;
  assert.deepEqual([...new Uint8Array((await r.tile('slow/0/0/0')).data)], [9]);
  delayed({ arrayBuffer: async () => new Uint8Array([1]).buffer }); await flush();
  assert.deepEqual([...new Uint8Array((await r.tile('slow/0/0/0')).data)], [9]);
  assert.equal(r.draws, 2);
});

test('母图 LRU 保留最近访问且并发解码峰值不超过四张', async () => {
  const r = await tileRuntime();
  await Promise.all(['a', 'b', 'c', 'd'].map(k => r.api.loadMaster(k)));
  await r.api.loadMaster('a');
  await r.api.loadMaster('e');
  assert.equal(r.bitmaps[1].closed, true, 'least-recently-used b is released');
  assert.equal(r.bitmaps[0].closed, false, 'recently-used a is retained');
  await Promise.all(Array.from({ length: 20 }, (_, i) => r.tile(`m${i}/0/0/0`)));
  assert.ok(r.peak <= 4, `peak decoded images: ${r.peak}`);
  assert.ok(r.live <= 4);
});

test('母图超时可重试，迟到解码会关闭而不污染下一次请求', async () => {
  const gate = deferred(); let attempts = 0;
  const r = await tileRuntime({ decode: () => ++attempts === 1 ? gate.promise : Promise.resolve() });
  const pending = r.api.loadMaster('slow');
  const failed = assert.rejects(pending, { name: 'TimeoutError' });
  await flush(); await r.time.tick(30000); await failed;
  const replacement = await r.api.loadMaster('slow');
  gate.resolve(); await flush();
  assert.equal(replacement.closed, false);
  assert.equal(r.bitmaps.at(-1).closed, true);
  assert.equal(await r.api.loadMaster('slow'), replacement);
});

test('瓦片 LRU 缓存有上限且编码失败能够重试', async () => {
  let fail = true;
  const r = await tileRuntime({ toBlob: cb => cb(fail ? null : { arrayBuffer: async () => new Uint8Array([7]).buffer }) });
  await assert.rejects(r.tile('a/5/0/0'));
  fail = false;
  for (let i = 0; i < 601; i++) await r.tile(`a/5/${i % 32}/${Math.floor(i / 32)}`);
  const before = r.draws;
  await r.tile('a/5/0/0');
  assert.equal(r.draws, before + 1, 'oldest entry was evicted');
  await r.tile('a/5/24/18');
  assert.equal(r.draws, before + 1, 'recent entry remains cached');
});

test('深时交互：事务切图、事件可达性、播放与相机生命周期', async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true, args: ['--no-sandbox']
  });
  try {
    const page = await browser.newPage();
    const source = await readFile(new URL('src/deeptime.js', root), 'utf8');
    const inlineJSON = async file => {
      const url = new URL(file, root);
      let text = await readFile(url, 'utf8');
      for (const match of [...text.matchAll(/^import (\w+) from '(\.\/[^']+\.json)' with \{ type: 'json' \};/gm)]) {
        const json = await readFile(new URL(match[2], url), 'utf8');
        text = text.replace(match[0], `const ${match[1]} = ${json};`);
      }
      return text;
    };
    const data = await inlineJSON('src/deeptime-data.js');
    const textures = await inlineJSON('src/deeptime-textures.js');
    const ui = await readFile(new URL('src/ui.js', root), 'utf8');
    const html = (await readFile(new URL('index.html', root), 'utf8')).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<link\b[^>]*>/gi, '');
    await page.setContent(html);
    const result = await page.evaluate(async ({ source, data, textures, ui, clockSource }) => {
      const check = (condition, message) => { if (!condition) throw new Error(message); };
      const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
      const time = eval(`(${clockSource})`)();
      for (const key of ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame']) window[key] = time[key];
      Object.defineProperty(performance, 'now', { value: time.performance.now });
      let hidden = false, reduced = false;
      Object.defineProperty(document, 'hidden', { get: () => hidden });
      const media = new EventTarget();
      Object.defineProperty(media, 'matches', { get: () => reduced });
      window.matchMedia = () => media;
      const mod = async text => import(URL.createObjectURL(new Blob([text], { type: 'text/javascript' })));
      const content = await mod(data), images = await mod(textures), helpers = await mod(ui);
      // Optional fields deliberately supplied independently of the production data edits.
      content.PERIODS[0].learning = { observe: '测试观察方法', evidence: '测试证据', caution: '测试证据边界', question: '测试时期问题' };
      content.PERIODS[0].life[0].question = '测试生物问题';
      content.PERIODS[0].events[0].question = '测试事件问题';
      content.LIFE_EVENTS[0].question = '测试生命时间轴问题';
      const listeners = new Map(), sources = new Map(), layers = new Map(), paints = new Map();
      let camera = { center: [72, 23], zoom: 3.2, bearing: 19, pitch: 24 }, move = null, maxZoom = 19, bearingCalls = 0, stopCalls = 0;
      const emit = (type, event = {}) => { for (const fn of [...(listeners.get(type) || [])]) fn(event); };
      const map = {
        on(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); return this; },
        off(type, fn) { listeners.get(type)?.delete(fn); return this; },
        getLayer: id => layers.get(id), getSource: id => sources.get(id),
        addLayer(layer) { layers.set(layer.id, layer); paints.set(layer.id, layer.paint['raster-opacity']); },
        addSource(id, source) { sources.set(id, { ...source, loaded: false, setTiles(tiles) { this.tiles = tiles; this.loaded = false; } }); },
        setPaintProperty(id, prop, value) { if (prop === 'raster-opacity') paints.set(id, value); },
        getPaintProperty: id => paints.get(id), setLayoutProperty() {},
        isSourceLoaded: id => sources.get(id)?.loaded,
        triggerRepaint() { emit('render'); },
        getMaxZoom: () => maxZoom, setMaxZoom(value) { maxZoom = value; },
        getPadding: () => ({ top: 0, left: 0, right: 0, bottom: 0 }), setPadding() {},
        getCenter: () => ({ lng: camera.center[0], lat: camera.center[1], toArray: () => [...camera.center] }), getZoom: () => camera.zoom,
        project: ([lng, lat]) => { const s = 256 * Math.pow(2, camera.zoom) / 360; return { x: innerWidth / 2 + (lng - camera.center[0]) * s, y: innerHeight / 2 - (lat - camera.center[1]) * s }; },
        unproject: ([x, y]) => { const s = 256 * Math.pow(2, camera.zoom) / 360; return { lng: camera.center[0] + (x - innerWidth / 2) / s, lat: camera.center[1] - (y - innerHeight / 2) / s }; },
        getBearing: () => camera.bearing, getPitch: () => camera.pitch,
        setBearing(value, event = {}) { check(!move, '自转不得中断其他 ease/fly'); bearingCalls++; emit('movestart', event); camera.bearing = value; emit('moveend', event); },
        isMoving: () => !!move,
        easeTo(opts, event = {}) {
          this.stop();
          emit('movestart', event);
          camera = { ...camera, ...opts };
          move = { event, timer: setTimeout(() => { move = null; emit('moveend', event); }, opts.duration || 0) };
        },
        jumpTo(opts, event = {}) { this.stop(); camera = { ...camera, ...opts }; emit('movestart', event); emit('moveend', event); },
        stop() { if (move) { stopCalls++; clearTimeout(move.timer); const event = move.event; move = null; emit('moveend', event); } }
      };
      const held = new Map(), calls = [];
      window.__deepImports = { ...content, ...images, ...helpers,
        PALEO_PROTOCOL: 'paleo', masterKey: url => url.replace(/^paleo\//, '').replace(/\.jpg$/, ''),
        loadMaster(key, signal) { calls.push({ key, signal }); return held.get(key)?.promise || Promise.resolve({}); },
        preloadMaster() {},
        toolsDock: { place() {}, save: () => null, restore() {}, lock() {} }
      };
      const bindings = Object.keys(window.__deepImports).join(', ');
      const runtime = await mod(`const { ${bindings} } = window.__deepImports;\n` + source.replace(/^import .*;\r?\n/gm, ''));
      const app = { map, state: { mode: 'explore', releaseIdx: 0 }, timeline: { show() {}, hide() {} },
        clearContext() {}, clearRouteState() {}, setMeasure() {}, collapseSidebarOnMobile() {}, setRelease() {}, cancelAI() { app.aiCancelled = true; },
        aiCommentary(opts) { app.aiCalls = (app.aiCalls || []).concat([opts]); return Promise.resolve(); }
      };
      runtime.initDeepTime(app);
      const $ = selector => document.querySelector(selector);
      const all = selector => [...document.querySelectorAll(selector)];
      // 深时介绍只内嵌在侧栏面板：内容断言以当前可见的内嵌容器为准
      const active = () => ['#deeptime-detail', '#life-detail'].map($).find(n => n && !n.classList.contains('hidden'));
      const hold = key => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); held.set(key, { promise, resolve, reject }); return held.get(key); };
      const complete = async () => {
        await flush();
        for (const [sourceId, src] of sources) { src.loaded = true; emit('sourcedata', { sourceId, sourceDataType: 'content', isSourceLoaded: true }); }
        emit('render'); await time.tick(3000);
      };
      const visibleKey = () => [...sources].filter(([id]) => paints.get(id) === 1).map(([, s]) => s.tiles[0]);
      const status = () => `${$('#deep-name')?.textContent || ''} ${$('#deep-texture-status')?.textContent || ''}`;
      check(all('.deep-era-single').every(n => n.tagName === 'BUTTON'), '三个宙标题必须是原生按钮');
      app.enterDeepTime(); await complete();
      check(visibleKey().length === 1 && visibleKey()[0].includes('art-hadean'), '首图就绪后才显示');
      check($('#context-card').classList.contains('hidden') && !active(), '进入深时只有目录，无浮动讲解卡');
      app.gotoPeriod('hadean'); await flush();
      check(active().textContent.includes(content.ERAS[0].intro), '保留并展示宙简介（侧栏内嵌）');
      for (const text of ['测试观察方法', '测试证据', '测试证据边界', '测试时期问题', '测试生物问题', '测试事件问题']) check(active().textContent.includes(text), `追加可选字段 ${text}`);
      const slow = hold('art-archean');
      app.gotoPeriod('archean'); await flush();
      check(visibleKey()[0].includes('art-hadean'), '待载期间保留旧画面');
      check(status().includes('太古宙') && status().includes('冥古宙') && status().includes('加载'), '明确所选与显示及加载状态');
      const loadingSlot = [...sources.keys()].find(id => paints.get(id) !== 1);
      check(paints.get(loadingSlot) === 0, '待载槽必须完全透明');
      app.gotoPeriod('cambrian'); await complete(); slow.resolve(); await flush();
      check(visibleKey()[0].includes('t0500'), 'rapid 选择最后一次生效');
      check(calls.find(c => c.key === 'art-archean').signal.aborted, '旧会话已取消');
      const failed = hold('t0460');
      app.gotoPeriod('ordovician'); failed.reject(new Error('offline')); await flush();
      check(visibleKey()[0].includes('t0500') && status().includes('失败'), '加载失败不替换旧图');
      held.delete('t0460'); $('#deep-texture-retry').click(); await complete();
      check(visibleKey()[0].includes('t0460'), '失败可重试');
      app.gotoPeriod('silurian'); await flush(); await time.tick(31000);
      check(visibleKey()[0].includes('t0460') && status().includes('失败'), '瓦片未就绪超时不能强制显示');
      app.gotoPeriod('triassic'); await flush();
      const errorSource = [...sources.keys()].find(id => paints.get(id) === 0);
      emit('error', { sourceId: errorSource, error: new Error('tile encoding failed') });
      check(status().includes('失败') && visibleKey()[0].includes('t0460'), '瓦片错误事件同样保留旧画面');
      app.gotoLifeEvent(content.LIFE_EVENTS[0].id); await complete();
      check(all('.life-event.active').length === 1 && $('.life-event.active').dataset.id === content.LIFE_EVENTS[0].id, '只高亮选中的生命事件');
      check(app.state.deepPeriod === content.LIFE_EVENTS[0].period && app.state.deepLifeEvent === content.LIFE_EVENTS[0].id, '笔记保存时期与生命事件');
      check(active().textContent.includes(content.LIFE_EVENTS[0].desc) && active().textContent.includes('测试生命时间轴问题'), '事件描述和问题显示在介绍（侧栏内嵌）');
      check($('#context-card').classList.contains('hidden') && !$('#life-detail').classList.contains('hidden'), '生命事件入口内嵌侧栏并隐藏浮动卡');
      check(active().querySelector('.card-tab[aria-selected="true"]').textContent === '生物变迁', '生命事件自动选择生物页签');
      const tabs = [...active().querySelectorAll('.card-tab')];
      for (const tab of tabs) {
        const panel = document.getElementById(tab.getAttribute('aria-controls'));
        check(panel?.getAttribute('aria-labelledby') === tab.id, 'tabs/panel 双向关联');
      }
      tabs[1].focus(); tabs[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      check(document.activeElement === tabs[2] && tabs[2].getAttribute('aria-selected') === 'true', '方向键移动焦点并激活页签');
      for (const ev of content.LIFE_EVENTS) { app.gotoLifeEvent(ev.id); check(all('.life-event.active').length === 1 && app.state.deepLifeEvent === ev.id, '全部生命事件可独立选择'); }
      for (const p of content.PERIODS) {
        app.gotoPeriod(p.id);
        const expected = p.life.filter(l => l.img);
        const imgs = [...active().querySelectorAll('.deep-life img')];
        check(imgs.length === expected.length, '不删除原有生物图片');
        imgs.forEach((img, i) => {
          check(img.width > 0 && img.height > 0 && img.decoding === 'async', '图片声明尺寸与异步解码');
          img.dispatchEvent(new Event('error'));
          const box = img.closest('.deep-life');
          check(box.textContent.includes(expected[i].credit) && box.textContent.includes('图片加载失败'), '失败仍保留作者和错误状态');
          check(box.querySelector('a[target="_blank"]')?.getAttribute('href').includes(expected[i].img), '原图链接保留本地路径');
          box.querySelector('.deep-image-retry').click();
          check(box.contains(img), '重试不得删除图片内容');
        });
      }
      // 返回上一级：目录恢复，深时不恢复浮动卡
      check(!!active().querySelector('.deep-detail-back'), '内嵌介绍带返回上一级按钮');
      active().querySelector('.deep-detail-back').click();
      check($('#life-detail').classList.contains('hidden') && !$('#life-list-view').classList.contains('hidden') && $('#context-card').classList.contains('hidden'), '返回上一级恢复目录且无浮动卡');
      app.gotoPeriod('cambrian'); await complete();
      $('#deep-play').click();
      check($('.deep-card-play').textContent.includes('暂停'), '卡片播放文字与按钮同步');
      await time.tick(6000); await flush();
      check(app.state.deepPeriod === 'ordovician', '实际播放按顺序推进时期');
      await time.tick(10000);
      check(app.state.deepPeriod === 'ordovician', '新图待载时不得继续推进播放');
      await complete();
      $('#deep-play').click();
      check($('.deep-card-play').textContent.includes('播放'), '停止播放后卡片同步');
      $('#deep-rotate').click(); $('#deep-rotate').click();
      const before = bearingCalls; await time.tick(1000);
      check(bearingCalls > before && bearingCalls - before <= 31, '正常自转限制约 30fps');
      map.easeTo({ zoom: 2, duration: 2000 });
      const during = bearingCalls; await time.tick(1000);
      check(bearingCalls === during, '其他相机动画期间暂停自转');
      reduced = true; media.dispatchEvent(new Event('change'));
      check(map.isMoving(), '减少动画策略不能取消其他模块的 fly/ease');
      await time.tick(3000);
      check(bearingCalls === during, 'reduced-motion 不自转');
      $('#deep-play').click(); check(!$('#deep-play').classList.contains('playing'), 'reduced-motion 不播放');
      reduced = false; media.dispatchEvent(new Event('change')); await time.tick(100);
      $('#deep-play').click(); hidden = true; document.dispatchEvent(new Event('visibilitychange'));
      const background = bearingCalls; const period = app.state.deepPeriod; await time.tick(15000);
      check(background === bearingCalls && period === app.state.deepPeriod, '后台不自转/播放');
      hidden = false; document.dispatchEvent(new Event('visibilitychange')); await time.tick(1000);
      check(!$('#deep-play').classList.contains('playing'), '恢复可见后不意外自动播放');
      app.deepCommentary(content.PERIODS[0]);
      check(app.aiCancelled && app.aiCalls?.length === 1 && app.aiCalls[0].paleo === content.PERIODS[0], '深时讲解取消旧请求并转发真 AI（paleo 场景）');
      app.deepGlobe();
      const globeFrame = { pitch: camera.pitch, bearing: camera.bearing, moving: map.isMoving() };
      check(globeFrame.pitch === 0 && globeFrame.bearing === 0 && globeFrame.moving, '全球入口以正俯视、零方位启动相机动画');
      await time.tick(2000);
      const vw = innerWidth, vh = innerHeight, gap = 16;
      let freeLeft = gap, freeRight = vw - gap, freeTop = gap, freeBottom = vh - gap;
      const topbar = document.querySelector('.topbar');
      if (topbar) freeTop = Math.max(freeTop, topbar.getBoundingClientRect().bottom + 8);
      const sidebar = document.querySelector('.sidebar');
      if (sidebar && !sidebar.classList.contains('collapsed')) {
        const r = sidebar.getBoundingClientRect();
        if (r.width > 40 && r.right < vw * 0.6) freeLeft = Math.max(freeLeft, r.right + gap);
      }
      const tools = document.querySelector('.tools');
      if (tools && !tools.classList.contains('hidden') && !tools.classList.contains('docked')) {
        const r = tools.getBoundingClientRect();
        if (r.width > 20 && r.height > 20) {
          if (r.width > r.height) {
            if (r.top + r.height / 2 <= vh / 2) freeTop = Math.max(freeTop, r.bottom + gap);
            else freeBottom = Math.min(freeBottom, r.top - gap);
          } else if (r.left + r.width / 2 <= vw / 2) freeLeft = Math.max(freeLeft, r.right + gap);
          else freeRight = Math.min(freeRight, r.left - gap);
        }
      }
      const deepBar = document.getElementById('deeptime-bar');
      if (!deepBar.classList.contains('hidden')) freeBottom = Math.min(freeBottom, deepBar.getBoundingClientRect().top - gap);
      if (freeRight - freeLeft < 200) { freeLeft = gap; freeRight = vw - gap; }
      if (freeBottom - freeTop < 200) { freeTop = gap; freeBottom = vh - gap; }
      const fitted = app.deepCamera(), projected = map.project(fitted.center);
      const fitError = Math.hypot(projected.x - (freeLeft + freeRight) / 2, projected.y - (freeTop + freeBottom) / 2);
      check(fitted.offset[0] === 0 && fitted.offset[1] === 0 && fitError < 8 && fitted.zoom === camera.zoom,
        `deepFit 将球心置于自由画布中心（误差 ${fitError.toFixed(2)}px；${JSON.stringify({ fitted, projected, free: [freeLeft, freeRight, freeTop, freeBottom] })}）`);
      check(camera.pitch === 0, '全球入口相机保持正俯视');
      check(!map.isMoving(), '全球入口相机动画已完成');
      const late = hold('t0390'); app.gotoPeriod('devonian'); await flush();
      hidden = true; document.dispatchEvent(new Event('visibilitychange'));
      check(calls.at(-1).signal.aborted, '隐藏页面会取消待载会话');
      late.resolve(); await time.tick(3000);
      check(status().includes('暂停'), '后台迟到结果不提交画面');
      hidden = false; document.dispatchEvent(new Event('visibilitychange')); await complete();
      check(visibleKey()[0].includes('t0390'), '恢复可见后重新加载所选时期');
      const afterExit = hold('t0330'); app.gotoPeriod('carboniferous'); await flush();
      app.exitDeepTime(); afterExit.resolve(); await time.tick(4000);
      check([...paints.values()].every(opacity => opacity === 0), '退出后迟到结果不可重新点亮地图');
      check(JSON.stringify(camera.center) === '[72,23]' && camera.zoom === 3.2 && camera.bearing === 19 && camera.pitch === 24, '退出恢复进入时现代相机');
      const exited = bearingCalls; await time.tick(15000);
      check(bearingCalls === exited && time.size === 0, '退出后无遗留循环/定时器');
      check(!$('#sidebar').style.bottom && !$('.tools').style.bottom && !$('#context-card').style.maxHeight, '布局不强加响应式位置常量');
      return { periods: content.PERIODS.length, events: content.LIFE_EVENTS.length, images: content.PERIODS.flatMap(p => p.life).filter(l => l.img).length, bearingCalls, stopCalls };
    }, { source, data, textures, ui, clockSource: clock.toString() });
    console.log('深时浏览器隔离运行时:', result);
  } finally { await browser.close(); }
});

test('真实 MapLibre：透明槽就绪提交、断图保留画面与本地重试', { timeout: 90000 }, async () => {
  let failImage = true;
  const html = (await readFile(new URL('index.html', root), 'utf8'))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<link\b[^>]*>/gi, '')
    + '<style>#map {position:absolute;inset:0;width:900px;height:600px}.hidden{display:none}</style>';
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html); return; }
    if (path === '/favicon.ico' || path === '/qwen-logo.png') { res.writeHead(204); res.end(); return; }
    if (failImage && path === '/paleo/t0100.jpg') { res.writeHead(503); res.end(); return; }
    const file = path.startsWith('/maplibre/') ? `node_modules/maplibre-gl/dist/${path.slice('/maplibre/'.length)}`
      : path.startsWith('/src/') ? path.slice(1) : path.startsWith('/paleo/') ? `public${path}` : null;
    if (!file || file.includes('..')) { res.writeHead(404); res.end(); return; }
    try {
      let bytes = await readFile(new URL(file, root));
      if (path === '/src/paleo-tiles.js') bytes = Buffer.from(bytes.toString().replace("from 'maplibre-gl'", "from '/maplibre/maplibre-gl.mjs'"));
      res.setHeader('Content-Type', file.endsWith('.jpg') ? 'image/jpeg' : file.endsWith('.json') ? 'application/json' : 'text/javascript; charset=utf-8');
      res.end(bytes);
    } catch (error) { console.log('Integration fixture:', file, error.message); res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath: process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true,
      args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
    const page = await browser.newPage();
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(async () => {
      const maplibregl = await import('/maplibre/maplibre-gl.mjs');
      const map = new maplibregl.Map({ container: 'map', center: [72, 23], zoom: 2, bearing: 19, pitch: 24,
        style: { version: 8, projection: { type: 'globe' }, sources: {}, layers: [
          { id: 'wayback-base', type: 'background', paint: { 'background-color': '#14253b' } },
          { id: 'wayback', type: 'background', paint: { 'background-color': '#14253b' } }
        ] } });
      await new Promise(resolve => map.on('load', resolve));
      const { initDeepTime } = await import('/src/deeptime.js');
      const app = { map, state: { mode: 'explore', releaseIdx: 0 }, timeline: { show() {}, hide() {} },
        clearContext() {}, clearRouteState() {}, setMeasure() {}, collapseSidebarOnMobile() {}, setRelease() {} };
      window.__deepRuntime = app;
      initDeepTime(app); app.enterDeepTime();
    });
    await page.waitForFunction(() => document.getElementById('deep-texture-status').dataset.state === 'ready', { timeout: 30000 });
    const visible = () => page.evaluate(() => {
      const m = window.__deepRuntime.map;
      return ['a', 'b'].filter(s => m.getPaintProperty(`paleo-${s}`, 'raster-opacity') === 1).map(s => m.getSource(`paleo-${s}`).tiles[0]);
    });
    assert.ok((await visible())[0].includes('art-hadean'));
    await page.evaluate(() => window.__deepRuntime.gotoPeriod('cambrian'));
    await page.waitForFunction(() => document.getElementById('deep-texture-status').dataset.state === 'ready', { timeout: 30000 });
    assert.ok((await visible())[0].includes('t0500'));
    await page.evaluate(() => window.__deepRuntime.gotoPeriod('cretaceous'));
    await page.waitForFunction(() => document.getElementById('deep-texture-status').dataset.state === 'error', { timeout: 10000 });
    assert.ok((await visible())[0].includes('t0500'), 'real renderer retains previous texture on failed fetch');
    assert.equal(await page.evaluate(() => window.__deepRuntime.map.getLayoutProperty('wayback', 'visibility')), 'none', 'no silent fallback to modern imagery');
    failImage = false;
    await page.evaluate(() => document.getElementById('deep-texture-retry').click());
    await page.waitForFunction(() => document.getElementById('deep-texture-status').dataset.state === 'ready', { timeout: 30000 });
    assert.ok((await visible())[0].includes('t0100'));
    await page.evaluate(() => { window.__deepRuntime.exitDeepTime(); window.__deepRuntime.map.remove(); });
    assert.deepEqual(pageErrors, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
