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
await p.evaluate(() => { document.getElementById('intro').classList.add('hidden'); window.__app.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 }); }); await sleep(800);

const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };
const snap = () => p.evaluate(() => {
  const app = window.__app;
  const btns = [...document.querySelectorAll('#context-card button')];
  const toggle = btns.find(b => /^(今昔对比|退出对比)$/.test(b.textContent.trim()));
  return {
    mode: app.state.mode, follow: app.state.follow, detailParent: app.state.detailParent,
    title: document.querySelector('#context-card .card-title')?.textContent || null,
    toggleText: toggle ? toggle.textContent.trim() : null,
    togglePressed: toggle ? toggle.getAttribute('aria-pressed') : null,
    hasB: !!app.mapB
  };
});
const clickCardBtn = t => p.evaluate(sel => { const b = [...document.querySelectorAll('#context-card button')].find(x => x.textContent.trim().startsWith(sel)); if (b) b.click(); return !!b; }, t);

// 1) 航线总览与停靠点进入：绝不自动切对比
await p.evaluate(() => window.__app.showRoute('long-march')); await sleep(2200);
let s = await snap();
check('showRoute stays explore', s.mode === 'explore', s.mode);
await p.evaluate(() => window.__app.startFollow('long-march', 3)); await sleep(3200);
s = await snap();
check('enter stop3 stays explore', s.mode === 'explore' && !s.hasB, JSON.stringify({ mode: s.mode, hasB: s.hasB }));
check('stop3 title', s.title === '茅台渡口·四渡赤水', s.title);
check('stop3 offers 今昔对比 toggle', s.toggleText === '今昔对比' && s.togglePressed === 'false', JSON.stringify({ t: s.toggleText, a: s.togglePressed }));
await sleep(2500); // 停留更久也不得自动切换
s = await snap();
check('no delayed auto-compare', s.mode === 'explore', s.mode);
await p.screenshot({ path: OUT + '/99-manual-explore-entry.png' });

// 2) 手动开启对比：按钮变为 退出对比 / aria-pressed=true
await clickCardBtn('今昔对比'); await sleep(3200);
s = await snap();
check('manual toggle enters compare', s.mode === 'compare' && s.hasB, JSON.stringify({ mode: s.mode, hasB: s.hasB }));
check('toggle label flips to 退出对比', s.toggleText === '退出对比' && s.togglePressed === 'true', JSON.stringify({ t: s.toggleText, a: s.togglePressed }));
await p.screenshot({ path: OUT + '/99-manual-compare-on.png' });

// 3) 已手动对比时，前往下一站（有对比数据）保持对比
await p.click('#route-next'); await sleep(3400);
s = await snap();
check('next stop4 keeps compare', s.mode === 'compare' && s.follow.idx === 4, JSON.stringify({ mode: s.mode, idx: s.follow?.idx }));

// 4) 手动退出对比：回到单图
await clickCardBtn('退出对比'); await sleep(2600);
s = await snap();
check('manual toggle exits compare', s.mode === 'explore', s.mode);
check('toggle label flips back', s.toggleText === '今昔对比' && s.togglePressed === 'false', JSON.stringify({ t: s.toggleText, a: s.togglePressed }));

// 5) 退出后继续航行不得再次自动进入对比
await p.click('#route-next'); await sleep(3400);
s = await snap();
check('next stop5 stays explore', s.mode === 'explore' && s.follow.idx === 5, JSON.stringify({ mode: s.mode, idx: s.follow?.idx }));

// 6) 顶栏全局对比按钮仍可手动切换（headless SwiftShader 下坐标点击被画布拦截，用 DOM click）
await p.evaluate(() => document.getElementById('btn-compare').click()); await sleep(3200);
s = await snap();
check('topbar manual compare works', s.mode === 'compare', s.mode);
await p.evaluate(() => document.getElementById('btn-compare').click()); await sleep(2600);
s = await snap();
check('topbar manual exit works', s.mode === 'explore', s.mode);

// 7) 无对比数据的站：不出现切换按钮，且从对比态航行到该站自动回到单图
await p.evaluate(() => window.__app.startFollow('magellan', 0)); await sleep(3200);
await clickCardBtn('今昔对比'); await sleep(3200);
s = await snap();
check('magellan stop0 manual compare', s.mode === 'compare', s.mode);
await p.click('#route-next'); await sleep(3400);
s = await snap();
check('magellan stop1 keeps compare', s.mode === 'compare' && s.follow.idx === 1, JSON.stringify({ mode: s.mode, idx: s.follow?.idx }));
await p.click('#route-next'); await sleep(3400);
s = await snap();
check('magellan stop2 (no data) exits compare', s.mode === 'explore' && s.follow.idx === 2, JSON.stringify({ mode: s.mode, idx: s.follow?.idx }));
check('magellan stop2 has no toggle', s.toggleText === null, String(s.toggleText));

// 8) 细读章节同样不自动对比（章节数据 compare:true）
await p.evaluate(() => window.__app.startFollow('long-march', 3)); await sleep(3200);
await clickCardBtn('展开细读'); await sleep(3400);
s = await snap();
check('detail entry stays explore', s.mode === 'explore' && s.follow.routeId === 'long-march#c3', JSON.stringify({ mode: s.mode, id: s.follow?.routeId }));
check('detail offers manual toggle', s.toggleText === '今昔对比', String(s.toggleText));
await clickCardBtn('今昔对比'); await sleep(3200);
s = await snap();
check('detail manual compare', s.mode === 'compare', s.mode);
await p.click('#route-next'); await sleep(3400);
s = await snap();
check('detail next chapter keeps compare', s.mode === 'compare' && s.follow.idx === 1, JSON.stringify({ mode: s.mode, idx: s.follow?.idx }));

// 9) 退出航行：回到全球单图
await p.click('#route-exit'); await sleep(2600); // 细读 -> 父站（保持对比）
await p.click('#route-exit'); await sleep(2800); // 父站 -> 全球
s = await snap();
check('full exit returns explore', s.mode === 'explore' && !s.follow, JSON.stringify({ mode: s.mode, follow: s.follow }));

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();
process.exit(passed && pageErrors.length === 0 ? 0 : 1);