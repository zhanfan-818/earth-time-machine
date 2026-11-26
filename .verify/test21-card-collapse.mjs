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
await p.evaluate(() => { document.getElementById('intro').classList.add('hidden'); window.__app.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 }); window.__app.showRoute('long-march'); }); await sleep(1200);
await p.evaluate(() => window.__app.startFollow('long-march', 3)); await sleep(3200);

const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };
const box = () => p.evaluate(() => {
  const c = document.getElementById('context-card'), ch = document.getElementById('card-chrome'), tab = document.querySelector('.card-restore');
  const t = document.querySelector('.tools');
  const tr = tab.getBoundingClientRect();
  return {
    hidden: c.classList.contains('hidden'), collapsed: c.classList.contains('collapsed'),
    display: getComputedStyle(c).display, w: c.offsetWidth, h: c.offsetHeight,
    chromeHidden: ch.classList.contains('hidden'), chW: ch.offsetWidth, chH: ch.offsetHeight,
    tabHidden: tab.classList.contains('hidden'), tabRight: tr.right, tabTop: tr.top,
    toolsRight: t.getBoundingClientRect().right, vw: innerWidth, vh: innerHeight
  };
});
const dragGrip = async (sel, dx, dy) => {
  const el = await p.$(sel); const b = await el.boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await p.mouse.move(x, y); await p.mouse.down();
  await p.mouse.move(x + dx, y + dy, { steps: 8 }); await p.mouse.up();
  await sleep(250);
};

// 1) 部分收缩不触发隐藏
let s = await box();
const w0 = s.w, h0 = s.h;
await dragGrip('.grip-s', 0, -60);
s = await box();
check('partial shrink stays visible', !s.collapsed && s.display !== 'none' && s.h < h0, `h ${h0}->${s.h}`);
const w1 = s.w, h1 = s.h;

// 2) 角把手缩到最小 => 隐藏 + 贴边箭头
await dragGrip('.grip-sw', 900, -900);
s = await box();
check('min size collapses card', s.collapsed && s.display === 'none' && s.chromeHidden, JSON.stringify({ c: s.collapsed, d: s.display }));
check('arrow tab at right edge', !s.tabHidden && s.tabRight >= s.vw - 1 && s.tabTop > 0 && s.tabTop < s.vh, JSON.stringify({ r: s.tabRight, t: s.tabTop }));
check('tools reclaim card space', Math.abs(s.toolsRight - (s.vw - 16)) < 2, `toolsRight=${s.toolsRight}`);
await p.screenshot({ path: OUT + '/105-card-collapsed.png' });

// 3) 点箭头 => 恢复收缩前尺寸
await p.click('.card-restore'); await sleep(300);
s = await box();
check('arrow restores pre-shrink size', !s.collapsed && s.display !== 'none' && s.tabHidden && s.w === w1 && s.h === h1, JSON.stringify({ w: s.w, h: s.h, w1, h1 }));
check('chrome aligned after restore', !s.chromeHidden && s.chW === s.w && s.chH === s.h, `ch ${s.chW}x${s.chH}`);
check('tools shift back for card', s.toolsRight < s.vw - 16 - s.w, `toolsRight=${s.toolsRight}`);

// 3b) 折叠后工具栏/纪元轴复位，展开还原；拖走的卡片折叠时保持耦合
const lay = () => p.evaluate(() => ({
  tlRight: Math.round(document.querySelector('.timeline-bar').getBoundingClientRect().right),
  gripW: document.querySelector('.tools .tool-grip').offsetWidth
}));
const dragCard = async (dx, dy) => {
  const el = await p.$('.card-head'); const b = await el.boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await p.mouse.move(x, y); await p.mouse.down();
  await p.mouse.move(x + dx, y + dy, { steps: 8 }); await p.mouse.up();
  await sleep(250);
};
const layOpen = await lay();
await p.click('#card-chrome .card-fold'); await sleep(350);
s = await box(); const layFold = await lay();
check('fold reclaims tools to right edge', !s.collapsed && s.display !== 'none' && Math.abs(s.toolsRight - (s.vw - 16)) < 2, `toolsRight=${s.toolsRight}`);
check('fold reclaims timeline', layFold.tlRight > layOpen.tlRight + 100, `${layOpen.tlRight}->${layFold.tlRight}`);
await p.click('#card-chrome .card-fold'); await sleep(350);
s = await box(); const layBack = await lay();
check('unfold restores coupling', s.toolsRight < s.vw - 16 - s.w && layBack.tlRight === layOpen.tlRight, JSON.stringify(layBack));
await dragCard(-260, -60);
s = await box(); const layMoved = await lay();
check('moved card decouples tools', Math.abs(s.toolsRight - (s.vw - 16)) < 2, `toolsRight=${s.toolsRight}`);
await p.click('#card-chrome .card-fold'); await sleep(350);
s = await box(); const layMovedFold = await lay();
check('moved+folded stays decoupled', Math.abs(s.toolsRight - (s.vw - 16)) < 2 && layMovedFold.tlRight === layMoved.tlRight, JSON.stringify({ t: s.toolsRight, tl: layMovedFold.tlRight }));
await p.click('#card-chrome .card-reset'); await sleep(400);
if (await p.evaluate(() => document.getElementById('context-card').classList.contains('folded'))) { await p.click('#card-chrome .card-fold'); await sleep(300); }
await p.click('#card-chrome .card-fold'); await sleep(350);
s = await box(); const layReset = await lay();
check('reset then fold reclaims again', Math.abs(s.toolsRight - (s.vw - 16)) < 2 && layReset.tlRight === layFold.tlRight, JSON.stringify({ t: s.toolsRight, tl: layReset.tlRight }));
await p.click('#card-chrome .card-fold'); await sleep(350);

// 4) 收起后退出 => 箭头也隐藏；重新打开 => 自动恢复展示
await dragGrip('.grip-sw', 900, -900);
s = await box();
check('re-collapse works', s.collapsed && !s.tabHidden);
await p.click('#route-exit'); await sleep(2200);
s = await box();
check('exit hides card and arrow', s.hidden && s.tabHidden);
await p.evaluate(() => window.__app.startFollow('long-march', 3)); await sleep(3200);
s = await box();
check('reopen auto-expands', !s.hidden && !s.collapsed && s.display !== 'none' && s.tabHidden);

// 5) 手机端：高度缩到最小 => 隐藏；点箭头恢复
await p.setViewport({ width: 480, height: 800 }); await sleep(400);
await p.reload({ waitUntil: 'networkidle2' });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.evaluate(() => { document.getElementById('intro').classList.add('hidden'); window.__app.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 }); window.__app.showRoute('long-march'); }); await sleep(1200);
await p.evaluate(() => window.__app.startFollow('long-march', 3)); await sleep(3200);
s = await box();
const mh0 = s.h;
await dragGrip('.grip-s', 0, -900);
s = await box();
check('mobile min height collapses', s.collapsed && s.display === 'none' && !s.tabHidden, JSON.stringify({ c: s.collapsed }));
await p.screenshot({ path: OUT + '/106-card-collapsed-mobile.png' });
await p.click('.card-restore'); await sleep(300);
s = await box();
check('mobile arrow restores height', !s.collapsed && s.h === mh0, `h ${s.h} vs ${mh0}`);

// 5b) 手机折叠：卡片顶锚收成一条，工具栏回右缘且握柄回横置
const mlay = () => p.evaluate(() => ({
  gripW: document.querySelector('.tools .tool-grip').offsetWidth,
  top: Math.round(document.getElementById('context-card').getBoundingClientRect().top)
}));
const mOpen = await mlay(); const mToolsOpen = s.toolsRight;
await p.click('#card-chrome .card-fold'); await sleep(350);
s = await box(); const mFold = await mlay();
check('mobile fold pins card to top strip', s.display !== 'none' && mFold.top < 200 && s.h < 200, JSON.stringify({ top: mFold.top, h: s.h }));
check('mobile fold reclaims tools + grip', Math.abs(s.toolsRight - (s.vw - 16)) < 2 && mFold.gripW !== mOpen.gripW, JSON.stringify({ tr: s.toolsRight, g: mFold.gripW, g0: mOpen.gripW }));
await p.click('#card-chrome .card-fold'); await sleep(350);
s = await box(); const mBack = await mlay();
check('mobile unfold restores', s.toolsRight === mToolsOpen && mBack.gripW === mOpen.gripW, JSON.stringify({ tr: s.toolsRight, g: mBack.gripW }));

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();
process.exit(passed && pageErrors.length === 0 ? 0 : 1);