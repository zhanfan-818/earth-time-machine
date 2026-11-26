// theaters.json / routes.json 装载期火星反算的回归：
// 两个数据文件逐字节不动，只在 normalizeTheaters/normalizeRoutes 的返回值上生效。
// 取证过程见 .verify/analyze-content-gcj.mjs（同源比对）与 .verify/verify-content-crs2.mjs（带对照组的最近索引比对）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gcjToWgs, normalizeGazetteer, normalizeTheaters, normalizeRoutes } from '../src/gcj.js';

const root = new URL('..', import.meta.url);
const json = async p => JSON.parse(await readFile(new URL(p, root), 'utf8'));

const IN_BBOX = (lng, lat) => lng >= 72.004 && lng <= 137.8347 && lat >= 0.8293 && lat <= 55.8271;
const moved = (a, b) => a[0] !== b[0] || a[1] !== b[1];
const dist = (a, b) => {
  const dx = (a[0] - b[0]) * 111320 * Math.cos(b[1] * Math.PI / 180);
  const dy = (a[1] - b[1]) * 110540;
  return Math.hypot(dx, dy);
};

// bbox 内但属境外的古地名：空间规则会误伤，必须逐字节原样保留
const FOREIGN_IN_BBOX = ['占城', '满剌加', '锡兰', '古里', '麦克坦·宿务'];
const MAINLAND_STOP_COUNT = 15;

const theatersRaw = (await json('src/data/theaters.json')).theaters;
const routesRaw = (await json('src/data/routes.json')).routes;
const gazRaw = (await json('src/data/gazetteer.json')).places;
const cities = (await json('src/data/cities-cn.json')).places;

const theaters = normalizeTheaters(theatersRaw);
const routes = normalizeRoutes(routesRaw);

test('theaters: region=china 全部反算，world 原样', () => {
  const china = theatersRaw.filter(t => t.region === 'china');
  const world = theatersRaw.filter(t => t.region !== 'china');
  assert.equal(china.length, 6, `大陆剧场数变了：${china.map(t => t.name).join('、')}`);
  assert.equal(world.length, 6);
  for (const raw of china) {
    const got = theaters.find(t => t.id === raw.id);
    assert.ok(moved(raw.coords, got.coords), `${raw.name} 未反算`);
    assert.deepEqual(got.coords, gcjToWgs(raw.coords[0], raw.coords[1]));
    assert.ok(dist(raw.coords, got.coords) > 250, `${raw.name} 位移 ${dist(raw.coords, got.coords)}m 偏小，疑似已属 WGS`);
  }
  for (const raw of world) {
    assert.deepEqual(theaters.find(t => t.id === raw.id).coords, raw.coords, `${raw.name} 不该动`);
  }
});

test('routes: 15 个大陆站点反算，境外站点（含 bbox 内的 5 处古地名）逐字节原样', () => {
  const rawStops = routesRaw.flatMap(r => r.stops);
  const gotStops = routes.flatMap(r => r.stops);
  assert.equal(rawStops.length, gotStops.length);
  const movedCount = rawStops.filter((s, i) => moved(s.coords, gotStops[i].coords)).length;
  assert.equal(movedCount, MAINLAND_STOP_COUNT, `反算站点数 ${movedCount} ≠ ${MAINLAND_STOP_COUNT}`);

  for (const name of FOREIGN_IN_BBOX) {
    const i = rawStops.findIndex(s => s.name === name);
    assert.ok(i >= 0, `${name} 不在数据里，名单已失效`);
    assert.ok(IN_BBOX(...rawStops[i].coords), `${name} 已不在偏移 bbox 内，判据前提变了`);
    assert.deepEqual(gotStops[i].coords, rawStops[i].coords, `${name} 是境外点，被误反算`);
  }
  // bbox 外的站点一律原样
  rawStops.forEach((s, i) => {
    if (!IN_BBOX(...s.coords)) assert.deepEqual(gotStops[i].coords, s.coords, `${s.name} 在 bbox 外却被动了`);
  });
  // 每处位移量必须等于当地火星偏移（不能是别的数值改动）
  rawStops.forEach((s, i) => {
    if (moved(s.coords, gotStops[i].coords)) assert.deepEqual(gotStops[i].coords, gcjToWgs(s.coords[0], s.coords[1]));
  });
});

test('long-march 折线顶点与站点一起反算，其余航线 waypoints 不动', () => {
  const lmRaw = routesRaw.find(r => r.id === 'long-march');
  const lm = routes.find(r => r.id === 'long-march');
  assert.equal(lm.waypoints.length, 31);
  assert.ok(lm.waypoints.every((w, i) => moved(w, lmRaw.waypoints[i])), '存在未反算的顶点');
  lm.waypoints.forEach((w, i) => assert.deepEqual(w, gcjToWgs(lmRaw.waypoints[i][0], lmRaw.waypoints[i][1])));
  for (const r of routes.filter(x => x.id !== 'long-march')) {
    assert.equal(r.waypoints, routesRaw.find(x => x.id === r.id).waypoints, `${r.id} 的 waypoints 不该动`);
  }
});

test('反算后站点与折线的最近顶点关系不变（跟随播放不会错位）', () => {
  const lmRaw = routesRaw.find(r => r.id === 'long-march');
  const lm = routes.find(r => r.id === 'long-march');
  const nearest = (pt, wps) => wps.reduce((best, w, i) => (dist(pt, w) < dist(pt, wps[best]) ? i : best), 0);
  lmRaw.stops.forEach((s, i) => {
    const before = nearest(s.coords, lmRaw.waypoints);
    const after = nearest(lm.stops[i].coords, lm.waypoints);
    assert.equal(before, after, `${s.name} 的最近顶点从 ${before} 变成 ${after}`);
    // 同源同移：站点到其顶点的距离必须保持不变
    assert.ok(
      Math.abs(dist(s.coords, lmRaw.waypoints[before]) - dist(lm.stops[i].coords, lm.waypoints[after])) < 1e-6,
      `${s.name} 到折线的相对距离变了`
    );
  });
});

test('与 gazetteer 归一后内部一致：38 处同源点位反算后仍然同值', () => {
  const gaz = new Map(normalizeGazetteer(gazRaw).map(p => [p.name, p.coords]));
  const gazRawByCoord = new Map(gazRaw.map(p => [p.coords.join(','), p.name]));
  const mainlandGaz = new Set(gazRaw.filter(p => moved(p.coords, gaz.get(p.name))).map(p => p.name));

  const content = [
    ...theatersRaw.map((t, i) => ({ name: t.name, raw: t.coords, got: theaters[i].coords })),
    ...routesRaw.flatMap(r => r.stops).map(s => ({
      name: s.name, raw: s.coords, got: routes.flatMap(r => r.stops).find(x => x.name === s.name).coords
    }))
  ];
  const shared = content.filter(p => gazRawByCoord.has(p.raw.join(',')));
  const sharedMainland = shared.filter(p => mainlandGaz.has(gazRawByCoord.get(p.raw.join(','))));
  assert.equal(shared.length, 38, `同源点位数 ${shared.length} ≠ 38`);
  assert.equal(sharedMainland.length, 12, `其中大陆同源点位 ${sharedMainland.length} ≠ 12`);
  assert.equal(shared.length - sharedMainland.length, 26, '境外同源点位数变了');

  for (const p of shared) {
    const gazName = gazRawByCoord.get(p.raw.join(','));
    assert.deepEqual(p.got, gaz.get(gazName),
      `${p.name} 与 gazetteer「${gazName}」反算后不再同值（同一地点会渲染在两处）`);
    // 大陆同源点必须动，境外同源点必须不动
    if (mainlandGaz.has(gazName)) assert.ok(moved(p.raw, p.got), `${p.name} 同源大陆点未反算`);
    else assert.deepEqual(p.got, p.raw, `${p.name} 同源境外点被误反算`);
  }
});

test('反算后确实更贴近独立 WGS-84 参照（把取证结论固化为回归）', async () => {
  // 参照：cities-cn.json（AreaCity 三级中心，入库前已按同一公式反算成 WGS-84）
  const cases = [
    ['瑞金·出发', '瑞金', 2], ['飞夺泸定桥', '泸定', 2], ['吴起镇会师', '吴起', 2],
    ['喀什', '喀什', 1], ['血战湘江', '兴安县', 2], ['长安·西安', '西安', 1]
  ];
  const stopsRaw = routesRaw.flatMap(r => r.stops);
  const stopsGot = routes.flatMap(r => r.stops);
  // 同名/同 alias 的行政区可能有多处（兴安盟、兴安区、兴安县），取 50km 内那一个，避免挑错参照
  const refCity = (name, level, near) => cities.filter(c =>
    c.level === level && (c.name === name || (c.alias || []).includes(name))
  ).find(c => dist(near, c.coords) < 50000);
  for (const [stopName, cityName, level] of cases) {
    const i = stopsRaw.findIndex(s => s.name === stopName);
    const ref = refCity(cityName, level, stopsRaw[i].coords);
    assert.ok(ref, `索引里找不到 ${cityName}(L${level})，参照失效`);
    const dRaw = dist(stopsRaw[i].coords, ref.coords), dGot = dist(stopsGot[i].coords, ref.coords);
    assert.ok(dGot < dRaw - 100, `${stopName}：raw ${Math.round(dRaw)}m → ${Math.round(dGot)}m，未见改善（参照 ${ref.name} L${ref.level}）`);
  }
});

test('只改坐标，叙事与其他字段逐字节保留', async () => {
  const rawT = await json('src/data/theaters.json');
  const rawR = await json('src/data/routes.json');
  const strip = o => JSON.parse(JSON.stringify(o, (k, v) => (k === 'coords' || k === 'waypoints' ? undefined : v)));
  assert.deepEqual(strip(theaters), strip(rawT.theaters));
  assert.deepEqual(strip(routes), strip(rawR.routes));
  assert.equal(routes.length, rawR.routes.length);
  for (const r of routes) {
    const raw = rawR.routes.find(x => x.id === r.id);
    assert.equal(r.stops.length, raw.stops.length);
    r.stops.forEach((s, i) => {
      assert.equal(s.name, raw.stops[i].name);
      assert.equal(s.story, raw.stops[i].story);
      assert.deepEqual(s.learning, raw.stops[i].learning);
    });
  }
});
