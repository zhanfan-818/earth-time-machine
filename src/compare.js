import { createMap, setMapRelease, flyTo, subjectOffset } from './map.js';
import { el, show, hide } from './ui.js';

export function initCompare(app) {
  const mapBEl = document.getElementById('mapB');
  const wrap = document.getElementById('map-wrap');
  const handle = document.getElementById('swipe-handle');
  const grip = handle.querySelector('.swipe-grip');
  // 角度提示：调节分割角后短暂浮现，两位小数
  const angleBadge = el('div', { class: 'swipe-angle', 'aria-hidden': 'true' }, [
    el('span', { class: 'swipe-angle-label', text: '分割角度' }),
    el('span', { class: 'swipe-angle-value', text: '0.00°' })
  ]);
  wrap.appendChild(angleBadge);
  const earlySel = document.getElementById('early-select');
  const lateSel = document.getElementById('late-select');
  const earlyLabel = document.getElementById('early-label');
  const lateLabel = document.getElementById('late-label');
  const exitBtn = document.getElementById('compare-exit');

  let syncing = false, pendingFrame = null;
  function cancelPendingFrame() { cancelAnimationFrame(pendingFrame); pendingFrame = null; }
  function invalidate() { app.invalidateAnalysis?.(); app.cancelAI?.(); }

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
    app.watchMap?.(app.mapB);
    // 单向同步：mapA 为主动图，mapB 仅镜像，避免 jumpTo 反馈环取消 flyTo 动画
    app.map.on('move', () => { if (app.state.mode === 'compare' && !document.hidden) syncFrom(app.map, app.mapB); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && app.state.mode === 'compare') syncFrom(app.map, app.mapB); });
    app.mapB.once('load', () => {
      app.mapBLoaded = true;
      if (app.state.mode !== 'compare') return;
      setMapRelease(app.mapB, app.releases[app.state.compare.lateIdx].n);
      if (app.mirrorRouteToMapB) app.mirrorRouteToMapB();
    });
  }

  /* ---------- 分割几何：位置 split（沿法线偏移）+ 角度 angle（度，0=竖直） ---------- */
  let geom = null, bandCache = null;
  // 量取握柄的 CSS 可用竖带（移动端抽屉会抬高 bottom），清掉内联定位再读布局
  function measureBand() {
    const keep = ['left', 'top', 'height', 'bottom', 'transform'].map(k => [k, handle.style[k]]);
    handle.style.left = '50%'; handle.style.top = ''; handle.style.height = ''; handle.style.bottom = ''; handle.style.transform = '';
    const wr = wrap.getBoundingClientRect(), hr = handle.getBoundingClientRect();
    for (const [k, v] of keep) handle.style[k] = v;
    return hr.height > 0 ? { top: hr.top - wr.top, height: hr.height } : { top: 0, height: wr.height };
  }
  // 过 P 沿方向 d 的直线与矩形带的交线段（slab 法），返回参数区间 [t0, t1]
  function chord(P, d, W, band) {
    let t0 = -Infinity, t1 = Infinity;
    for (const [lo, hi, dir, base] of [[0, W, d.x, P.x], [band.top, band.top + band.height, d.y, P.y]]) {
      if (Math.abs(dir) < 1e-9) { if (base < lo || base > hi) return { t0: 0, t1: 0 }; continue; }
      let a = (lo - base) / dir, b = (hi - base) / dir;
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    }
    return t1 < t0 ? { t0: 0, t1: 0 } : { t0, t1 };
  }

  function applySplit() {
    const st = app.state.compare;
    const W = wrap.clientWidth, H = wrap.clientHeight;
    if (!W || !H) return;
    const angle = st.angle || 0;
    const rad = angle * Math.PI / 180;
    const n = { x: Math.cos(rad), y: Math.sin(rad) };   // 法线：指向晚期一侧
    const d = { x: -Math.sin(rad), y: Math.cos(rad) };  // 沿线方向
    const off = (st.split - 0.5) * W;
    const P = { x: W / 2 + n.x * off, y: H / 2 + n.y * off };
    // 晚期图 = 分割线右半平面，裁剪到视口矩形（Sutherland–Hodgman 单平面裁剪）
    const corners = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
    const poly = [];
    for (let i = 0; i < 4; i++) {
      const a = corners[i], b = corners[(i + 1) % 4];
      const da = (a.x - P.x) * n.x + (a.y - P.y) * n.y;
      const db = (b.x - P.x) * n.x + (b.y - P.y) * n.y;
      if (da >= 0) poly.push(a);
      if ((da >= 0) !== (db >= 0)) { const t = da / (da - db); poly.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); }
    }
    mapBEl.style.clipPath = poly.length
      ? `polygon(${poly.map(pt => `${(pt.x / W * 100).toFixed(3)}% ${(pt.y / H * 100).toFixed(3)}%`).join(', ')})`
      : 'inset(0 0 0 100%)';
    // 握柄轨道：旋转到 angle，长度取线与可用竖带的交线段，中心落在弦中点
    const band = bandCache ||= measureBand();
    const { t0, t1 } = chord(P, d, W, band);
    const len = Math.max(0, t1 - t0), tm = (t0 + t1) / 2;
    const cx = P.x + d.x * tm, cy = P.y + d.y * tm;
    handle.style.left = `${cx}px`;
    handle.style.top = `${cy - len / 2}px`;
    handle.style.height = `${len}px`;
    handle.style.bottom = 'auto';
    handle.style.transform = angle ? `rotate(${angle}deg)` : '';
    if (grip.style.top && len >= 48) grip.style.top = `${Math.min(len - 24, Math.max(24, parseFloat(grip.style.top)))}px`;
    const pct = st.split * 100;
    handle.setAttribute('aria-valuenow', String(Math.round(pct)));
    handle.setAttribute('aria-valuetext', `分割位置 ${Math.round(pct)}%，分割角度 ${angle.toFixed(2)}°`);
    geom = { W, H, P, n, d, t0, len };
  }

  let angleTimer = null;
  function showAngle() {
    if (!geom) return;
    const gtop = parseFloat(grip.style.top) || geom.len * 0.7;
    const t = geom.t0 + Math.min(Math.max(gtop, 0), geom.len);
    const gx = geom.P.x + geom.d.x * t, gy = geom.P.y + geom.d.y * t;
    angleBadge.style.left = `${Math.min(geom.W - 110, Math.max(8, gx + geom.n.x * 34 + 12))}px`;
    angleBadge.style.top = `${Math.min(geom.H - 40, Math.max(8, gy - 16))}px`;
    angleBadge.querySelector('.swipe-angle-value').textContent = `${(app.state.compare.angle || 0).toFixed(2)}°`;
    angleBadge.classList.add('show');
    clearTimeout(angleTimer);
    angleTimer = setTimeout(() => angleBadge.classList.remove('show'), 1600);
  }
  function setAngle(deg) {
    app.state.compare.angle = Math.min(90, Math.max(-90, Math.round(deg * 100) / 100));
    applySplit();
    showAngle();
  }
  const refreshGeom = () => { bandCache = null; if (app.state.mode === 'compare') applySplit(); };
  window.addEventListener('resize', refreshGeom);
  // 移动端抽屉开合会改变握柄可用竖带（CSS :has 规则），需重算
  new MutationObserver(refreshGeom).observe(document.getElementById('context-card'), { attributes: true, attributeFilter: ['class'] });

  function updateLabels() {
    earlyLabel.textContent = app.releases[app.state.compare.earlyIdx].d;
    lateLabel.textContent = app.releases[app.state.compare.lateIdx].d;
    earlySel.value = app.state.compare.earlyIdx;
    lateSel.value = app.state.compare.lateIdx;
  }

  app.enterCompare = function ({ earlyIdx, lateIdx, center, zoom, pitch = 0, bearing = 0 } = {}) {
    if (app.state.mode === 'deeptime') app.exitDeepTime();
    cancelPendingFrame(); invalidate();
    const st = app.state.compare;
    if (earlyIdx != null) st.earlyIdx = earlyIdx;
    if (lateIdx != null) st.lateIdx = lateIdx;
    ensureMapB();
    app.state.mode = 'compare';
    document.getElementById('btn-compare').setAttribute('aria-pressed', 'true');
    app.refreshStopCard?.();
    app.setMeasure(false);
    document.getElementById('tool-measure').disabled = true;
    show(mapBEl); show(handle);
    show(document.getElementById('compare-controls'));
    app.timeline.hide();
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = null;
      if (app.state.mode !== 'compare') return;
      bandCache = null;
      app.mapB.resize();
      syncFrom(app.map, app.mapB);
      setMapRelease(app.map, app.releases[st.earlyIdx].n);
      setMapRelease(app.mapB, app.releases[st.lateIdx].n);
      updateLabels(); applySplit();
      if (center) flyTo(app.map, { coords: center, zoom, pitch, bearing, offset: subjectOffset() });
    });
  };

  app.exitCompare = function () {
    cancelPendingFrame();
    if (app.state.mode !== 'compare') return;
    invalidate();
    app.mapB?.stop();
    app.state.mode = 'explore';
    document.getElementById('btn-compare').setAttribute('aria-pressed', 'false');
    app.refreshStopCard?.();
    document.getElementById('tool-measure').disabled = false;
    hide(mapBEl); hide(handle);
    angleBadge.classList.remove('show');
    hide(document.getElementById('compare-controls'));
    app.timeline.show();
    app.setRelease(app.state.compare.lateIdx);
    app.map.resize();
  };

  app.setCompareEarly = function (idx) {
    invalidate();
    app.state.compare.earlyIdx = idx;
    setMapRelease(app.map, app.releases[idx].n);
    updateLabels();
  };
  app.setCompareLate = function (idx) {
    invalidate();
    app.state.compare.lateIdx = idx;
    if (app.mapB) setMapRelease(app.mapB, app.releases[idx].n);
    updateLabels();
  };

  earlySel.addEventListener('change', () => app.setCompareEarly(+earlySel.value));
  lateSel.addEventListener('change', () => app.setCompareLate(+lateSel.value));
  exitBtn.addEventListener('click', () => { app.pauseRoute?.(); app.exitCompare(); app.clearContext(); });

  // 滑杆拖动：沿分割线法线移动；Shift+拖动改为绕画面中心旋转分割角
  let dragging = false, rotating = false;
  const setDragging = on => { dragging = on; if (!on) rotating = false; handle.classList.toggle('dragging', on); };
  const pointerXY = e => { const r = wrap.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  function onMove(e) {
    if (!dragging || !geom) return;
    const pt = pointerXY(e);
    if (rotating) {
      const dx = pt.x - geom.W / 2, dy = pt.y - geom.H / 2;
      if (dx * dx + dy * dy < 64) return; // 太靠近中心时角度不稳定，忽略
      let deg = Math.atan2(-dx, dy) * 180 / Math.PI;
      if (deg > 90) deg -= 180;
      if (deg < -90) deg += 180;
      setAngle(deg);
      return;
    }
    const proj = (pt.x - geom.W / 2) * geom.n.x + (pt.y - geom.H / 2) * geom.n.y;
    app.state.compare.split = Math.min(0.98, Math.max(0.02, 0.5 + proj / geom.W));
    applySplit();
  }
  // 按压分割线任意位置：握柄在按压点浮现并即刻可拖（不再固定于线上某处）
  handle.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!geom) return;
    const pt = pointerXY(e);
    const t = (pt.x - geom.P.x) * geom.d.x + (pt.y - geom.P.y) * geom.d.y;
    grip.style.top = `${Math.min(geom.len - 24, Math.max(24, t - geom.t0))}px`;
    rotating = e.shiftKey;
    setDragging(true); handle.setPointerCapture(e.pointerId); e.preventDefault();
    if (rotating) showAngle();
  });
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', () => setDragging(false));
  window.addEventListener('pointercancel', () => setDragging(false));
  handle.addEventListener('lostpointercapture', () => setDragging(false));
  // 滚轮微调分割角：0.5°/格，Shift 精调 0.05°；双击恢复竖直
  handle.addEventListener('wheel', e => {
    if (app.state.mode !== 'compare') return;
    e.preventDefault();
    const step = e.shiftKey ? 0.05 : 0.5;
    setAngle((app.state.compare.angle || 0) + (e.deltaY > 0 ? step : -step));
  }, { passive: false });
  handle.addEventListener('dblclick', e => { e.preventDefault(); setAngle(0); });
  handle.addEventListener('keydown', e => {
    const step = e.shiftKey ? 0.1 : 1;
    if (['ArrowUp', 'ArrowDown', '0'].includes(e.key)) {
      e.preventDefault();
      if (e.key === 'ArrowUp') setAngle((app.state.compare.angle || 0) + step);
      else if (e.key === 'ArrowDown') setAngle((app.state.compare.angle || 0) - step);
      else setAngle(0);
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    if (e.key === 'ArrowLeft') app.state.compare.split = Math.max(0.02, app.state.compare.split - 0.03);
    if (e.key === 'ArrowRight') app.state.compare.split = Math.min(0.98, app.state.compare.split + 0.03);
    if (e.key === 'Home') app.state.compare.split = 0.02;
    if (e.key === 'End') app.state.compare.split = 0.98;
    applySplit();
  });

  app.compare = { applySplit, updateLabels, setAngle };
}