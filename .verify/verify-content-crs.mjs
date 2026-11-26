// 外部独立验证：theaters/routes 的大陆点位究竟是 GCJ-02 还是 WGS-84。
// 参照源 Photon（OpenStreetMap，官方口径 WGS-84）。
// 关键控制项：同时比对 cities-cn.json（已反算的 WGS 索引）与 Photon 的距离——
//   若 index 与 Photon 相近，说明 Photon 本身未被火星偏移污染，可作参照；
//   若 index 与 Photon 相差约等于当地偏移量，说明 Photon 侧数据也被偏移，该点判据作废。
import fs from 'node:fs';
import path from 'node:path';
import { gcjToWgs } from '../src/gcj.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const cities = read('src/data/cities-cn.json').places;

const dist = (a, b) => {
  const dx = (a[0] - b[0]) * 111320 * Math.cos(b[1] * Math.PI / 180);
  const dy = (a[1] - b[1]) * 110540;
  return Math.hypot(dx, dy);
};

// [查询名, 数据里的坐标, 用于对照的索引名]
const SAMPLES = [
  ['瑞金', [116.027, 25.885], '瑞金'],
  ['遵义会议会址', [106.932, 27.725], '遵义'],
  ['泸定桥', [102.235, 29.912], '泸定'],
  ['吴起镇', [108.18, 36.93], '吴起'],
  ['喀什', [75.99, 39.47], '喀什'],
  ['敦煌', [94.66, 40.14], '敦煌'],
  ['吐鲁番', [89.19, 42.95], '吐鲁番'],
  ['西安', [108.94, 34.34], '西安'],
  ['长乐', [119.52, 25.96], '长乐'],
  ['太仓', [121.1, 31.63], '太仓'],
  ['全州', [110.67, 25.61], '全州'],
  ['会理', [102.4, 26.35], '会理'],
  ['宝兴', [102.7, 30.85], '宝兴'],
  ['若尔盖', [102.9, 33], '若尔盖'],
  ['茅台镇', [106.38, 27.86], '仁怀'],
  ['前海', [113.895, 22.535], '深圳'],
  ['前滩', [121.475, 31.155], '上海'],
  ['港珠澳大桥', [113.76, 22.285], '珠海'],
  ['北京大兴国际机场', [116.41, 39.5], '大兴'],
  ['霍林郭勒', [119.65, 45.53], '霍林郭勒'],
  ['腾格里沙漠', [105, 37.55], '中卫'],
];

const findCity = name => {
  const exact = cities.find(c => c.name === name && c.level === 2)
    || cities.find(c => c.name === name && c.level === 1)
    || cities.find(c => c.name === name);
  return exact;
};

console.log('名称              photon(WGS)          type        indexWGS距photon  raw距photon  inv距photon  判定');
let favorInv = 0, favorRaw = 0, invalid = 0;
for (const [q, coords, city] of SAMPLES) {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=1&lat=${coords[1]}&lon=${coords[0]}`;
  let f;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(25000) });
    f = (await res.json()).features?.[0];
  } catch (e) {
    console.log(`${q.padEnd(16)} 请求失败 ${e.message}`);
    continue;
  }
  if (!f) { console.log(`${q.padEnd(16)} 无结果`); continue; }
  const w = f.geometry.coordinates;
  const inv = gcjToWgs(coords[0], coords[1]);
  const dRaw = dist(coords, w), dInv = dist(inv, w);
  const c = findCity(city);
  const dIdx = c ? dist(c.coords, w) : null;
  // 控制项：index 与 photon 相差若接近当地偏移量，则 photon 侧也被偏移，判据作废
  const localDelta = dist(coords, inv);
  const refOk = dIdx === null ? true : dIdx < Math.max(600, localDelta * 1.5);
  const verdict = !refOk ? '参照存疑' : (dInv < dRaw - 30 ? 'INV 更近 ✔' : dRaw < dInv - 30 ? 'raw 更近 ✘' : '同精度内 =');
  if (refOk && dInv < dRaw - 30) favorInv++;
  else if (refOk && dRaw < dInv - 30) favorRaw++;
  else invalid++;
  console.log(
    `${q.padEnd(16)} ${w.map(n => n.toFixed(4)).join(',').padEnd(20)} ${String(f.properties.type).padEnd(11)} ` +
    `${(dIdx === null ? '-' : Math.round(dIdx) + 'm').padEnd(17)} ${String(Math.round(dRaw) + 'm').padEnd(12)} ` +
    `${String(Math.round(dInv) + 'm').padEnd(12)} ${verdict}` +
    (c ? `  [index ${c.name} L${c.level} ${c.coords.join(',')}]` : '') +
    `  当地偏移${Math.round(localDelta)}m`
  );
}
console.log(`\n汇总：反算更近 ${favorInv} / 原值更近 ${favorRaw} / 判据不足 ${invalid}`);
