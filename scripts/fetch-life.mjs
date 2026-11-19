// 下载已核验署名的 Wikimedia Commons 古生物复原图（CC BY / BY-SA），供深时模式生物变迁使用
// 用法：node scripts/fetch-life.mjs
import { writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';

const OUT = 'E:/quoder/work/earth-timemachine/.verify/life-src';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
mkdirSync(OUT, { recursive: true });

// name -> Commons 文件名（均已核验作者与许可）
const FILES = {
  dickinsonia: 'Dickinsonia_menneri_restoration.jpg',
  trilobite: 'Phacops_and_Walliserops.jpg',
  anomalocaris: 'Anomalocaris_BW.jpg',
  orthoceras: 'Orthoceras_BW.jpg',
  dunkleosteus: 'Dunkleosteus_BW.jpg',
  tiktaalik: 'Tiktaalik_BW.jpg',
  meganeura: 'Meganeura.png',
  dimetrodon: 'Dimetrodon_BW.jpg',
  lystrosaurus: 'Lystrosaurus_BW.jpg',
  diplodocus: 'Diplodocus_longus(2).jpg',
  allosaurus: 'Allosaurus_BW.jpg',
  trex: 'Tyrannosaurus_BW.jpg',
  archaeopteryx: 'Archaeopteryx_NT.jpg',
  mammoth: 'Woolly_mammoth_(Mammuthus_primigenius)_-_Mauricio_Antón.jpg'
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

for (const [name, file] of Object.entries(FILES)) {
  const ext = file.match(/\.(png|jpg|jpeg)$/i)[1].toLowerCase();
  const dst = `${OUT}/${name}.${ext === 'jpeg' ? 'jpg' : ext}`;
  if (existsSync(dst) && statSync(dst).size > 0) { console.log('skip', name); continue; }
  const url = 'https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(file);
  let ok = false;
  for (let attempt = 0; attempt < 5 && !ok; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA } });
      if (res.status === 429 || res.status === 503) { await sleep(2000 * (attempt + 1)); continue; }
      if (!res.ok) { console.log('FAIL', name, res.status); break; }
      const buf = Buffer.from(await res.arrayBuffer());
      writeFileSync(dst, buf);
      console.log('ok', name, buf.length);
      ok = true;
    } catch (e) { console.log('ERR', name, e.message); await sleep(1500); }
  }
  if (!ok && !existsSync(dst)) console.log('GAVEUP', name);
  await sleep(1200);
}
console.log('done');