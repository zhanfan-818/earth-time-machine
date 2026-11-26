import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4175/';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];
const ROTATE = '按住 Shift 拖动滑杆可旋转分割线，双击回正';
const BASE = '对比模式：拖动中间滑杆，左右对照两期影像';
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

async function makePage({ width, height, coarse = false, stubCapture = false }) {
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
  await p.evaluateOnNewDocument(({ coarse, stubCapture }) => {
    if (coarse) {
      const orig = window.matchMedia.bind(window);
      window.matchMedia = q => (q === '(pointer: fine)' ? { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : orig(q));
    }
    // 合成 PointerEvent 无真实活跃指针，setPointerCapture 会抛 NotFoundError；仅测试内空转
    if (stubCapture) {
      Element.prototype.setPointerCapture = () => {};
      Element.prototype.releasePointerCapture = () => {};
    }
  }, { coarse, stubCapture });
  await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
  await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
  await sleep(600);
  await p.evaluate(() => document.getElementById('intro-start').click());
  await sleep(400);
  return { p, errs };
}
const toastState = p => p.evaluate(() => {
  const t = document.getElementById('toast');
  const r = t.getBoundingClientRect();
  return { text: t.textContent, show: t.classList.contains('show'), x: r.x, y: r.y, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight, scrollW: document.documentElement.scrollWidth };
});
const enterCompare = async p => { await p.evaluate(() => document.getElementById('btn-compare').click()); await sleep(350); };

// 1) 桌面：提示含旋转说明，且说明与真实操作一致
const { p, errs } = await makePage({ width: 1440, height: 900, stubCapture: true });
await enterCompare(p);
let t = await toastState(p);
check('desktop toast shows base copy', t.show && t.text.startsWith(BASE), t.text);
check('desktop toast adds rotate sentence', t.text.includes(ROTATE), t.text);
check('desktop toast single line fits', t.h < 60 && t.x >= 0 && t.x + t.w <= t.vw, JSON.stringify({ w: t.w, h: t.h }));
check('compare entry dismisses overlapping intro hint', await p.evaluate(() => document.getElementById('interaction-hint').classList.contains('hidden')));
await p.screenshot({ path: OUT + '/99-compare-toast.png' });

// Shift+拖动旋转分割线（与提示文案一致）
await p.evaluate(() => {
  const h = document.getElementById('swipe-handle');
  const r = h.getBoundingClientRect();
  const cx = r.left, cy = innerHeight / 2;
  h.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: cx, clientY: cy, shiftKey: true, pointerId: 7, button: 0 }));
  window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: cx + 220, clientY: cy + 160, shiftKey: true, pointerId: 7 }));
  window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7 }));
});
await sleep(150);
let angle = await p.evaluate(() => window.__app.state.compare.angle);
check('shift+drag rotates divider as hint says', Math.abs(angle) > 5, 'angle ' + angle);
await p.evaluate(() => document.getElementById('swipe-handle').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
await sleep(120);
angle = await p.evaluate(() => window.__app.state.compare.angle);
check('double click resets divider as hint says', angle === 0, 'angle ' + angle);

// 提示自动隐去（加长停留后仍会消失）
await sleep(5600);
check('toast auto hides', !(await toastState(p)).show);
check('desktop no page errors', errs.length === 0, errs.join(' | '));
await p.close();

// 2) 移动端触屏（coarse pointer）：不出现 Shift 误导文案
const m = await makePage({ width: 390, height: 844, coarse: true });
await enterCompare(m.p);
t = await toastState(m.p);
check('touch toast keeps base copy', t.show && t.text === BASE, t.text);
check('touch toast fits viewport', t.x >= 0 && t.x + t.w <= t.vw && t.scrollW <= t.vw, JSON.stringify({ x: t.x, w: t.w }));
check('touch no page errors', m.errs.length === 0, m.errs.join(' | '));
await m.p.close();

// 3) 窄屏但精确指针：含旋转句且换行不溢出
const f = await makePage({ width: 390, height: 844 });
await enterCompare(f.p);
t = await toastState(f.p);
check('narrow fine-pointer toast wraps with rotate sentence', t.show && t.text.includes(ROTATE) && t.h > 40, JSON.stringify({ h: t.h }));
check('narrow toast within viewport', t.x >= 0 && t.x + t.w <= t.vw && t.y + t.h <= t.vh && t.scrollW <= t.vw, JSON.stringify({ x: t.x, w: t.w, y: t.y, h: t.h }));
await f.p.screenshot({ path: OUT + '/99-compare-toast-mobile.png' });
check('narrow no page errors', f.errs.length === 0, f.errs.join(' | '));
await f.p.close();

await browser.close();
const failed = results.filter(r => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);