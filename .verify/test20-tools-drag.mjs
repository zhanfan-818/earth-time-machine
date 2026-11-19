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

const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };
const state = () => p.evaluate(() => {
  const t = document.querySelector('.tools'), tab = document.querySelector('.tools-tab');
  const r = t.getBoundingClientRect();
  return {
    docked: t.classList.contains('docked'), floating: t.classList.contains('floating'),
    tabHidden: tab.classList.contains('hidden'), tabEdge: tab.dataset.edge || null,
    tabRect: tab.getBoundingClientRect().toJSON(),
    left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height,
    vw: innerWidth, vh: innerHeight, display: getComputedStyle(t).display
  };
});
const gripCenter = async () => { const b = await (await p.$('.tool-grip')).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
// 把工具栏拖到指定边缘（或中间），返回落点状态
const dragTo = async (edge) => {
  let s = await state();
  if (s.docked) { await p.click('.tools-tab'); await sleep(200); s = await state(); }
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

// 1) 默认锚定 + 把手存在
let s = await state();
check('grip present, anchored', !s.floating && !s.docked && s.display !== 'none');

// 2) 拖到中间 => 浮动且完整在视口内
s = await dragTo('center');
check('drag to center floats', s.floating && !s.docked && s.tabHidden, JSON.stringify({ f: s.floating, d: s.docked }));
check('center fully inside', inside(s), JSON.stringify({ l: s.left, t: s.top, r: s.right, b: s.bottom }));
await p.screenshot({ path: OUT + '/103-tools-floating.png' });

// 3) 四条边：拖到边 => 收起为箭头；点箭头 => 展开且不被边缘挡
for (const edge of ['left', 'top', 'right', 'bottom']) {
  s = await dragTo(edge);
  check(`${edge}: docked to arrow`, s.docked && !s.tabHidden && s.tabEdge === edge && s.display === 'none', JSON.stringify({ d: s.docked, e: s.tabEdge }));
  const tr = s.tabRect;
  const atEdge = edge === 'left' ? tr.left <= 1 : edge === 'right' ? tr.right >= s.vw - 1 : edge === 'top' ? tr.top <= 1 : tr.bottom >= s.vh - 1;
  check(`${edge}: tab sits on edge`, atEdge, JSON.stringify(tr));
  await p.screenshot({ path: OUT + `/104-tools-docked-${edge}.png` });
  if (!s.tabHidden) { await p.click('.tools-tab'); await sleep(200); }
  s = await state();
  check(`${edge}: expand floats & inside`, s.floating && !s.docked && s.tabHidden && inside(s), JSON.stringify({ l: +s.left.toFixed(0), t: +s.top.toFixed(0), r: +s.right.toFixed(0), b: +s.bottom.toFixed(0) }));
}

// 4) 展开后工具仍可用（点放大改变 zoom）
const z0 = await p.evaluate(() => window.__app.map.getZoom());
await p.click('#tool-zoomin'); await sleep(600);
const z1 = await p.evaluate(() => window.__app.map.getZoom());
check('tool still clickable after expand', z1 > z0, `z ${z0.toFixed(2)} -> ${z1.toFixed(2)}`);

// 5) 再拖到边仍可收起（循环可用）
s = await dragTo('left');
check('re-dock works', s.docked && s.tabEdge === 'left');

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();
process.exit(passed && pageErrors.length === 0 ? 0 : 1);