import * as maplibregl from 'maplibre-gl';

// 古地理纹理以标准 XYZ 瓦片渲染（与 wayback 同一条 globe 管线）：
// image source 在 globe 高缩放下会破裂/错位，瓦片则任意缩放无缝贴合球面。
// 瓦片在浏览器内从墨卡托母图即时裁切，避免向站点上传上千个瓦片文件。
export const PALEO_PROTOCOL = 'paleo';
const MASTER_W = 2048;
const TILE = 256;
const TILE_CAP = 600;

const masters = new Map();
const tiles = new Map();

export const masterKey = url => url.replace(/^paleo\//, '').replace(/\.jpg$/, '');

export function loadMaster(key, signal) {
  if (!masters.has(key)) {
    const p = (async () => {
      const res = await fetch(`paleo/${key}.jpg`, { signal });
      if (!res.ok) throw new Error(`paleo master ${key} responded ${res.status}`);
      return createImageBitmap(await res.blob());
    })();
    p.catch(() => masters.delete(key));
    masters.set(key, p);
  }
  return masters.get(key);
}

export function preloadMaster(url) {
  if (url) loadMaster(masterKey(url)).catch(() => {});
}

async function renderTile(key, z, x, y, signal) {
  const ck = `${key}/${z}/${x}/${y}`;
  if (tiles.has(ck)) return tiles.get(ck);
  const master = await loadMaster(key, signal);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const n = 2 ** z;
  const wx = ((x % n) + n) % n;
  const s = MASTER_W / n;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TILE;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(master, wx * s, y * s, s, s, 0, 0, TILE, TILE);
  const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.92));
  const data = await blob.arrayBuffer();
  if (tiles.size >= TILE_CAP) tiles.delete(tiles.keys().next().value);
  tiles.set(ck, data);
  return data;
}

/** MapLibre addProtocol 处理函数：paleo://{key}/{z}/{x}/{y} */
export async function loadPaleoTile(params, abortController) {
  const [key, z, x, y] = params.url.slice(`${PALEO_PROTOCOL}://`.length).split('/');
  const data = await renderTile(key, +z, +x, +y, abortController.signal);
  return { data };
}

maplibregl.addProtocol(PALEO_PROTOCOL, loadPaleoTile);