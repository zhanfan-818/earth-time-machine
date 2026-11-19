import * as maplibregl from 'maplibre-gl';
import { haversine, greatCircle } from './map.js';
import { toast } from './ui.js';

export function initMeasure(app) {
  let active = false;
  let points = [];
  let popup = null;

  function ensureLayers() {
    if (app.map.getSource('measure')) return;
    app.map.addSource('measure', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    app.map.addLayer({ id: 'measure-line', type: 'line', source: 'measure', paint: { 'line-color': '#86c58f', 'line-width': 2, 'line-dasharray': [2, 1] } });
    app.map.addLayer({ id: 'measure-pts', type: 'circle', source: 'measure', paint: { 'circle-radius': 5, 'circle-color': '#86c58f', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
  }

  // 两点间最短路径是大圆劣弧；经度展开为连续值，避免跨反子午线时线性插值绕远路
  function shortestPath(a, b) {
    const arc = greatCircle(a, b, 64);
    const coords = [arc[0]];
    for (let i = 1; i < arc.length; i++) {
      let lng = arc[i][0];
      const prev = coords[i - 1][0];
      while (lng - prev > 180) lng -= 360;
      while (lng - prev < -180) lng += 360;
      coords.push([lng, arc[i][1]]);
    }
    return coords;
  }

  function render() {
    ensureLayers();
    const feats = points.map(p => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p } }));
    if (points.length === 2) feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: shortestPath(points[0], points[1]) } });
    app.map.getSource('measure').setData({ type: 'FeatureCollection', features: feats });
  }

  function clear() {
    points = [];
    if (popup) { popup.remove(); popup = null; }
    if (app.map.getSource('measure')) app.map.getSource('measure').setData({ type: 'FeatureCollection', features: [] });
  }

  // 测距仅在单图下可用：双时相对比有滑杆分屏，量算线会被裁切、易误读
  app.setMeasure = function (on) {
    if (on && app.state.mode === 'compare') { toast('双时相对比下不可测距，请先退出对比'); return false; }
    active = on;
    document.getElementById('tool-measure').classList.toggle('active', active);
    app.map.getCanvas().style.cursor = active ? 'crosshair' : '';
    clear();
    if (active) toast('测距模式：在地图上点击两个点，量算地表距离');
    return active;
  };
  app.toggleMeasure = function () { return app.setMeasure(!active); };

  app.map.on('click', e => {
    if (!active) return;
    points.push([e.lngLat.lng, e.lngLat.lat]);
    if (points.length === 2) {
      const d = haversine(points[0], points[1]);
      const arc = greatCircle(points[0], points[1], 64);
      const mid = arc[Math.floor(arc.length / 2)];
      const label = d >= 1 ? `${d.toFixed(2)} 千米` : `${(d * 1000).toFixed(0)} 米`;
      popup = new maplibregl.Popup({ closeButton: false, className: 'measure-popup' })
        .setLngLat(mid).setHTML(`<strong>${label}</strong>`).addTo(app.map);
      render();
      points = [];
      toast(`距离约 ${label}（球面估算）。继续点击可再次测距。`);
    } else {
      render();
    }
  });
}