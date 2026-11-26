// 生成 src/data/cities-cn.json：中国省市区三级「名称 + 中心点」离线索引，供千问球/搜索框离线导航。
//
// 数据来源（均为公开开源数据，非涉密测绘成果）：
//   仓库 https://github.com/xiangyuecn/AreaCity-JsSpider-StatsGov （MIT License）
//   - src/采集到的数据/ok_data_level3.csv ：id,pid,deep,name(短名),pinyin_prefix,pinyin,ext_id,ext_name(全称)
//   - releases/ok_geo.csv.7z            ：id,pid,deep,name,ext_path,geo(中心点),polygon(边界)
// 用法（联网环境下执行一次即可，输入文件不必进仓库）：
//   cd .verify/downloads
//   curl -sSL -O https://raw.githubusercontent.com/xiangyuecn/AreaCity-JsSpider-StatsGov/master/src/采集到的数据/ok_data_level3.csv
//   curl -sSL -o ok_geo.csv.7z https://github.com/xiangyuecn/AreaCity-JsSpider-StatsGov/releases/download/2025.251231.260403/ok_geo.csv.7z
//   /c/Windows/System32/tar.exe -xf ok_geo.csv.7z
//   node ../../scripts/build-cities-cn.mjs
//
// 坐标系：ok_geo 的 geo 字段是高德 GCJ-02 火星坐标（README 明示），而本应用底图是 Esri
// Wayback（WGS-84 瓦片）、在线兜底 Photon 也返回 WGS-84，因此入库前统一反算成 WGS-84，
// 让离线索引成为 Photon 的等价替身。内置 gazetteer.json 的 89 处是 GCJ-02 截断值，
// 属既有内容基线，本次不改动（两者最大相差约 700m，城市级别视角不可见）。
// 合规：只存名称与中心点，不含任何界线、面积、归属字段，不绘制国界线。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIR = path.join(ROOT, '.verify/downloads');
const OUT = path.join(ROOT, 'src/data/cities-cn.json');

const PI = Math.PI, A = 6378245, EE = 0.00669342162296594323;
const tLat = (x, y) => {
  let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  r += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3;
  r += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3;
  return r;
};
const tLng = (x, y) => {
  let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  r += (20 * Math.sin(x * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3;
  r += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3;
  return r;
};
// 标准 GCJ-02 → WGS-84 一次逼近反算（闭环误差 <2m），与 src/gcj.js 同源；
// dLat 只吃 tLat、dLng 只吃 tLng，任何交叉项都会引入 200~400m 的系统残差
const gcjToWgs = (lng, lat) => {
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) return [lng, lat];
  const rad = lat * PI / 180, magic = 1 - EE * Math.sin(rad) ** 2, sm = Math.sqrt(magic);
  const dLat = tLat(lng - 105, lat - 35) * 180 / ((A * (1 - EE)) / (magic * sm) * PI);
  const dLng = tLng(lng - 105, lat - 35) * 180 / (A / sm * Math.cos(rad) * PI);
  return [lng - dLng, lat - dLat];
};

const unquote = s => s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/""/g, '"') : s;
// 前 count 列固定、无换行；只切前缀避免解析 130MB 里的 polygon 长字段
const splitHead = (line, count = 6) => {
  const out = [];
  let i = 0;
  while (out.length < count && i < line.length) {
    if (line[i] === '"') {
      let end = line.indexOf('",', i + 1);
      if (end >= 0) { out.push(unquote(line.slice(i, end + 1))); i = end + 2; }
      else if (line.endsWith('"')) { out.push(unquote(line.slice(i))); i = line.length; }
      else return null;
    } else {
      const end = line.indexOf(',', i);
      if (end < 0) return null;
      out.push(line.slice(i, end));
      i = end + 1;
    }
    while (line[i] === ' ') i++;
  }
  return out.length === count ? out : null;
};

const readLines = (file, limit) => {
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(1 << 20);
  let carry = '', count = 0, done = false;
  const out = [];
  while (!done) {
    const bytes = fs.readSync(fd, buf, 0, buf.length);
    done = bytes < buf.length;
    const text = carry + buf.toString('utf8', 0, bytes).replace(/^\uFEFF/, '');
    const parts = text.split('\n');
    carry = parts.pop() || '';
    for (const raw of parts) {
      const line = raw.replace(/\r$/, '');
      if (!line) continue;
      if (count++ === 0) continue; // 表头
      out.push(line);
      if (limit && out.length >= limit) { done = true; break; }
    }
  }
  fs.closeSync(fd);
  if (!done) { /* 末行 */ }
  return out;
};

const metaFile = path.join(DIR, 'areacity-level3.csv');
const geoFile = path.join(DIR, 'ok_geo.csv');
for (const f of [metaFile, geoFile]) if (!fs.existsSync(f)) throw new Error(`缺少输入文件 ${f}，请按本文件顶部说明下载`);

const meta = new Map();
for (const line of readLines(metaFile)) {
  const c = splitHead(line, 8);
  if (!c) continue;
  meta.set(c[0], { deep: +c[2], name: c[3], pinyin: c[5], extName: c[7] });
}
console.log('区划名称表', meta.size, '条');

// 「旗」按当地习惯保留全称（科尔沁右翼前旗），其余去掉行政级别后缀作为口语名
const stripSuffix = s => s.replace(/(特别行政区|自治区|自治州|自治县|地区|林区|市|县|区|盟)$/, '');
const rows = [];
const skipped = { noGeo: 0 };
for (const line of readLines(geoFile)) {
  const c = splitHead(line);
  if (!c) continue;
  const [id, , deep, geoName, , geo] = c;
  const m = meta.get(id) || {};
  const full = m.extName || geoName;
  if (!full) continue;
  if (geo === 'EMPTY' || !/\d/.test(geo)) { skipped.noGeo++; continue; }
  const [lng, lat] = geo.split(/\s+/).map(Number);
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90) { skipped.noGeo++; continue; }
  const [wLng, wLat] = gcjToWgs(lng, lat);
  rows.push({ deep: +deep, full, short: m.name || stripSuffix(full), alt: stripSuffix(full), pinyin: m.pinyin,
    coords: [+wLng.toFixed(4), +wLat.toFixed(4)] });
}

// 不在构建期按短名去重：两条「朝阳区」都该保留，交给 src/cities.js 的级别/市县域比较决定
// 谁胜出（「朝阳」→地级朝阳市），难分高下时判为歧义并退回在线地理编码（「朝阳区」不乱跳）。
const places = rows.map(r => ({
  name: r.short, level: r.deep,
  // 别名顺序即展示顺序：官方全称优先（商丘→商丘市），再去后缀写法与拼音
  alias: [...new Set([r.full, r.alt, r.pinyin ? r.pinyin.replace(/\s+/g, '') : ''])].filter(a => a && a !== r.short),
  coords: r.coords
})).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name, 'zh'));
console.log('入索引', places.length, '无坐标', JSON.stringify(skipped));
console.log('层级分布', JSON.stringify(places.reduce((a, x) => (a[x.level] = (a[x.level] || 0) + 1, a), {})));
for (const probe of ['商丘', '丽江', '香格里拉', '婺源', '大理', '喀什', '敦煌', '西安', '广州', '日喀则', '林芝', '延吉', '伊宁', '库尔勒', '延边', '阿坝', '内蒙古', '神农架', '和田']) {
  const hit = places.find(p => p.name === probe || p.alias.includes(probe));
  console.log('  ', probe, '→', hit ? `${hit.name}(L${hit.level}) ${hit.coords}` : '缺失');
}

// 与已确认同为高德 GCJ-02 的内置 gazetteer 交叉核验：反算后应整体向南西偏移 300~800m
const gaz = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/gazetteer.json'), 'utf8')).places;
const m2 = (a, b) => Math.hypot((a[0] - b[0]) * 111.32 * Math.cos(b[1] * PI / 180), (a[1] - b[1]) * 110.57) * 1000;
const diffs = [];
for (const g of gaz) {
  const p = places.find(x => x.name === g.name || x.alias.includes(g.name));
  if (p) diffs.push({ n: g.name, d: m2(p.coords, g.coords) });
}
const sorted = diffs.map(x => x.d).sort((a, b) => a - b);
console.log(`\n反算后与内置 gazetteer 的偏移：样本 ${diffs.length}  中位 ${sorted[sorted.length >> 1].toFixed(0)}m  ` +
  `最小 ${sorted[0].toFixed(0)}m  最大 ${sorted.at(-1).toFixed(0)}m`);
const outlier = diffs.filter(x => x.d > 2000);
console.log('偏移 >2km 的可疑条目', outlier.length, outlier.slice(0, 8).map(x => `${x.n}:${x.d.toFixed(0)}`).join(' '));

const json = {
  note: '中国省、市、区三级行政区划「名称 + 中心点」离线索引，仅用于千问球与搜索框的离线跳转兜底；'
    + '坐标已从高德 GCJ-02 反算为 WGS-84（与 Esri 底图、Photon 一致），精度为城镇中心点，非官方测绘成果；'
    + '不含任何行政界线、面积与归属信息，不用于绘制国界线。',
  source: 'AreaCity-JsSpider-StatsGov（MIT）2025.251231.260403 版，原始坐标来自高德开放平台行政区划接口；'
    + '构建脚本 scripts/build-cities-cn.mjs',
  crs: 'WGS-84',
  places
};
fs.writeFileSync(OUT, JSON.stringify(json) + '\n', 'utf8');
console.log(`\n写入 ${path.relative(ROOT, OUT)}  ${(fs.statSync(OUT).size / 1024).toFixed(0)}KB` +
  `（gzip 约 ${(fs.statSync(OUT).size / 1024 / 3.2).toFixed(0)}KB 传输）`);
