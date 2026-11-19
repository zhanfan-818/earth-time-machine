// 从 Zenodo PALEOMAP 补充包（CC BY 4.0）按 Range 请求抽取所需等距圆柱古地理图，避免下载整包 387MB
// 用法：node scripts/fetch-paleo.mjs
import { writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

const URL_ZIP = 'https://zenodo.org/api/records/10659112/files/4b1.%20Paleogeographic%20Maps%20(Rectilinear).zip/content';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/paleo-src';
const WANT = [0, 20, 50, 65, 100, 150, 170, 200, 220, 250, 300, 340, 380, 420, 450, 500, 540, 600, 750];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const KNOWN_SIZE = 387142664;

mkdirSync(OUT, { recursive: true });

async function range(start, end) {
  const res = await fetch(URL_ZIP, { headers: { Range: `bytes=${start}-${end}`, 'User-Agent': UA } });
  if (res.status !== 206 && res.status !== 200) throw new Error('range failed ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (res.status === 200 && buf.length > (end - start + 1) + 1024) throw new Error('server ignored Range (got full body)');
  return buf;
}

const head = await fetch(URL_ZIP, { method: 'HEAD', headers: { 'User-Agent': UA } });
let total = +head.headers.get('content-length');
if (!total || total < 1000000) total = KNOWN_SIZE;
console.log('zip size', total);

const tail = await range(total - 65558, total - 1);
let eocd = -1;
for (let i = tail.length - 22; i >= 0; i--) {
  if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
}
if (eocd < 0) throw new Error('EOCD not found');
const cdSize = tail.readUInt32LE(eocd + 12);
const cdOffset = tail.readUInt32LE(eocd + 16);
const cd = await range(cdOffset, cdOffset + cdSize - 1);

const entries = [];
let pos = 0;
while (pos < cd.length && cd.readUInt32LE(pos) === 0x02014b50) {
  const method = cd.readUInt16LE(pos + 10);
  const compSize = cd.readUInt32LE(pos + 20);
  const nameLen = cd.readUInt16LE(pos + 28);
  const extraLen = cd.readUInt16LE(pos + 30);
  const commentLen = cd.readUInt16LE(pos + 32);
  const localOffset = cd.readUInt32LE(pos + 42);
  const name = cd.toString('utf8', pos + 46, pos + 46 + nameLen);
  entries.push({ name, method, compSize, localOffset });
  pos += 46 + nameLen + extraLen + commentLen;
}
console.log('entries', entries.length);

for (const ma of WANT) {
  const prefix = String(ma).padStart(3, '0') + 'Ma.';
  const entry = entries.find(e => e.name.startsWith(prefix) && /\.(png|jpg|jpeg)$/i.test(e.name));
  if (!entry) { console.log('MISSING', ma); continue; }
  const ext = entry.name.match(/\.(png|jpg|jpeg)$/i)[1].toLowerCase();
  const file = `${OUT}/${String(ma).padStart(4, '0')}.${ext === 'jpeg' ? 'jpg' : ext}`;
  if (existsSync(file) && statSync(file).size > 0) { console.log('skip', ma); continue; }
  const lh = await range(entry.localOffset, entry.localOffset + 29);
  const nLen = lh.readUInt16LE(26), eLen = lh.readUInt16LE(28);
  const dataStart = entry.localOffset + 30 + nLen + eLen;
  const comp = await range(dataStart, dataStart + entry.compSize - 1);
  const data = entry.method === 8 ? inflateRawSync(comp) : comp;
  writeFileSync(file, data);
  console.log('ok', ma, entry.name, data.length);
}