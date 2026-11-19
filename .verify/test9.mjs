import puppeteer from 'puppeteer-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = 'E:\\quoder\\work\\earth-timemachine\\.verify\\shots';
const URL = process.argv[2] || 'http://localhost:4173/';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
function hook(p, tag) { p.on('pageerror', e => errs.push(tag + ' PE: ' + e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(tag + ' CE: ' + m.text().slice(0, 140)); }); }
const overlap = (a, b) => a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
const rect = () => { const g = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; }; return { tools: g('.tools'), card: g('#context-card'), cc: g('#compare-controls') }; };

// Desktop
const d = await browser.newPage(); await d.setViewport({ width: 1440, height: 900 }); hook(d, 'D');
await d.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await d.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await sleep(1500); await d.screenshot({ path: OUT + '\\60-design-intro.png' });
await d.click('#intro-start'); await d.evaluate(() => window.__app.showTheater('aral'));
await d.waitForFunction('window.__app.mapB && window.__app.mapB.isSourceLoaded("wayback")', { timeout: 45000 }).catch(() => {});
await sleep(2200); await d.screenshot({ path: OUT + '\\61-design-compare.png' });
const dg = await d.evaluate(rect);
console.log('desktop tools/card overlap:', overlap(dg.tools, dg.card), JSON.stringify(dg.tools), JSON.stringify(dg.card));
await d.close();

// Mobile
const m = await browser.newPage(); await m.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); hook(m, 'M');
await m.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await m.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await sleep(1200); await m.screenshot({ path: OUT + '\\62-design-mobile-intro.png' });
await m.click('#intro-start'); await m.evaluate(() => window.__app.showTheater('aral'));
await m.waitForFunction('window.__app.mapB && window.__app.mapB.isSourceLoaded("wayback")', { timeout: 45000 }).catch(() => {});
await sleep(2200); await m.screenshot({ path: OUT + '\\63-design-mobile-compare.png' });
const mg = await m.evaluate(() => { const g = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom) }; }; return { tools: g('.tools'), card: g('#context-card'), grip: g('.swipe-grip'), line: g('.swipe-line'), early: g('#early-select'), late: g('#late-select'), exit: g('#compare-exit'), innerW: window.innerWidth }; });
console.log('mobile tools/card overlap:', overlap(mg.tools, mg.card));
console.log('mobile grip/card overlap:', overlap(mg.grip, mg.card), 'grip above card:', mg.grip && mg.card && mg.grip.b <= mg.card.t);
console.log('mobile line/card overlap:', overlap(mg.line, mg.card));
console.log('mobile compare overflow:', (mg.early && mg.early.l < 0) || (mg.late && mg.late.r > mg.innerW) || (mg.exit && mg.exit.r > mg.innerW));
console.log('mobile geo:', JSON.stringify(mg));
// drag the grip with real trusted touch input and confirm the split actually moves
const before = await m.evaluate(() => window.__app.state.compare.split);
const gr = mg.grip; const cx = (gr.l + gr.r) / 2, cy = (gr.t + gr.b) / 2;
await m.touchscreen.touchStart(cx, cy);
await m.touchscreen.touchMove(cx + 90, cy);
await m.touchscreen.touchEnd();
await sleep(300);
const after = await m.evaluate(() => window.__app.state.compare.split);
console.log('mobile grip drag moves split:', before.toFixed(3), '->', after.toFixed(3), after !== before);
await m.screenshot({ path: OUT + '\\64-design-mobile-drag.png' });
await m.close();
console.log('ERRORS:', errs.length ? errs.slice(0, 10) : 'none');
await browser.close();