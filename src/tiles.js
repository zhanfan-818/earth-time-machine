// Wayback 瓦片加载：跳过服务端 301，并把请求分散到多个同源域名。
//
// 实测（2026-11-13）：
// 1. 请求某一期的瓦片时，若该瓦片在这一期没有更新，服务器会 301 到“最后更新它的那一期”，
//    每张图多一次往返。tilemap 接口可一次查出一整块瓦片的真实期号（select），查到后直连。
//    副作用是相邻期号常解析到同一个地址，拖动时间轴时直接命中浏览器缓存。
// 2. 服务器只支持 HTTP/1.1，浏览器对单域名最多 6 个并发。wayback-a / wayback-b 与
//    wayback-usw2 指向同一台服务器且同样允许跨域，按瓦片坐标固定分配，缓存键保持稳定。

const SERVICE_PATH = '/arcgis/rest/services/World_Imagery';
const PRIMARY_HOST = 'https://wayback-usw2.maptiles.arcgis.com';
const TILE_HOSTS = [PRIMARY_HOST, 'https://wayback-a.maptiles.arcgis.com', 'https://wayback-b.maptiles.arcgis.com'];
const BLOCK_SIZE = 16;
const TILEMAP_TIMEOUT_MS = 2500;
const MAX_CACHED_BLOCKS = 600;
const FAILED_BLOCK_RETRY_MS = 30000;

export const TILE_PROTOCOL = 'wayback';

/** @param {number} release Wayback 期号 @returns {string} MapLibre 瓦片模板 */
export function tileTemplate(release) {
  return `${TILE_PROTOCOL}://${release}/{z}/{y}/{x}`;
}

function tileHref(host, release, z, y, x) {
  return `${host}${SERVICE_PATH}/WMTS/1.0.0/default028mm/MapServer/tile/${release}/${z}/${y}/${x}`;
}

const blocks = new Map();

// 返回 { select, left, top, width }；select 为 null 表示这一期自己持有全部瓦片。查询失败返回 null。
function loadBlock(release, z, top, left) {
  const key = `${release}/${z}/${top}/${left}`;
  const cached = blocks.get(key);
  if (cached) { blocks.delete(key); blocks.set(key, cached); return cached; }
  if (blocks.size >= MAX_CACHED_BLOCKS) blocks.delete(blocks.keys().next().value);
  const size = Math.min(BLOCK_SIZE, 2 ** z);
  const pending = fetch(`${PRIMARY_HOST}${SERVICE_PATH}/MapServer/tilemap/${release}/${z}/${top}/${left}/${size}/${size}`, { signal: AbortSignal.timeout(TILEMAP_TIMEOUT_MS) })
    .then(res => (res.ok ? res.json() : null))
    .then(json => {
      if (!json || !json.location) return null;
      return { select: Array.isArray(json.select) ? json.select : null, left: json.location.left, top: json.location.top, width: json.location.width };
    })
    // 查不到真实期号不是错误：退回原地址，由服务器 301 兜底
    .catch(() => null);
  blocks.set(key, pending);
  // 查询失败的结果保留一小段时间再重试，避免同一块里的每张瓦片都重新等一次超时
  pending.then(block => {
    if (!block) setTimeout(() => { if (blocks.get(key) === pending) blocks.delete(key); }, FAILED_BLOCK_RETRY_MS);
  });
  return pending;
}

async function resolveRelease(release, z, y, x) {
  const block = await loadBlock(release, z, Math.floor(y / BLOCK_SIZE) * BLOCK_SIZE, Math.floor(x / BLOCK_SIZE) * BLOCK_SIZE);
  if (!block || !block.select) return release;
  const selected = block.select[(y - block.top) * block.width + (x - block.left)];
  return Number.isInteger(selected) && selected > 0 ? selected : release;
}

/**
 * 取一张瓦片。地图渲染与预加载共用这一个入口，保证两者命中同一条浏览器缓存。
 * @param {number} release @param {number} z @param {number} y @param {number} x
 * @param {{ signal?: AbortSignal, priority?: 'high' | 'low' | 'auto' }} [options]
 * @returns {Promise<Response>}
 */
export async function fetchTile(release, z, y, x, { signal, priority = 'auto' } = {}) {
  signal?.throwIfAborted();
  const resolved = await resolveRelease(release, z, y, x);
  signal?.throwIfAborted();
  const host = TILE_HOSTS[(x + y) % TILE_HOSTS.length];
  const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
  const options = { mode: 'cors', signal: requestSignal, priority };
  let res;
  try {
    res = await fetch(tileHref(host, resolved, z, y, x), options);
  } catch (error) {
    if (requestSignal.aborted || host === PRIMARY_HOST) throw error;
  }
  if ((!res || res.status >= 500) && host !== PRIMARY_HOST) {
    await res?.body?.cancel();
    requestSignal.throwIfAborted();
    res = await fetch(tileHref(PRIMARY_HOST, resolved, z, y, x), options);
  }
  if (!res.ok) throw new Error(`tile ${release}/${z}/${y}/${x} responded ${res.status}`);
  return res;
}

/** MapLibre addProtocol 处理函数：wayback://{release}/{z}/{y}/{x} */
export async function loadWaybackTile(params, abortController) {
  const [release, z, y, x] = params.url.slice(`${TILE_PROTOCOL}://`.length).split('/').map(Number);
  const res = await fetchTile(release, z, y, x, { signal: abortController.signal });
  return { data: await res.arrayBuffer(), cacheControl: res.headers.get('Cache-Control'), expires: res.headers.get('Expires') };
}
