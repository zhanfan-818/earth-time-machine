// 最后补齐 3 张被限流的图：先试 500px 缩略图直链（官方允许尺寸、缓存层不同），再试原图；更长退避
import { writeFileSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/life-src';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const FILES = {
  dimetrodon: 'Dimetrodon_BW.jpg',
  diplodocus: 'Diplodocus_longus(2).jpg',
  trex: 'Tyrannosaurus_BW.jpg'
};
const paths = f => {
  const h = createHash('md5').update(f, 'utf8').digest('hex');
  const enc = encodeURIComponent(f);
  const base = `https://upload.wikimedia.org/wikipedia/commons/${h[0]}/${h.slice(0, 2)}/${enc}`;
  return [`https://upload.wikimedia.org/wikipedia/commons/thumb/${h[0]}/${h.slice(0, 2)}/${enc}/500px-${enc}`, base];
};
for (const [name, file] of Object.entries(FILES)) {
  const dst = `${OUT}/${name}.jpg`;
  if (existsSync(dst) && statSync(dst).size > 0) { console.log('skip', name); continue; }
  let ok = false;
  for (let a = 0; a < 6 && !ok; a++) {
    for (const url of paths(file)) {
      const res = await fetch(url, { headers: { 'User-Agent': UA } });
      if (res.status === 429 || res.status === 503) continue;
      if (!res.ok) { console.log('FAIL', name, res.status, url); continue; }
      writeFileSync(dst, Buffer.from(await res.arrayBuffer()));
      console.log('ok', name, url.includes('/thumb/') ? 'thumb' : 'orig');
      ok = true;
      break;
    }
    if (!ok) await sleep(20000 * (a + 1));
  }
  if (!ok) console.log('GAVEUP', name);
  await sleep(6000);
}
console.log('done');