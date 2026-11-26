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
await p.click('#intro-start'); await sleep(800);

const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };
const snap = () => p.evaluate(() => {
  const app = window.__app, card = document.getElementById('context-card');
  return {
    follow: app.state.follow, detailParent: app.state.detailParent, mode: app.state.mode, zoom: app.map.getZoom(),
    title: card.querySelector('.card-title')?.textContent || '',
    badge: card.querySelector('.route-badge')?.textContent || '',
    buttons: [...card.querySelectorAll('button')].map(b => b.textContent.trim()),
    journeyCount: card.querySelectorAll('.journey-stop').length
  };
});
const clickCardBtn = t => p.evaluate(sel => { const b = [...document.querySelectorAll('#context-card button')].find(x => x.textContent.includes(sel)); if (b) b.click(); return !!b; }, t);

// [routeId, stopIdx, chapterCount, firstChapterTitle, firstChapterIsCompare]
const CASES = [
  ['zheng-he', 3, 2, '旧港·陈祖义诈降', true],
  ['zheng-he', 5, 2, '加勒·布施佛寺碑', true],
  ['silk-road', 1, 3, '莫高窟·千佛洞', true],
  ['silk-road', 2, 2, '交河故城', true],
  ['magellan', 3, 2, '海峡东口·驶入', false],
  ['magellan', 5, 2, '宿务·登陆结盟', true],
  ['titanic', 3, 2, '撞冰山·4月14日23:40', false],
  ['columbus', 2, 2, '海上·瞭望发现陆地', false],
  ['columbus', 4, 2, '北岸·圣玛利亚号搁浅', true],
];

for (const [route, stop, n, firstTitle, firstCompare] of CASES) {
  const tag = `${route}#${stop}`;
  await p.evaluate(([id, i]) => window.__app.startFollow(id, i), [route, stop]); await sleep(2800);
  let s = await snap(); const parentZoom = s.zoom;
  check(`${tag} parent has 展开细读`, s.buttons.some(b => b.startsWith('展开细读')), s.title);
  await clickCardBtn('展开细读'); await sleep(3000);
  s = await snap();
  check(`${tag} enter detail`, s.follow.routeId === `${route}#c${stop}` && s.follow.idx === 0 && s.journeyCount === n, JSON.stringify({ id: s.follow.routeId, n: s.journeyCount }));
  check(`${tag} first title`, s.title === firstTitle, s.title);
  check(`${tag} entry stays explore (no auto compare)`, s.mode === 'explore', s.mode);
  if (firstCompare) {
    await clickCardBtn('今昔对比'); await sleep(2600);
    s = await snap();
    check(`${tag} manual compare enters`, s.mode === 'compare', s.mode);
  }
  check(`${tag} badge`, s.badge.includes('分段复原示意'), s.badge);
  if (!firstCompare && n > 1) check(`${tag} ocean non-last 返回主航线`, s.buttons.includes('返回主航线'), JSON.stringify(s.buttons));
  for (let k = 1; k < n; k++) { await p.click('#route-next'); await sleep(2800); }
  s = await snap();
  check(`${tag} reach last`, s.follow.idx === n - 1, `idx ${s.follow.idx}`);
  check(`${tag} last zoom deeper`, s.zoom > parentZoom + 0.4, `zoom ${s.zoom.toFixed(2)} > parent ${parentZoom.toFixed(2)}`);
  check(`${tag} last 返回主航线`, s.buttons.includes('返回主航线'));
  if (route === 'silk-road' && stop === 1) await p.screenshot({ path: OUT + '/97-detail-dunhuang.png' });
  if (route === 'magellan' && stop === 3) await p.screenshot({ path: OUT + '/98-detail-strait-ocean.png' });
  await clickCardBtn('返回主航线'); await sleep(3000);
  s = await snap();
  check(`${tag} return parent`, s.follow.routeId === route && s.follow.idx === stop && !s.detailParent, JSON.stringify(s.follow));
  await p.click('#route-exit'); await sleep(1500);
}

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();
process.exit(passed && pageErrors.length === 0 ? 0 : 1);