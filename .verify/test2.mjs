import puppeteer from 'puppeteer-core';
import fs from 'fs';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = 'E:\\quoder\\work\\earth-timemachine\\.verify\\shots';
fs.mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errs = [];
page.on('pageerror', e => errs.push('PE: ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon')) errs.push(m.text()); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const shot = async n => { await page.screenshot({ path: `${OUT}\\${n}.png` }); console.log('shot', n); };
const ev = fn => page.evaluate(fn);

await page.goto('http://localhost:5173/', { waitUntil: 'networkidle2' });
await page.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 30000 });
await page.click('#intro-start');
await sleep(1500);

// === 航线：长征 ===
await ev(() => window.__app.showRoute('long-march'));
await sleep(3500);
await shot('20-route-longmarch');
console.log('route state:', JSON.stringify(await ev(() => ({ active: window.__app.state.activeRoute, hasLine: window.__app.map.getLayer('route-line') != null, cardTitle: document.querySelector('.card-title')?.textContent }))));

// 跟随航行 → 第4站 茅台渡口（compare）
await ev(() => window.__app.startFollow('long-march', 3));
await page.waitForFunction('window.__app.mapB && window.__app.mapB.isSourceLoaded("wayback")', { timeout: 25000 }).catch(() => {});
await sleep(2500);
await shot('21-follow-stop4');
console.log('follow state:', JSON.stringify(await ev(() => ({ follow: window.__app.state.follow, mode: window.__app.state.mode, progress: document.getElementById('route-progress')?.textContent, cardTitle: document.querySelector('.card-title')?.textContent }))));

// 下一站
await ev(() => document.getElementById('route-next').click());
await sleep(3500);
await shot('22-follow-stop5');
console.log('after next:', JSON.stringify(await ev(() => ({ idx: window.__app.state.follow?.idx, title: document.querySelector('.card-title')?.textContent }))));

// 退出航行
await ev(() => window.__app.exitFollow());
await sleep(2000);

// === 轻量级航线：麦哲伦（球面弧线）===
await ev(() => window.__app.showRoute('magellan'));
await sleep(3500);
await shot('23-route-magellan');

// === 搜索即时生成：迪拜 ===
await ev(() => window.__app.gotoPlace({ name: '迪拜棕榈岛', coords: [55.139, 25.112] }));
await page.waitForFunction('window.__app.mapB && window.__app.mapB.isSourceLoaded("wayback")', { timeout: 25000 }).catch(() => {});
await sleep(2500);
await shot('24-search-palm');
console.log('search state:', JSON.stringify(await ev(() => ({ mode: window.__app.state.mode, title: document.querySelector('.card-title')?.textContent }))));

// === 差异扫描 ===
await ev(() => window.__app.diffScan());
await sleep(14000);
await shot('25-diffscan-heatmap');
console.log('diffscan state:', JSON.stringify(await ev(() => ({ early: window.__app.releases[window.__app.state.compare.earlyIdx].d, late: window.__app.releases[window.__app.state.compare.lateIdx].d, heatmap: window.__app.map.getLayer('heatmap') != null, toast: document.getElementById('toast')?.textContent }))));

// === 测距 ===
await ev(() => { window.__app.exitCompare(); window.__app.clearContext(); });
await sleep(1000);
await ev(() => window.__app.toggleMeasure());
await sleep(500);
console.log('measure active:', JSON.stringify(await ev(() => document.getElementById('tool-measure').classList.contains('active'))));

console.log('ERRORS:', errs.length ? errs.slice(0, 10) : 'none');
await browser.close();