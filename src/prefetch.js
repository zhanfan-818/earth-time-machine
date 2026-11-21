import { fetchTile } from './tiles.js';

// 与地图共用三域协议/HTTP 缓存，只预热现有目标；队列、并发和完成记录均有界。
const MAX_PARALLEL = 4;
const MAX_ZOOM = 19;
const MAX_DONE = 400;
const MAX_JOBS = 192;
const MAX_LAT = 85.05113;

function budget() {
  const nav = globalThis.navigator;
  const connection = nav?.connection;
  const constrained = connection?.saveData || ['slow-2g', '2g'].includes(connection?.effectiveType);
  const memory = nav?.deviceMemory;
  const parallel = constrained || (memory > 0 && memory <= 2) ? 1
    : memory > 0 && memory <= 4 ? 2 : MAX_PARALLEL;
  return { parallel, tiles: constrained ? 4 : MAX_JOBS };
}

function stopTiles(stop, w, h, limit) {
  const [lng, lat] = stop.coords || [];
  if (![lng, lat, stop.zoom].every(Number.isFinite)) return [];
  const z = Math.max(0, Math.min(MAX_ZOOM, Math.round(stop.zoom + 1)));
  const n = 2 ** z;
  const wrap = x => ((x % n) + n) % n;
  const rad = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI / 180;
  const longitude = ((lng + 180) % 360 + 360) % 360;
  const cx = wrap(Math.floor(longitude / 360 * n));
  const cy = Math.max(0, Math.min(n - 1, Math.floor((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n)));
  // 保留普通视口原有覆盖范围；极大视口也只构造有限的中心邻域。
  const sx = Math.min(15, Math.ceil(w / 256) + 1);
  const sy = Math.min(15, Math.ceil(h / 256) + 1);
  const unique = new Map();
  for (let dy = -Math.floor(sy / 2); dy <= Math.ceil(sy / 2); dy++) {
    for (let dx = -Math.floor(sx / 2); dx <= Math.ceil(sx / 2); dx++) {
      const x = wrap(cx + dx), y = cy + dy;
      if (y < 0 || y >= n) continue;
      const key = `${x}/${y}`, d = dx * dx + dy * dy;
      if (!unique.has(key) || d < unique.get(key).d) unique.set(key, { x, y, z, d });
    }
  }
  return [...unique.values()].sort((a, b) => a.d - b.d).slice(0, limit);
}

export function initPrefetch(app) {
  const done = new Map(); // 已完整读取响应体的完成 LRU，不含请求中的瓦片。
  const inflight = new Set();
  let queue = [];
  let active = 0;
  let controller = new AbortController();
  const hidden = () => globalThis.document?.hidden;

  function reset() {
    const old = controller;
    controller = new AbortController();
    queue = [];
    inflight.clear();
    active = 0;
    old.abort();
  }

  function remember(key) {
    done.delete(key);
    done.set(key, true);
    if (done.size > MAX_DONE) done.delete(done.keys().next().value);
  }

  function completed(key) {
    if (!done.has(key)) return false;
    remember(key);
    return true;
  }

  function pump() {
    if (hidden()) return;
    const { parallel } = budget();
    while (active < parallel && queue.length) {
      const job = queue.shift();
      if (inflight.has(job.key) || completed(job.key)) continue;
      inflight.add(job.key);
      active++;
      const gen = controller;
      fetchTile(job.release, job.z, job.y, job.x, { signal: gen.signal, priority: 'low' })
        .then(res => res.arrayBuffer())
        .then(() => { if (gen === controller) remember(job.key); })
        // 失败和取消都不写入完成缓存；旧会话回调也不能删除新会话的记录。
        .catch(() => {})
        .finally(() => {
          if (gen !== controller) return;
          inflight.delete(job.key);
          active--;
          pump();
        });
    }
  }

  // rels 为 Wayback release 编号，保持 hover / 首站 / 下一站调用接口不变。
  app.prefetchStop = function (stop, rels) {
    if (hidden() || !stop || !rels?.length) return;
    const box = app.map.getContainer();
    const tiles = stopTiles(stop, box.clientWidth || 1280, box.clientHeight || 800, budget().tiles);
    const releases = [...new Set(rels)];
    const jobs = [];
    outer: for (const t of tiles) {
      for (const release of releases) {
        if (jobs.length >= MAX_JOBS) break outer;
        jobs.push({ release, z: t.z, y: t.y, x: t.x, key: `${release}/${t.z}/${t.y}/${t.x}` });
      }
    }
    // 换目标只替换待办，保留正在进行的少量请求，不重复请求同一 key。
    queue = jobs.filter(job => !inflight.has(job.key) && !completed(job.key));
    pump();
  };

  globalThis.document?.addEventListener('visibilitychange', () => {
    if (hidden()) reset();
  });
  app.beginPrefetchSession = reset;
  app.cancelPrefetch = reset;
}
