import puppeteer from 'puppeteer-core';
import fs from 'fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:5173/';
const OUT = 'E:\\quoder\\work\\earth-timemachine\\.verify\\shots';
fs.mkdirSync(OUT, { recursive: true });

const errors = [];
const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl', '--ignore-certificate-errors']
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('requestfailed', r => { const u = r.url(); if (!u.includes('wayback') && !u.includes('photon')) errors.push('reqfail: ' + u + ' ' + r.failure()?.errorText); });

const shot = async name => { await page.screenshot({ path: `${OUT}\\${name}.png` }); console.log('shot:', name); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

await page.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await page.waitForFunction('window.__app && window.__app.map', { timeout: 30000 });
await sleep(2000);
await shot('01-intro');

// 等待地图加载
try { await page.waitForFunction('window.__app.map.loaded()', { timeout: 30000 }); } catch { console.log('map load timeout'); }
const state1 = await page.evaluate(() => ({ loaded: window.__app.map.loaded(), zoom: window.__app.map.getZoom(), canvas: [document.querySelector('#map canvas').width, document.querySelector('#map canvas').height] }));
console.log('globe state:', JSON.stringify(state1));

// 关闭开场 → 数字地球
await page.click('#intro-start');
await sleep(2500);
await shot('02-globe');

// 剧场：咸海
await page.evaluate(() => window.__app.showTheater('aral'));
await sleep(4500);
await shot('03-aral-compare');
const state2 = await page.evaluate(() => ({ mode: window.__app.state.mode, early: window.__app.releases[window.__app.state.compare.earlyIdx].d, late: window.__app.releases[window.__app.state.compare.lateIdx].d, mapB: !!window.__app.mapB, cardTitle: document.querySelector('.card-title')?.textContent }));
console.log('aral state:', JSON.stringify(state2));

// 拖动滑杆到 30%
await page.evaluate(() => { window.__app.state.compare.split = 0.3; window.__app.compare.applySplit(); });
await sleep(800);
await shot('04-aral-swipe30');

console.log('ERRORS:', errors.length ? errors.slice(0, 15) : 'none');
await browser.close();