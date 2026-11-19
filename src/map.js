import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { TILE_PROTOCOL, tileTemplate, loadWaybackTile } from './tiles.js';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

// 显式指定打包后的 worker 地址，避免构建产物中默认 worker 路径失效
maplibregl.setWorkerUrl(maplibreWorkerUrl);

// 瓦片经自定义协议加载：跳过服务端 301 并分流域名，见 tiles.js
maplibregl.addProtocol(TILE_PROTOCOL, loadWaybackTile);

export const ATTRIBUTION = 'Esri World Imagery Wayback © Esri, Maxar, Earthstar Geographics';

function buildStyle(release) {
  return {
    version: 8,
    name: 'earth-timemachine',
    sources: {
      // 常驻低分辨率底图（z≤3）垫在主影像之下：放大或航线跳转时高层瓦片未到，先显示已缓存的粗瓦片而非黑底
      'wayback-base': {
        type: 'raster',
        tiles: [tileTemplate(release)],
        tileSize: 256,
        maxzoom: 3
      },
      wayback: {
        type: 'raster',
        tiles: [tileTemplate(release)],
        tileSize: 256,
        maxzoom: 19,
        attribution: ATTRIBUTION
      }
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#05070b' } },
      { id: 'wayback-base', type: 'raster', source: 'wayback-base', paint: { 'raster-fade-duration': 0 } },
      { id: 'wayback', type: 'raster', source: 'wayback', paint: { 'raster-fade-duration': 250 } }
    ],
    sky: {
      'sky-color': '#000012',
      'horizon-color': '#0a1c3f',
      'fog-color': '#0a1c3f',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.6,
      'fog-ground-blend': 0.4,
      'atmosphere-blend': 0.9
    }
  };
}

export function createMap(container, release, opts = {}) {
  const map = new maplibregl.Map({
    container,
    style: buildStyle(release),
    center: opts.center || [105, 32],
    zoom: opts.zoom ?? 1.6,
    pitch: 0,
    bearing: 0,
    projection: 'globe',
    attributionControl: false,
    maxZoom: 19,
    minZoom: 1,
    fadeDuration: 200,
    ...opts.mapOptions
  });
  map.on('style.load', () => {
    map.setProjection({ type: 'globe' });
  });
  return map;
}

export function setMapRelease(map, release) {
  for (const id of ['wayback', 'wayback-base']) {
    const src = map.getSource(id);
    if (src && src.setTiles) src.setTiles([tileTemplate(release)]);
  }
}

const MOBILE_BREAKPOINT = 860;
const MOBILE_SUBJECT_LIFT = 0.24;

// 手机端详情卡占据下半屏：把目标点抬到卡片上方的可见区域
export function subjectOffset() {
  return window.innerWidth < MOBILE_BREAKPOINT ? [0, -Math.round(window.innerHeight * MOBILE_SUBJECT_LIFT)] : [0, 0];
}

export function flyTo(map, { coords, zoom, pitch = 0, bearing = 0, offset = [0, 0] }, duration = 2600) {
  map.flyTo({ center: coords, zoom, pitch, bearing, offset, duration, essential: true, curve: 1.42 });
}

export function fitBounds(map, bounds, padding = 80, duration = 2000) {
  map.fitBounds(bounds, { padding, duration, pitch: 0, bearing: 0 });
}

// 大圆弧插值（球面 slerp），用于海上航线
export function greatCircle(a, b, segments = 64) {
  const toRad = d => d * Math.PI / 180, toDeg = r => r * 180 / Math.PI;
  const [lon1, lat1] = a.map(toRad), [lon2, lat2] = b.map(toRad);
  const d = 2 * Math.asin(Math.sqrt(
    Math.sin((lat2 - lat1) / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2
  ));
  if (d === 0) return [a, b];
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const f = i / segments;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
    const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    pts.push([toDeg(Math.atan2(y, x)), toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)))]);
  }
  return pts;
}

export function haversine(a, b) {
  const R = 6371, toRad = d => d * Math.PI / 180;
  const dLat = toRad(b[1] - a[1]), dLon = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}