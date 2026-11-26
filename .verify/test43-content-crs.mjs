// test43：theaters/routes 装载期火星反算的运行时验证（离线 Edge + 假瓦片）
// 关注四件事：①运行时值是反算值、境外点逐字节原样；②地图图层（折线/站点标记）用的同一套值；
// ③与 gazetteer 归一后同一地点不再分家（⑱ 之后港珠澳大桥在搜索与剧场里相差 616m）；④叙事字段未受影响。
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import { gcjToWgs } from '../src/gcj.js';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = process.argv[2] || 'http://localhost:4175/';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const ROOT = 'E:/quoder/work/earth-timemachine';
const PNG = readFileSync(`${ROOT}/.verify/tile.png`);
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];

const rawTheaters = JSON.parse(readFileSync(`${ROOT}/src/data/theaters.json`, 'utf8')).theaters;
const rawRoutes = JSON.parse(readFileSync(`${ROOT}/src/data/routes.json`, 'utf8')).routes;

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
const near = (a, b, tol = 1e-9) => Math.abs(a[0] - b[0]) < tol && Math.abs(a[1] - b[1]) < tol;
const waitIdle = async () => { for (let i = 0, idle = 0; i < 80 && idle < 2; i++) { await sleep(250); idle = await p.evaluate(() => window.__app.map.isMoving()) ? 0 : idle + 1; } };

const st = await p.evaluate(() => ({
  theaters: window.__app.theaters.map(t => ({ id: t.id, name: t.name, region: t.region, coords: t.coords })),
  routes: window.__app.routes.map(r => ({ id: r.id, stops: r.stops.map(s => ({ name: s.name, coords: s.coords })), waypoints: r.waypoints })),
  gaz: window.__app.gazetteer.map(g => [g.name, g.coords])
}));
const theater = id => st.theaters.find(t => t.id === id);
const rawTheater = id => rawTheaters.find(t => t.id === id);
const route = id => st.routes.find(r => r.id === id);
const rawRoute = id => rawRoutes.find(r => r.id === id);
const stop = (id, name) => route(id).stops.find(s => s.name === name).coords;
const rawStop = (id, name) => rawRoute(id).stops.find(s => s.name === name).coords;
const gazMap = new Map(st.gaz);

// ① 剧场：region=china 反算，world 原样
for (const raw of rawTheaters) {
  const got = theater(raw.id);
  if (raw.region === 'china') {
    check(`theater ${raw.id} 已反算`, near(got.coords, gcjToWgs(...raw.coords)), `${got.coords.join(',')} ← ${raw.coords.join(',')}`);
  } else {
    check(`theater ${raw.id} 境外原样`, got.coords.join(',') === raw.coords.join(','), got.coords.join(','));
  }
}

// ② 站点：15 处大陆反算，其余（含 bbox 内的 5 处境外古地名）逐字节原样
let movedStops = 0;
for (const raw of rawRoutes) {
  for (const s of raw.stops) {
    const got = stop(raw.id, s.name);
    if (got.join(',') !== s.coords.join(',')) {
      movedStops++;
      check(`stop ${s.name} 反算值正确`, near(got, gcjToWgs(...s.coords)), `${got.join(',')} ← ${s.coords.join(',')}`);
    } else {
      check(`stop ${s.name} 原样`, got.join(',') === s.coords.join(','), got.join(','));
    }
  }
}
check('反算站点总数 = 15', movedStops === 15, `实际 ${movedStops}`);

// ③ 长征折线顶点与站点同源同移
const lm = route('long-march'), lmRaw = rawRoute('long-march');
check('折线 31 顶点全部反算', lm.waypoints.length === 31 && lm.waypoints.every((w, i) => near(w, gcjToWgs(...lmRaw.waypoints[i]))), `${lm.waypoints[0].join(',')} … ${lm.waypoints[30].join(',')}`);
check('折线首顶点 == 反算后的瑞金', near(lm.waypoints[0], stop('long-march', '瑞金·出发')), `${lm.waypoints[0].join(',')} vs ${stop('long-march', '瑞金·出发').join(',')}`);
check('折线末顶点 == 反算后的吴起', near(lm.waypoints[30], stop('long-march', '吴起镇会师')), `${lm.waypoints[30].join(',')} vs ${stop('long-march', '吴起镇会师').join(',')}`);
check('其余航线 waypoints 未动', st.routes.filter(r => r.id !== 'long-march').every(r => !r.waypoints));

// ④ 同一地点不再分家：gazetteer 与 theaters/routes 反算后同值
for (const [g, id] of [['港珠澳大桥', 'hkzm'], ['前海', 'shenzhen'], ['前滩', 'pudong'], ['腾格里', 'tengger'], ['大兴机场', 'daxing'], ['霍林河', 'coal']]) {
  check(`gazetteer ${g} == theater ${id}`, near(gazMap.get(g), theater(id).coords), `${gazMap.get(g).join(',')} vs ${theater(id).coords.join(',')}`);
}
for (const [g, rid, name] of [['瑞金', 'long-march', '瑞金·出发'], ['遵义', 'long-march', '遵义会议'], ['茅台', 'long-march', '茅台渡口·四渡赤水'], ['泸定', 'long-march', '飞夺泸定桥'], ['吴起', 'long-march', '吴起镇会师'], ['喀什', 'silk-road', '喀什']]) {
  check(`gazetteer ${g} == stop ${name}`, near(gazMap.get(g), stop(rid, name)), `${gazMap.get(g).join(',')} vs ${stop(rid, name).join(',')}`);
}
// 境外同源点仍与 gazetteer 同值（没被误动）
for (const [g, rid, name] of [['马六甲', 'zheng-he', '满剌加'], ['加勒', 'zheng-he', '锡兰'], ['卡利卡特', 'zheng-he', '古里'], ['宿务', 'magellan', '麦克坦·宿务']]) {
  check(`境外 ${name} 仍等于 gazetteer ${g}`, near(gazMap.get(g), stop(rid, name)), `${gazMap.get(g).join(',')} vs ${stop(rid, name).join(',')}`);
}

// ⑤ 剧场视图与卡片坐标文本用的是反算值
await p.evaluate(() => document.getElementById('intro').classList.add('hidden'));
await p.evaluate(() => window.__app.showTheater('hkzm'));
await waitIdle();
const center = await p.evaluate(() => window.__app.map.getCenter().toArray());
const sub = await p.evaluate(() => document.querySelector('.context-card .card-sub')?.textContent || '');
const focus = await p.evaluate(() => window.__app.map.getSource('focus')?.serialize().data.features[0].geometry.coordinates[0]);
const exp = gcjToWgs(...rawTheater('hkzm').coords);
check('剧场相机落在反算值上', Math.abs(center[0] - exp[0]) < 0.004 && Math.abs(center[1] - exp[1]) < 0.004, `center ${center.map(v => v.toFixed(4)).join(',')} vs ${exp.map(v => v.toFixed(4)).join(',')}`);
check('关注区轮廓包住反算值', !!focus && Math.min(...focus.map(v => v[0])) < exp[0] && Math.max(...focus.map(v => v[0])) > exp[0] && Math.min(...focus.map(v => v[1])) < exp[1] && Math.max(...focus.map(v => v[1])) > exp[1], JSON.stringify(focus?.[0]));
check('卡片坐标文本非旧火星值', !sub.includes('113.760') && !sub.includes('22.285'), sub);
await p.screenshot({ path: `${OUT}/120-theater-hkzm-wgs.png` });

// ⑥ 航线图层：折线与站点标记都是反算值
await p.evaluate(() => window.__app.showRoute('long-march'));
await waitIdle();
const line = await p.evaluate(() => window.__app.map.getSource('route')?.serialize().data.geometry.coordinates);
const marks = await p.evaluate(() => window.__app.map.getSource('route-stops')?.serialize().data.features.map(f => f.geometry.coordinates));
check('地图折线首点 = 反算后的瑞金', !!line && near(line[0], stop('long-march', '瑞金·出发')), JSON.stringify(line?.[0]));
check('地图折线点数 = 顶点数', line?.length === 31, `${line?.length}`);
check('站点标记 = 反算值', !!marks && marks.every((m, i) => near(m, lm.stops[i].coords)), JSON.stringify(marks?.[0]));
check('站点标记与 gazetteer 瑞金同值', !!marks && near(marks[0], gazMap.get('瑞金')), JSON.stringify(marks?.[0]));

await p.evaluate(() => window.__app.startFollow('long-march', 3));
await sleep(3500);
const follow = await p.evaluate(() => window.__app.map.getCenter().toArray());
check('跟随播放相机在折线范围内', follow[0] > 101 && follow[0] < 117 && follow[1] > 24 && follow[1] < 38, follow.map(v => v.toFixed(3)).join(','));
await p.screenshot({ path: `${OUT}/121-route-longmarch-wgs.png` });

// ⑦ 叙事字段未受影响
const narr = await p.evaluate(() => window.__app.routes.map(r => [r.id, r.name, r.summary?.slice(0, 12), r.stops.map(s => s.story?.slice(0, 8))]));
check('航线叙事字段完好', narr.length === 6 && narr.every(n => n[1] && n[3].every(Boolean)), JSON.stringify(narr[0][3].slice(0, 2)));

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('pageerrors:', pageErrors.length ? pageErrors : 'none');
await browser.close();
process.exit(passed && pageErrors.length === 0 ? 0 : 1);
