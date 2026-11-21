import { toast } from './ui.js';
import { fetchTile } from './tiles.js';

function tileXY(lat, lon, z) {
  const n = 2 ** z;
  const latitude = Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI / 180;
  const x = ((Math.floor((lon + 180) / 360 * n) % n) + n) % n;
  const y = Math.max(0, Math.min(n - 1, Math.floor((1 - Math.asinh(Math.tan(latitude)) / Math.PI) / 2 * n)));
  return { x, y };
}
function tileBounds(z, x, y) {
  const w = x / 2 ** z * 360 - 180, e = (x + 1) / 2 ** z * 360 - 180;
  const n = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** z))) * 180 / Math.PI;
  const s = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 1) / 2 ** z))) * 180 / Math.PI;
  return [[w, n], [e, n], [e, s], [w, s]];
}
async function loadPixels(release, view, signal) {
  const res = await fetchTile(release, view.z, view.y, view.x, { signal });
  const blob = await res.blob();
  signal.throwIfAborted();
  const image = await createImageBitmap(blob);
  try {
    signal.throwIfAborted();
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, 256, 256);
    return ctx.getImageData(0, 0, 256, 256).data;
  } finally { image.close(); }
}
function meanDiff(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return sum / (a.length / 4) / 3;
}
function heatImage(first, last) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const ctx = c.getContext('2d'), out = ctx.createImageData(256, 256);
  const diffs = new Float32Array(256 * 256);
  let max = 1;
  for (let p = 0; p < diffs.length; p++) {
    const i = p * 4;
    diffs[p] = (Math.abs(first[i] - last[i]) + Math.abs(first[i + 1] - last[i + 1]) + Math.abs(first[i + 2] - last[i + 2])) / 3;
    max = Math.max(max, diffs[p]);
  }
  for (let p = 0; p < diffs.length; p++) {
    const v = diffs[p] / max, i = p * 4;
    out.data[i] = 255; out.data[i + 1] = Math.round(80 * (1 - v)); out.data[i + 2] = 40;
    out.data[i + 3] = Math.round(Math.min(1, v * 1.4) * 220);
  }
  ctx.putImageData(out, 0, 0);
  return c.toDataURL();
}

export function initDiffScan(app) {
  const button = document.getElementById('tool-heatmap');
  let heatmapOn = false, cached = null, operation = null;
  function snapshot() {
    const center = app.map.getCenter();
    const z = Math.max(6, Math.min(12, Math.round(app.map.getZoom()) - 1));
    const { x, y } = tileXY(center.lat, center.lng, z);
    const earlyIdx = app.state.mode === 'compare' ? app.state.compare.earlyIdx : 0;
    const lateIdx = app.state.mode === 'compare' ? app.state.compare.lateIdx : app.releases.length - 1;
    return { x, y, z, earlyIdx, lateIdx, key: `${z}/${x}/${y}/${earlyIdx}/${lateIdx}/${app.state.mode}` };
  }
  function visibility(on) {
    heatmapOn = on;
    button.classList.toggle('active', on);
    button.setAttribute('aria-pressed', String(on));
    for (const map of [app.map, app.mapB]) if (map?.getLayer('heatmap')) map.setLayoutProperty('heatmap', 'visibility', on ? 'visible' : 'none');
  }
  function paint(image, view) {
    const coordinates = tileBounds(view.z, view.x, view.y);
    cached = { key: view.key, image };
    for (const map of [app.map, app.mapB]) {
      if (!map?.getStyle()) continue;
      if (map.getSource('heatmap')) {
        map.getSource('heatmap').setCoordinates(coordinates);
        map.getSource('heatmap').updateImage({ url: image });
      }
      else {
        map.addSource('heatmap', { type: 'image', url: image, coordinates });
        map.addLayer({ id: 'heatmap', type: 'raster', source: 'heatmap', paint: { 'raster-opacity': 0.55, 'raster-fade-duration': 0 } });
      }
    }
    visibility(true);
  }
  function cancel() { operation?.abort(); operation = null; button.removeAttribute('aria-busy'); }
  app.invalidateAnalysis = () => { cancel(); cached = null; visibility(false); };
  app.map.on('movestart', app.invalidateAnalysis);

  app.toggleHeatmap = async function () {
    if (app.state.mode === 'deeptime') { toast('深时复原图不用于卫星影像差异分析'); return false; }
    if (heatmapOn || operation) { cancel(); visibility(false); toast('变化热区已隐藏'); return false; }
    const view = snapshot();
    if (cached?.key === view.key) { paint(cached.image, view); return true; }
    const controller = new AbortController(); operation = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
    button.setAttribute('aria-busy', 'true');
    toast('正在计算中心瓦片的两期像素色差…', 6000);
    try {
      const [a, b] = await Promise.all([loadPixels(app.releases[view.earlyIdx].n, view, signal), loadPixels(app.releases[view.lateIdx].n, view, signal)]);
      if (controller.signal.aborted || snapshot().key !== view.key) return false;
      paint(heatImage(a, b), view);
      toast(meanDiff(a, b) === 0 ? '两期中心瓦片像素相同，未检测到色差；这不代表全区域没有变化。' : '中心瓦片色差热区：红色越亮差异越大；云、季节与配准也会造成差异。', 6000);
      return true;
    } catch {
      if (!controller.signal.aborted) { visibility(false); toast('影像加载失败，点击热区按钮可重试'); }
      return false;
    } finally { if (operation === controller) cancel(); }
  };

  app.diffScan = async function () {
    if (app.state.mode !== 'compare') { toast('请先进入对比模式'); return; }
    app.invalidateAnalysis();
    const view = snapshot(), controller = new AbortController(); operation = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]);
    const count = Math.min(10, app.releases.length);
    const idxs = Array.from({ length: count }, (_, i) => Math.round(i * (app.releases.length - 1) / (count - 1)));
    const data = new Array(count);
    let cursor = 0, completed = 0;
    toast(`正在抽样比较中心瓦片的 ${count} 期影像…`, 6000);
    try {
      await Promise.all(Array.from({ length: Math.min(3, count) }, async () => {
        while (cursor < count) {
          signal.throwIfAborted();
          const index = cursor++;
          data[index] = await loadPixels(app.releases[idxs[index]].n, view, signal);
          signal.throwIfAborted();
          toast(`中心瓦片抽样 ${++completed}/${count}；移动地图或切换场景可取消`, 6000);
        }
      }));
      if (controller.signal.aborted || snapshot().key !== view.key) return;
      let best = 1, bestValue = 0;
      for (let i = 1; i < count; i++) {
        const difference = meanDiff(data[i - 1], data[i]);
        if (difference > bestValue) { bestValue = difference; best = i; }
      }
      if (bestValue === 0) { toast('抽样中心瓦片像素相同，未发现色差；保留当前两期，不能据此排除其他区域的变化。', 6500); return; }
      const image = heatImage(data[best - 1], data[best]);
      const earlyIdx = idxs[best - 1], lateIdx = idxs[best];
      cancel();
      app.setCompareEarly(earlyIdx); app.setCompareLate(lateIdx);
      paint(image, snapshot());
      toast(`抽样相邻期色差最大：${app.releases[earlyIdx].d} → ${app.releases[lateIdx].d}。已叠加对应热区；发布日期不等于变化发生时间。`, 7000);
    } catch {
      if (!controller.signal.aborted) toast('抽样影像加载失败，请重试；当前对比保持不变');
    } finally { if (operation === controller) cancel(); }
  };
}