import { fetchTile } from './tiles.js';

// 瓦片预加载：以低优先级把目标点位的瓦片提前灌进浏览器 HTTP 缓存（瓦片带 max-age=86400），
// 跳转/点击时直接命中缓存。中心优先排序，保证到达时画面中心即刻清晰；并发受限且不抢占当前视图。
const MAX_PARALLEL = 4;
const MAX_ZOOM = 19;

export function initPrefetch(app) {
  const done = new Set();
  let queue = [];
  let active = 0;
  let controller = new AbortController();

  function reset() {
    controller.abort();
    controller = new AbortController();
    queue = [];
    active = 0;
  }

  function stopTiles(stop, w, h) {
    const z = Math.min(MAX_ZOOM, Math.round(stop.zoom + 1));
    const n = 2 ** z;
    const [lng, lat] = stop.coords;
    const rad = lat * Math.PI / 180;
    const cx = Math.floor((lng + 180) / 360 * n);
    const cy = Math.floor((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n);
    const sx = Math.ceil(w / 256) + 1;
    const sy = Math.ceil(h / 256) + 1;
    const tiles = [];
    for (let dy = -Math.floor(sy / 2); dy <= Math.ceil(sy / 2); dy++) {
      for (let dx = -Math.floor(sx / 2); dx <= Math.ceil(sx / 2); dx++) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        tiles.push({ x, y, z, d: dx * dx + dy * dy });
      }
    }
    tiles.sort((a, b) => a.d - b.d);
    return tiles;
  }

  function pump() {
    while (active < MAX_PARALLEL && queue.length) {
      const job = queue.shift();
      if (done.has(job.key)) continue;
      done.add(job.key);
      active++;
      const gen = controller;
      fetchTile(job.release, job.z, job.y, job.x, { signal: gen.signal, priority: 'low' })
        .then(res => res.arrayBuffer())
        // 失败（含被取消）不算完成，下次还可以再预热
        .catch(() => { done.delete(job.key); })
        // 仅当前会话的回调可改动 active，避免 reset 后旧请求把计数减成负数
        .finally(() => { if (gen === controller) { active--; pump(); } });
    }
  }

  // rels: 需要预热的 Wayback release 编号数组（对比点位为早/晚两期）
  app.prefetchStop = function (stop, rels) {
    if (!stop || !rels || !rels.length) return;
    const box = app.map.getContainer();
    const tiles = stopTiles(stop, box.clientWidth || 1280, box.clientHeight || 800);
    const jobs = [];
    for (const t of tiles) for (const release of rels) jobs.push({ release, z: t.z, y: t.y, x: t.x, key: `${release}/${t.z}/${t.y}/${t.x}` });
    queue = jobs.filter(job => !done.has(job.key));
    pump();
  };

  app.beginPrefetchSession = reset;
  app.cancelPrefetch = reset;
}
