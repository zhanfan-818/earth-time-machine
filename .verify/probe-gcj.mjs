import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = process.argv[2] || 'http://localhost:4175/';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];

const browser = await puppeteer.launch({
  executablePath: EDGE, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl']
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
const p = await browser.newPage();
await p.setViewport({ width: 1440, height: 900 });
p.on('pageerror', e => errs.push('PE: ' + e.message));
await p.setRequestInterception(true);
p.on('request', req => {
  const u = req.url();
  if (HOSTS.some(h => u.includes(h))) req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG });
  else if (u.includes('photon.komoot.io')) req.abort();
  else req.continue();
});
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });

const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };

const gaz = await p.evaluate(() => window.__app.gazetteer.map(g => [g.name, g.coords]));
const bj = gaz.find(g => g[0] === '北京')[1];
const se = gaz.find(g => g[0] === '首尔')[1];
check('北京 loaded as WGS-84', Math.abs(bj[0] - 116.4008) < 5e-4 && Math.abs(bj[1] - 39.9026) < 5e-4, bj.map(v => v.toFixed(4)).join(','));
check('首尔 untouched', se[0] === 126.978 && se[1] === 37.566, se.join(','));

// 搜索框点北京，地图中心应落在反算值上（而不是旧的火星坐标）
await p.evaluate(() => document.getElementById('intro').classList.add('hidden'));
await p.evaluate(() => {
  const i = document.getElementById('search-input');
  i.value = '北京';
  i.dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(600);
// headless 下地图合成层会让 elementFromPoint/真实鼠标点击落空（与既有 sidebar-tab flaky 同源），
// 与 test41 一致改用程序化 click 触发选择逻辑
await p.evaluate(() => document.querySelector('#search-results .search-item').click());
for (let i = 0, idle = 0; i < 60 && idle < 2; i++) { await sleep(250); idle = await p.evaluate(() => window.__app.map.isMoving()) ? 0 : idle + 1; }
const c = await p.evaluate(() => window.__app.map.getCenter().toArray());
check('map centers on converted 北京', Math.abs(c[0] - bj[0]) < 0.01 && Math.abs(c[1] - bj[1]) < 0.01, c.map(v => v.toFixed(4)).join(','));

const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('pageerrors:', errs.length ? errs : 'none');
await browser.close();
process.exit(passed && errs.length === 0 ? 0 : 1);
