import puppeteer from 'puppeteer-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = 'E:\\quoder\\work\\earth-timemachine\\.verify\\shots';
const URL = process.argv[2] || 'http://localhost:4173/';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
p.on('pageerror', e => errs.push('PE: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CE: ' + m.text().slice(0, 140)); });
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await sleep(1200);

// explore + timeline
await p.click('#intro-start'); await sleep(800);
const rel0 = await p.evaluate(() => window.__app.state.releaseIdx);
await p.evaluate(() => { const s = document.querySelector('.timeline-slider'); s.value = 40; s.dispatchEvent(new Event('input', { bubbles: true })); });
await sleep(600);
const rel1 = await p.evaluate(() => window.__app.state.releaseIdx);
console.log('timeline slider changes release:', rel0, '->', rel1, rel1 === 40);

// theater -> compare -> exit
await p.click('.theater-item'); await sleep(1500);
const modeCompare = await p.evaluate(() => window.__app.state.mode);
await p.click('#compare-exit'); await sleep(600);
const modeExplore = await p.evaluate(() => window.__app.state.mode);
console.log('theater compare/exit:', modeCompare, '->', modeExplore);

// routes: follow + next + exit
await p.click('.sidebar-tab[data-panel="panel-routes"]'); await sleep(300);
await p.click('.route-item'); await sleep(1500);
await p.click('#context-card .btn-primary.btn-block'); await sleep(1800);
const routeMode = await p.evaluate(() => window.__app.state.mode);
const prog0 = await p.evaluate(() => document.getElementById('route-progress').textContent);
await p.click('#route-next'); await sleep(1200);
const prog1 = await p.evaluate(() => document.getElementById('route-progress').textContent);
await p.screenshot({ path: OUT + '\\65-regression-route.png' });
await p.click('#route-exit'); await sleep(600);
console.log('route follow/next/exit:', routeMode, JSON.stringify(prog0), '->', JSON.stringify(prog1));

// search local gazetteer
await p.click('#search-input'); await p.type('#search-input', '咸海'); await sleep(900);
const nRes = await p.evaluate(() => document.querySelectorAll('#search-results .search-item').length);
if (nRes) { await p.click('#search-results .search-item'); await sleep(1200); }
const searchMode = await p.evaluate(() => window.__app.state.mode);
console.log('search results/click:', nRes, searchMode);
await p.evaluate(() => window.__app.clearContext()); await sleep(300);

// heatmap + measure toggles + globe
await p.click('#tool-heatmap'); await sleep(2500);
const heatOn = await p.evaluate(() => document.getElementById('tool-heatmap').classList.contains('active'));
const heatLayer = await p.evaluate(() => { const l = window.__app.map.getLayer('heatmap'); return l ? window.__app.map.getLayoutProperty('heatmap', 'visibility') : 'missing'; });
await p.screenshot({ path: OUT + '\\66-regression-heatmap.png' });
await p.click('#tool-heatmap'); await sleep(500);
const heatOff = await p.evaluate(() => !document.getElementById('tool-heatmap').classList.contains('active'));
const heatLayerOff = await p.evaluate(() => { const l = window.__app.map.getLayer('heatmap'); return l ? window.__app.map.getLayoutProperty('heatmap', 'visibility') : 'missing'; });
console.log('heatmap layer on/off:', heatLayer, heatLayerOff);
await p.evaluate(() => window.__app.exitCompare()); await sleep(400);
await p.click('#tool-measure'); await sleep(300);
const measOn = await p.evaluate(() => document.getElementById('tool-measure').classList.contains('active'));
await p.click('#tool-measure'); await sleep(300);
const measOff = await p.evaluate(() => !document.getElementById('tool-measure').classList.contains('active'));
await p.click('#tool-globe'); await sleep(1200);
console.log('heatmap on/off:', heatOn, heatOff, 'measure on/off:', measOn, measOff);
await p.screenshot({ path: OUT + '\\67-regression-globe.png' });
console.log('ERRORS:', errs.length ? errs.slice(0, 10) : 'none');
await browser.close();