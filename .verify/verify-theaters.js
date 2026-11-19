// Wayback 剧场点影像实测脚本：抓取每个候选点最早/最新两期瓦片，记录证据
const fs = require('fs');
const path = require('path');
const https = require('https');

const BASE = 'https://wayback-usw2.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile';
const config = require('./waybackconfig.json');

const releases = Object.keys(config)
  .map(k => ({ num: k, date: config[k].itemTitle.match(/Wayback (\d{4}-\d{2}-\d{2})/)[1] }))
  .sort((a, b) => a.date.localeCompare(b.date));
const EARLY = releases[0];   // 2014-02-20
const LATE = releases[releases.length - 1]; // 2026-09-24

const theaters = [
  { id: 'hkzm',   name: '珠海·港珠澳大桥', lat: 22.285, lon: 113.76,  z: 12 },
  { id: 'shenzhen', name: '深圳城市扩张',  lat: 22.545, lon: 114.06,  z: 11 },
  { id: 'pudong', name: '上海浦东',        lat: 31.235, lon: 121.50,  z: 11 },
  { id: 'aral',   name: '咸海干涸',        lat: 45.0,   lon: 60.0,    z: 8 },
  { id: 'palm',   name: '迪拜棕榈岛',      lat: 25.112, lon: 55.139,  z: 12 },
  { id: 'amazon', name: '亚马逊砍伐前线',  lat: -10.5,  lon: -62.5,   z: 9 },
  { id: 'glacier', name: '哥伦比亚冰川退缩', lat: 61.15, lon: -146.9, z: 10 },
  { id: 'vegas',  name: '拉斯维加斯扩张',  lat: 36.17,  lon: -115.14, z: 11 },
  { id: 'tengger', name: '腾格里沙漠光伏', lat: 37.55,  lon: 105.0,   z: 11 },
  { id: 'sanxia', name: '三峡库区',        lat: 30.823, lon: 111.003, z: 11 },
  { id: 'coal',   name: '霍林河露天煤矿',  lat: 45.53,  lon: 119.65,  z: 11 },
  { id: 'quake',  name: '土耳其地震灾后重建', lat: 37.575, lon: 36.92, z: 12 },
];

function tileXY(lat, lon, z) {
  const x = Math.floor((lon + 180) / 360 * 2 ** z);
  const y = Math.floor((1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z);
  return { x, y };
}

function fetchTile(release, z, x, y, dest) {
  return new Promise(resolve => {
    const url = `${BASE}/${release}/${z}/${y}/${x}`;
    const req = https.get(url, { timeout: 25000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        const loc = res.headers.location;
        res.resume();
        const m = loc.match(/tile\/(\d+)\//);
        return fetchTile(m ? m[1] : release, z, x, y, dest).then(r => resolve({ ...r, redirectedFrom: release }));
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (res.statusCode === 200 && buf.length > 1000) fs.writeFileSync(dest, buf);
        resolve({ status: res.statusCode, bytes: buf.length, effectiveRelease: release });
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ status: 'timeout', bytes: 0 }); });
    req.on('error', e => resolve({ status: 'error:' + e.code, bytes: 0 }));
  });
}

(async () => {
  const outDir = path.join(__dirname, 'tiles');
  fs.mkdirSync(outDir, { recursive: true });
  const report = { verifiedAt: new Date().toISOString(), endpoint: BASE, early: EARLY, late: LATE, totalReleases: releases.length, theaters: [] };
  for (const t of theaters) {
    const { x, y } = tileXY(t.lat, t.lon, t.z);
    const row = { ...t, x, y };
    for (const [label, rel] of [['early', EARLY], ['late', LATE]]) {
      const dest = path.join(outDir, `${t.id}_${label}_r${rel.num}.jpg`);
      const r = await fetchTile(rel.num, t.z, x, y, dest);
      row[label] = { requested: rel.num, date: rel.date, ...r };
      console.log(`${t.name} ${label}: req=${rel.num} status=${r.status} bytes=${r.bytes} eff=${r.effectiveRelease}${r.redirectedFrom ? ' (redirect from ' + r.redirectedFrom + ')' : ''}`);
    }
    report.theaters.push(row);
  }
  fs.writeFileSync(path.join(__dirname, 'theater-verification.json'), JSON.stringify(report, null, 2));
  console.log('DONE. report saved.');
})();