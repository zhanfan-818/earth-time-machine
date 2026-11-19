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
await p.click('#intro-start'); await sleep(1400);
await p.click('#btn-compare'); await sleep(1800);

const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };
const state = () => p.evaluate(() => {
  const t = document.getElementById('compare-controls'), tab = document.querySelector('.compare-tab');
  const r = t.getBoundingClientRect();
  return {
    hidden: t.classList.contains('hidden'), docked: t.classList.contains('docked'), floating: t.classList.contains('floating'),
    position: getComputedStyle(t).position, display: getComputedStyle(t).display,
    tabHidden: tab.classList.contains('hidden'), tabEdge: tab.dataset.edge || null, tabRect: tab.getBoundingClientRect().toJSON(),
    left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height,
    vw: innerWidth, vh: innerHeight
  };
});
const gripCenter = async () => { const b = await (await p.$('.compare-grip')).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
const dragTo = async (edge) => {
  let s = await state();
  if (s.docked && !s.hidden) { await p.click('.compare-tab'); await sleep(200); s = await state(); }
  const g = await gripCenter();
  let tx = g.x, ty = g.y;
  if (edge === 'left') tx = g.x - s.left;
  else if (edge === 'right') tx = g.x + (s.vw - s.w - s.left);
  else if (edge === 'top') ty = g.y - s.top;
  else if (edge === 'bottom') ty = g.y + (s.vh - s.h - s.top);
  else if (edge === 'center') { tx = g.x + (500 - s.left); ty = g.y + (300 - s.top); }
  await p.mouse.move(g.x, g.y); await p.mouse.down();
  await p.mouse.move(tx, ty, { steps: 10 }); await p.mouse.up();
  await sleep(200);
  return state();
};
const inside = s => s.left >= 0 && s.top >= 0 && s.right <= s.vw && s.bottom <= s.vh;
const toggleCompare = () => p.evaluate(() => document.getElementById('btn-compare').click());

// 1) 锚定 + 握柄存在
let s = await state();
check('compare bar anchored with grip', !s.hidden && !s.floating && !s.docked && s.position === 'absolute');

// 2) 拖到中间 => 紧凑浮动且完整在视口内
s = await dragTo('center');
check('drag to center floats compact', s.floating && !s.docked && s.tabHidden && s.w < 700, JSON.stringify({ w: s.w }));
check('center fully inside', inside(s), JSON.stringify({ l: s.left, t: s.top, r: s.right, b: s.bottom }));
await p.screenshot({ path: OUT + '/109-compare-floating.png' });

// 3) 浮动后下拉仍可用
const v0 = await p.$eval('#late-select', el => el.value);
await p.evaluate(() => { const el = document.getElementById('late-select'); el.selectedIndex = (el.selectedIndex + 1) % el.options.length; el.dispatchEvent(new Event('change', { bubbles: true })); });
await sleep(400);
const v1 = await p.$eval('#late-select', el => el.value);
check('late select usable while floating', v1 !== v0, `${v0} -> ${v1}`);

// 4) 右缘收起 => 箭头；点箭头展开不被挡
s = await dragTo('right');
check('right docked to arrow', s.docked && !s.tabHidden && s.tabEdge === 'right' && s.display === 'none', JSON.stringify({ e: s.tabEdge }));
check('right tab on edge', s.tabRect.right >= s.vw - 1, JSON.stringify(s.tabRect));
await p.screenshot({ path: OUT + '/110-compare-docked-right.png' });
await p.click('.compare-tab'); await sleep(200);
s = await state();
check('right expand inside', s.floating && !s.docked && s.tabHidden && inside(s), JSON.stringify({ l: s.left, t: s.top }));

// 5) 顶缘收起 => 展开落在顶栏下方
s = await dragTo('top');
check('top docked to arrow', s.docked && s.tabEdge === 'top' && s.tabRect.top <= 1);
await p.click('.compare-tab'); await sleep(200);
s = await state();
check('top expand below topbar & inside', s.floating && inside(s) && s.top > 60, JSON.stringify({ t: s.top }));

// 6) 收起时退出对比 => 箭头隐藏；重进 => 箭头恢复，可展开
s = await dragTo('left');
check('left docked', s.docked && s.tabEdge === 'left');
await toggleCompare(); await sleep(1200);
s = await state();
check('exit hides bar and arrow', s.hidden && s.tabHidden);
await toggleCompare(); await sleep(1800);
s = await state();
check('re-enter restores arrow', !s.hidden && s.docked && !s.tabHidden);
await p.click('.compare-tab'); await sleep(200);
s = await state();
check('re-enter expand works', s.floating && inside(s));

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();
process.exit(passed && pageErrors.length === 0 ? 0 : 1);