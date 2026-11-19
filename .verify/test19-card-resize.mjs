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
  const cs = getComputedStyle(c);
  return {
    cardHidden: c.classList.contains('hidden'), folded: c.classList.contains('folded'),
    w: c.offsetWidth, h: c.offsetHeight, left: c.offsetLeft, top: c.offsetTop,
    chromeHidden: ch.classList.contains('hidden'), chromeFolded: ch.classList.contains('folded'),
    chW: ch.offsetWidth, chH: ch.offsetHeight, chLeft: ch.offsetLeft, chTop: ch.offsetTop,
    narrationDisplay: getComputedStyle(c.querySelector('.card-narration')).display,
    gripW: getComputedStyle(ch.querySelector('.grip-w')).display,
    gripN: getComputedStyle(ch.querySelector('.grip-n')).display,
    inlineW: c.style.width, inlineH: c.style.height
  };
});
const dragGrip = async (sel, dx, dy) => {
  const el = await p.$(sel); const b = await el.boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await p.mouse.move(x, y); await p.mouse.down();
  await p.mouse.move(x + dx, y + dy, { steps: 8 }); await p.mouse.up();
  await sleep(200);
};

// 1) 覆盖层与卡片对齐、把手可见
let s = await box();
check('chrome visible & aligned', !s.chromeHidden && s.chW === s.w && s.chH === s.h && s.chLeft === s.left && s.chTop === s.top, JSON.stringify({ w: s.w, chW: s.chW, h: s.h, chH: s.chH }));
check('desktop grips: w shown, n hidden', s.gripW !== 'none' && s.gripN === 'none', JSON.stringify({ w: s.gripW, n: s.gripN }));
const w0 = s.w, h0 = s.h;

// 2) 左缘把手向左拖 => 变宽
await dragGrip('.grip-w', -80, 0);
s = await box();
check('drag left edge widens', s.w > w0 + 60 && s.w <= w0 + 100, `w0=${w0} -> ${s.w}`);
check('chrome tracks new width', s.chW === s.w, `chW=${s.chW} w=${s.w}`);
await p.screenshot({ path: OUT + '/99-card-wider.png' });

// 3) 底缘把手向上拖 => 变矮（少挡视野）
await dragGrip('.grip-s', 0, -120);
s = await box();
check('drag bottom edge shrinks height', s.h < h0 - 80, `h0=${h0} -> ${s.h}`);
check('chrome tracks new height', s.chH === s.h, `chH=${s.chH} h=${s.h}`);
await p.screenshot({ path: OUT + '/100-card-shorter.png' });

// 4) 折叠 => 只剩标题栏，正文隐藏
await p.click('.card-fold'); await sleep(300);
s = await box();
check('folded class + chrome', s.folded && s.chromeFolded);
check('folded hides narration', s.narrationDisplay === 'none', s.narrationDisplay);
check('folded slim (head only)', s.h < 200, 'h=' + s.h);
check('folded grips hidden', s.gripW === 'none', s.gripW);
await p.screenshot({ path: OUT + '/101-card-folded.png' });

// 5) 展开 => 恢复拉伸后的尺寸
await p.click('.card-fold'); await sleep(300);
s = await box();
check('unfold restores', !s.folded && s.narrationDisplay !== 'none' && s.h > 200, 'h=' + s.h);

// 6) 重绘（下一站）后覆盖层仍在且尺寸保持
const wBefore = s.w;
await p.click('#route-next'); await sleep(3200);
s = await box();
check('chrome survives re-render', !s.chromeHidden && s.chW === s.w && !s.cardHidden, JSON.stringify({ chW: s.chW, w: s.w }));
check('resized width persists', s.w === wBefore, `w=${s.w} before=${wBefore}`);

// 7) 退出 => 卡片与覆盖层都隐藏
await p.click('#route-exit'); await sleep(2200);
s = await box();
check('exit hides card+chrome', s.cardHidden && s.chromeHidden);

// 8) 手机端：顶缘把手调高，侧把手隐藏
await p.setViewport({ width: 480, height: 800 }); await sleep(400);
await p.evaluate(() => window.__app.startFollow('long-march', 3)); await sleep(3200);
s = await box();
check('mobile grips: n shown, w hidden', s.gripN !== 'none' && s.gripW === 'none', JSON.stringify({ n: s.gripN, w: s.gripW }));
const mh0 = s.h;
await dragGrip('.grip-n', 0, -100);
s = await box();
check('mobile top edge grows height', s.h > mh0 + 60, `h0=${mh0} -> ${s.h}`);
await p.screenshot({ path: OUT + '/102-card-mobile-resized.png' });

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();
process.exit(passed && pageErrors.length === 0 ? 0 : 1);