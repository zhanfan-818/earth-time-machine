// 取证：theaters.json / routes.json 的大陆点位是否为 GCJ-02（火星坐标），能否安全反算。
// 只读取，不改任何数据文件。输出：
//   A) 全部点位清单 + 是否落在中国偏移 bbox 内 + 当地 GCJ→WGS 偏移量
//   B) 与 gazetteer.json 原值逐字节比对（同源证据）
//   C) 与 cities-cn.json（已反算成 WGS）最近同名点比对：原值 vs 反算后，谁更近
//   D) 抽样请求 Photon（OSM/WGS-84 独立源）做外部验证
import fs from 'node:fs';
import path from 'node:path';
import { gcjToWgs } from '../src/gcj.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const theaters = read('src/data/theaters.json').theaters;
const routes = read('src/data/routes.json').routes;
const gaz = read('src/data/gazetteer.json').places;
const cities = read('src/data/cities-cn.json').places;

const IN_BBOX = (lng, lat) => lng >= 72.004 && lng <= 137.8347 && lat >= 0.8293 && lat <= 55.8271;
const dist = (a, b) => {
  const dx = (a[0] - b[0]) * 111320 * Math.cos(b[1] * Math.PI / 180);
  const dy = (a[1] - b[1]) * 110540;
  return Math.hypot(dx, dy);
};
// 名字里常带「·后缀」，取主名用于比对
const base = n => n.split(/[·・:：（(]/)[0].trim();

const gazByName = new Map(gaz.map(g => [g.name, g.coords]));
const gazByCoord = new Map(gaz.map(g => [g.coords.join(','), g.name]));

const rows = [];
for (const t of theaters) {
  rows.push({ kind: 'theater', route: t.id, name: t.name, region: t.region, coords: t.coords });
}
for (const r of routes) {
  for (const s of r.stops || []) {
    rows.push({ kind: 'stop', route: r.id, name: s.name, region: r.grade, coords: s.coords });
  }
}

console.log(`共 ${rows.length} 个点位（theaters ${theaters.length} + routes stops ${rows.length - theaters.length}）\n`);

// A + B + C
console.log('=== A/B/C 逐点 ===');
console.log('类别  名称                      region      coords                 bbox  偏移m  gaz同名  同值gaz名   最近index(WGS)      raw距m  inv距m');
const mainland = [], foreign = [], ambiguous = [];
for (const p of rows) {
  const [lng, lat] = p.coords;
  const inB = IN_BBOX(lng, lat);
  const inv = inB ? gcjToWgs(lng, lat) : p.coords;
  const off = inB ? dist(p.coords, inv) : 0;
  const b = base(p.name);
  const gSame = gazByName.get(b) ? (gazByName.get(b).join(',') === p.coords.join(',') ? 'SAME' : `diff${Math.round(dist(gazByName.get(b), p.coords))}m`) : '-';
  const cSame = gazByCoord.get(p.coords.join(',')) || '-';
  // 最近同名 index 点（WGS）
  const cands = cities.filter(c => c.name === b || (c.alias || []).includes(b) || b.includes(c.name) || c.name.includes(b));
  let near = null;
  for (const c of cands) {
    const dRaw = dist(p.coords, c.coords), dInv = dist(inv, c.coords);
    if (!near || Math.min(dRaw, dInv) < Math.min(near.dRaw, near.dInv)) near = { name: c.name, level: c.level, dRaw, dInv };
  }
  const nearTxt = near ? `${near.name}(L${near.level})` : '-';
  const rawTxt = near ? String(Math.round(near.dRaw)) : '-';
  const invTxt = near ? String(Math.round(near.dInv)) : '-';
  console.log(
    `${p.kind.padEnd(7)} ${p.name.padEnd(24)} ${String(p.region).padEnd(10)} ${p.coords.join(',').padEnd(22)} ` +
    `${(inB ? 'Y' : 'n').padEnd(5)} ${String(Math.round(off)).padEnd(6)} ${gSame.padEnd(8)} ${cSame.padEnd(11)} ` +
    `${nearTxt.padEnd(18)} ${rawTxt.padEnd(7)} ${invTxt}`
  );
  if (!inB) foreign.push(p);
  else if (near && near.dInv < near.dRaw - 50) mainland.push({ ...p, near });
  else if (near && near.dRaw < near.dInv - 50) ambiguous.push({ ...p, near, note: 'raw 更接近 index' });
  else ambiguous.push({ ...p, near, note: '无可判据' });
}

console.log(`\n判为 GCJ（反算后更近同名 index 点）：${mainland.length}`);
console.log(`bbox 外（必定 WGS，不动）：${foreign.length} -> ${foreign.map(p => p.name).join('、')}`);
console.log(`待定：${ambiguous.length}`);
for (const a of ambiguous) console.log(`   ${a.name} ${a.coords.join(',')} ${a.note} ${a.near ? `${a.near.name} raw${Math.round(a.near.dRaw)}m inv${Math.round(a.near.dInv)}m` : ''}`);

// D) Photon 外部验证（WGS-84 独立源）
const sample = process.argv[2] === '--photon' ? mainland.slice(0, 12) : [];
if (sample.length) {
  console.log('\n=== D) Photon（OSM WGS-84）外部验证 ===');
  for (const p of sample) {
    const b = base(p.name);
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(b)}&limit=1&lat=${p.coords[1]}&lon=${p.coords[0]}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
      const j = await res.json();
      const f = j.features?.[0];
      if (!f) { console.log(`${b}: 无结果`); continue; }
      const w = f.geometry.coordinates;
      const inv = gcjToWgs(p.coords[0], p.coords[1]);
      console.log(
        `${b.padEnd(12)} photon=${w.map(n => n.toFixed(4)).join(',')} ${String(f.properties.type).padEnd(10)} ` +
        `raw距=${Math.round(dist(p.coords, w))}m inv距=${Math.round(dist(inv, w))}m ${dist(inv, w) < dist(p.coords, w) ? 'INV更近 ✔' : 'raw更近 ✘'}`
      );
    } catch (e) {
      console.log(`${b}: 请求失败 ${e.message}`);
    }
  }
}
