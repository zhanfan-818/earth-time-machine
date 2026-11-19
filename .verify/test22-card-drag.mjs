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
  const c = document.getElementById('context-card'), ch = document.getElementById('card-chrome');
  const r = c.getBoundingClientRect();
  return {
    moved: c.classList.contains('moved'), collapsed: c.classList.contains('collapsed'),
    position: getComputedStyle(c).position, left: r.left, top: r.top, w: r.width, h: r.height,
    chW: ch.getBoundingClientRect().width, chLeft: ch.getBoundingClientRect().left,
    toolsRight: document.querySelector('.tools').getBoundingClientRect().right,
    timelineRight: getComputedStyle(document.getElementById('timeline-bar')).right,
    vw: innerWidth, vh: innerHeight
  };
});
const dragCard = async (tx, ty) => {
  const s0 = await box();
  const b = await (await p.$('.card-drag')).boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await p.mouse.move(x, y); await p.mouse.down();
  await p.mouse.move(x + (tx - s0.left), y + (ty - s0.top), { steps: 10 });
  await p.mouse.up(); await sleep(250);
};
const dragGrip = async (sel, dx, dy) => {
  const el = await p.$(sel); const b = await el.boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await p.mouse.move(x, y); await p.mouse.down();
  await p.mouse.move(x + dx, y + dy, { steps: 8 }); await p.mouse.up();
  await sleep(250);
};
const inside = s => s.left >= 0 && s.top >= 0 && s.left + s.w <= s.vw && s.top + s.h <= s.vh;

// 1) 手柄存在；拖到 (400,300) => 浮动且完整在视口内
let s = await box();
check('drag handle present', !s.moved && s.position === 'absolute');
await dragCard(400, 300);
s = await box();
check('drag moves card', s.moved && s.position === 'fixed' && Math.abs(s.left - 400) < 2 && Math.abs(s.top - 300) < 2, JSON.stringify({ l: s.left, t: s.top }));
check('moved card inside viewport', inside(s));
await p.screenshot({ path: OUT + '/107-card-moved.png' });

// 2) 移动后工具栏/时间轴回到默认位置
check('tools reclaim space when moved', Math.abs(s.toolsRight - (s.vw - 16)) < 2, `toolsRight=${s.toolsRight}`);
check('timeline reclaim space when moved', s.timelineRight === '68px', s.timelineRight);

// 3) 移动后仍可拉伸，覆盖层跟随
const w0 = s.w;
await dragGrip('.grip-w', -40, 0);
s = await box();
check('resize works while moved', Math.abs(s.w - (w0 + 40)) < 2 && Math.abs(s.chW - s.w) < 2 && Math.abs(s.chLeft - s.left) < 2, `w ${w0}->${s.w}`);

// 4) 拖出左上 => 夹在视口内
await dragCard(-600, -600);
s = await box();
check('clamped at viewport origin', s.left >= 0 && s.top >= 0 && inside(s), JSON.stringify({ l: s.left, t: s.top }));

// 5) 移动态缩到最小 => 箭头；点箭头 => 原位恢复
const pl = s.left, pt = s.top, pw = s.w, ph = s.h;
await dragGrip('.grip-sw', 900, -900);
s = await box();
check('min collapse while moved', s.collapsed);
await p.click('.card-restore'); await sleep(300);
s = await box();
check('restore keeps moved position', s.moved && !s.collapsed && Math.abs(s.left - pl) < 2 && Math.abs(s.top - pt) < 2 && Math.abs(s.w - pw) < 2 && Math.abs(s.h - ph) < 2, JSON.stringify({ l: s.left, t: s.top, w: s.w, h: s.h }));

// 6) 手机端：抽屉可拖动且完整在视口内
await p.setViewport({ width: 480, height: 800 }); await sleep(400);
await p.reload({ waitUntil: 'networkidle2' });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.evaluate(() => { document.getElementById('intro').classList.add('hidden'); window.__app.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 }); window.__app.showRoute('long-march'); }); await sleep(1200);
await p.evaluate(() => window.__app.startFollow('long-march', 3)); await sleep(3200);
await dragCard(20, 120);
s = await box();
check('mobile drawer draggable', s.moved && Math.abs(s.left - 20) < 2 && Math.abs(s.top - 120) < 2 && inside(s), JSON.stringify({ l: s.left, t: s.top, w: s.w, h: s.h }));
await p.screenshot({ path: OUT + '/108-card-moved-mobile.png' });

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();
process.exit(passed && pageErrors.length === 0 ? 0 : 1);