import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4175/';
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
await p.evaluate(() => { document.getElementById('intro').classList.add('hidden'); window.__app.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 }); window.__app.showRoute('long-march'); }); await sleep(1500);

const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };

// 读取某张地图上的航线图层/数据快照（A=左/早期 app.map，B=右/晚期 app.mapB）
const readMap = which => p.evaluate(w => {
  const app = window.__app; const map = w === 'B' ? app.mapB : app.map;
  if (!map) return { missing: true };
  const has = id => !!map.getLayer(id);
  const paint = (id, k) => has(id) ? map.getPaintProperty(id, k) : null;
  const src = id => { const s = map.getSource(id); return s ? s.serialize().data : null; };
  const route = src('route'), done = src('route-done'), stops = src('route-stops');
  return {
    missing: false,
    hasLine: has('route-line'), hasDone: has('route-done'), hasStops: has('route-stops'),
    dash: paint('route-line', 'line-dasharray'), color: paint('route-line', 'line-color'), width: paint('route-line', 'line-width'),
    routeCoords: route ? route.geometry.coordinates : null,
    doneCoords: done ? done.geometry.coordinates : null,
    stopCount: stops ? stops.features.length : 0
  };
}, which);
const both = async () => ({ A: await readMap('A'), B: await readMap('B') });
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const state = () => p.evaluate(() => ({ mode: window.__app.state.mode, hasB: !!window.__app.mapB, follow: window.__app.state.follow, detailParent: window.__app.state.detailParent }));
const clickCardBtn = pred => p.evaluate(sel => { const b = [...document.querySelectorAll('#context-card button')].find(x => x.textContent.includes(sel)); if (b) b.click(); return !!b; }, pred);

// 断言左右两图航线虚线一致存在
function assertMirror(label, s, { stopCount = null } = {}) {
  const { A, B } = s;
  check(`${label} mode=compare & mapB`, s.mode === 'compare' && s.hasB, JSON.stringify({ mode: s.mode, hasB: s.hasB }));
  check(`${label} A has dashed line`, A.hasLine && eq(A.dash, [2, 2]), JSON.stringify({ hasLine: A.hasLine, dash: A.dash }));
  check(`${label} B has dashed line`, B.hasLine && eq(B.dash, [2, 2]), JSON.stringify({ hasLine: B.hasLine, dash: B.dash }));
  check(`${label} line color/width match`, A.color === B.color && A.width === B.width && !!A.color, JSON.stringify({ cA: A.color, cB: B.color, w: A.width }));
  check(`${label} route coords identical`, !!A.routeCoords && A.routeCoords.length > 1 && eq(A.routeCoords, B.routeCoords), `lenA=${A.routeCoords?.length} lenB=${B.routeCoords?.length}`);
  check(`${label} done+stops layers on both`, A.hasDone && B.hasDone && A.hasStops && B.hasStops);
  check(`${label} stop count match`, A.stopCount === B.stopCount && A.stopCount > 0 && (stopCount == null || A.stopCount === stopCount), `A=${A.stopCount} B=${B.stopCount}`);
  check(`${label} trail identical`, eq(A.doneCoords, B.doneCoords), `lenA=${A.doneCoords?.length} lenB=${B.doneCoords?.length}`);
}

// 1) 进入停靠点不再自动对比：手动开启后 mapB 懒创建（load 后镜像）——四渡赤水 9 站主航线
await p.evaluate(() => window.__app.startFollow('long-march', 3)); await sleep(3600);
let s = await state();
check('stop entry stays explore', s.mode === 'explore', s.mode);
await clickCardBtn('今昔对比'); await sleep(3000);
s = await state(); let m = await both();
assertMirror('parent stop3', { ...s, ...m }, { stopCount: 9 });
check('parent stop3 title', (await p.evaluate(() => document.querySelector('#context-card .card-title')?.textContent)) === '茅台渡口·四渡赤水');
await p.screenshot({ path: OUT + '/97-compare-both-lines.png' });

// 2) 展开细读：mapB 已存在，drawRoute 立即重画到两图（4 段）
await clickCardBtn('展开细读'); await sleep(3600);
s = await state(); m = await both();
check('detail route id', s.follow.routeId === 'long-march#c3' && s.detailParent?.idx === 3, JSON.stringify(s.follow));
assertMirror('detail chishui', { ...s, ...m }, { stopCount: 4 });

// 3) 下一段：描迹动画期间两图 route-done 始终一致（同一帧内原子采样，避免动画时序误差）
await p.click('#route-next'); await sleep(500);
const mid = await p.evaluate(() => {
  const app = window.__app;
  const tip = m => { const s = m.getSource('route-done'); return s ? s.serialize().data.geometry.coordinates : null; };
  return { A: tip(app.map), B: tip(app.mapB) };
});
check('mid-flight trail identical', eq(mid.A, mid.B), `lenA=${mid.A?.length} lenB=${mid.B?.length}`);
await sleep(3200);
s = await state(); m = await both();
check('advanced to chapter1', s.follow.idx === 1);
assertMirror('detail chapter1', { ...s, ...m }, { stopCount: 4 });

// 4) 返回主航线：两图恢复 9 站主航线虚线
await clickCardBtn('返回主航线'); await sleep(3600);
s = await state(); m = await both();
check('returned to parent', s.follow.routeId === 'long-march' && s.follow.idx === 3 && !s.detailParent, JSON.stringify(s.follow));
assertMirror('back to parent', { ...s, ...m }, { stopCount: 9 });

// 5) 主航线下一站（巧渡金沙江）：两图仍同步
await p.click('#route-next'); await sleep(3600);
s = await state(); m = await both();
check('advanced parent stop4', s.follow.idx === 4);
assertMirror('parent stop4', { ...s, ...m }, { stopCount: 9 });

// 6) 完全退出：两图航线图层都清除
await p.click('#route-exit'); await sleep(3000);
s = await state(); m = await both();
check('exit to explore', s.mode === 'explore' && !s.follow, JSON.stringify({ mode: s.mode, follow: s.follow }));
check('A route cleared', !m.A.hasLine && m.A.routeCoords === null, JSON.stringify({ hasLine: m.A.hasLine, rc: m.A.routeCoords }));
check('B route cleared', !m.B.hasLine && m.B.routeCoords === null, JSON.stringify({ hasLine: m.B.hasLine, rc: m.B.routeCoords }));

// 7) 另一条航线（丝绸之路·敦煌 3 段细读）：手动开启对比后 mapB 复用，两图同样有虚线
await p.evaluate(() => window.__app.startFollow('silk-road', 1)); await sleep(3600);
s = await state();
check('silk entry stays explore', s.mode === 'explore', s.mode);
await clickCardBtn('今昔对比'); await sleep(3000);
s = await state(); m = await both();
assertMirror('silk-road dunhuang', { ...s, ...m }, { stopCount: 7 });
await clickCardBtn('展开细读'); await sleep(3600);
s = await state(); m = await both();
check('silk detail id', s.follow.routeId === 'silk-road#c1', JSON.stringify(s.follow));
assertMirror('silk detail 3seg', { ...s, ...m }, { stopCount: 3 });
await p.screenshot({ path: OUT + '/98-compare-silk-detail.png' });
await p.click('#route-exit'); await sleep(2600); // 细读 -> 父站（丝绸之路·敦煌，仍对比）
s = await state(); check('silk detail exit returns parent', s.follow?.routeId === 'silk-road' && s.follow?.idx === 1 && !s.detailParent, JSON.stringify(s.follow));
await p.click('#route-exit'); await sleep(2600); // 父站 -> 全球视图
m = await both();
check('silk exit clears both', !m.A.hasLine && !m.B.hasLine);

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();
process.exit(passed && pageErrors.length === 0 ? 0 : 1);