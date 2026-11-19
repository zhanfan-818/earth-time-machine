import puppeteer from 'puppeteer-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = 'E:\\quoder\\work\\earth-timemachine\\.verify\\shots';
const URL = 'https://earth-time-machine-jr8j745q9pi.qoder.zone/';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl', '--window-size=1440,900'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1.5 });
p.on('pageerror', e => errs.push('PE: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CE: ' + m.text().slice(0, 120)); });

async function settle(ms = 9000) {
  await p.evaluate((t) => new Promise(res => {
    const m = window.__app.map; let done = false; const fin = () => { if (!done) { done = true; res(); } };
    if (m.areTilesLoaded() && !m.isMoving()) return fin();
    m.once('idle', fin); setTimeout(fin, t);
  }), ms).catch(() => {});
  await sleep(1500);
}

console.log('loading live site…');
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await sleep(2500);
await p.screenshot({ path: OUT + '\\live-01-intro.png' });
console.log('01 intro captured');

// Explore globe (dismiss intro)
await p.click('#intro-start'); await settle(8000);
await p.screenshot({ path: OUT + '\\live-02-globe.png' });
console.log('02 globe captured');

// Signature theater: Aral Sea time-compare
await p.click('.sidebar-tab[data-panel="panel-theaters"]'); await sleep(400);
await p.evaluate(() => window.__app.showTheater('aral'));
await p.waitForFunction('window.__app.mapB && window.__app.mapB.isSourceLoaded("wayback")', { timeout: 40000 }).catch(() => {});
await settle(11000);
await p.screenshot({ path: OUT + '\\live-03-aral-compare.png' });
console.log('03 aral compare captured');

// Route follow (Zheng He) — exercises the new next-stop prefetch
await p.evaluate(() => { window.__app.exitCompare(); window.__app.clearContext(); });
await sleep(800);
await p.click('.sidebar-tab[data-panel="panel-routes"]'); await sleep(400);
await p.evaluate(() => window.__app.startFollow('zheng-he', 0));
await p.waitForFunction('window.__app.mapB && window.__app.mapB.isSourceLoaded("wayback")', { timeout: 40000 }).catch(() => {});
await settle(11000);
await p.screenshot({ path: OUT + '\\live-04-route-follow.png' });
console.log('04 route follow captured');
const prog = await p.evaluate(() => document.getElementById('route-progress').textContent);
console.log('route progress:', prog);

// Mobile layout
const m = await browser.newPage(); await m.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
m.on('pageerror', e => errs.push('MPE: ' + e.message));
await m.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await m.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await m.click('#intro-start'); await sleep(1500);
await m.evaluate(() => window.__app.showTheater('aral'));
await m.waitForFunction('window.__app.mapB && window.__app.mapB.isSourceLoaded("wayback")', { timeout: 40000 }).catch(() => {});
await sleep(6000);
await m.screenshot({ path: OUT + '\\live-05-mobile.png' });
console.log('05 mobile captured');

console.log('ERRORS:', errs.length ? errs.slice(0, 8) : 'none');
await browser.close();