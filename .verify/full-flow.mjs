import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const root = new URL('../', import.meta.url);
const output = name => fileURLToPath(new URL(`.verify/${name}`, root));
const URL_BASE = process.env.TEST_URL || 'http://127.0.0.1:5173/';
const tile = await fs.readFile(output('tile.png'));
const results = [], errors = [], requests = [];
const browser = await puppeteer.launch({ executablePath: process.env.BROWSER_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--no-first-run', '--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let page;
async function setup(context, init) {
  const p = await context.newPage();
  await p.setViewport({ width: 1440, height: 900 });
  await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  p.on('pageerror', e => errors.push(e.message));
  await p.setRequestInterception(true);
  p.on('request', async r => {
    if (r.isInterceptResolutionHandled()) return;
    const u = new URL(r.url());
    try {
      if (u.hostname.endsWith('.maptiles.arcgis.com')) {
        const bits = u.pathname.split('/');
        if (u.pathname.includes('/tilemap/')) await r.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ location: { left: +bits.at(-3), top: +bits.at(-4), width: +bits.at(-1) }, select: null }) });
        else await r.respond({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: tile });
      } else if (u.pathname === '/functions/v1/app') {
        requests.push(r.method());
        await r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(r.method() === 'GET' ? { ok: true, configured: false } : { ok: false, error: 'service_not_configured' }) });
      } else if (u.hostname === 'photon.komoot.io') await r.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"features":[]}' });
      else if (u.origin === new URL(URL_BASE).origin || ['blob:', 'data:'].includes(u.protocol)) await r.continue();
      else await r.abort();
    } catch (e) { if (!p.isClosed()) errors.push(`intercept: ${e.message}`); }
  });
  if (init) await p.evaluateOnNewDocument(init);
  else await p.evaluateOnNewDocument(() => localStorage.setItem('etm-guide-seen-v1', '1'));
  await p.goto(URL_BASE, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.__app?.map?.isStyleLoaded());
  await p.click('#intro-start');
  await p.waitForFunction(() => !__app.map.isMoving());
  await p.evaluate(() => { __app.agent.timings.nudgeMs = 1e8; __app.agent.timings.idleMs = 1e8; });
  return p;
}
async function check(name, fn) {
  try { await fn(); results.push({ name, status: 'PASS' }); }
  catch (e) { results.push({ name, status: 'FAIL', reason: e.message }); }
  console.log(results.at(-1));
}
async function click(selector) {
  await page.$eval(selector, e => e.scrollIntoView({ block: 'center', inline: 'nearest' }));
  try { await page.click(selector); }
  catch (error) {
    await page.screenshot({ path: output('shots/full-flow-click-failure.png') });
    const detail = await page.$eval(selector, e => ({ text: e.textContent, rect: e.getBoundingClientRect().toJSON(), hidden: e.hidden, display: getComputedStyle(e).display, sidebar: document.querySelector('#sidebar').className }));
    throw new Error(`${selector}: ${error.message}; ${JSON.stringify(detail)}`);
  }
}
async function fill(selector, value) {
  await click(selector); await page.keyboard.down('Control'); await page.keyboard.press('A'); await page.keyboard.up('Control'); await page.type(selector, value);
}
async function panel(id) {
  if (await page.$eval('#sidebar', e => e.classList.contains('collapsed'))) {
    await click('#sidebar-toggle');
    await page.waitForFunction(() => {
      const sidebar = document.getElementById('sidebar');
      const style = getComputedStyle(sidebar);
      return !sidebar.classList.contains('collapsed') && !sidebar.inert && style.opacity === '1' && (style.transform === 'none' || style.transform === 'matrix(1, 0, 0, 1, 0, 0)');
    });
  }
  await page.$eval(`.sidebar-tab[data-panel="${id}"]`, e => e.click());
  await page.waitForFunction(panelId => {
    const shown = document.getElementById(panelId);
    return shown.getAnimations({ subtree: true }).every(animation => animation.playState === 'finished');
  }, {}, id);
}
const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('earth-timemachine.notebook.v1'))?.records || []);
async function saveNote(title) {
  await panel('panel-notebook'); await click('#notebook-record');
  await fill('#notebook-title', title); await fill('#notebook-text', '比较边界与阴影；这是个人观察，不是测绘证据。');
  await click('#notebook-save');
  await page.waitForFunction(() => document.querySelector('#notebook-status').textContent.includes('保存成功'));
}
try {
  page = await setup(browser);
  await check('普通全流程测试跳过首次千问指引', async () => {
    assert.equal(await page.$eval('#agent-guide-widget', e => e.classList.contains('hidden')), true);
  });
  await check('原入口、198期时间轴与关于来源可达', async () => {
    assert.equal(await page.$eval('.timeline-slider', e => +e.max + 1), 198);
    await panel('panel-about'); assert.equal(await page.$$eval('#source-list a', e => e.length), 8);
    await panel('panel-theaters'); assert.equal(await page.$$eval('#theater-list .theater-item', e => e.length), 12);
    await click('#theater-list .theater-item');
    await page.waitForFunction(() => __app.state.mode === 'compare' && __app.mapB?.loaded());
    assert.equal(await page.$eval('#context-card .card-title', e => !!e.textContent), true);
  });
  await check('剧场两页、键盘切页、单图测距与返回两期', async () => {
    await click('#theater-tab-task');
    const pair = await page.evaluate(() => ({ ...__app.state.compare }));
    for (const label of ['单图量测早期', '单图量测晚期']) {
      const buttons = await page.$$('#context-card button');
      for (const b of buttons) if (await b.evaluate((e, label) => e.textContent === label, label)) { await b.scrollIntoView(); await b.click(); break; }
      assert.equal(await page.evaluate(() => __app.state.mode), 'explore');
      assert.equal(await page.$eval('#tool-measure', e => e.classList.contains('active')), true);
    }
    const back = await page.$$('#context-card button');
    for (const b of back) if (await b.evaluate(e => e.textContent === '返回双期对比')) { await b.scrollIntoView(); await b.click(); break; }
    await settle();
    assert.deepEqual(await page.evaluate(() => ({ ...__app.state.compare })), pair);
    await page.focus('#theater-tab-task'); await page.keyboard.press('ArrowLeft');
    assert.equal(await page.$eval('#theater-tab-knowledge', e => e.getAttribute('aria-selected')), 'true');
  });
  await check('12剧场、6航线45主站与27细读均可进入且返回父站', async () => {
    const counts = await page.evaluate(async () => {
      const a = __app, count = { theaters: 0, routes: 0, stops: 0, chapters: 0 };
      const frame = () => new Promise(r => requestAnimationFrame(r));
      for (const t of a.theaters) { a.showTheater(t.id); await frame(); if (a.state.activeTheater !== t.id) throw Error(t.id); count.theaters++; }
      for (const r of a.routes) {
        a.showRoute(r.id); await frame(); if (a.state.activeRoute !== r.id) throw Error(r.id); count.routes++;
        for (let i = 0; i < r.stops.length; i++) {
          a.startFollow(r.id, i); await frame(); if (a.state.follow?.idx !== i) throw Error(`${r.id}/${i}`); count.stops++;
          if (!document.querySelector('#context-card .card-title')?.textContent) throw Error('empty card');
          if (r.stops[i].chapters) {
            a.enterDetail(r.id, i); await frame();
            for (let j = 0; j < r.stops[i].chapters.length; j++) {
              a.startFollow(`${r.id}#c${i}`, j); await frame();
              if (a.state.follow?.idx !== j || a.state.detailParent?.idx !== i) throw Error('detail context'); count.chapters++;
            }
            a.exitFollow(); await frame();
            if (a.state.follow?.routeId !== r.id || a.state.follow.idx !== i) throw Error('parent return');
          }
        }
      }
      a.clearRouteState(); a.exitCompare(); a.clearContext(); return count;
    });
    assert.deepEqual(counts, { theaters: 12, routes: 6, stops: 45, chapters: 27 });
  });
  await check('DOM航线入口与跟随退出按钮保持可用', async () => {
    await panel('panel-routes'); await click('.route-item'); await click('#context-card .btn-primary');
    await settle(); assert.ok(await page.evaluate(() => __app.state.follow));
    await page.keyboard.press('Escape'); await settle(); assert.equal(await page.evaluate(() => __app.state.follow), null);
  });
  await check('笔记空态、必填与HTML纯文本保存', async () => {
    await panel('panel-notebook'); assert.ok(await page.$('.notebook-empty'));
    await click('#notebook-record'); await click('#notebook-save'); assert.equal((await stored()).length, 0);
    await fill('#notebook-title', '<img src=x onerror=alert(1)>'); await fill('#notebook-text', '<script>window.noteXSS=1</script>');
    await click('#notebook-save'); await page.waitForFunction(() => document.querySelectorAll('.notebook-entry').length === 1);
    assert.equal(await page.$eval('.notebook-entry-title', e => e.textContent), '<img src=x onerror=alert(1)>');
    assert.equal(await page.$('.notebook-entry-title img'), null);
    assert.equal(await page.evaluate(() => window.noteXSS), undefined);
  });
  await check('笔记编辑保留冻结范围，重载持久化', async () => {
    const before = (await stored())[0]; await click('.notebook-edit'); await fill('#notebook-title', '已编辑的观察'); await click('#notebook-save');
    await page.waitForFunction(() => document.querySelector('#notebook-status').textContent.includes('保存成功'));
    const after = (await stored())[0]; assert.deepEqual(after.snapshot, before.snapshot); assert.equal(after.createdAt, before.createdAt);
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => __app.map.isStyleLoaded()); await click('#intro-start');
    await panel('panel-notebook'); assert.equal(await page.$eval('.notebook-entry-title', e => e.textContent), '已编辑的观察');
  });
  await check('剧场、细读、深时事件笔记返回准确上下文与视角', async () => {
    for (const kind of ['theater', 'detail', 'deep']) {
      await page.evaluate(kind => {
        const a = __app;
        if (kind === 'theater') { a.showTheater(a.theaters[1].id); a.setCompareEarly(4); a.setCompareLate(100); a.state.compare.split = .37; a.compare.applySplit(); }
        if (kind === 'detail') { const r = a.routes.find(r => r.stops.some(s => s.chapters)); const i = r.stops.findIndex(s => s.chapters); a.enterDetail(r.id, i); }
        if (kind === 'deep') a.gotoLifeEvent('birds');
        a.map.stop(); a.map.jumpTo({ center: [25, 12], zoom: kind === 'deep' ? 2 : 8 });
      }, kind);
      await settle(); await saveNote(kind);
      const note = (await stored())[0];
      await page.evaluate(() => { if (__app.state.mode === 'deeptime') __app.exitDeepTime(); __app.clearRouteState(); __app.clearContext(); __app.exitCompare(); });
      await panel('panel-notebook'); await click('.notebook-entry .notebook-return');
      await page.waitForFunction(() => !document.querySelector('#panel-notebook').getAttribute('aria-busy') || document.querySelector('#panel-notebook').getAttribute('aria-busy') === 'false');
      await page.waitForFunction(snapshot => __app.state.mode === snapshot.mode
        && __app.state.deepPeriod === snapshot.deepPeriod
        && __app.state.deepLifeEvent === snapshot.deepLifeEvent
        && __app.state.activeTheater === snapshot.activeTheater, {}, note.snapshot);
      await page.waitForFunction(() => !__app.map.isMoving());
      await page.waitForFunction(snapshot => {
        const center = __app.map.getCenter();
        return Math.abs(center.lng - snapshot.view.center[0]) < .001
          && Math.abs(center.lat - snapshot.view.center[1]) < .001
          && Math.abs(__app.map.getZoom() - snapshot.view.zoom) < .001;
      }, {}, note.snapshot);
      await settle();
      const state = await page.evaluate(() => ({ ...__app.state, center: __app.map.getCenter().toArray(), zoom: __app.map.getZoom() }));
      assert.equal(state.mode, note.snapshot.mode, kind); assert.equal(state.activeTheater, note.snapshot.activeTheater, kind);
      assert.deepEqual(state.follow, note.snapshot.follow, kind); assert.deepEqual(state.detailParent, note.snapshot.detailParent, kind);
      if (kind === 'deep') { assert.equal(state.deepPeriod, 'jurassic'); assert.equal(state.deepLifeEvent, 'birds'); }
      assert.ok(Math.abs(state.center[0] - note.snapshot.view.center[0]) < .001, kind);
      assert.ok(Math.abs(state.zoom - note.snapshot.view.zoom) < .001, kind);
      if (note.snapshot.compare) assert.equal(state.compare.split, .37);
    }
  });
  await check('15时期和20生命事件入口、独立问题、深时 AI 讲解完整', async () => {
    const count = await page.evaluate(async () => {
      if (__app.state.mode !== 'deeptime') __app.enterDeepTime();
      const frame = () => new Promise(r => requestAnimationFrame(r)); let periods = 0, events = 0;
      for (const b of [...document.querySelectorAll('.deep-item')]) { b.click(); await frame(); if (__app.state.deepPeriod !== b.dataset.id) throw Error('period'); periods++; }
      for (const b of [...document.querySelectorAll('.life-event')]) { b.click(); await frame(); if (__app.state.deepLifeEvent !== b.dataset.id || !document.querySelector('.deep-selected-life-event .deep-question')) throw Error('event'); events++; }
      return { periods, events };
    });
    assert.deepEqual(count, { periods: 15, events: 20 });
    // 目录点击后介绍内嵌在侧栏（浮动卡隐藏）：在当前可见容器内点击 AI 讲解按钮
    await page.evaluate(() => {
      const ids = ['deeptime-detail', 'life-detail', 'context-card'];
      const nodes = ids.map(id => document.getElementById(id));
      const root = nodes.find(n => n && !n.classList.contains('hidden'));
      if (!root) throw new Error(`no visible intro root: ${ids.map((id, i) => `${id}=${nodes[i] ? 'present' : 'MISSING'}`).join(',')} mode=${__app.state.mode}`);
      [...root.querySelectorAll('button')].find(b => b.textContent === 'AI 解说').click();
    });
    await page.waitForFunction(() => /尚未配置|暂不可用/.test(document.getElementById('ai-body').textContent), { timeout: 25000 });
    assert.equal(await page.$eval('#ai-panel .ai-head span', e => e.textContent), '深时 AI 解说');
    await page.evaluate(() => [...document.querySelectorAll('#ai-body button')].find(b => b.textContent === '阅读本地参考').click());
    assert.match(await page.$eval('#ai-body', e => e.textContent), /非实时 AI/);
    await click('#ai-close'); await click('#deep-exit');
  });
  await check('本地地名搜索可键盘选择并进入对比', async () => {
    await fill('#search-input', '北京'); await page.waitForSelector('.search-item'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    await settle(); assert.equal(await page.evaluate(() => __app.state.mode), 'compare');
  });
  await check('未配置模型显示失败、重试和本地参考，普通导航不上传图像', async () => {
    const count = requests.length;
    await page.evaluate(() => __app.aiCommentary());
    assert.match(await page.$eval('#ai-body', e => e.textContent), /尚未配置/);
    const buttons = await page.$$('#ai-body button');
    for (const b of buttons) if (await b.evaluate(e => e.textContent === '阅读本地参考')) await b.click();
    assert.match(await page.$eval('#ai-body', e => e.textContent), /非实时 AI/); assert.equal(requests.length - count, 1);
    await click('#ai-close');
  });
  await check('笔记JSON实际下载内容可解析且记录无损', async () => {
    await panel('panel-notebook'); await fs.mkdir(output('downloads'), { recursive: true });
    const cdp = await browser.target().createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: output('downloads'), eventsEnabled: true });
    let filename;
    cdp.on('Browser.downloadWillBegin', e => { filename = e.suggestedFilename; });
    const completed = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('下载未完成')), 15000);
      cdp.on('Browser.downloadProgress', e => { if (e.state === 'completed') { clearTimeout(timer); resolve(); } });
    });
    await click('#notebook-export'); await completed;
    assert.deepEqual(JSON.parse(await fs.readFile(output(`downloads/${filename}`), 'utf8')).records, await stored());
    await cdp.detach();
  });
  await check('笔记删除取消与确认分支', async () => {
    const count = (await stored()).length;
    page.once('dialog', d => d.dismiss()); await click('.notebook-delete'); assert.equal((await stored()).length, count);
    page.once('dialog', d => d.accept()); await click('.notebook-delete');
    await page.waitForFunction(count => JSON.parse(localStorage.getItem('earth-timemachine.notebook.v1')).records.length === count - 1, {}, count);
  });
  await check('手机竖屏旋转门与横屏真实侧栏笔记编辑', async () => {
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.reload({ waitUntil: 'domcontentloaded' });
    try { await page.waitForFunction(() => window.__app?.map?.isStyleLoaded(), { timeout: 60000 }); }
    catch (error) { await page.screenshot({ path: output('shots/full-flow-mobile-timeout.png') }); throw error; }
    await page.waitForFunction(() => {
      const gate = document.getElementById('rotate-gate'), style = getComputedStyle(gate);
      return !gate.classList.contains('hidden') && style.display !== 'none' && style.visibility !== 'hidden'
        && document.getElementById('app').inert;
    }, { timeout: 10000 });
    assert.equal(await page.$eval('#rotate-gate', gate => {
      const r = gate.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
    }), true);

    await page.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true });
    await page.waitForFunction(() => {
      const gate = document.getElementById('rotate-gate');
      return gate.classList.contains('hidden') && !document.getElementById('app').inert && innerWidth === 820;
    }, { timeout: 10000 });
    if (await page.$eval('#intro', e => !e.classList.contains('hidden'))) await click('#intro-start');
    await page.waitForFunction(() => !__app.map.isMoving());
    if (await page.$eval('#sidebar', e => e.classList.contains('collapsed'))) {
      await click('#sidebar-toggle');
      await page.waitForFunction(() => {
        const sidebar = document.getElementById('sidebar'), style = getComputedStyle(sidebar);
        return !sidebar.classList.contains('collapsed') && !sidebar.inert && style.opacity === '1'
          && (style.transform === 'none' || style.transform === 'matrix(1, 0, 0, 1, 0, 0)');
      });
    }
    await click('.sidebar-tab[data-panel="panel-notebook"]');
    await page.waitForFunction(() => {
      const panel = document.getElementById('panel-notebook');
      return !panel.classList.contains('hidden') && panel.getAnimations({ subtree: true }).every(animation => animation.playState === 'finished');
    });
    const count = (await stored()).length;
    await page.$eval('#notebook-record', node => node.click());
    await page.waitForFunction(() => !document.querySelector('#panel-notebook form').classList.contains('hidden'), { timeout: 5000 })
      .catch(async error => { throw new Error(`${error.message}; ${await page.$eval('#notebook-status', node => node.textContent)}`); });
    await page.$eval('#notebook-title', node => { node.focus(); node.select(); });
    await page.keyboard.type('手机横屏侧栏笔记');
    await page.$eval('#notebook-text', node => { node.focus(); node.select(); });
    await page.keyboard.type('旋转门放行后，通过真实侧栏入口保存横屏观察。');
    await page.screenshot({ path: output('shots/full-flow-notebook-mobile.png') });
    await page.$eval('#notebook-save', node => node.click());
    await page.waitForFunction(() => document.querySelector('#notebook-status').textContent.includes('保存成功'));
    await page.waitForFunction(count => (JSON.parse(localStorage.getItem('earth-timemachine.notebook.v1'))?.records || []).length === count + 1, {}, count);
    assert.equal((await stored())[0].title, '手机横屏侧栏笔记');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 820);
    assert.deepEqual(errors, []);
  });
  await check('损坏存储不被覆盖且提供救援下载', async () => {
    const ctx = await browser.createBrowserContext();
    const p = await setup(ctx, () => localStorage.setItem('earth-timemachine.notebook.v1', '{broken'));
    await p.evaluate(() => __app.openPanel('panel-notebook'));
    assert.match(await p.$eval('#notebook-storage', e => e.textContent), /损坏|无法|JSON|格式/);
    assert.equal(await p.evaluate(() => localStorage.getItem('earth-timemachine.notebook.v1')), '{broken');
    assert.equal(await p.$eval('#notebook-export-raw', e => e.hidden), false);
    await ctx.close();
  });
  await check('浏览器拒绝本地写入时草稿保留并能重试', async () => {
    const ctx = await browser.createBrowserContext(); const old = page;
    page = await setup(ctx, () => { Storage.prototype.setItem = function () { throw new DOMException('quota', 'QuotaExceededError'); }; });
    await panel('panel-notebook'); await click('#notebook-record'); await fill('#notebook-title', '未保存'); await fill('#notebook-text', '不能丢失的草稿'); await click('#notebook-save');
    await page.waitForFunction(() => document.querySelector('#notebook-save').textContent.includes('重新尝试'));
    assert.equal(await page.$eval('#notebook-text', e => e.value), '不能丢失的草稿');
    assert.equal(await page.$eval('#notebook-save', e => e.disabled), false);
    await ctx.close(); page = old;
  });
} finally {
  await browser.close();
  await fs.writeFile(output('full-flow-results.json'), JSON.stringify({ fixture: '本地同一瓦片；影像质量与真实模型不由此验证', results, errors, functionRequests: requests.length }, null, 2));
}
if (results.some(r => r.status === 'FAIL')) process.exitCode = 1;
