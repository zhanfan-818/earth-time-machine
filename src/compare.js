import { createMap, setMapRelease, flyTo, subjectOffset } from './map.js';
import { el, show, hide, toast } from './ui.js';

export function initCompare(app) {
  const mapBEl = document.getElementById('mapB');
  const handle = document.getElementById('swipe-handle');
  const grip = handle.querySelector('.swipe-grip');
  const earlySel = document.getElementById('early-select');
  const lateSel = document.getElementById('late-select');
  const earlyLabel = document.getElementById('early-label');
  const lateLabel = document.getElementById('late-label');
  const exitBtn = document.getElementById('compare-exit');

  let syncing = false;

  function buildOptions(sel) {
    sel.innerHTML = '';
    const byYear = {};
    app.releases.forEach((r, i) => { (byYear[r.d.slice(0, 4)] ||= []).push([r, i]); });
    for (const [y, list] of Object.entries(byYear)) {
      const grp = el('optgroup', { label: y });
      for (const [r, i] of list) grp.appendChild(el('option', { value: i, text: r.d }));
      sel.appendChild(grp);
    }
  }
  buildOptions(earlySel); buildOptions(lateSel);

  function syncFrom(src, dst) {
    if (syncing) return;
    syncing = true;
    dst.jumpTo({ center: src.getCenter(), zoom: src.getZoom(), pitch: src.getPitch(), bearing: src.getBearing() });
    syncing = false;
  }

  function ensureMapB() {
    if (app.mapB) return;
    app.mapB = createMap(mapBEl, app.releases[app.state.compare.lateIdx].n, {
      center: app.map.getCenter().toArray(), zoom: app.map.getZoom(),
      mapOptions: { interactive: false }
    });
    // 单向同步：mapA 为主动图，mapB 仅镜像，避免 jumpTo 反馈环取消 flyTo 动画
    app.map.on('move', () => syncFrom(app.map, app.mapB));
    // 右图样式就绪后才能加航线图层；load 只触发一次，置永久标记供 routes.js 判断
    app.mapB.once('load', () => {
      app.mapBLoaded = true;
      if (app.mirrorRouteToMapB) app.mirrorRouteToMapB();
    });
  }

  function applySplit() {
    const pct = app.state.compare.split * 100;
    mapBEl.style.clipPath = `inset(0 0 0 ${pct}%)`;
    handle.style.left = `${pct}%`;
    handle.setAttribute('aria-valuenow', String(Math.round(pct)));
  }

  function updateLabels() {
    earlyLabel.textContent = app.releases[app.state.compare.earlyIdx].d;
    lateLabel.textContent = app.releases[app.state.compare.lateIdx].d;
    earlySel.value = app.state.compare.earlyIdx;
    lateSel.value = app.state.compare.lateIdx;
  }

  app.enterCompare = function ({ earlyIdx, lateIdx, center, zoom, pitch = 0, bearing = 0 } = {}) {
    const st = app.state.compare;
    if (earlyIdx != null) st.earlyIdx = earlyIdx;
    if (lateIdx != null) st.lateIdx = lateIdx;
    ensureMapB();
    app.state.mode = 'compare';
    app.setMeasure(false);
    document.getElementById('tool-measure').disabled = true;
    show(mapBEl); show(handle);
    show(document.getElementById('compare-controls'));
    app.timeline.hide();
    requestAnimationFrame(() => {
      app.mapB.resize();
      syncFrom(app.map, app.mapB);
      setMapRelease(app.map, app.releases[st.earlyIdx].n);
      setMapRelease(app.mapB, app.releases[st.lateIdx].n);
      updateLabels(); applySplit();
      if (center) flyTo(app.map, { coords: center, zoom, pitch, bearing, offset: subjectOffset() });
    });
  };

  app.exitCompare = function () {
    if (app.state.mode !== 'compare') return;
    app.state.mode = 'explore';
    document.getElementById('tool-measure').disabled = false;
    hide(mapBEl); hide(handle);
    hide(document.getElementById('compare-controls'));
    app.timeline.show();
    app.setRelease(app.state.compare.lateIdx);
    app.map.resize();
  };

  app.setCompareEarly = function (idx) {
    app.state.compare.earlyIdx = idx;
    setMapRelease(app.map, app.releases[idx].n);
    updateLabels();
  };
  app.setCompareLate = function (idx) {
    app.state.compare.lateIdx = idx;
    if (app.mapB) setMapRelease(app.mapB, app.releases[idx].n);
    updateLabels();
  };

  earlySel.addEventListener('change', () => app.setCompareEarly(+earlySel.value));
  lateSel.addEventListener('change', () => app.setCompareLate(+lateSel.value));
  exitBtn.addEventListener('click', () => { app.exitCompare(); app.clearContext(); });

  // 滑杆拖动
  let dragging = false;
  function onMove(e) {
    if (!dragging) return;
    const rect = document.getElementById('map-wrap').getBoundingClientRect();
    const x = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
    app.state.compare.split = Math.min(0.98, Math.max(0.02, x / rect.width));
    applySplit();
  }
  grip.addEventListener('pointerdown', e => { dragging = true; grip.setPointerCapture(e.pointerId); e.preventDefault(); });
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', () => { dragging = false; });
  handle.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { app.state.compare.split = Math.max(0.02, app.state.compare.split - 0.03); applySplit(); }
    if (e.key === 'ArrowRight') { app.state.compare.split = Math.min(0.98, app.state.compare.split + 0.03); applySplit(); }
  });

  app.compare = { applySplit, updateLabels };
}