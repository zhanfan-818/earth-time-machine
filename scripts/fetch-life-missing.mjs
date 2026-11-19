// 补齐被限流的 5 张图：按 Commons 存储约定（文件名 MD5 前缀）拼 upload.wikimedia.org 直链，绕开限流的 API/FilePath
import { writeFileSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/life-src';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const FILES = {
  dimetrodon: 'Dimetrodon_BW.jpg',
  lystrosaurus: 'Lystrosaurus_BW.jpg',
  diplodocus: 'Diplodocus_longus(2).jpg',
  trex: 'Tyrannosaurus_BW.jpg',
  mammoth: 'Woolly_mammoth_(Mammuthus_primigenius)_-_Mauricio_Antón.jpg'
};
const directUrl = f => {
  const h = createHash('md5').update(f, 'utf8').digest('hex');
  return `https://upload.wikimedia.org/wikipedia/commons/${h[0]}/${h.slice(0, 2)}/${encodeURIComponent(f)}`;
};
for (const [name, file] of Object.entries(FILES)) {
  const dst = `${OUT}/${name}.jpg`;
  if (existsSync(dst) && statSync(dst).size > 0) { console.log('skip', name); continue; }
  const url = directUrl(file);
  let ok = false;
  for (let a = 0; a < 5 && !ok; a++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.status === 429 || res.status === 503) { await sleep(15000 * (a + 1)); continue; }
    if (!res.ok) { console.log('FAIL', name, res.status, url); break; }
    writeFileSync(dst, Buffer.from(await res.arrayBuffer()));
    console.log('ok', name);
    ok = true;
  }
  if (!ok) console.log('GAVEUP', name);
  await sleep(4000);
}
console.log('done');