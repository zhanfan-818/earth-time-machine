import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4175/';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];
function wavDataUrl() {
  const rate = 8000, n = Math.floor(rate * 0.6);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(i / rate * 2 * Math.PI * 440) * 9000), 44 + i * 2);
  return 'data:audio/wav;base64,' + buf.toString('base64');
}
const WAV = wavDataUrl();
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl', '--autoplay-policy=no-user-gesture-required'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };

async function makePage({ width, height, coarse = false, lockOk = false }) {
  const p = await browser.newPage();
  await p.setViewport({ width, height });
  const errs = [];
  p.on('pageerror', e => errs.push('PE: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('CE: ' + m.text().slice(0, 140)); });
  await p.setRequestInterception(true);
  p.on('request', req => {
    const u = req.url();
    if (HOSTS.some(h => u.includes(h))) return req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG });
    if (u.includes('/functions/v1/app') && req.method() === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      if (body.mode === 'tts') return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, url: WAV, voice: body.voice }) });
      return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, reply: '好的。', action: null }) });
    }
    return req.continue();
  });
  await p.evaluateOnNewDocument(({ coarse, lockOk }) => {
    if (coarse) {
      const orig = window.matchMedia.bind(window);
      window.matchMedia = q => (q === '(pointer: coarse)' ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : orig(q));
    }
    if (lockOk) {
      Element.prototype.requestFullscreen = async () => { window.__fs = true; };
      Object.defineProperty(window.screen, 'orientation', { value: { lock: async () => { window.__locked = true; }, addEventListener() {} }, configurable: true });
    }
  }, { coarse, lockOk });
  await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
  await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
  await sleep(600);
  return { p, errs };
}
const gateState = p => p.evaluate(() => ({
  gate: !document.getElementById('rotate-gate').classList.contains('hidden'),
  appInert: document.getElementById('app').inert,
  focus: document.activeElement?.id || null,
  note: document.getElementById('rotate-note').textContent.trim(),
  title: document.getElementById('rotate-title').textContent,
  gw: document.getElementById('rotate-gate').getBoundingClientRect().width,
  gh: document.getElementById('rotate-gate').getBoundingClientRect().height,
  scrollW: document.documentElement.scrollWidth, vw: innerWidth, vh: innerHeight
}));

// 1) 手机竖屏：遮罩阻断，应用 inert，焦点落在遮罩内
const a = await makePage({ width: 390, height: 844, coarse: true });
let g = await gateState(a.p);
check('phone portrait gate visible', g.gate && g.title === '请把手机横过来', JSON.stringify(g));
check('app inert while gated', g.appInert === true);
check('focus inside gate', g.focus === 'rotate-lock', g.focus);
check('gate covers viewport without overflow', g.gw === g.vw && g.gh === g.vh && g.scrollW <= g.vw, JSON.stringify({ gw: g.gw, gh: g.gh }));
const introBox = await a.p.evaluate(() => { const r = document.getElementById('intro-start').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
await a.p.mouse.click(introBox.x, introBox.y); await sleep(300);
check('intro buttons unreachable while gated', await a.p.evaluate(() => !document.getElementById('intro').classList.contains('hidden')));
await a.p.screenshot({ path: OUT + '/99-rotate-gate-portrait.png' });

// 2) 自动横屏失败路径（headless 无全屏/lock 权限）：给出引导文案且仍阻断
await a.p.evaluate(() => document.getElementById('rotate-lock').click()); await sleep(400);
g = await gateState(a.p);
check('lock failure explains manual rotation', g.note.includes('手动旋转') && g.gate, g.note);

// 3) 旋转到横屏：遮罩放行、inert 解除、开场可进入
await a.p.setViewport({ width: 844, height: 390 }); await sleep(500);
g = await gateState(a.p);
check('landscape releases gate', !g.gate && g.appInert === false, JSON.stringify(g));
await a.p.evaluate(() => document.getElementById('intro-start').click()); await sleep(700);
check('intro usable after rotation', await a.p.evaluate(() => document.getElementById('intro').classList.contains('hidden')));
await a.p.screenshot({ path: OUT + '/99-rotate-gate-landscape.png' });

// 4) 再转回竖屏：遮罩回归；再横屏：状态保持不重置
await a.p.setViewport({ width: 390, height: 844 }); await sleep(500);
g = await gateState(a.p);
check('returning to portrait re-gates', g.gate && g.appInert === true);
await a.p.setViewport({ width: 844, height: 390 }); await sleep(500);
g = await gateState(a.p);
check('second landscape keeps session', !g.gate && await a.p.evaluate(() => document.getElementById('intro').classList.contains('hidden')));
check('phone flow no page errors', a.errs.length === 0, a.errs.join(' | '));
await a.p.close();

// 5) 自动横屏成功路径：fullscreen+lock 被调用，横屏后放行
const b = await makePage({ width: 390, height: 844, coarse: true, lockOk: true });
await b.p.evaluate(() => document.getElementById('rotate-lock').click()); await sleep(300);
check('lock path calls fullscreen+orientation lock', await b.p.evaluate(() => window.__fs === true && window.__locked === true));
await b.p.setViewport({ width: 844, height: 390 }); await sleep(500);
check('gate releases after locked rotation', !(await gateState(b.p)).gate);
check('lock flow no page errors', b.errs.length === 0, b.errs.join(' | '));
await b.p.close();

// 6) 手机横屏首屏：不出现遮罩
const c = await makePage({ width: 844, height: 390, coarse: true });
check('phone landscape boot ungated', !(await gateState(c.p)).gate);
await c.p.close();

// 7) 桌面窄竖窗（精确指针）与平板（coarse 但最小边≥600）：不拦截
const d = await makePage({ width: 800, height: 1200 });
check('desktop portrait window ungated', !(await gateState(d.p)).gate);
await d.p.close();
const e = await makePage({ width: 820, height: 1180, coarse: true });
check('tablet portrait ungated', !(await gateState(e.p)).gate);
await e.p.close();

await browser.close();
const failed = results.filter(r => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);