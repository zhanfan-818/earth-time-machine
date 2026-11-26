// U1 验收第 3 点：线上抽查坐标系反算 + 断网地名解析。
// 仅拦截 photon.komoot.io（模拟断外网），其余请求走真实线上服务。
// 用法：node .verify/probe-live-crs.mjs [url]
import puppeteer from 'puppeteer-core';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = process.argv[2] || 'https://earth-time-machine-jr8j745q9pi.qoder.zone/';
const HKZM = [113.7549, 22.2878];
const SQ = [115.6508, 34.4165];

const browser = await puppeteer.launch({
  executablePath: EDGE, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl']
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
let photonHits = 0;
const p = await browser.newPage();
await p.setViewport({ width: 1440, height: 900 });
p.on('pageerror', e => errs.push('PE: ' + e.message));
await p.setRequestInterception(true);
p.on('request', req => {
  if (req.url().includes('photon.komoot.io')) { photonHits++; return req.abort(); }
  req.continue();
});

const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };
const near = (a, b, tol = 0.0005) => Math.abs(a[0] - b[0]) < tol && Math.abs(a[1] - b[1]) < tol;
const waitIdle = async () => { for (let i = 0, idle = 0; i < 120 && idle < 3; i++) { await sleep(250); idle = await p.evaluate(() => window.__app.map.isMoving()) ? 0 : idle + 1; } };

await p.goto(URL, { waitUntil: 'networkidle2', timeout: 90000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 60000 });
check('线上页面无脚本错误', errs.length === 0, errs.join(' | '));

const coords = await p.evaluate(() => window.__app.theaters.find(t => t.id === 'hkzm').coords);
check('港珠澳大桥剧场坐标为反算值', near(coords, HKZM), `${coords.join(',')}`);

await p.evaluate(() => { document.getElementById('intro')?.classList.add('hidden'); window.__app.showTheater('hkzm'); });
await waitIdle();
const center = await p.evaluate(() => window.__app.map.getCenter().toArray());
check('相机中心落在反算值上', near(center, HKZM, 0.004), center.map(v => v.toFixed(4)).join(','));

const photonBefore = photonHits;
await p.evaluate(t => {
  const i = document.getElementById('search-input');
  i.value = t;
  i.dispatchEvent(new Event('input', { bubbles: true }));
}, '商丘');
await p.waitForFunction(() => document.querySelectorAll('#search-results .search-item').length > 0, { timeout: 20000 }).catch(() => null);
const titled = await p.evaluate(() => [...document.querySelectorAll('#search-results .search-item')]
  .map(x => [x.querySelector('.search-name')?.textContent, x.querySelector('.search-sub')?.textContent].join(' · ')).slice(0, 5));
check('断网搜索「商丘」仍有候选', titled.length > 0, titled.join(' / '));
check('候选来自内置区划索引', titled.some(t => /内置索引/.test(t)), titled[0] || '');
await p.evaluate(() => [...document.querySelectorAll('#search-results .search-item')]
  .find(n => n.querySelector('.search-name')?.textContent === '商丘')?.click());
await p.waitForFunction(() => window.__app.state.mode === 'compare', { timeout: 25000 }).catch(() => null);
await waitIdle();
const sq = await p.evaluate(() => ({ mode: window.__app.state.mode, c: window.__app.map.getCenter().toArray() }));
check('商丘离线导航到正确中心', near(sq.c, SQ, 0.02), `${sq.mode} ${sq.c.map(v => v.toFixed(4)).join(',')}`);
check('全程未发起 Photon 请求', photonHits === photonBefore, `hits=${photonHits - photonBefore}`);

console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
