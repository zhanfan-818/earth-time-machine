import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4173/';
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
await p.click('#intro-start'); await sleep(600);

const state = () => p.evaluate(() => ({
  mode: window.__app.state.mode,
  btnDisabled: document.getElementById('tool-measure').disabled,
  btnActive: document.getElementById('tool-measure').classList.contains('active'),
  cursor: window.__app.map.getCanvas().style.cursor
}));

// 1) explore: measure enables and actually measures two points.
await p.click('#tool-measure'); await sleep(300);
const s1 = await state();
await p.mouse.click(600, 400); await sleep(200); await p.mouse.click(800, 500); await sleep(400);
const measured = await p.evaluate(() => {
  const src = window.__app.map.getSource('measure');
  const d = src ? src.serialize().data : null; const feats = (d && d.features) || [];
  return { line: feats.some(f => f.geometry.type === 'LineString'), popup: !!document.querySelector('.measure-popup') };
});
const exploreOk = s1.mode === 'explore' && !s1.btnDisabled && s1.btnActive && s1.cursor === 'crosshair' && measured.line && measured.popup;
console.log('[explore measure]', JSON.stringify(s1), JSON.stringify(measured), '=>', exploreOk ? 'PASS' : 'FAIL');
await p.screenshot({ path: OUT + '/84-measure-explore.png' });

// 2) entering compare force-disables measure + button.
await p.click('#btn-compare'); await sleep(1200);
const s2 = await state();
const cleared = await p.evaluate(() => { const s = window.__app.map.getSource('measure'); const d = s ? s.serialize().data : null; return !d || !d.features || d.features.length === 0; });
const enterOk = s2.mode === 'compare' && s2.btnDisabled && !s2.btnActive && s2.cursor !== 'crosshair' && cleared;
console.log('[enter compare]', JSON.stringify(s2), 'cleared:', cleared, '=>', enterOk ? 'PASS' : 'FAIL');

// 3) cannot enable measure while in compare.
const refused = await p.evaluate(() => window.__app.toggleMeasure());
const s3 = await state();
const refuseOk = refused === false && !s3.btnActive && s3.mode === 'compare';
console.log('[compare refuses]', 'toggle returned', refused, JSON.stringify(s3), '=>', refuseOk ? 'PASS' : 'FAIL');
await p.screenshot({ path: OUT + '/85-measure-compare-disabled.png' });

// 4) exit compare re-enables the button; measure can be turned on again.
await p.click('#compare-exit'); await sleep(800);
const s4 = await state();
await p.click('#tool-measure'); await sleep(300);
const s5 = await state();
const exitOk = s4.mode === 'explore' && !s4.btnDisabled && s5.btnActive;
console.log('[exit compare]', JSON.stringify(s4), '-> re-enable', JSON.stringify(s5), '=>', exitOk ? 'PASS' : 'FAIL');
await p.click('#tool-measure'); await sleep(200); // off again

// 5) follow stop card and theater card no longer offer the 测距 shortcut.
await p.click('.sidebar-tab[data-panel="panel-routes"]'); await sleep(300);
await p.click('.route-item'); await sleep(1000);
await p.click('#context-card .btn-primary.btn-block'); await sleep(1500);
const followCard = await p.evaluate(() => ({ mode: window.__app.state.mode, hasMeasure: [...document.querySelectorAll('#context-card button')].some(b => b.textContent.trim() === '测距') }));
await p.click('#route-exit'); await sleep(800);
await p.evaluate(() => window.__app.showTheater('aral')); await sleep(1200);
const theaterCard = await p.evaluate(() => ({ mode: window.__app.state.mode, hasMeasure: [...document.querySelectorAll('#context-card button')].some(b => b.textContent.trim() === '测距') }));
const cardsOk = followCard.mode === 'compare' && !followCard.hasMeasure && theaterCard.mode === 'compare' && !theaterCard.hasMeasure;
console.log('[cards no 测距]', JSON.stringify(followCard), JSON.stringify(theaterCard), '=>', cardsOk ? 'PASS' : 'FAIL');

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
console.log('RESULT:', exploreOk && enterOk && refuseOk && exitOk && cardsOk ? 'PASS' : 'FAIL');
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();