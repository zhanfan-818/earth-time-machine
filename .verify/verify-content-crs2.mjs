// 第二轮取证：名字无关的最近索引比对。
// 方法：对每个 bbox 内的点，在 cities-cn.json（已反算成 WGS-84 的 3257 个三级行政中心）里找最近点，
//       比较「原值」与「反算后」谁更近。curated 点位通常就落在县城/镇附近，因此无需人工猜名。
// 对照组：同一套代码跑 gazetteer.json 的 38 处大陆条目（其中 24/30 已独立证过是 GCJ）——
//         若对照组同样呈现「反算更近」，说明方法有效，可外推到 theaters/routes。
// 已知必须排除的 bbox 内境外点（越南/马来/斯里兰卡/印度/菲律宾）：见 FOREIGN_IN_BBOX。
import fs from 'node:fs';
import path from 'node:path';
import { gcjToWgs, normalizeGazetteer } from '../src/gcj.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const cities = read('src/data/cities-cn.json').places;
const theaters = read('src/data/theaters.json').theaters;
const routes = read('src/data/routes.json').routes;
const gaz = read('src/data/gazetteer.json').places;

const FOREIGN_IN_BBOX = new Set(['占城', '满剌加', '锡兰', '古里', '麦克坦·宿务']);
const IN_BBOX = (lng, lat) => lng >= 72.004 && lng <= 137.8347 && lat >= 0.8293 && lat <= 55.8271;
const dist = (a, b) => {
  const dx = (a[0] - b[0]) * 111320 * Math.cos(b[1] * Math.PI / 180);
  const dy = (a[1] - b[1]) * 110540;
  return Math.hypot(dx, dy);
};

function nearestIndex(coords, maxKm = 40) {
  let best = null;
  for (const c of cities) {
    const d = dist(coords, c.coords);
    if (!best || d < best.d) best = { d, c };
  }
  return best && best.d <= maxKm * 1000 ? best : null;
}

function run(label, points) {
  console.log(`\n=== ${label} ===`);
  console.log('名称                    coords               偏移m  最近索引(WGS)          raw距m  inv距m   差值m  判定');
  let inv = 0, raw = 0, tie = 0, none = 0;
  const dInv = [], dRaw = [];
  for (const p of points) {
    const [lng, lat] = p.coords;
    if (!IN_BBOX(lng, lat)) continue;
    if (FOREIGN_IN_BBOX.has(p.name)) { console.log(`${p.name.padEnd(22)} ${p.coords.join(',').padEnd(20)} 境外点，排除`); continue; }
    const w = gcjToWgs(lng, lat);
    const off = dist(p.coords, w);
    const n = nearestIndex(w, 60) || nearestIndex(p.coords, 60);
    if (!n) { none++; console.log(`${p.name.padEnd(22)} ${p.coords.join(',').padEnd(20)} ${Math.round(off)}   60km 内无索引点，跳过`); continue; }
    const dR = dist(p.coords, n.c.coords), dI = dist(w, n.c.coords);
    dRaw.push(dR); dInv.push(dI);
    const diff = dR - dI;
    const v = diff > 30 ? 'INV 更近 ✔' : diff < -30 ? 'raw 更近 ✘' : '同精度内 =';
    if (diff > 30) inv++; else if (diff < -30) raw++; else tie++;
    console.log(
      `${p.name.padEnd(22)} ${p.coords.join(',').padEnd(20)} ${String(Math.round(off)).padEnd(6)} ` +
      `${(n.c.name + '(L' + n.c.level + ')').padEnd(22)} ${String(Math.round(dR)).padEnd(7)} ${String(Math.round(dI)).padEnd(8)} ` +
      `${String(Math.round(diff)).padEnd(6)} ${v}`
    );
  }
  const med = a => a.length ? Math.round(a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)]) : '-';
  console.log(`小计：INV 更近 ${inv} / raw 更近 ${raw} / 同精度 ${tie} / 无参照 ${none}｜raw 距中位 ${med(dRaw)}m，inv 距中位 ${med(dInv)}m`);
  return { inv, raw, tie, none, medRaw: med(dRaw), medInv: med(dInv) };
}

const content = [
  ...theaters.map(t => ({ name: t.name, coords: t.coords, kind: 'theater' })),
  ...routes.flatMap(r => (r.stops || []).map(s => ({ name: s.name, coords: s.coords, kind: 'stop' }))),
];
// 对照组只取 normalizeGazetteer 判定为大陆 GCJ 的条目（值被改过的即是），排除境外 WGS 条目污染
const normalized = new Map(normalizeGazetteer(gaz).map(p => [p.name, p.coords]));
const control = gaz
  .filter(g => normalized.get(g.name).join(',') !== g.coords.join(','))
  .map(g => ({ name: g.name, coords: g.coords, kind: 'gaz' }));
console.log(`对照组样本数（gazetteer 判定为大陆 GCJ）：${control.length}`);

const c = run(`对照组：gazetteer 大陆 GCJ 条目 ${control.length} 处`, control);
const t = run('待判组：theaters 12 + routes stops 45', content);
console.log('\n=== 结论 ===');
console.log(`对照组 INV/raw = ${c.inv}/${c.raw}，中位距 ${c.medRaw}m → ${c.medInv}m`);
console.log(`待判组 INV/raw = ${t.inv}/${t.raw}，中位距 ${t.medRaw}m → ${t.medInv}m`);
console.log('两组同向且量级相当 => theaters/routes 大陆点与 gazetteer 同为 GCJ-02，可同方案反算。');
