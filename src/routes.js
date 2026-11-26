import { greatCircle, flyTo, fitBounds, haversine, subjectOffset } from './map.js';
import { el, show, hide, toast, pad2 } from './ui.js';
import { markerFor } from './glyphs.js';
import { createVoyager } from './voyager.js';

const SEA_ROUTES = new Set(['zheng-he', 'magellan', 'titanic', 'columbus']);
const SEGMENTS_PER_LEG = 48;
const COMPARE_FLIGHT_MS = 2600;
const PLAIN_FLIGHT_MS = 2000;
const TRAIL_UPDATE_MS = 50;
const AUTO_ADVANCE_MS = 9000;
const HOME_VIEW = { coords: [105, 32], zoom: 1.7 };

// "展开细读"按钮图标：放大镜内含 +，示意再放大一步、分段展开
const DETAIL_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.4 15.4 21 21M10.5 7.6v5.8M7.6 10.5h5.8"/></svg>';

// 经度连续化：跨越 ±180° 时不让线段绕地球一圈
function unwrap(coords) {
  const out = [];
  for (const [lon, lat] of coords) {
    if (!out.length) { out.push([lon, lat]); continue; }
    const prevLon = out[out.length - 1][0];
    out.push([lon + Math.round((prevLon - lon) / 360) * 360, lat]);
  }
  return out;
}

// 航线折线，以及每个停靠点在折线上的顶点序号
function buildPath(route) {
  if (route.waypoints) {
    const coords = unwrap(route.waypoints);
    let from = 0;
    const stopIndex = route.stops.map(stop => {
      let best = from;
      for (let i = from; i < coords.length; i++) {
        if (haversine(coords[i], stop.coords) < haversine(coords[best], stop.coords)) best = i;
      }
      from = best;
      return best;
    });
    return { coords, stopIndex };
  }
  if (!SEA_ROUTES.has(route.id)) {
    return { coords: unwrap(route.stops.map(s => s.coords)), stopIndex: route.stops.map((_, i) => i) };
  }
  const coords = [route.stops[0].coords];
  const stopIndex = [0];
  for (let i = 0; i < route.stops.length - 1; i++) {
    coords.push(...greatCircle(route.stops[i].coords, route.stops[i + 1].coords, SEGMENTS_PER_LEG).slice(1));
    stopIndex.push(coords.length - 1);
  }
  return { coords: unwrap(coords), stopIndex };
}

function buildJourney(route) {
  const { coords, stopIndex } = buildPath(route);
  const cumulative = [0];
  for (let i = 1; i < coords.length; i++) cumulative.push(cumulative[i - 1] + haversine(coords[i - 1], coords[i]));
  return { coords, cumulative, stopDistance: stopIndex.map(i => cumulative[i]) };
}

// 折线上距起点 distance 处的坐标，以及到该处为止的已走线段
function along(journey, distance) {
  const { coords, cumulative } = journey;
  let i = 1;
  while (i < coords.length - 1 && cumulative[i] < distance) i++;
  const span = cumulative[i] - cumulative[i - 1];
  const f = span > 0 ? Math.min(1, Math.max(0, (distance - cumulative[i - 1]) / span)) : 0;
  const a = coords[i - 1], b = coords[i];
  const point = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  return { point, trail: [...coords.slice(0, i), point] };
}

const lineFeature = coordinates => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } });
const stopsCollection = route => ({
  type: 'FeatureCollection',
  features: route.stops.map((s, i) => ({ type: 'Feature', properties: { idx: i, name: s.name }, geometry: { type: 'Point', coordinates: s.coords } }))
});
const easeInOut = t => (t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2);
const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function learningNodes(learning) {
  return Object.entries({ observe: '观察', evidence: '证据', caution: '判读边界', question: '思考问题' })
    .filter(([key]) => learning?.[key])
    .map(([key, label]) => el('p', { class: 'anchor-text', text: `${label}：${[].concat(learning[key]).join('；')}` }));
}

export function initRoutes(app) {
  const listEl = document.getElementById('route-list');
  const card = document.getElementById('context-card');
  const controls = document.getElementById('route-controls');
  const progress = document.getElementById('route-progress');
  const prevBtn = document.getElementById('route-prev');
  const nextBtn = document.getElementById('route-next');
  const playBtn = document.getElementById('route-play');
  const exitBtn = document.getElementById('route-exit');
  const voyager = createVoyager(app);
  // 精彩停靠点的"细读"子航线：把该站的 chapters 合成一条嵌套航线，复用全部跟随/描迹/对比机制
  const detailById = {};
  const routeById = id => app.routes.find(x => x.id === id) || detailById[id];
  function detailRouteFor(route, stopIdx) {
    const id = `${route.id}#c${stopIdx}`;
    if (!detailById[id]) {
      const s = route.stops[stopIdx];
      detailById[id] = { id, baseId: route.id, name: s.name, nameEn: route.nameEn, period: s.year, color: route.color, grade: 'full', learning: s.learning, stops: s.chapters };
    }
    return detailById[id];
  }

  document.querySelector('.sidebar-tab[data-panel="panel-routes"]').dataset.count = app.routes.length;
  for (const r of app.routes) {
    const marker = markerFor(r.id);
    const item = el('button', { class: 'route-item', 'data-id': r.id }, [
      el('span', { class: 'route-glyph', style: `color:${r.color}`, title: marker.label, html: marker.glyph }),
      el('span', { class: 'route-meta' }, [
        el('span', { class: 'route-name' }, [r.name, r.flagship ? el('span', { class: 'route-flag', text: '旗舰' }) : null]),
        el('span', { class: 'route-grade', text: r.grade === 'full' ? '完整级 · 逐站今昔对比' : '轻量级 · 球面航行+港口对比' })
      ]),
      el('span', { class: 'route-count', text: `${r.stops.length} 站` })
    ]);
    item.addEventListener('click', () => app.showRoute(r.id));
    listEl.appendChild(item);
  }

  // ---- 航线图层与行进标记 ----
  let journey = null;
  let currentRoute = null;
  let travelled = 0;
  let travelFrame = null;

  function stopTravel() { if (travelFrame) cancelAnimationFrame(travelFrame); travelFrame = null; }

  // 航线图层要同时出现在左（早期）右（晚期）两张对比地图上，右图由 compare.js 懒创建
  function routeMaps() { return app.mapB ? [app.map, app.mapB] : [app.map]; }

  // 把当前航线（虚线全程 + 已走实线 + 停靠点）画到指定地图；右图样式未就绪时等 load 再画
  function paintRoute(map) {
    if (!currentRoute || !journey || map.getSource('route')) return;
    const route = currentRoute;
    map.addSource('route', { type: 'geojson', data: lineFeature(journey.coords) });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', paint: { 'line-color': route.color, 'line-width': 2, 'line-dasharray': [2, 2] } });
    map.addSource('route-done', { type: 'geojson', data: lineFeature([journey.coords[0], journey.coords[0]]) });
    map.addLayer({ id: 'route-done', type: 'line', source: 'route-done', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': route.color, 'line-width': 3 } });
    map.addSource('route-stops', { type: 'geojson', data: stopsCollection(route) });
    map.addLayer({ id: 'route-stops', type: 'circle', source: 'route-stops', paint: { 'circle-radius': 5, 'circle-color': '#05070b', 'circle-stroke-color': route.color, 'circle-stroke-width': 2 } });
    const { trail } = along(journey, travelled);
    map.getSource('route-done').setData(lineFeature(trail.length > 1 ? trail : [trail[0], trail[0]]));
  }
  const pendingMirrors = new Map();
  function ensureRouteOnMap(map) {
    if (!map || !currentRoute || !journey) return;
    // 主图已 load；右图只等首次 load，不以瓦片重载期间的 isStyleLoaded() 判断。
    if (map === app.map || app.mapBLoaded) paintRoute(map);
    else if (!pendingMirrors.has(map)) {
      const session = journey;
      const loaded = () => {
        if (pendingMirrors.get(map) === loaded) pendingMirrors.delete(map);
        if (journey === session) paintRoute(map);
      };
      pendingMirrors.set(map, loaded);
      map.once('load', loaded);
    }
  }
  // compare.js 新建右图后调用：把当前航线镜像过去
  app.mirrorRouteToMapB = () => { if (app.mapB) ensureRouteOnMap(app.mapB); };

  function clearRouteLayers() {
    stopAuto();
    dropPendingKick();
    for (const [map, loaded] of pendingMirrors) map.off('load', loaded);
    pendingMirrors.clear();
    stopTravel();
    voyager.hide();
    journey = null;
    currentRoute = null;
    for (const map of routeMaps()) {
      for (const id of ['route-line', 'route-done', 'route-stops']) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of ['route', 'route-done', 'route-stops']) if (map.getSource(id)) map.removeSource(id);
    }
  }

  function placeAt(distance) {
    travelled = distance;
    const { point, trail } = along(journey, distance);
    voyager.moveTo(point);
    return trail;
  }
  function setTrail(trail) {
    const data = lineFeature(trail.length > 1 ? trail : [trail[0], trail[0]]);
    for (const map of routeMaps()) {
      const source = map.getSource('route-done');
      if (source) source.setData(data);
    }
  }

  function drawRoute(route, startIdx = 0) {
    clearRouteLayers();
    currentRoute = route;
    journey = buildJourney(route);
    travelled = journey.stopDistance[startIdx];
    for (const map of routeMaps()) ensureRouteOnMap(map);
    const { point } = along(journey, travelled);
    voyager.show(markerFor(route.baseId || route.id), route.color, point);
  }

  // 标记沿航线走到指定停靠点，已走过的路段同步描实
  function travelTo(stopIdx, duration) {
    stopTravel();
    const from = travelled, to = journey.stopDistance[stopIdx];
    if (from === to || prefersReducedMotion()) { setTrail(placeAt(to)); return; }
    const started = performance.now();
    let lastTrailAt = 0;
    const step = now => {
      const t = Math.min(1, (now - started) / duration);
      const trail = placeAt(from + (to - from) * easeInOut(t));
      if (t === 1 || now - lastTrailAt >= TRAIL_UPDATE_MS) { setTrail(trail); lastTrailAt = now; }
      travelFrame = t < 1 ? requestAnimationFrame(step) : null;
    };
    travelFrame = requestAnimationFrame(step);
  }

  app.map.on('click', 'route-stops', e => {
    const idx = e.features[0].properties.idx;
    if (app.state.follow) gotoStop(idx);
    else if (app.state.activeRoute) app.startFollow(app.state.activeRoute, idx);
  });
  app.map.on('mouseenter', 'route-stops', () => { app.map.getCanvas().style.cursor = 'pointer'; });
  app.map.on('mouseleave', 'route-stops', () => { app.map.getCanvas().style.cursor = ''; });

  // 总览时让整条航线落在面板之外（仅用于本次取景，不改变地图常驻内边距）
  function overviewPadding() {
    const isMobile = window.innerWidth < 860;
    return isMobile
      ? { top: 130, bottom: Math.round(window.innerHeight * 0.5), left: 36, right: 36 }
      : { top: 130, bottom: 140, left: 90, right: 440 };
  }

  function overview(route) {
    const pts = route.waypoints || route.stops.map(s => s.coords);
    const lons = pts.map(p => p[0]), lats = pts.map(p => p[1]);
    const w = Math.max(...lons) - Math.min(...lons), h = Math.max(...lats) - Math.min(...lats);
    if (w > 200 || h > 110) {
      // 环球尺度的航线一屏装不下：从出发港看起，标记就在那里
      const cy = (Math.max(...lats) + Math.min(...lats)) / 2;
      flyTo(app.map, { coords: [route.stops[0].coords[0], cy], zoom: HOME_VIEW.zoom }, 2200);
    } else {
      fitBounds(app.map, [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], overviewPadding(), 2200);
    }
  }

  // 预加载需要预热的 Wayback 期号：对比点位预热最早+最新两期，普通点位预热当前所选期
  const relsFor = s => s.compare
    ? [app.releases[0].n, app.releases[app.releases.length - 1].n]
    : [app.releases[app.state.releaseIdx].n];

  // 仅在地图空闲（当前视图瓦片已加载、无动画）时才预热，绝不抢占正在进行的飞行/当前视图。
  // 同一时刻只保留一个待触发的 idle 回调，避免快速连点堆积监听器或退出后误触发。
  let pendingKick = null;
  function dropPendingKick() { if (pendingKick) { app.map.off('idle', pendingKick); pendingKick = null; } }
  function prefetchWhenIdle(stop, rels) {
    dropPendingKick();
    const kick = () => { pendingKick = null; app.prefetchStop(stop, rels); };
    if (app.map.areTilesLoaded() && !app.map.isMoving()) kick();
    else { pendingKick = kick; app.map.once('idle', kick); }
  }

  app.showRoute = function (id) {
    const r = routeById(id);
    if (!r) return;
    if (app.state.mode === 'deeptime') app.exitDeepTime();
    stopAuto();
    app.state.follow = null;
    app.state.detailParent = null;
    hide(controls);
    app.exitCompare(); app.clearContext();
    app.setMeasure?.(false);
    app.state.activeRoute = id; app.state.activeTheater = null;
    document.querySelectorAll('.route-item').forEach(n => n.classList.toggle('active', n.dataset.id === id));
    document.querySelectorAll('.theater-item').forEach(n => n.classList.remove('active'));
    drawRoute(r);
    overview(r);
    renderRouteCard(r);
    show(card);
    app.enterFocus();
    app.beginPrefetchSession();
    prefetchWhenIdle(r.stops[0], relsFor(r.stops[0]));
  };

  function cardHead(kicker, title, sub) {
    return el('div', { class: 'card-head' }, [
      el('div', {}, [
        el('div', { class: 'card-kicker', text: kicker }),
        el('div', { class: 'card-title', text: title }),
        el('div', { class: 'card-sub', text: sub })
      ]),
      el('button', { class: 'card-close', title: '关闭', 'aria-label': '关闭', html: '&times;', onclick: () => app.exitFollow() })
    ]);
  }

  function renderRouteCard(r) {
    card.innerHTML = '';
    card.appendChild(cardHead('传奇航线 · 复原示意', r.name, `${r.nameEn} · ${r.period}`));
    card.appendChild(el('p', { class: 'card-narration', text: r.summary }));
    card.append(...learningNodes(r.learning));
    card.appendChild(el('div', { class: 'route-badge', style: `border-color:${r.color};color:${r.color}`, text: r.grade === 'full' ? '完整级 · 停靠点今昔对比（手动开启）' : '轻量级 · 球面航行 + 主要港口对比（手动开启）' }));
    card.appendChild(el('button', { class: 'btn btn-primary btn-block', text: `跟随${markerFor(r.id).label}出发`, onclick: () => app.startFollow(r.id) }));
    const stops = el('div', { class: 'route-stop-list' });
    r.stops.forEach((s, i) => {
      stops.appendChild(el('button', { class: 'route-stop-link', onclick: () => app.startFollow(r.id, i) }, [
        el('span', { class: 'item-idx', text: pad2(i + 1) }),
        el('span', { text: s.name }),
        el('span', { class: 'stop-year', text: String(s.year) })
      ]));
    });
    card.appendChild(stops);
    card.appendChild(el('div', { class: 'card-note', text: '航线为公开史料复原示意，非精确历史轨迹。叙事年代不同于现代底图版本年代；版本日期为发布日期，不是拍摄日期。' }));
  }

  // ---- 跟随航行 ----
  let autoTimer = null;
  function stopAuto() { clearTimeout(autoTimer); autoTimer = null; playBtn.innerHTML = '&#9654;'; playBtn.classList.remove('playing'); }

  app.startFollow = function (id, startIdx = 0) {
    const r = routeById(id);
    if (!r) return;
    // enterDetail 刚写入的父站必须跨清理保留；普通入口不能继承旧细读的返回地址。
    const parent = app.state.detailParent;
    const detailParent = parent && id === `${parent.routeId}#c${parent.idx}` ? parent : null;
    if (app.state.mode === 'deeptime') app.exitDeepTime();
    stopAuto();
    dropPendingKick();
    app.clearContext();
    app.setMeasure?.(false);
    app.state.detailParent = detailParent;
    startIdx = Math.max(0, Math.min(r.stops.length - 1, Number.isFinite(+startIdx) ? Math.trunc(+startIdx) : 0));
    app.state.activeRoute = id;
    app.state.activeTheater = null;
    document.querySelectorAll('.route-item').forEach(n => n.classList.toggle('active', n.dataset.id === (r.baseId || id)));
    app.state.follow = { routeId: id, idx: startIdx };
    drawRoute(r, startIdx);
    show(controls);
    app.enterFocus();
    app.beginPrefetchSession();
    gotoStop(startIdx);
  };

  // 从主航线某站再放大一步，进入该站的分段细读；记住父站以便原路返回
  app.enterDetail = function (routeId, stopIdx) {
    const r = routeById(routeId);
    const s = r && r.stops[stopIdx];
    if (!s || !s.chapters || !s.chapters.length) return;
    const detail = detailRouteFor(r, stopIdx);
    app.state.detailParent = { routeId, idx: stopIdx };
    app.startFollow(detail.id, 0);
  };

  function gotoStop(idx, { keepAuto = false } = {}) {
    if (!keepAuto) stopAuto();
    const f = app.state.follow;
    if (!f) return;
    const r = routeById(f.routeId);
    app.invalidateAnalysis?.();
    app.cancelAI?.();
    app.setMeasure?.(false);
    f.idx = Math.max(0, Math.min(r.stops.length - 1, idx));
    const s = r.stops[f.idx];
    progress.textContent = `${r.name} · 第 ${f.idx + 1}/${r.stops.length} ${r.baseId ? '段' : '站'}`;

    // 进入停靠点绝不自动切入对比：仅当用户已手动开启对比且该站有对比数据时保持对比
    const keepCompare = s.compare && app.state.mode === 'compare';
    if (keepCompare) {
      const earlyIdx = 0, lateIdx = app.releases.length - 1;
      app.enterCompare({ earlyIdx, lateIdx, center: s.coords, zoom: s.zoom });
    } else {
      app.exitCompare();
      flyTo(app.map, { coords: s.coords, zoom: s.zoom, offset: subjectOffset() }, PLAIN_FLIGHT_MS);
    }
    travelTo(f.idx, keepCompare ? COMPARE_FLIGHT_MS : PLAIN_FLIGHT_MS);
    renderStopCard(r, f.idx);
    show(card);

    // 当前站影像空闲后预加载下一站，跳转时命中缓存
    const nextStop = r.stops[f.idx + 1];
    if (nextStop) prefetchWhenIdle(nextStop, relsFor(nextStop));
    else dropPendingKick();
  }

  function renderStopCard(r, idx) {
    const s = r.stops[idx];
    const isDetail = !!r.baseId;
    const unit = isDetail ? '段' : '站';
    const isLast = idx === r.stops.length - 1;
    card.innerHTML = '';
    card.appendChild(cardHead(
      isDetail ? `细读 · 第 ${pad2(idx + 1)} / ${pad2(r.stops.length)} 段` : `${r.name} · 第 ${pad2(idx + 1)} / ${pad2(r.stops.length)} 站`,
      s.name, String(s.year)
    ));
    if (isDetail) {
      card.appendChild(el('div', { class: 'route-badge', style: `border-color:${r.color};color:${r.color}`, text: `${r.name} · 分段复原示意` }));
    }
    // 行程条：每站（段）一格，走过的描实，可点选跳转
    card.appendChild(el('div', { class: 'journey', style: `--route-color:${r.color}`, role: 'group', 'aria-label': '行程进度' }, r.stops.map((stop, i) =>
      el('button', {
        class: `journey-stop${i < idx ? ' done' : ''}${i === idx ? ' current' : ''}`,
        title: `${pad2(i + 1)} ${stop.name}`, 'aria-label': `第 ${i + 1} ${unit}：${stop.name}`,
        onclick: () => gotoStop(i)
      })
    )));
    card.appendChild(el('p', { class: 'card-narration', text: s.story }));
    card.append(...learningNodes(r.learning), ...learningNodes(s.learning));
    const actions = [];
    if (s.compare) actions.push(el('button', {
      class: 'btn',
      text: app.state.mode === 'compare' ? '退出对比' : '今昔对比',
      'aria-pressed': String(app.state.mode === 'compare'),
      onclick: () => {
        if (app.state.mode === 'compare') app.exitCompare();
        else app.enterCompare({ earlyIdx: 0, lateIdx: app.releases.length - 1, center: s.coords, zoom: s.zoom });
        renderStopCard(r, idx);
      }
    }));
    if (s.compare) actions.push(el('button', { class: 'btn', text: 'AI 解说', onclick: () => app.aiCommentary() }));
    if (isDetail && !isLast) actions.push(el('button', { class: 'btn', text: '返回主航线', onclick: () => app.exitFollow() }));
    if (actions.length) card.appendChild(el('div', { class: 'card-actions' }, actions));
    card.appendChild(el('div', { class: 'card-note', text: (s.compare ? '手动开启今昔对比后，同步该地最早 vs 最新现代影像版本，拖动滑杆查看变化。' : '本站以单期现代底图定位，历史轨迹为复原示意。') + '叙事年代不代表影像年代；版本日期为发布日期，不是拍摄日期。' }));
    // 精彩停靠点：再放大一步，展开成分段细读
    if (s.chapters && s.chapters.length) {
      card.appendChild(el('button', {
        class: 'btn btn-block btn-detail',
        html: `${DETAIL_ICON}<span>展开细读 · ${s.chapters.length} 段</span>`,
        onclick: () => app.enterDetail(r.id, idx)
      }));
    }
    card.appendChild(isLast
      ? el('button', { class: 'btn btn-primary btn-block', text: isDetail ? '返回主航线' : '结束航行', onclick: () => app.exitFollow() })
      : el('button', { class: 'btn btn-primary btn-block', text: `前往下一${unit}：${r.stops[idx + 1].name}`, onclick: () => next() }));
  }

  // 顶栏/快捷键等外部入口切换对比时，同步停靠卡上的对比开关文案
  app.refreshStopCard = function () {
    const f = app.state.follow;
    if (f) renderStopCard(routeById(f.routeId), f.idx);
  };

  // 返回是否确实前进了一站（段）
  function next({ keepAuto = false } = {}) {
    if (!keepAuto) stopAuto();
    if (!app.state.follow) return false;
    const r = routeById(app.state.follow.routeId);
    if (app.state.follow.idx >= r.stops.length - 1) { toast(r.baseId ? '细读结束，可返回主航线' : '已到达终点，航行结束'); stopAuto(); return false; }
    gotoStop(app.state.follow.idx + 1, { keepAuto });
    return true;
  }
  function prev() { if (app.state.follow) gotoStop(app.state.follow.idx - 1); }

  // UI 退出对比只暂停自动链，不丢失跟随站点及前后导航。
  app.pauseRoute = function () {
    stopAuto();
    stopTravel();
    dropPendingKick();
    if (app.state.follow || app.state.activeRoute) app.cancelPrefetch();
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) app.pauseRoute(); });
  window.addEventListener('pagehide', () => app.pauseRoute());

  app.exitFollow = function () {
    stopAuto();
    const parent = app.state.detailParent;
    app.state.follow = null;
    app.state.activeRoute = null;
    app.state.detailParent = null;
    hide(controls);
    dropPendingKick();
    app.cancelPrefetch();
    // 返回父站时保留用户手动开启的对比；彻底退出航行才回到单图
    const parentStop = parent && routeById(parent.routeId)?.stops[parent.idx];
    if (!(parentStop?.compare && app.state.mode === 'compare')) app.exitCompare();
    app.clearContext();
    clearRouteLayers();
    // 细读子航线：原路返回父站，而不是直接退出到全球视图
    if (parent) {
      app.state.detailParent = null;
      app.startFollow(parent.routeId, parent.idx);
      return;
    }
    document.querySelectorAll('.route-item').forEach(n => n.classList.remove('active'));
    flyTo(app.map, HOME_VIEW, PLAIN_FLIGHT_MS);
  };

  prevBtn.addEventListener('click', () => prev());
  nextBtn.addEventListener('click', () => next());
  exitBtn.addEventListener('click', () => app.exitFollow());
  playBtn.addEventListener('click', () => {
    if (autoTimer) { stopAuto(); return; }
    if (!app.state.follow || document.hidden) return;
    playBtn.innerHTML = '&#10074;&#10074;'; playBtn.classList.add('playing');
    const tick = () => { autoTimer = setTimeout(() => {
      if (!document.hidden && app.state.follow && next({ keepAuto: true })) tick();
      else stopAuto();
    }, AUTO_ADVANCE_MS); };
    tick();
  });

  app.routesUI = { clearRouteLayers };

  app.clearRouteState = function () {
    stopAuto();
    const hadRoute = app.state.follow || app.state.activeRoute;
    app.state.follow = null;
    app.state.activeRoute = null;
    app.state.detailParent = null;
    hide(controls);
    // 仅在确有航线时取消其预加载链，避免误伤剧场悬停刚开始的预热
    if (hadRoute) { dropPendingKick(); app.cancelPrefetch(); }
    clearRouteLayers();
    document.querySelectorAll('.route-item').forEach(n => n.classList.remove('active'));
  };
}
