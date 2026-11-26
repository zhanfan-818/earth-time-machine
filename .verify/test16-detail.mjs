import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4174/';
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
const snap = () => p.evaluate(() => {
  const app = window.__app, card = document.getElementById('context-card');
  const doneSrc = app.map.getSource('route-done');
  const doneCoords = doneSrc ? doneSrc.serialize().data.geometry.coordinates : [];
  const stopsSrc = app.map.getSource('route-stops');
  return {
    follow: app.state.follow, detailParent: app.state.detailParent, mode: app.state.mode, zoom: app.map.getZoom(),
    title: card.querySelector('.card-title')?.textContent || '',
    kicker: card.querySelector('.card-kicker')?.textContent || '',
    badge: card.querySelector('.route-badge')?.textContent || '',
    buttons: [...card.querySelectorAll('button')].map(b => b.textContent.trim()),
    journeyCount: card.querySelectorAll('.journey-stop').length,
    stopFeatures: stopsSrc ? stopsSrc.serialize().data.features.length : 0,
    trailLast: doneCoords[doneCoords.length - 1] || null, trailLen: doneCoords.length
  };
});
const clickCardBtn = pred => p.evaluate(sel => { const b = [...document.querySelectorAll('#context-card button')].find(x => x.textContent.includes(sel)); if (b) b.click(); return !!b; }, pred);
const trailTip = () => p.evaluate(() => { const c = window.__app.map.getSource('route-done').serialize().data.geometry.coordinates; return c[c.length - 1]; });

// 1) parent stop 3 (四渡赤水) offers 展开细读
await p.evaluate(() => window.__app.startFollow('long-march', 3)); await sleep(3200);
let s = await snap(); const parentZoom = s.zoom;
check('parent stop3 title', s.title === '茅台渡口·四渡赤水', s.title);
check('parent stop3 has 展开细读', s.buttons.some(b => b.startsWith('展开细读')), JSON.stringify(s.buttons));
check('parent not in detail', s.follow.routeId === 'long-march' && s.follow.idx === 3 && !s.detailParent);
await p.screenshot({ path: OUT + '/90-detail-parent-stop.png' });

// 2) drill down into 四渡赤水
await clickCardBtn('展开细读'); await sleep(3400);
s = await snap();
check('enter detail route', s.follow.routeId === 'long-march#c3' && s.follow.idx === 0, JSON.stringify(s.follow));
check('detailParent saved', s.detailParent && s.detailParent.routeId === 'long-march' && s.detailParent.idx === 3, JSON.stringify(s.detailParent));
check('detail entry stays explore (no auto compare)', s.mode === 'explore', s.mode);
await clickCardBtn('今昔对比'); await sleep(2600);
s = await snap();
check('manual 今昔对比 enters compare', s.mode === 'compare', s.mode);
check('detail zoom deeper than parent', s.zoom > parentZoom + 0.5, `zoom ${s.zoom.toFixed(2)} > parent ${parentZoom.toFixed(2)}`);
check('detail chapter0 title', s.title === '一渡赤水·土城渡口', s.title);
check('detail 4 segments', s.journeyCount === 4 && s.stopFeatures === 4, `journey ${s.journeyCount} stops ${s.stopFeatures}`);
check('detail badge 复原示意', s.badge.includes('分段复原示意'), s.badge);
check('detail kicker 细读/段', s.kicker.includes('细读') && s.kicker.includes('段'), s.kicker);
await p.screenshot({ path: OUT + '/91-detail-chishui-c0.png' });

// 3) advance chapter0 -> chapter1, trace animates
await p.click('#route-next'); await sleep(400);
const early = await trailTip(); await sleep(1400);
const late = await trailTip(); await sleep(1700);
s = await snap();
check('trace animates (tip moves)', early && late && (early[0] !== late[0] || early[1] !== late[1]), JSON.stringify({ early, late }));
check('advance to chapter1', s.follow.idx === 1 && s.title === '二渡赤水·太平渡', s.title);
check('trail reaches chapter1', s.trailLast && Math.abs(s.trailLast[0] - 105.72) < 0.06 && Math.abs(s.trailLast[1] - 28.06) < 0.06, JSON.stringify(s.trailLast));
await p.screenshot({ path: OUT + '/92-detail-chishui-c1.png' });

// 4) advance to last chapter
await p.click('#route-next'); await sleep(3200);
await p.click('#route-next'); await sleep(3200);
s = await snap();
check('reach last chapter', s.follow.idx === 3 && s.title === '四渡赤水·二郎滩', s.title);
check('last detail button 返回主航线', s.buttons.includes('返回主航线'), JSON.stringify(s.buttons));
check('full trace 4 vertices', s.trailLen === 4, 'len ' + s.trailLen);
await p.screenshot({ path: OUT + '/93-detail-chishui-last.png' });

// 5) return to parent stop
await clickCardBtn('返回主航线'); await sleep(3400);
s = await snap();
check('return to parent', s.follow.routeId === 'long-march' && s.follow.idx === 3 && !s.detailParent, JSON.stringify(s.follow));
check('parent title restored', s.title === '茅台渡口·四渡赤水', s.title);
check('parent compare restored', s.mode === 'compare');
check('parent 展开细读 again', s.buttons.some(b => b.startsWith('展开细读')));
check('parent zoom back ~11', Math.abs(s.zoom - 11) < 0.7, 'zoom ' + s.zoom.toFixed(2));
await p.screenshot({ path: OUT + '/94-detail-return-parent.png' });

// 6) 飞夺泸定桥 drill-down (2 segments, deeper zoom 13)
await p.evaluate(() => window.__app.startFollow('long-march', 5)); await sleep(3200);
s = await snap(); check('泸定桥 has 展开细读', s.buttons.some(b => b.startsWith('展开细读')));
await clickCardBtn('展开细读'); await sleep(3400);
s = await snap();
check('泸定桥 detail 2 seg', s.follow.routeId === 'long-march#c5' && s.journeyCount === 2 && s.title === '安顺场·十七勇士强渡', JSON.stringify({ id: s.follow.routeId, n: s.journeyCount, t: s.title }));
await p.click('#route-next'); await sleep(3400);
s = await snap();
check('泸定桥 chapter2 zoom13', s.title === '泸定桥·二十二勇士夺桥' && s.zoom > 12.5, JSON.stringify({ t: s.title, z: +s.zoom.toFixed(2) }));
await p.screenshot({ path: OUT + '/95-detail-luding.png' });
await p.click('#route-exit'); await sleep(3400);
s = await snap(); check('泸定桥 exit restores parent', s.follow.routeId === 'long-march' && s.follow.idx === 5 && !s.detailParent, JSON.stringify(s.follow));

// 7) 巧渡金沙江 drill-down (2 segments) + full exit chain
await p.evaluate(() => window.__app.startFollow('long-march', 4)); await sleep(3200);
await clickCardBtn('展开细读'); await sleep(3400);
s = await snap();
check('金沙江 detail 2 seg', s.follow.routeId === 'long-march#c4' && s.journeyCount === 2 && s.title === '皎平渡·奇袭夺船', JSON.stringify({ id: s.follow.routeId, n: s.journeyCount, t: s.title }));
await p.click('#route-next'); await sleep(3400);
s = await snap(); check('金沙江 chapter2 会理', s.title === '会理·渡江北上', s.title);
await p.screenshot({ path: OUT + '/96-detail-jinsha.png' });
await p.click('#route-exit'); await sleep(3400);
s = await snap(); check('金沙江 exit restores parent', s.follow.idx === 4 && s.follow.routeId === 'long-march' && !s.detailParent);
await p.click('#route-exit'); await sleep(2600);
s = await snap(); check('full exit to home', !s.follow && !s.detailParent && s.zoom < 3, JSON.stringify({ f: s.follow, z: +s.zoom.toFixed(2) }));

// 8) non-highlight stop has no 展开细读
await p.evaluate(() => window.__app.startFollow('long-march', 0)); await sleep(3200);
s = await snap(); check('瑞金 no 展开细读', !s.buttons.some(b => b.startsWith('展开细读')), JSON.stringify(s.buttons));
await p.click('#route-exit'); await sleep(2000);

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();
process.exit(passed && pageErrors.length === 0 ? 0 : 1);