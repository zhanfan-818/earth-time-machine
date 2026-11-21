import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4175/';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
p.on('pageerror', e => errs.push('PE: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CE: ' + m.text().slice(0, 140)); });
await p.setRequestInterception(true);
p.on('request', req => { const u = req.url(); if (HOSTS.some(h => u.includes(h))) req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG }); else req.continue(); });
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });

const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };
const st = () => p.evaluate(() => {
  const app = window.__app;
  const bar = document.getElementById('deeptime-bar');
  const card = document.getElementById('context-card');
  const map = app.map;
  const opA = map.getPaintProperty('paleo-a', 'raster-opacity');
  const opB = map.getPaintProperty('paleo-b', 'raster-opacity');
  return {
    mode: app.state.mode,
    bodyDeep: document.body.classList.contains('deeptime'),
    barHidden: bar.classList.contains('hidden'),
    timelineHidden: document.getElementById('timeline-bar').classList.contains('hidden'),
    searchHidden: getComputedStyle(document.querySelector('.search-box')).display === 'none',
    compareHidden: getComputedStyle(document.getElementById('btn-compare')).display === 'none',
    cardHidden: card.classList.contains('hidden'),
    cardTitle: card.querySelector('.card-title')?.textContent || '',
    cardSub: card.querySelector('.card-sub')?.textContent || '',
    readout: document.getElementById('deep-name').textContent,
    ma: document.getElementById('deep-ma').textContent,
    activeChip: document.querySelector('.deep-period.active')?.dataset.id || null,
    activeTab: document.querySelector('.sidebar-tab.active')?.dataset.panel || null,
    opA, opB,
    waybackVis: map.getLayoutProperty('wayback', 'visibility'),
    hasPaleo: !!map.getLayer('paleo-a'),
    playing: document.getElementById('deep-play').classList.contains('playing'),
    aiHidden: document.getElementById('ai-panel').classList.contains('hidden'),
    aiText: document.getElementById('ai-body').textContent.slice(0, 200),
    measureDisabled: document.getElementById('tool-measure').disabled,
    barRect: bar.getBoundingClientRect().toJSON(),
    cardRect: card.getBoundingClientRect().toJSON()
  };
});

// 等待指定母图成为可见槽位（旧槽位淡出前 opacity 仍为 1，不能只查“任一槽位>0.9”）
const waitTex = (key, timeout = 25000) => p.waitForFunction((k) => {
  const m = window.__app.map;
  for (const s of ['a', 'b']) {
    const src = m.getSource('paleo-' + s);
    if (src && src.tiles && src.tiles[0].includes(`paleo://${k}/`) && m.getPaintProperty('paleo-' + s, 'raster-opacity') > 0.9) return true;
  }
  return false;
}, { timeout }, key).then(() => true).catch(() => false);

// 1) 开场入口进入深时模式
await p.click('#intro-deeptime'); await sleep(2200);
let s = await st();
check('intro enters deeptime', s.mode === 'deeptime' && s.bodyDeep && !s.barHidden, JSON.stringify({ mode: s.mode }));
check('modern UI hidden', s.timelineHidden && s.searchHidden && s.compareHidden && s.measureDisabled);
check('sidebar switches to deeptime panel', s.activeTab === 'panel-deeptime');
check('hadean card + model label', s.cardTitle === '冥古宙' && s.cardSub.includes('理论模型复原'), s.cardSub);
check('paleo layers + wayback hidden', s.hasPaleo && s.waybackVis === 'none');
check('hadean art texture visible', await waitTex('art-hadean'));
await p.screenshot({ path: OUT + '/111-deeptime-hadean.png' });

// 2) 时间轴小板块切换：寒武纪
await p.click('.deep-period[data-id="cambrian"]'); await sleep(1600);
s = await st();
check('chip selects cambrian', s.readout === '寒武纪' && s.cardTitle === '寒武纪' && s.activeChip === 'cambrian', s.readout);
check('cambrian ma readout', s.ma.includes('538.8'), s.ma);
check('cambrian texture fades in', await waitTex('t0500'));
await p.screenshot({ path: OUT + '/112-deeptime-cambrian.png' });

// 3) 侧栏目录切换：侏罗纪
await p.click('.deep-item[data-id="jurassic"]'); await sleep(1600);
s = await st();
check('sidebar selects jurassic', s.cardTitle === '侏罗纪' && s.activeChip === 'jurassic');
check('jurassic texture fades in', await waitTex('t0170'));

// 4) 卡片三个页签
await p.evaluate(() => [...document.querySelectorAll('#context-card .card-tab')].find(t => t.textContent === '生物变迁').click());
await sleep(200);
const lifeVisible = await p.evaluate(() => {
  const panel = [...document.querySelectorAll('#context-card .anchor')].find(a => a.classList.contains('life'));
  return panel && !panel.classList.contains('hidden') && panel.querySelectorAll('.deep-life').length >= 3;
});
check('life tab shows organisms', lifeVisible);
await p.evaluate(() => [...document.querySelectorAll('#context-card .card-tab')].find(t => t.textContent === '关键事件').click());
await sleep(200);
const evVisible = await p.evaluate(() => {
  const panel = [...document.querySelectorAll('#context-card .anchor')].find(a => a.classList.contains('events'));
  return panel && !panel.classList.contains('hidden') && panel.querySelectorAll('.deep-event').length >= 1;
});
check('events tab shows events', evVisible);

// 5) AI 讲解（静态，标注 AI 生成）
await p.evaluate(() => [...document.querySelectorAll('#context-card .card-actions .btn')].find(b => b.textContent === '静态 AI 讲解').click());
await sleep(400);
s = await st();
check('AI commentary static + labeled', !s.aiHidden && s.aiText.includes('AI 生成') && s.aiText.includes('侏罗纪'), s.aiText.slice(0, 60));
await p.screenshot({ path: OUT + '/113-deeptime-ai.png' });
await p.click('#ai-close'); await sleep(200);

// 6) 上一/下一纪元
await p.click('#deep-next'); await sleep(900);
s = await st();
check('next period', s.readout === '白垩纪', s.readout);
await p.click('#deep-prev'); await sleep(900);
s = await st();
check('prev period', s.readout === '侏罗纪', s.readout);

// 7) 播放漂移
await p.click('#deep-play'); await sleep(300);
s = await st();
check('play starts', s.playing);
await sleep(9500);
s = await st();
check('play advances period', s.readout === '白垩纪', s.readout);
await p.click('#deep-play'); await sleep(300);
s = await st();
check('play pauses', !s.playing);

// 8) 大板块结构：6 个大板块、12 个显生宙小板块、3 个单板块宙（无子 chips）、灭绝标记
const structure = await p.evaluate(() => ({
  eras: document.querySelectorAll('.deep-era').length,
  periods: document.querySelectorAll('.deep-period').length,
  extinct: document.querySelectorAll('.deep-extinct').length,
  singleHeads: [...document.querySelectorAll('.deep-era-head.deep-era-single')].map(n => n.dataset.id),
  singleWithChips: [...document.querySelectorAll('.deep-era')].filter(g => g.querySelector('.deep-era-head.deep-era-single') && g.querySelector('.deep-period')).length,
  eraNames: [...document.querySelectorAll('.deep-era-name')].map(n => n.textContent)
}));
check('6 era blocks / 12 period chips', structure.eras === 6 && structure.periods === 12, JSON.stringify(structure));
check('extinction markers', structure.extinct === 5, String(structure.extinct));
check('3 single-eon heads, no sub-chips', structure.singleHeads.join(',') === 'hadean,archean,proterozoic' && structure.singleWithChips === 0, JSON.stringify({ heads: structure.singleHeads, withChips: structure.singleWithChips }));

// 8b) 单板块宙可点击板块头切换；元古宙用科学复原图（无理论模型复原标注）
await p.click('.deep-era-head[data-id="proterozoic"]'); await sleep(1600);
s = await st();
check('proterozoic via era head', s.readout === '元古宙' && s.cardTitle === '元古宙' && s.activeChip === null, s.readout);
check('proterozoic scientific texture (no model label)', !s.cardSub.includes('理论模型复原'), s.cardSub);
check('proterozoic texture fades in', await waitTex('t1000'));
await p.screenshot({ path: OUT + '/115-deeptime-proterozoic.png' });
await p.click('.deep-era-head[data-id="archean"]'); await sleep(1600);
s = await st();
check('archean via era head + model label', s.readout === '太古宙' && s.cardSub.includes('理论模型复原'), s.cardSub);
await p.screenshot({ path: OUT + '/116-deeptime-archean.png' });

// 8c) 生物变迁栏目：20 个重大事件，点击跳转对应时期
await p.evaluate(() => document.querySelector('.sidebar-tab[data-panel="panel-life"]').click());
await sleep(300);
const lifePanel = await p.evaluate(() => {
  const tab = document.querySelector('.sidebar-tab[data-panel="panel-life"]');
  const panel = document.getElementById('panel-life');
  return {
    tabVisible: getComputedStyle(tab).display !== 'none' && tab.offsetParent !== null,
    panelShown: !panel.classList.contains('hidden'),
    count: panel.querySelectorAll('.life-event').length
  };
});
check('life tab visible + 20 events', lifePanel.tabVisible && lifePanel.panelShown && lifePanel.count === 20, JSON.stringify({ count: lifePanel.count }));
await p.screenshot({ path: OUT + '/117-deeptime-life.png' });
await p.click('.life-event[data-id="kpg"]'); await sleep(1600);
s = await st();
const kpgActive = await p.evaluate(() => document.querySelector('.life-event[data-id="kpg"]').classList.contains('active'));
check('life event jumps to cretaceous', s.readout === '白垩纪' && s.cardTitle === '白垩纪末大灭绝' && kpgActive, s.readout);
check('kpg cretaceous texture fades in', await waitTex('t0100'));

// 9) 退出深时恢复现代模式
await p.click('#deep-exit'); await sleep(1600);
s = await st();
check('exit restores explore', s.mode === 'explore' && !s.bodyDeep && s.barHidden && !s.timelineHidden && s.waybackVis === 'visible' && !s.measureDisabled, JSON.stringify({ mode: s.mode, wb: s.waybackVis }));
check('exit fades paleo out', s.opA === 0 && s.opB === 0, JSON.stringify({ a: s.opA, b: s.opB }));
// 新限制：现代模式侧栏不出现"地球演化"页签/目录
const modernDeep = await p.evaluate(() => {
  const tab = document.querySelector('.sidebar-tab[data-panel="panel-deeptime"]');
  const panel = document.getElementById('panel-deeptime');
  const lifeTab = document.querySelector('.sidebar-tab[data-panel="panel-life"]');
  return { tabDisplay: getComputedStyle(tab).display, tabVisible: tab.offsetParent !== null, panelHidden: panel.classList.contains('hidden'),
    lifeTabDisplay: getComputedStyle(lifeTab).display, lifeTabVisible: lifeTab.offsetParent !== null };
});
check('deeptime tab absent in modern mode', modernDeep.tabDisplay === 'none' && !modernDeep.tabVisible && modernDeep.panelHidden, JSON.stringify(modernDeep));
check('life tab absent in modern mode', modernDeep.lifeTabDisplay === 'none' && !modernDeep.lifeTabVisible, JSON.stringify({ d: modernDeep.lifeTabDisplay, v: modernDeep.lifeTabVisible }));

// 10) 顶栏按钮重进 + Escape 退出
await p.click('#btn-deeptime'); await sleep(1800);
s = await st();
check('topbar re-enters', s.mode === 'deeptime' && !s.barHidden);
await p.keyboard.press('Escape'); await sleep(1400);
s = await st();
check('escape exits deeptime', s.mode === 'explore' && s.barHidden);

// 11) 两模式隔离：深时隐藏现代页签/面板；退出后剧场照常进入对比
await p.click('#btn-deeptime'); await sleep(1500);
const iso = await p.evaluate(() => {
  const vis = el => !!el && getComputedStyle(el).display !== 'none' && el.offsetParent !== null;
  return {
    theatersTab: vis(document.querySelector('.sidebar-tab[data-panel="panel-theaters"]')),
    routesTab: vis(document.querySelector('.sidebar-tab[data-panel="panel-routes"]')),
    theatersPanel: vis(document.getElementById('panel-theaters')),
    routesPanel: vis(document.getElementById('panel-routes')),
    deepTab: vis(document.querySelector('.sidebar-tab[data-panel="panel-deeptime"]')),
    activeTab: document.querySelector('.sidebar-tab.active')?.dataset.panel
  };
});
check('modern tabs/panels hidden in deeptime', !iso.theatersTab && !iso.routesTab && !iso.theatersPanel && !iso.routesPanel && iso.deepTab && iso.activeTab === 'panel-deeptime', JSON.stringify(iso));
await p.keyboard.press('Escape'); await sleep(1200);
await p.evaluate(() => document.querySelector('.sidebar-tab[data-panel="panel-theaters"]').click());
await sleep(200);
await p.evaluate(() => document.querySelector('.theater-item').click());
await sleep(2200);
s = await st();
check('theater enters compare from modern', s.mode === 'compare' && !s.bodyDeep && s.barHidden, s.mode);
await p.evaluate(() => window.__app.exitCompare());
await sleep(800);

// 12) 移动端布局
await p.setViewport({ width: 390, height: 844 }); await sleep(600);
await p.click('#btn-deeptime'); await sleep(2000);
s = await st();
check('mobile deeptime enters', s.mode === 'deeptime' && !s.barHidden);
check('mobile card above era bar', s.cardRect.bottom <= s.barRect.top + 2, JSON.stringify({ cardB: Math.round(s.cardRect.bottom), barT: Math.round(s.barRect.top) }));
const stripScroll = await p.evaluate(() => { const el = document.getElementById('deep-strip'); return el.scrollWidth > el.clientWidth; });
check('mobile era strip scrollable', stripScroll);
await p.screenshot({ path: OUT + '/114-deeptime-mobile.png' });
await p.click('#deep-exit'); await sleep(1200);

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)|404|net::/.test(e));
check('no page errors', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 300));
check('no unexpected console errors', other.length === 0, other.join(' | ').slice(0, 300));

const pass = results.filter(Boolean).length;
console.log(`\n${pass}/${results.length} PASS`);
await browser.close();
process.exit(pass === results.length ? 0 : 1);