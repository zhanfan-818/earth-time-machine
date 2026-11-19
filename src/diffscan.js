import { toast } from './ui.js';
import { fetchTile } from './tiles.js';


function tileXY(lat, lon, z) {
  const x = Math.floor((lon + 180) / 360 * 2 ** z);
  const y = Math.floor((1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z);
  return { x, y };
}
function tileBounds(z, x, y) {
  const w = x / 2 ** z * 360 - 180, e = (x + 1) / 2 ** z * 360 - 180;
  const n = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** z))) * 180 / Math.PI;
  const s = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 1) / 2 ** z))) * 180 / Math.PI;
  return [[w, n], [e, n], [e, s], [w, s]];
}
const TILE_TIMEOUT_MS = 15000;
async function loadTile(release, z, x, y) {
  const res = await fetchTile(release, z, y, x, { signal: AbortSignal.timeout(TILE_TIMEOUT_MS) });
  return createImageBitmap(await res.blob());
}
function pixels(img) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, 256, 256);
  return ctx.getImageData(0, 0, 256, 256).data;
}
function meanDiff(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  }
  return sum / (a.length / 4) / 3;
}

export function initDiffScan(app) {
  let heatmapOn = false;

  function setHeatmap(dataUrl, bounds) {
    for (const map of [app.map, app.mapB]) {
      if (!map || !map.getStyle()) continue;
      if (map.getSource('heatmap')) {
        map.getSource('heatmap').updateImage({ url: dataUrl });
      } else {
        map.addSource('heatmap', { type: 'image', url: dataUrl, coordinates: bounds });
        map.addLayer({ id: 'heatmap', type: 'raster', source: 'heatmap', paint: { 'raster-opacity': 0.55, 'raster-fade-duration': 0 } });
      }
      map.setLayoutProperty('heatmap', 'visibility', heatmapOn ? 'visible' : 'none');
    }
  }

  function buildHeatmap(first, last, z, x, y) {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const ctx = c.getContext('2d');
    const out = ctx.createImageData(256, 256);
    let maxd = 1;
    const diffs = new Float32Array(256 * 256);
    for (let p = 0; p < diffs.length; p++) {
      const i = p * 4;
      const d = (Math.abs(first[i] - last[i]) + Math.abs(first[i + 1] - last[i + 1]) + Math.abs(first[i + 2] - last[i + 2])) / 3;
      diffs[p] = d; if (d > maxd) maxd = d;
    }
    for (let p = 0; p < diffs.length; p++) {
      const v = diffs[p] / maxd, i = p * 4;
      out.data[i] = 255; out.data[i + 1] = Math.round(80 * (1 - v)); out.data[i + 2] = 40;
      out.data[i + 3] = Math.round(Math.min(1, v * 1.4) * 220);
    }
    ctx.putImageData(out, 0, 0);
    heatmapOn = true;
    setHeatmap(c.toDataURL(), tileBounds(z, x, y));
  }

  let heatBusy = false;
  async function ensureHeatmap() {
    if (app.map.getLayer('heatmap')) return true;
    if (heatBusy) return false;
    heatBusy = true;
    const center = app.map.getCenter();
    const z = Math.max(6, Math.min(12, Math.round(app.map.getZoom()) - 1));
    const { x, y } = tileXY(center.lat, center.lng, z);
    const eIdx = app.state.mode === 'compare' ? app.state.compare.earlyIdx : 0;
    const lIdx = app.state.mode === 'compare' ? app.state.compare.lateIdx : app.releases.length - 1;
    try {
      const [a, b] = await Promise.all([loadTile(app.releases[eIdx].n, z, x, y), loadTile(app.releases[lIdx].n, z, x, y)]);
      if (!heatmapOn) return false;
      buildHeatmap(pixels(a), pixels(b), z, x, y);
      return true;
    } catch {
      toast('影像加载失败，请稍后重试');
      return false;
    } finally {
      heatBusy = false;
    }
  }

  app.toggleHeatmap = async function () {
    heatmapOn = !heatmapOn;
    if (heatmapOn && !(await ensureHeatmap())) { heatmapOn = false; return false; }
    for (const map of [app.map, app.mapB]) {
      if (map && map.getLayer('heatmap')) map.setLayoutProperty('heatmap', 'visibility', heatmapOn ? 'visible' : 'none');
    }
    toast(heatmapOn ? '变化热区已叠加（红色=变化大）' : '变化热区已隐藏');
    return heatmapOn;
  };

  app.diffScan = async function () {
    if (app.state.mode !== 'compare') { toast('请先进入对比模式'); return; }
    const center = app.map.getCenter();
    const z = Math.max(6, Math.min(12, Math.round(app.map.getZoom()) - 1));
    const { x, y } = tileXY(center.lat, center.lng, z);
    toast('正在扫描多个版本的地表差异…', 6000);

    const N = 10;
    const idxs = Array.from({ length: N }, (_, i) => Math.round(i * (app.releases.length - 1) / (N - 1)));
    let imgs;
    try {
      imgs = await Promise.all(idxs.map(i => loadTile(app.releases[i].n, z, x, y)));
    } catch {
      toast('影像加载失败，请稍后重试'); return;
    }
    const datas = imgs.map(pixels);
    let best = 0, bestVal = -1;
    for (let i = 1; i < N; i++) {
      const d = meanDiff(datas[i - 1], datas[i]);
      if (d > bestVal) { bestVal = d; best = i; }
    }
    const earlyIdx = idxs[best - 1], lateIdx = idxs[best];
    app.setCompareEarly(earlyIdx);
    app.setCompareLate(lateIdx);

    // 最早 vs 最新 热区
    buildHeatmap(datas[0], datas[N - 1], z, x, y);
    document.getElementById('tool-heatmap').classList.add('active');

    toast(`变化最大的时刻：${app.releases[earlyIdx].d} → ${app.releases[lateIdx].d}，已切换对比并叠加热区`, 5000);
  };
}