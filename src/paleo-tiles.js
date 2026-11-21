import * as maplibregl from 'maplibre-gl';

// 墨卡托母图即时裁切为 XYZ 瓦片，继续使用 MapLibre 的 globe raster 管线。
export const PALEO_PROTOCOL = 'paleo';
const TILE = 256;
const TILE_CAP = 600;
const MASTER_CAP = 4;
const LOAD_TIMEOUT = 20000;

const masters = new Map();
const decodedSlots = new Set(); // 包括正在解码的预留槽；并发解码也不能突破预算。
const roomWaiters = new Set();
const tiles = new Map();
const tileFlights = new Map();

export const masterKey = url => url.replace(/^paleo\//, '').replace(/\.jpg$/, '');
const abortReason = signal => signal.reason || new DOMException('Aborted', 'AbortError');

// 每个订阅者独立取消；绝不把订阅者的 signal 交给共享 fetch/裁图任务。
function subscribe(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise((resolve, reject) => {
    const abort = () => { cleanup(); reject(abortReason(signal)); };
    const cleanup = () => signal.removeEventListener('abort', abort);
    signal.addEventListener('abort', abort, { once: true });
    promise.then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
  });
}

function timedTask(work) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('古地理图加载超时', 'TimeoutError')), LOAD_TIMEOUT);
  return subscribe(Promise.resolve().then(() => work(controller.signal)), controller.signal)
    .finally(() => clearTimeout(timer));
}

function touch(cache, key, value) {
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function notifyRoom() {
  for (const wake of roomWaiters) wake();
  roomWaiters.clear();
}

function releaseSlot(entry) {
  decodedSlots.delete(entry);
  notifyRoom();
}

async function reserveSlot(entry, signal) {
  while (decodedSlots.size >= MASTER_CAP) {
    if (signal.aborted) throw abortReason(signal);
    // Map 的插入顺序即 LRU；正在 drawImage 的使用者持有引用，不可关闭。
    const victim = [...masters.values()].find(e => e.bitmap && e.users === 0);
    if (victim) {
      masters.delete(victim.key);
      victim.bitmap.close();
      victim.bitmap = null;
      releaseSlot(victim);
      continue;
    }
    let wake;
    const room = new Promise(resolve => { wake = resolve; roomWaiters.add(wake); });
    try { await subscribe(room, signal); }
    finally { roomWaiters.delete(wake); }
  }
  if (signal.aborted) throw abortReason(signal);
  decodedSlots.add(entry);
}

function getMaster(key) {
  if (masters.has(key)) return touch(masters, key, masters.get(key));
  const entry = { key, bitmap: null, users: 0, promise: null };
  masters.set(key, entry);
  entry.promise = timedTask(async signal => {
    const res = await subscribe(fetch(`paleo/${key}.jpg`, { signal }), signal);
    if (!res.ok) throw new Error(`paleo master ${key} responded ${res.status}`);
    const blob = await subscribe(res.blob(), signal);
    await reserveSlot(entry, signal);
    if (signal.aborted) { releaseSlot(entry); throw abortReason(signal); }
    // createImageBitmap 无法中断：超时后保留预留槽，迟到的 bitmap 必须先 close 再释放。
    let bitmap;
    try { bitmap = await createImageBitmap(blob); }
    catch (error) { releaseSlot(entry); throw error; }
    if (signal.aborted) {
      bitmap.close();
      releaseSlot(entry);
      throw abortReason(signal);
    }
    entry.bitmap = bitmap;
    touch(masters, key, entry);
    return bitmap;
  });
  entry.promise.catch(() => {
    if (masters.get(key) === entry) masters.delete(key);
  });
  return entry;
}

// 对外作为就绪/预热入口；内部裁图另外持有引用，直至像素复制完毕。
export function loadMaster(key, signal) {
  if (signal?.aborted) return Promise.reject(abortReason(signal));
  return subscribe(getMaster(key).promise, signal);
}

const warmed = new Set();
export function preloadMaster(url) {
  if (!url) return;
  const key = masterKey(url);
  loadMaster(key).then(() => {
    if (warmed.has(key)) return;
    warmed.add(key);
    // 球体放大后首帧落在 z2：空闲分片预裁 z0-2（21 块），进入深时即刻有图，
    // z3 仍按需裁切保留深zoom清晰度；分片间隔避免长任务阻塞交互。
    let z = 0, x = 0, y = 0;
    const step = () => {
      if (z > 2 || document.hidden) return;
      renderTile(key, z, x, y).catch(() => {});
      const n = 2 ** z;
      if (++x >= n) { x = 0; if (++y >= n) { y = 0; z++; } }
      setTimeout(step, 24);
    };
    step();
  }).catch(() => {});
}

function renderTile(key, z, x, y) {
  const n = 2 ** z;
  const wx = ((x % n) + n) % n;
  const ck = `${key}/${z}/${wx}/${y}`;
  if (tiles.has(ck)) return Promise.resolve(touch(tiles, ck, tiles.get(ck)));
  if (tileFlights.has(ck)) return tileFlights.get(ck);
  const task = timedTask(async signal => {
    const entry = getMaster(key);
    entry.users++;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TILE;
    try {
      const master = await subscribe(entry.promise, signal);
      if (signal.aborted) throw abortReason(signal);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('无法创建古地理瓦片画布');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      const sw = master.width / n, sh = master.height / n;
      ctx.drawImage(master, wx * sw, y * sh, sw, sh, 0, 0, TILE, TILE);
    } finally {
      entry.users--;
      notifyRoom(); // drawImage 已复制像素，后续 JPEG 编码无需保留母图。
    }
    const blob = await subscribe(new Promise((resolve, reject) => {
      canvas.toBlob(value => value ? resolve(value) : reject(new Error('古地理瓦片编码失败')), 'image/jpeg', 0.92);
    }), signal);
    const data = await subscribe(blob.arrayBuffer(), signal);
    if (signal.aborted) throw abortReason(signal);
    touch(tiles, ck, data);
    while (tiles.size > TILE_CAP) tiles.delete(tiles.keys().next().value);
    return data;
  });
  tileFlights.set(ck, task);
  const forget = () => { if (tileFlights.get(ck) === task) tileFlights.delete(ck); };
  task.then(forget, forget);
  return task;
}

/** MapLibre 会 transfer 响应：始终返回独占副本，不能让缓存 buffer 被 detach。 */
export async function loadPaleoTile(params, abortController) {
  const signal = abortController?.signal;
  if (signal?.aborted) throw abortReason(signal);
  const match = /^paleo:\/\/([\w-]+)\/(\d+)\/(-?\d+)\/(\d+)$/.exec(params.url);
  if (!match) throw new Error('无效的古地理瓦片地址');
  const [, key, zs, xs, ys] = match;
  const z = +zs, x = +xs, y = +ys;
  if (z > 22 || !Number.isSafeInteger(x) || y >= 2 ** z) throw new Error('无效的古地理瓦片坐标');
  const data = await subscribe(renderTile(key, z, x, y), signal);
  return { data: data.slice(0) };
}

maplibregl.addProtocol(PALEO_PROTOCOL, loadPaleoTile);
