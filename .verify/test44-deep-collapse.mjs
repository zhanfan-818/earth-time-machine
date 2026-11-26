// test44：演化模式底部纪元栏整条收起/展开 + 微信内置浏览器引导遮罩。
// 用法：node .verify/test44-deep-collapse.mjs [url]
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = process.argv[2] || 'http://localhost:4175/';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];

const browser = await puppeteer.launch({
  executablePath: EDGE, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl']
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };

const newPage = async (ua, viewport) => {
  const p = await browser.newPage();
  await p.setViewport(viewport);
  if (ua) await p.setUserAgent(ua);
  p.on('pageerror', e => errs.push('PE: ' + e.message));
  await p.setRequestInterception(true);
  p.on('request', req => {
    const u = req.url();
    if (HOSTS.some(h => u.includes(h))) req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG });
    else if (u.includes('photon.komoot.io') || u.includes('/functions/')) req.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"ok":false,"error":"service_not_configured"}' });
    else req.continue();
  });
  await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
  await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
  return p;
};

const barState = p => p.evaluate(() => {
  const bar = document.getElementById('deeptime-bar');
  const r = bar.getBoundingClientRect();
  const vis = n => { const e = document.getElementById(n); return !!e && e.getBoundingClientRect().height > 0; };
  return {
    collapsed: bar.classList.contains('deep-collapsed'),
    height: Math.round(r.height),
    top: Math.round(r.top),
    strip: vis('deep-strip'),
    note: vis('deep-note'),
    play: vis('deep-play'),
    aria: document.getElementById('deep-collapse').getAttribute('aria-expanded'),
    label: document.getElementById('deep-collapse').textContent.trim(),
    cssVar: getComputedStyle(document.body).getPropertyValue('--deep-bar-height').trim(),
    zoom: window.__app.map.getZoom()
  };
});

/* ---- 1. 手机横屏等比舞台（⑰ 的 820 视口）：收起前后画面让位 ---- */
const phoneUA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
// 球体轮廓：取相机中心两侧对跖地平线点，弦长即剪影直径
const globeBox = pg => pg.evaluate(() => {
  const map = window.__app.map, cc = map.getCenter(), d2r = Math.PI / 180;
  const az = Math.PI / 2 + map.getBearing() * d2r, lat1 = cc.lat * d2r;
  const lat2 = Math.asin(Math.cos(lat1) * Math.cos(az));
  const lng2 = cc.lng + Math.atan2(Math.sin(az) * Math.cos(lat1), -Math.sin(lat1) * Math.sin(lat2)) / d2r;
  const a = map.project([lng2, lat2 / d2r]), b = map.project([lng2 + 180, -lat2 / d2r]);
  return {
    cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, r: Math.hypot(a.x - b.x, a.y - b.y) / 2,
    barTop: document.getElementById('deeptime-bar').getBoundingClientRect().top,
    topBottom: document.querySelector('.topbar').getBoundingClientRect().bottom,
    vw: innerWidth, vh: innerHeight
  };
});

const p = await newPage(phoneUA, { width: 820, height: 390, isMobile: true, hasTouch: true });
await p.evaluate(() => { document.getElementById('intro')?.classList.add('hidden'); window.__app.enterDeepTime(); });
await sleep(2600);

const open0 = await barState(p);
check('入场默认展开且纪元轴可见', !open0.collapsed && open0.strip && open0.aria === 'true', JSON.stringify({ h: open0.height, strip: open0.strip }));

const g0 = await globeBox(p);
check('展开时球体被底部栏压住（用户反馈的遮挡）', g0.cy + g0.r > g0.barTop + 20, `球底 ${Math.round(g0.cy + g0.r)} vs 栏顶 ${Math.round(g0.barTop)} r=${Math.round(g0.r)}`);
await p.screenshot({ path: `${OUT}/441-deep-bar-open.png` });
await p.click('#deep-collapse');
await sleep(1600);
const open1 = await barState(p);
check('收起后条内只剩展开柄', open1.collapsed && !open1.strip && !open1.note && !open1.play && open1.aria === 'false', JSON.stringify({ h: open1.height, label: open1.label }));
check('收起后条高显著变小', open1.height < open0.height - 60, `${open0.height} → ${open1.height}`);
check('展开柄仍贴底可见', open1.top > 300 && open1.height > 20, `top=${open1.top} h=${open1.height}`);
check('--deep-bar-height 随收起更新', parseFloat(open1.cssVar) < parseFloat(open0.cssVar) - 40, `${open0.cssVar} → ${open1.cssVar}`);
const g1 = await globeBox(p);
check('收起后整颗球落在栏上方自由区', g1.cy + g1.r <= g1.barTop + 6 && g1.cy - g1.r >= g1.topBottom - 6 && g1.r > 60,
  `球 ${Math.round(g1.cy - g1.r)}…${Math.round(g1.cy + g1.r)} / 顶栏 ${Math.round(g1.topBottom)} / 栏顶 ${Math.round(g1.barTop)} r=${Math.round(g1.r)}`);
check('收起后球体仍居中于画面', Math.abs(g1.cx - g1.vw / 2) < 40 && Math.abs(g1.cy - (g1.topBottom + g1.barTop) / 2) < 40, `${Math.round(g1.cx)},${Math.round(g1.cy)}`);
await p.screenshot({ path: `${OUT}/442-deep-bar-collapsed.png` });

await p.click('#deep-collapse');
await sleep(1600);
const open2 = await barState(p);
check('再点可完全展开复位', !open2.collapsed && open2.strip && open2.height >= open0.height - 4 && open2.aria === 'true', JSON.stringify({ h: open2.height, aria: open2.aria }));
const z2 = await p.evaluate(() => window.__app.map.getZoom());
check('展开后回到原构图', Math.abs(z2 - open0.zoom) < 0.06, `${open0.zoom.toFixed(3)} → ${z2.toFixed(3)}`);
await p.screenshot({ path: `${OUT}/443-deep-bar-reopened.png` });

/* ---- 2. 收起状态下纪元切换仍可用（侧栏目录入口） ---- */
await p.click('#deep-collapse'); await sleep(1200);
await p.evaluate(() => document.querySelector('#deeptime-list [data-id="jurassic"]')?.click());
await sleep(2600);
const jur = await p.evaluate(() => window.__app.state.deepPeriod);
check('收起时侧栏仍能切纪元', jur === 'jurassic', jur);
const open3 = await barState(p);
const g3 = await globeBox(p);
check('收起态切纪元后仍保持收起', open3.collapsed && !open3.strip, `h=${open3.height}`);
check('切纪元后新球体仍不被遮挡', g3.cy + g3.r <= g3.barTop + 8, `球底 ${Math.round(g3.cy + g3.r)} vs 栏顶 ${Math.round(g3.barTop)}`);
await p.screenshot({ path: `${OUT}/444-deep-collapsed-jurassic.png` });

/* ---- 3. 退出再进深时复位为展开 ---- */
await p.evaluate(() => window.__app.exitDeepTime()); await sleep(1800);
await p.evaluate(() => window.__app.enterDeepTime()); await sleep(2600);
const open4 = await barState(p);
check('重进深时自动回到展开态', !open4.collapsed && open4.strip, `h=${open4.height}`);

/* ---- 4. 键盘可达 + 桌面视口同样可用 ---- */
const kb = await p.evaluate(() => { const b = document.getElementById('deep-collapse'); b.focus(); return document.activeElement.id; });
check('收起按钮可聚焦', kb === 'deep-collapse', kb);
await p.keyboard.press('Enter'); await sleep(1200);
check('键盘回车也能收起', (await barState(p)).collapsed, '');
await p.keyboard.press('Enter'); await sleep(1200);
check('键盘回车也能展开', !(await barState(p)).collapsed, '');
await p.close();

/* ---- 5. 微信内置浏览器：UA 命中才出遮罩，且可关闭 ---- */
const wechatUA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/107.0 Mobile Safari/537.36 MMWEBID/1234 MicroMessenger/8.0.44.2400(0x28002C35) WeChat/arm64 Weixin NetType/WIFI';
const pw = await newPage(wechatUA, { width: 390, height: 820, isMobile: true, hasTouch: true });
const gate = await pw.evaluate(() => {
  const g = document.getElementById('wechat-gate');
  if (!g) return null;
  const r = g.getBoundingClientRect();
  return { text: g.textContent, w: Math.round(r.width), h: Math.round(r.height), focus: document.activeElement?.textContent || '' };
});
check('微信 UA 触发浏览器引导遮罩', !!gate && gate.w > 300 && gate.h > 300, gate ? `${gate.w}x${gate.h}` : 'null');
check('遮罩给出可复制地址与步骤', /MicroMessenger|在浏览器打开|Safari/.test(gate.text) && /localhost|qoder\.zone/.test(gate.text), gate.text.slice(0, 40));
check('焦点落在继续按钮', /继续/.test(gate.focus), gate.focus);
await pw.screenshot({ path: `${OUT}/445-wechat-gate.png` });
await pw.click('#wechat-gate button');
await sleep(400);
check('点「继续在微信内浏览」遮罩消失', await pw.evaluate(() => !document.getElementById('wechat-gate')), '');
check('遮罩关闭后页面可继续操作', await pw.evaluate(() => !!window.__app.map && !document.getElementById('intro').classList.contains('hidden')), '');
await pw.close();

/* ---- 6. 普通浏览器/桌面不出现遮罩 ---- */
const pc = await newPage(undefined, { width: 1440, height: 900 });
check('桌面浏览器无微信遮罩', await pc.evaluate(() => !document.getElementById('wechat-gate')), '');
await pc.evaluate(() => { document.getElementById('intro')?.classList.add('hidden'); window.__app.enterDeepTime(); });
await sleep(2600);
const d0 = await barState(pc);
await pc.click('#deep-collapse'); await sleep(1400);
const d1 = await barState(pc);
check('桌面同样可收起（高度显著下降）', d1.collapsed && d1.height < d0.height - 60, `${d0.height} → ${d1.height}`);
await pc.screenshot({ path: `${OUT}/446-deep-collapsed-desktop.png` });
await pc.close();

check('全程无未捕获错误', errs.filter(e => e.startsWith('PE:')).length === 0, errs.slice(0, 3).join(' | '));
const pass = results.filter(Boolean).length;
console.log(`\ntest44: ${pass}/${results.length} PASS`);
await browser.close();
process.exit(pass === results.length ? 0 : 1);
