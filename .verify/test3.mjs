import puppeteer from 'puppeteer-core';
import fs from 'fs';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = 'E:\\quoder\\work\\earth-timemachine\\.verify\\shots';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];

// === 桌面：intro + 测距点击 + 时间轴播放 ===
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
page.on('pageerror', e => errs.push('PE: ' + e.message));
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle2' });
await page.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 30000 });
await sleep(1500);
await page.screenshot({ path: OUT + '\\30-intro.png' });
await page.click('#intro-start');
await sleep(1500);
// 时间轴播放
await page.evaluate(() => { window.__app.setRelease(0); document.querySelector('.timeline-play').click(); });
await sleep(2500);
const playState = await page.evaluate(() => ({ idx: window.__app.state.releaseIdx, date: window.__app.releases[window.__app.state.releaseIdx].d }));
console.log('timeline play:', JSON.stringify(playState));
await page.evaluate(() => document.querySelector('.timeline-play').click());
// 测距：进入剧场后模拟两次点击
await page.evaluate(() => window.__app.showTheater('aral'));
await page.waitForFunction('window.__app.mapB && window.__app.mapB.isSourceLoaded("wayback")', { timeout: 25000 }).catch(() => {});
await sleep(2000);
await page.evaluate(() => { window.__app.exitCompare(); window.__app.clearContext(); window.__app.toggleMeasure(); });
await sleep(800);
await page.mouse.click(600, 400); await sleep(400);
await page.mouse.click(800, 500); await sleep(800);
await page.screenshot({ path: OUT + '\\31-measure.png' });
const measure = await page.evaluate(() => ({ popup: document.querySelector('.measure-popup')?.textContent || null, toast: document.getElementById('toast')?.textContent }));
console.log('measure:', JSON.stringify(measure));
await page.close();

// === 移动端 ===
const m = await browser.newPage();
await m.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
m.on('pageerror', e => errs.push('MPE: ' + e.message));
await m.goto('http://localhost:5173/', { waitUntil: 'networkidle2' });
await m.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 30000 });
await sleep(1500);
await m.screenshot({ path: OUT + '\\32-mobile-intro.png' });
await m.click('#intro-start'); await m.evaluate(() => window.__app.showTheater('aral'));
await m.waitForFunction('window.__app.mapB && window.__app.mapB.isSourceLoaded("wayback")', { timeout: 25000 }).catch(() => {});
await sleep(2500);
await m.screenshot({ path: OUT + '\\33-mobile-compare.png' });
const mstate = await m.evaluate(() => ({ mode: window.__app.state.mode, sidebarCollapsed: document.getElementById('sidebar').classList.contains('collapsed'), cardVisible: !document.getElementById('context-card').classList.contains('hidden'), innerW: window.innerWidth }));
console.log('mobile:', JSON.stringify(mstate));
console.log('ERRORS:', errs.length ? errs.slice(0, 8) : 'none');
await browser.close();