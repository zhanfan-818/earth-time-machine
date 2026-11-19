import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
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
const boot = async () => {
  await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
  await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
  await p.evaluate(() => { document.getElementById('intro').classList.add('hidden'); window.__app.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 }); window.__app.showRoute('long-march'); }); await sleep(1200);
  await p.evaluate(() => window.__app.startFollow('long-march', 3)); await sleep(3200);
};
await boot();

const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };
const box = () => p.evaluate(() => {
  const r = document.getElementById('context-card').getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height };
});
const dragGrip = async (sel, dx, dy) => {
  const el = await p.$(sel); const b = await el.boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await p.mouse.move(x, y); await p.mouse.down();
  await p.mouse.move(x + dx, y + dy, { steps: 8 }); await p.mouse.up();
  await sleep(250);
};
const dragCard = async (tx, ty) => {
  const s0 = await box();
  const b = await (await p.$('.card-drag')).boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await p.mouse.move(x, y); await p.mouse.down();
  await p.mouse.move(x + (tx - s0.left), y + (ty - s0.top), { steps: 10 });
  await p.mouse.up(); await sleep(250);
};
const near = (a, b) => Math.abs(a - b) < 3;

// 桌面移动态：左把手右拖 => 左边跟随、右边固定；底把手下拖 => 底边跟随、顶边固定
await dragCard(400, 300);
let a = await box();
await dragGrip('.grip-w', 80, 0);
let b = await box();
check('moved: west grip moves left edge', near(b.left, a.left + 80) && near(b.right, a.right) && near(b.w, a.w - 80), JSON.stringify({ l: b.left, r: b.right }));
a = b;
await dragGrip('.grip-s', 0, 80);
b = await box();
check('moved: south grip moves bottom edge', near(b.bottom, a.bottom + 80) && near(b.top, a.top), JSON.stringify({ t: b.top, b: b.bottom }));

// 手机移动态：顶把手下拖 => 顶边跟随下移、底边固定（用户报障场景）
await p.setViewport({ width: 480, height: 800 }); await sleep(400);
await p.reload({ waitUntil: 'networkidle2' });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.evaluate(() => { document.getElementById('intro').classList.add('hidden'); window.__app.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 }); window.__app.showRoute('long-march'); }); await sleep(1200);
await p.evaluate(() => window.__app.startFollow('long-march', 3)); await sleep(3200);
await dragCard(20, 120);
a = await box();
await dragGrip('.grip-n', 0, 80);
b = await box();
check('mobile moved: north grip shrinks from top', near(b.top, a.top + 80) && near(b.bottom, a.bottom) && near(b.h, a.h - 80), JSON.stringify({ t: b.top, b: b.bottom, h: b.h }));
a = b;
await dragGrip('.grip-s', 0, 80);
b = await box();
check('mobile moved: south grip grows from bottom', near(b.bottom, a.bottom + 80) && near(b.top, a.top), JSON.stringify({ t: b.top, b: b.bottom }));

// 手机锚定态：顶把手下拖 => 顶边跟随、底边固定；底把手下拖 => 底边跟随、顶边固定
await p.reload({ waitUntil: 'networkidle2' });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.evaluate(() => { document.getElementById('intro').classList.add('hidden'); window.__app.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 }); window.__app.showRoute('long-march'); }); await sleep(1200);
await p.evaluate(() => window.__app.startFollow('long-march', 3)); await sleep(3200);
a = await box();
await dragGrip('.grip-n', 0, 60);
b = await box();
check('mobile anchored: north grip top follows', near(b.top, a.top + 60) && near(b.bottom, a.bottom), JSON.stringify({ t: b.top, b: b.bottom }));
a = b;
await dragGrip('.grip-s', 0, 60);
b = await box();
check('mobile anchored: south grip bottom follows', near(b.bottom, a.bottom + 60) && near(b.top, a.top), JSON.stringify({ t: b.top, b: b.bottom }));

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();
process.exit(passed && pageErrors.length === 0 ? 0 : 1);