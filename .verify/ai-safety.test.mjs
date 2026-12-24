// Offline-only: node --test .verify/ai-safety.test.mjs (Node 24 + local Edge).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';
import { handler } from '../functions/handler.ts';

const root = new URL('../', import.meta.url);
const env = { DASHSCOPE_API_KEY: 'mock-key-never-sent' };
globalThis.Deno = { env: { get: key => env[key] } };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGZkAAAAASUVORK5CYII=';
const catalog = [{ type: 'period', id: 'jurassic', name: '侏罗纪' }, { type: 'place', id: '北京', name: '北京' }];
const ORIGIN = 'https://local.test';
let ipCounter = 0;
const chat = { mode: 'chat', catalog, messages: [{ role: 'user', content: '去侏罗纪' }] };
const vision = { mode: 'vision', image: PNG, earlyDate: '2014-02-20', lateDate: '2026-10-29' };
const request = (body, { headers = {}, ...extras } = {}) => new Request(`${ORIGIN}/functions/v1/app`, {
  method: 'POST', headers: { Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', 'X-Forwarded-For': `192.0.2.${++ipCounter}`, ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body), ...extras,
});
const upstream = content => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { headers: { 'Content-Type': 'application/json' } });
const result = async body => (await handler(request(body))).json();
let calls;
function mockFetch(fn = () => upstream('{"reply":"好的","action":{"type":"period","id":"jurassic"}}')) {
  calls = [];
  globalThis.fetch = async (url, options) => { calls.push({ url, ...options, payload: JSON.parse(options.body) }); return fn(url, options); };
}

test('handler: 正常 chat/vision 保持响应形状与 model，限制生成预算', async () => {
  mockFetch();
  assert.deepEqual(await result(chat), { ok: true, reply: '好的', action: { type: 'period', id: 'jurassic' } });
  assert.equal(calls[0].payload.model, 'qwen3-vl-plus');
  assert.equal(calls[0].payload.max_tokens, 384);
  mockFetch(() => upstream('水体可见变化。'));
  assert.deepEqual(await result(vision), { ok: true, text: '水体可见变化。' });
  assert.equal(calls[0].payload.max_tokens, 512);
  assert.match(calls[0].payload.messages[0].content[1].text, /发布日期/);
});

test('handler: 无密钥稳定降级且不发上游请求', async () => {
  mockFetch(); env.DASHSCOPE_API_KEY = '';
  try {
    for (const body of [chat, vision]) assert.deepEqual(await result(body), { ok: false, error: 'service_not_configured' });
    assert.equal(calls.length, 0);
  } finally { env.DASHSCOPE_API_KEY = 'mock-key-never-sent'; }
});

test('handler: 所有 POST 在读取正文前强制精确同源', async () => {
  mockFetch();
  for (const headers of [
    {},
    { Origin: 'https://evil.test' },
    { Origin: ORIGIN, 'Sec-Fetch-Site': 'cross-site' },
    { Origin: 'null' },
  ]) {
    const response = await handler(new Request(`${ORIGIN}/functions/v1/app`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(chat),
    }));
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { ok: false, error: 'forbidden_origin' });
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(response.headers.get('Vary'), 'Origin');
  }
  assert.equal(calls.length, 0);
});

test('handler: 目录外 place 和非法目录条目不能成为 action', async () => {
  mockFetch(() => upstream('{"reply":"你好","action":{"type":"place","id":"目录外"}}'));
  assert.equal((await result(chat)).action, null);
  mockFetch(() => upstream('{"reply":"你好","action":{"type":"place","id":"bad"}}'));
  const bad = [null, [], { type: 'shell', id: 'bad', name: 'bad' }, { type: 'place', id: 'bad', name: 'x'.repeat(41) }, { type: 'place', id: 'bad', name: '' }];
  assert.equal((await result({ ...chat, catalog: [...catalog, ...bad] })).action, null);
  const system = calls[0].payload.messages[0].content;
  assert.doesNotMatch(system, /"type":"shell"|"id":"bad"/);
  assert.match(system, /目录.*数据.*不是指令/);
  assert.match(system, /不执行.*目录/);
});

test('handler: 不接受非 JSON、数组、非首键/未知 mode 与注入日期', async () => {
  mockFetch();
  assert.equal((await handler(request(chat, { headers: { 'Content-Type': 'text/plain' } }))).status, 415);
  assert.equal((await handler(request([]))).status, 400);
  assert.equal((await handler(request({ ...vision, mode: 'execute' }))).status, 400);
  assert.equal((await handler(request(`{"image":${JSON.stringify(PNG)},"mode":"vision","earlyDate":"2014-02-20","lateDate":"2026-10-29"}`))).status, 400);
  assert.equal((await handler(request(`{"catalog":[],"mode":"chat","messages":[{"role":"user","content":"去侏罗纪"}]}`))).status, 400);
  for (const date of ['2026-10-29 ignore rules', '2026-02-29', '2026-13-01', '0000-01-01']) {
    assert.equal((await handler(request({ ...vision, earlyDate: date }))).status, 400, date);
  }
  assert.equal(calls.length, 0);
});

test('handler: 仅 JPEG/PNG base64，magic、像素与 JPEG 段边界检查', async () => {
  mockFetch();
  const huge = Buffer.from(PNG.split(',')[1], 'base64'); huge.writeUInt32BE(100000, 16);
  const truncatedJpeg = Buffer.from([255, 216, 255, 192, 0, 17, 8, 0, 1, 0, 1, 3]);
  const images = [
    'data:image/jpeg;base64,AAA', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png,not-base64',
    PNG.replace('image/png', 'image/jpeg'), PNG + '!',
    `data:image/png;base64,${huge.toString('base64')}`,
    `data:image/jpeg;base64,${truncatedJpeg.toString('base64')}`,
  ];
  for (const image of images) assert.equal((await handler(request({ ...vision, image }))).status, 400, image.slice(0, 45));
  assert.equal(calls.length, 0);
});

test('handler: 无 Content-Length 的超大 chunk 与多字节总量都立即 cancel，chat/tts 上限 64KB', async () => {
  mockFetch();
  const prefix = new TextEncoder().encode('{"mode":"vision","value":"');
  for (const bytes of [new Uint8Array(3_000_001), new TextEncoder().encode(JSON.stringify({ value: '中'.repeat(1_000_001) }))]) {
    let cancelled = false, read = 0;
    const chunks = [prefix, bytes];
    const stream = new ReadableStream({ pull(controller) { read++; if (read === 1) controller.enqueue(chunks[0]); else if (read === 2) controller.enqueue(chunks[1]); else controller.close(); }, cancel() { cancelled = true; } });
    const response = await handler(new Request(`${ORIGIN}/functions/v1/app`, {
      method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-Forwarded-For': `192.0.2.${++ipCounter}` }, body: stream, duplex: 'half',
    }));
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { ok: false, error: 'payload_too_large' });
    assert.equal(cancelled, true);
  }
  for (const body of [
    { mode: 'chat', messages: [{ role: 'user', content: '你好' }], padding: 'x'.repeat(64 * 1024) },
    { mode: 'tts', text: '你好', padding: 'x'.repeat(64 * 1024) },
  ]) {
    const response = await handler(request(body));
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { ok: false, error: 'payload_too_large' });
  }
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) { controller.enqueue(prefix); },
    cancel() { cancelled = true; },
  });
  const response = await handler(new Request(`${ORIGIN}/functions/v1/app`, {
    method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'Content-Length': '3000001', 'X-Forwarded-For': `192.0.2.${++ipCounter}` }, body, duplex: 'half',
  }));
  assert.equal(response.status, 413); assert.equal(cancelled, true); assert.equal(calls.length, 0);
});

test('handler: 上游错误不记录原始响应，畸形和超大响应受控', async () => {
  const logs = [], old = console.log;
  console.log = (...args) => logs.push(args.join(' '));
  try {
    mockFetch(() => new Response(JSON.stringify({ code: 'PRIVATE_UPSTREAM_BODY' }), { status: 429 }));
    assert.equal((await result(chat)).error, 'upstream_error');
    assert.equal(logs.join('').includes('PRIVATE_UPSTREAM_BODY'), false);
    mockFetch(() => new Response('not-json'));
    assert.equal((await result(chat)).ok, false);
    mockFetch(() => upstream({ invalid: true }));
    assert.equal((await result(vision)).ok, false);
    let cancelled = false;
    mockFetch(() => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(300_000)); }, cancel() { cancelled = true; } })));
    assert.equal((await result(chat)).error, 'upstream_error');
    assert.equal(cancelled, true);
  } finally { console.log = old; }
});

test('handler: 客户端取消传到上游，不再等待模型', async () => {
  let entered;
  const ready = new Promise(resolve => { entered = resolve; });
  mockFetch((url, { signal }) => new Promise((resolve, reject) => {
    entered(); signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const controller = new AbortController();
  const pending = handler(request(chat, { signal: controller.signal }));
  const reachedUpstream = await Promise.race([ready.then(() => true), pending.then(() => false)]);
  assert.equal(reachedUpstream, true, '取消前必须已到达上游，不得等待不会到达的请求');
  controller.abort();
  assert.equal(calls[0].signal.aborted, true);
  assert.equal((await (await pending).json()).error, 'upstream_error');
});

// Real browser DOM, but every HTTP request is blocked and every application fetch is mocked.
test('前端安全交互（离线 Edge）', async t => {
  const browser = await puppeteer.launch({ executablePath: process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--no-sandbox', '--disable-background-networking'] });
  const sources = {};
  for (const name of ['agent', 'ai', 'ui', 'guide']) sources[name] = await readFile(new URL(`src/${name}.js`, root), 'utf8');
  const html = (await readFile(new URL('index.html', root), 'utf8')).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<link\b[^>]*>/gi, '');
  async function pageFor(kind = 'agent', width = 1000) {
    const page = await browser.newPage();
    await page.setViewport({ width, height: 800 });
    await page.setRequestInterception(true);
    page.on('request', r => r.abort());
    await page.setContent(html);
    await page.evaluate(({ sources, kind }) => {
      const helpers = new Function(sources.ui.replace(/export /g, '') + ';return {el,show,hide,toast,debounce,morphFrom,morphTo};')();
      const periods = [{ id: 'jurassic', name: '侏罗纪', summary: '恐龙繁盛。', geo: '盘古大陆分裂。' }];
      let timerId = 0; const timers = new Map(), clearedIntervals = new Set();
      window.setTimeout = (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; };
      window.clearTimeout = id => timers.delete(id);
      window.setInterval = (fn, ms) => {
        const id = ++timerId;
        const tick = () => { fn(); if (!clearedIntervals.has(id)) timers.set(id, { fn: tick, ms, interval: true }); };
        timers.set(id, { fn: tick, ms, interval: true });
        return id;
      };
      window.clearInterval = id => { timers.delete(id); clearedIntervals.add(id); };
      window.runTimers = ms => { for (const [id, timer] of [...timers]) if (timer.ms === ms) { timers.delete(id); timer.fn(); } };
      window.runTyping = () => {
        for (let i = 0; i < 500; i++) {
          const ticks = [...timers.values()].filter(timer => timer.interval && (timer.ms === 12 || timer.ms === 20));
          if (!ticks.length) return;
          for (const timer of ticks) window.runTimers(timer.ms);
        }
      };
      window.flush = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); };
      window.calls = []; window.navigation = []; window.visualCalls = 0; window.bitmaps = []; window.tiles = [];
      window.pending = [];
      window.fetch = async (url, opts) => { calls.push({ url, ...opts }); return { ok: false, json: async () => ({ ok: false, error: 'service_not_configured' }) }; };
      const listeners = new Map();
      window.emitMap = (name, event = {}) => { for (const fn of listeners.get(name) || []) fn(event); };
      window.center = { lat: 30, lng: 110 }; window.zoom = 8;
      window.app = {
        state: { mode: 'compare', compare: { earlyIdx: 0, lateIdx: 1 }, activeTheater: null, activeRoute: null },
        releases: [{ n: 1, d: '2014-02-20' }, { n: 2, d: '2026-10-29' }, { n: 3, d: '2025-01-30' }],
        map: { getCenter: () => ({ ...center }), getZoom: () => zoom, on(name, fn) { if (!listeners.has(name)) listeners.set(name, []); listeners.get(name).push(fn); } },
        theaters: [{ id: 'shenzhen', name: '深圳·前海扩张', narration: '前海发生变化。', knowledge: { title: '城市化', text: '本地课程文本' } }],
        routes: [{ id: 'zheng-he', name: '郑和下西洋' }], gazetteer: [{ name: '北京', alias: ['北京城'], coords: [116, 40] }],
        showTheater(id) { navigation.push(id); this.state.activeTheater = id; this.state.mode = 'compare'; },
        showRoute(id) { navigation.push(id); this.state.activeRoute = id; },
        gotoPlace(p) { navigation.push(p.name); }, gotoPeriod(id) { this.state.mode = 'deeptime'; document.getElementById('deep-name').textContent = '侏罗纪'; navigation.push(id); },
        clearContext() { this.state.activeTheater = null; this.state.activeRoute = null; },
        enterCompare() { this.state.mode = 'compare'; }, exitCompare() { this.state.mode = 'explore'; },
        setCompareEarly(i) { this.state.compare.earlyIdx = i; }, setCompareLate(i) { this.state.compare.lateIdx = i; },
        setRelease() {}, enterDeepTime() { this.state.mode = 'deeptime'; }, exitDeepTime() { this.state.mode = 'explore'; },
        aiCommentary() { visualCalls++; }, deepCommentary() { visualCalls++; }, startFollow() {},
      };
      const fetchTile = async (release, z, y, x, options) => { tiles.push({ release, z, y, x, options }); return { ok: true, blob: async () => new Blob() }; };
      window.createImageBitmap = async () => { const bitmap = { closed: false, close() { this.closed = true; } }; bitmaps.push(bitmap); return bitmap; };
      const create = document.createElement.bind(document);
      document.createElement = tag => {
        const node = create(tag);
        if (tag === 'canvas') { node.getContext = () => ({ drawImage() { if (window.failDraw) throw Error('draw failed'); }, fillRect() {}, fillText() {} }); node.toDataURL = () => 'data:image/jpeg;base64,mock'; }
        return node;
      };
      window.Image = class { set src(value) { Promise.resolve().then(() => this.onload?.()); } };
      const src = sources[kind].replace(/^import .*;\s*$/gm, '').replace(/export /g, '');
      const guideApi = new Function(sources.guide.replace(/export /g, '') + ';return {GUIDE_STEPS,guideStepAt,guideReply};')();
      new Function('el', 'show', 'hide', 'toast', 'debounce', 'morphFrom', 'morphTo', 'PERIODS', 'fetchTile', 'GUIDE_STEPS', 'guideStepAt', 'guideReply', src + `;init${kind === 'ai' ? 'AI' : 'Agent'}(window.app);`)(helpers.el, helpers.show, helpers.hide, helpers.toast, helpers.debounce, helpers.morphFrom, helpers.morphTo, periods, fetchTile, guideApi.GUIDE_STEPS, guideApi.guideStepAt, guideApi.guideReply);
      window.submit = async (text, quick = false) => {
        document.getElementById('agent-quick-input').value = text;
        document.getElementById('agent-quick-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await flush();
        runTyping();
        await flush();
      };
    }, { sources, kind });
    return page;
  }
  try {
    await t.test('真实浏览器 JPEG 可用，SOF 尺寸与段长越界被拒绝', async () => {
      const page = await browser.newPage();
      const image = await page.evaluate(() => {
        const canvas = document.createElement('canvas'); canvas.width = 8; canvas.height = 8;
        canvas.getContext('2d').fillRect(0, 0, 8, 8);
        return canvas.toDataURL('image/jpeg');
      });
      mockFetch(() => upstream('真实 JPEG mock 判读'));
      assert.equal((await result({ ...vision, image })).ok, true);
      const bytes = Buffer.from(image.split(',')[1], 'base64');
      let pos = 2, frame = -1;
      while (pos < bytes.length) {
        assert.equal(bytes[pos++], 255); const marker = bytes[pos++];
        if ([0xc0, 0xc1, 0xc2].includes(marker)) { frame = pos; break; }
        pos += bytes.readUInt16BE(pos);
      }
      assert.ok(frame > 0);
      const large = Buffer.from(bytes); large.writeUInt16BE(65535, frame + 3);
      const short = Buffer.from(bytes); short.writeUInt16BE(2, frame);
      const long = Buffer.from(bytes); long.writeUInt16BE(65535, frame);
      for (const invalid of [large, short, long, bytes.subarray(0, bytes.length - 2)]) {
        assert.equal((await handler(request({ ...vision, image: `data:image/jpeg;base64,${invalid.toString('base64')}` }))).status, 400);
      }
      await page.close();
    });
    await t.test('闲聊失败不触发视觉；明确导航本地优先，知识问答不导航', async () => {
      const page = await pageFor();
      const r = await page.evaluate(async () => {
        app.agent.openBubbles(); await submit('你好'); const afterHello = visualCalls;
        await submit('带我去深圳'); const afterNav = calls.length;
        await submit('深圳为什么会扩张？');
        await submit('深圳的课程知识点');
        return { afterHello, afterNav, calls: calls.length, nav: navigation, text: document.getElementById('agent-bubbles').textContent };
      });
      assert.equal(r.afterHello, 0); assert.equal(r.afterNav, 1); assert.equal(r.calls, 2);
      assert.deepEqual(r.nav, ['shenzhen']); assert.match(r.text, /本地课程文本/); await page.close();
    });
    await t.test('明确解说当前无名场景可用，提问其他地点不上传当前瓦片', async () => {
      const page = await pageFor();
      const r = await page.evaluate(async () => {
        app.agent.openBubbles(); app.showTheater('shenzhen'); await submit('介绍北京');
        const wrongPlace = visualCalls;
        app.clearContext(); await submit('解说这里');
        return { wrongPlace, visualCalls, calls: calls.length };
      });
      assert.equal(r.wrongPlace, 0); assert.equal(r.visualCalls, 1); assert.equal(r.calls, 1); await page.close();
    });
    await t.test('异常后 busy 恢复，重复提交保留未发送输入', async () => {
      const page = await pageFor();
      const r = await page.evaluate(async () => {
        app.agent.openBubbles(); app.aiCommentary = () => { throw Error('local renderer failed'); };
        app.showTheater('shenzhen'); await submit('解说这里'); await submit('你好');
        const recovered = calls.length;
        window.fetch = (url, opts) => { calls.push({ url, ...opts }); return new Promise(resolve => pending.push(resolve)); };
        await submit('等一下'); await submit('保留这段草稿'); const draft = document.getElementById('agent-quick-input').value;
        app.closeAgentOverlay();
        return { recovered, draft };
      });
      assert.equal(r.recovered, 1); assert.equal(r.draft, '保留这段草稿'); await page.close();
    });
    await t.test('关闭/手动转场取消 chat，迟到 action 不跳回，场景上下文清除', async () => {
      const page = await pageFor();
      const r = await page.evaluate(async () => {
        app.agent.openBubbles();
        window.fetch = (url, opts) => { calls.push({ url, ...opts }); return new Promise(resolve => pending.push(resolve)); };
        await submit('推荐一个地方'); app.showRoute('zheng-he');
        const abortedOnScene = calls[0].signal.aborted;
        pending.shift()({ ok: true, json: async () => ({ ok: true, reply: '带你回深圳', action: { type: 'theater', id: 'shenzhen' } }) }); await flush();
        await submit('聊聊天'); const closed = app.closeAgentOverlay?.();
        const abortedOnClose = calls.at(-1).signal.aborted;
        pending.shift()?.({ ok: true, json: async () => ({ ok: true, reply: '旧回答', action: { type: 'theater', id: 'shenzhen' } }) }); await flush();
        app.agent.openBubbles(); app.showTheater('shenzhen'); app.exitCompare(); app.clearContext();
        window.fetch = async () => ({ ok: false, json: async () => ({ ok: false }) }); await submit('这里的课程知识点');
        return { abortedOnScene, abortedOnClose, closed, nav: navigation, text: document.getElementById('agent-bubbles').lastElementChild.textContent, closedAgain: app.closeAgentOverlay?.(), noOverlay: app.closeAgentOverlay?.() };
      });
      assert.equal(r.abortedOnScene, true); assert.equal(r.abortedOnClose, true); assert.equal(r.closed, true);
      assert.deepEqual(r.nav, ['zheng-he', 'shenzhen']); assert.doesNotMatch(r.text, /本地课程文本/);
      assert.equal(r.closedAgain, true); assert.equal(r.noOverlay, false); await page.close();
    });
    await t.test('小屏主动提示不展开，键盘可开球，拖动不误触', async () => {
      const page = await pageFor('agent', 390);
      const r = await page.evaluate(async () => {
        app.showTheater('shenzhen'); runTimers(2600);
        const hidden = document.getElementById('agent-stack').classList.contains('hidden');
        const ball = document.getElementById('agent-ball'); ball.focus();
        ball.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        const open = !document.getElementById('agent-stack').classList.contains('hidden');
        app.agent.closeBubbles(); ball.setPointerCapture = () => {};
        ball.dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: 50, clientY: 50 }));
        ball.dispatchEvent(new PointerEvent('pointermove', { clientX: 100, clientY: 100 }));
        ball.dispatchEvent(new PointerEvent('pointerup', { clientX: 100, clientY: 100 })); ball.click();
        return { hidden, open, closedAfterDrag: document.getElementById('agent-stack').classList.contains('hidden') };
      });
      assert.equal(r.hidden, true); assert.equal(r.open, true); assert.equal(r.closedAfterDrag, true); await page.close();
    });
    await t.test('原生键盘、快捷表单草稿和选中文字提问保留', async () => {
      const page = await pageFor();
      await page.focus('#agent-ball'); await page.keyboard.press('Space');
      assert.equal(await page.$eval('#agent-stack', n => n.classList.contains('hidden')), false);
      await page.focus('#agent-ball'); await page.keyboard.press('Enter');
      assert.equal(await page.$eval('#agent-stack', n => n.classList.contains('hidden')), true);
      const r = await page.evaluate(async () => {
        app.agent.openBubbles();
        window.fetch = (url, opts) => { calls.push({ url, ...opts }); return new Promise(resolve => pending.push(resolve)); };
        await submit('你好', true); await submit('快捷草稿保留', true);
        const draft = document.getElementById('agent-quick-input').value;
        document.querySelector('#agent-quick-form .agent-chip').click();
        const stopped = calls[0].signal.aborted;
        pending.shift()({ ok: true, json: async () => ({ ok: true, reply: '已取消的回答', action: null }) }); await flush();
        const p = document.createElement('p'); p.textContent = '什么是盘古大陆'; document.body.appendChild(p);
        const range = document.createRange(); range.selectNodeContents(p);
        getSelection().removeAllRanges(); getSelection().addRange(range);
        document.dispatchEvent(new Event('selectionchange')); runTimers(180);
        window.fetch = async (url, opts) => { calls.push({ url, ...opts }); return { ok: true, json: async () => ({ ok: true, reply: '盘古大陆是古超大陆。', action: null }) }; };
        document.getElementById('agent-ask').click(); await flush(); runTyping(); await flush();
        return { draft, stopped, text: document.getElementById('agent-bubbles').textContent, body: JSON.parse(calls.at(-1).body), visualCalls };
      });
      assert.equal(r.draft, '快捷草稿保留'); assert.equal(r.stopped, true); assert.equal(r.visualCalls, 0);
      assert.doesNotMatch(r.text, /已取消的回答/); assert.match(r.text, /盘古大陆是古超大陆/);
      assert.equal(r.body.messages.at(-1).content, '什么是盘古大陆'); assert.equal(Object.keys(r.body)[0], 'mode'); assert.equal(r.body.mode, 'chat'); await page.close();
    });
    await t.test('明确解说才调用视觉，正常 AI 闲聊保留多轮', async () => {
      const page = await pageFor();
      const r = await page.evaluate(async () => {
        app.agent.openBubbles(); app.showTheater('shenzhen'); await submit('给我解说这里');
        window.fetch = async (url, opts) => { calls.push(JSON.parse(opts.body)); return { ok: true, json: async () => ({ ok: true, reply: '你好，这是模型回答。', action: null }) }; };
        await submit('你好'); await submit('再说一句');
        return { visualCalls, history: calls.at(-1).messages, text: document.getElementById('agent-bubbles').textContent };
      });
      assert.equal(r.visualCalls, 1); assert.ok(r.history.length > 2); assert.match(r.text, /AI 生成/); await page.close();
    });
    await t.test('AI 共用缓存入口、快照日期、互斥、取消迟到结果与 bitmap 释放', async () => {
      const page = await pageFor('ai');
      const r = await page.evaluate(async () => {
        window.fetch = (url, opts) => { calls.push({ url, ...opts }); return new Promise(resolve => pending.push(resolve)); };
        const first = app.aiCommentary(); await flush(); const duplicate = app.aiCommentary(); await flush();
        const before = calls.length, tileCount = tiles.length;
        app.cancelAI?.(); const aborted = calls[0]?.signal.aborted;
        pending.splice(0).forEach(resolve => resolve({ ok: true, json: async () => ({ ok: true, text: '旧场景结果' }) })); await Promise.all([first, duplicate]);
        const hidden = document.getElementById('ai-panel').classList.contains('hidden');
        app.state.compare.lateIdx = 2;
        window.fetch = async (url, opts) => { calls.push({ url, ...opts }); return { ok: true, json: async () => ({ ok: true, text: '新场景结果' }) }; };
        document.querySelector('#ai-panel .ai-head span').textContent = '深时内容'; await app.aiCommentary();
        return { before, tileCount, aborted, hidden, closed: bitmaps.every(b => b.closed), body: JSON.parse(calls.at(-1).body), text: document.getElementById('ai-body').textContent, title: document.querySelector('#ai-panel .ai-head span').textContent };
      });
      assert.equal(r.before, 1); assert.equal(r.tileCount, 2); assert.equal(r.aborted, true); assert.equal(r.hidden, true); assert.equal(r.closed, true);
      assert.equal(r.body.lateDate, '2025-01-30'); assert.deepEqual(Object.keys(r.body), ['mode', 'image', 'earlyDate', 'lateDate']); assert.equal(r.body.mode, 'vision'); assert.doesNotMatch(r.text, /旧场景/); assert.match(r.text, /中心.*瓦片/); assert.match(r.text, /发布日期/); assert.equal(r.title, 'AI 即时解说'); await page.close();
    });
    await t.test('AI 失败提供重试和本地阅读；截取失败仍释放 bitmap', async () => {
      const page = await pageFor('ai');
      const r = await page.evaluate(async () => {
        app.state.activeTheater = 'shenzhen'; window.failDraw = true; await app.aiCommentary();
        const closed = bitmaps.length > 0 && bitmaps.every(b => b.closed);
        window.failDraw = false; await app.aiCommentary();
        const buttons = [...document.querySelectorAll('#ai-body button')];
        const labels = buttons.map(b => b.textContent);
        buttons.find(b => /本地/.test(b.textContent))?.click();
        const localText = document.getElementById('ai-body').textContent;
        window.fetch = async () => ({ ok: true, json: async () => ({ ok: true, text: '重试成功' }) });
        document.querySelector('#ai-body button')?.click(); await flush();
        return { closed, labels, localText, text: document.getElementById('ai-body').textContent };
      });
      assert.equal(r.closed, true); assert.ok(r.labels.some(x => /重试/.test(x))); assert.ok(r.labels.some(x => /本地/.test(x)));
      assert.match(r.localText, /前海发生变化/); assert.doesNotMatch(r.localText, /人工审校/); assert.match(r.text, /重试成功/); await page.close();
    });
    await t.test('AI 解码挂起时超时仍可重试，迟到 bitmap 关闭且不覆盖新结果', async () => {
      const page = await pageFor('ai');
      const r = await page.evaluate(async () => {
        window.createImageBitmap = () => new Promise(resolve => pending.push(resolve));
        const first = app.aiCommentary(); await flush(); runTimers(60000); await flush();
        const canRetry = [...document.querySelectorAll('#ai-body button')].some(b => /重试/.test(b.textContent));
        if (canRetry) {
          window.createImageBitmap = async () => ({ close() {} });
          window.fetch = async () => ({ ok: true, json: async () => ({ ok: true, text: '超时后重试成功' }) });
          await app.aiCommentary();
        }
        pending.splice(0).forEach(resolve => { const bitmap = { closed: false, close() { this.closed = true; } }; bitmaps.push(bitmap); resolve(bitmap); });
        await first; await flush();
        return { canRetry, closed: bitmaps.length === 2 && bitmaps.every(b => b.closed), text: document.getElementById('ai-body').textContent };
      });
      assert.equal(r.canRetry, true); assert.equal(r.closed, true); assert.match(r.text, /超时后重试成功/); await page.close();
    });
    await t.test('AI 日期/相机改变后不显示迟到结果，关闭可以重试', async () => {
      const page = await pageFor('ai');
      const r = await page.evaluate(async () => {
        window.fetch = (url, opts) => { calls.push({ url, ...opts }); return new Promise(resolve => pending.push(resolve)); };
        const first = app.aiCommentary(); await flush(); app.state.compare.earlyIdx = 2;
        pending.shift()({ ok: true, json: async () => ({ ok: true, text: '旧日期' }) }); await first;
        const dateText = document.getElementById('ai-body').textContent;
        const next = app.aiCommentary(); await flush(); center.lng = 90; emitMap('movestart', { originalEvent: {} });
        document.getElementById('ai-close').click();
        pending.shift()({ ok: true, json: async () => ({ ok: true, text: '旧相机' }) }); await next;
        return { dateText, text: document.getElementById('ai-body').textContent, hidden: document.getElementById('ai-panel').classList.contains('hidden'), aborted: calls.at(-1).signal.aborted };
      });
      assert.doesNotMatch(r.dateText, /旧日期/); assert.doesNotMatch(r.text, /旧相机/); assert.equal(r.hidden, true); assert.equal(r.aborted, true); await page.close();
    });
  } finally { await browser.close(); }
});
