import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4175/';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];
const STAGE_W = 820;
const META_DEFAULT = 'width=device-width, initial-scale=1.0';

const browser = await puppeteer.launch({
  executablePath: EDGE, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl']
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
const p = await browser.newPage();
p.on('pageerror', e => errs.push('PE: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CE: ' + m.text().slice(0, 140)); });
await p.setRequestInterception(true);
p.on('request', req => {
  const u = req.url();
  if (HOSTS.some(h => u.includes(h))) {
    req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG });
  } else if (u.includes('/functions/v1/app')) {
    req.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"ok":true,"reply":"（离线测试桩）"}' });
  } else req.continue();
});

const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };

// 一次采样：布局视口、meta、letterbox 类、遮罩、关键控件盒子、横向溢出
const sample = () => p.evaluate(() => {
  const meta = document.querySelector('meta[name="viewport"]');
  const rect = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; };
  return {
    inner: [innerWidth, innerHeight],
    dpr: devicePixelRatio,
    meta: meta?.getAttribute('content'),
    letterbox: document.body.classList.contains('stage-letterbox'),
    gated: !document.getElementById('rotate-gate').classList.contains('hidden'),
    coarse: matchMedia('(pointer: coarse)').matches,
    scrollW: document.documentElement.scrollWidth,
    compact: matchMedia('(max-height: 520px) and (orientation: landscape)').matches,
    drawer: matchMedia('(max-width: 860px)').matches,
    app: rect('#app'), map: rect('#map'), tools: rect('.tools'), sidebar: rect('.sidebar'), timeline: rect('.timeline-bar')
  };
});

// 不同手机的宽高比本来就不一样，布局视口高度必然有差；
// 一致的判据是：控件尺寸相同、到屏幕右/下边缘的偏移相同（底锚控件不会被拉花）。
function norm(s) {
  const [W, H] = s.inner;
  const off = r => r && [r[2], r[3], W - (r[0] + r[2]), H - (r[1] + r[3])];
  return { tools: off(s.tools), timeline: off(s.timeline), sidebarW: s.sidebar?.[2], mapW: s.map?.[2] };
}

async function open(opts) {
  await p.setViewport(opts);
  await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
  await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
  await sleep(600);
}

/* ---------- 1) 宽屏手机横屏（915x412）：布局视口收到 820，无遮罩 ---------- */
await open({ width: 915, height: 412, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
let a = await sample();
check('wide phone landscape: meta rewritten', a.meta === `width=${STAGE_W}`, a.meta);
check('wide phone landscape: innerWidth normalized', a.inner[0] === STAGE_W, JSON.stringify(a.inner));
check('wide phone landscape: letterbox class on', a.letterbox);
check('wide phone landscape: no rotate gate', !a.gated);
check('wide phone landscape: coarse pointer still detected', a.coarse);
check('wide phone landscape: no horizontal overflow', a.scrollW <= STAGE_W + 1, `scrollW=${a.scrollW}`);
check('wide phone landscape: map fills stage', a.map && a.map[2] === STAGE_W && a.map[0] === 0, JSON.stringify(a.map));
await p.evaluate(() => document.getElementById('intro').classList.add('hidden'));
await sleep(400);
await p.screenshot({ path: OUT + '/110-stage-wide-landscape.png' });

/* ---------- 2) 窄屏手机横屏（667x375）：同一套布局，控件盒子逐像素一致 ---------- */
await open({ width: 667, height: 375, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
let b = await sample();
check('narrow phone landscape: innerWidth normalized', b.inner[0] === STAGE_W, JSON.stringify(b.inner));
check('narrow phone landscape: no rotate gate', !b.gated);
check('narrow phone landscape: no horizontal overflow', b.scrollW <= STAGE_W + 1, `scrollW=${b.scrollW}`);
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
check('both phones land in mobile drawer breakpoint', a.drawer && b.drawer, `${a.drawer} ${b.drawer}`);
check('both phones land in compact landscape layout', a.compact && b.compact, `${a.compact} ${b.compact}`);
check('tools size+offset identical across phones', same(norm(a).tools, norm(b).tools), `${JSON.stringify(norm(a).tools)} vs ${JSON.stringify(norm(b).tools)}`);
check('timeline size+offset identical across phones', same(norm(a).timeline, norm(b).timeline), `${JSON.stringify(norm(a).timeline)} vs ${JSON.stringify(norm(b).timeline)}`);
check('sidebar width identical across phones', norm(a).sidebarW === norm(b).sidebarW, `${norm(a).sidebarW} vs ${norm(b).sidebarW}`);
check('map spans the whole stage on both', norm(a).mapW === STAGE_W && norm(b).mapW === STAGE_W, `${norm(a).mapW} ${norm(b).mapW}`);
await p.evaluate(() => document.getElementById('intro').classList.add('hidden'));
await sleep(400);
await p.screenshot({ path: OUT + '/111-stage-narrow-landscape.png' });

/* ---------- 3) 转回竖屏：遮罩回来、meta 还原、letterbox 摘掉 ---------- */
await p.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await sleep(900);
let c = await sample();
check('portrait: meta restored', c.meta === META_DEFAULT, c.meta);
check('portrait: innerWidth back to device width', c.inner[0] === 375, JSON.stringify(c.inner));
check('portrait: letterbox class off', !c.letterbox);
check('portrait: rotate gate shown', c.gated);
await p.screenshot({ path: OUT + '/112-stage-portrait-gate.png' });

/* ---------- 4) 竖屏转横屏：自动进入统一舞台 ---------- */
await p.setViewport({ width: 667, height: 375, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await sleep(900);
let d = await sample();
check('rotate to landscape: stage re-applied', d.meta === `width=${STAGE_W}` && d.inner[0] === STAGE_W && !d.gated && d.letterbox, JSON.stringify({ meta: d.meta, inner: d.inner, gated: d.gated }));

/* ---------- 5) 桌面端完全不受影响 ---------- */
await open({ width: 1440, height: 900 });
let e = await sample();
check('desktop: meta untouched', e.meta === META_DEFAULT, e.meta);
check('desktop: innerWidth untouched', e.inner[0] === 1440, JSON.stringify(e.inner));
check('desktop: no letterbox class', !e.letterbox);
check('desktop: no rotate gate', !e.gated);

const pageErrors = errs.filter(x => x.startsWith('PE:'));
const other = errs.filter(x => !x.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(x));
const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();
process.exit(passed && pageErrors.length === 0 ? 0 : 1);
