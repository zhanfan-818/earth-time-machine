import { createMap, setMapRelease, flyTo } from './map.js';
import { initTimeline } from './timeline.js';
import { initCompare } from './compare.js';
import { initTheaters } from './theaters.js';
import { initSearch } from './search.js';
import { initDiffScan } from './diffscan.js';
import { initAI } from './ai.js';
import { initRoutes } from './routes.js';
import { initMeasure } from './measure.js';
import { initPrefetch } from './prefetch.js';
import { initCardResize } from './cardresize.js';
import { initToolsDrag, initCompareDrag, initAiDrag } from './toolsdrag.js';
import { initDeepTime } from './deeptime.js';
import { initAgent } from './agent.js';
import { initVoice } from './voice.js';
import { loadCities } from './cities.js';
import { normalizeGazetteer, normalizeTheaters, normalizeRoutes } from './gcj.js';
import { initRotate, initWechatGate } from './rotate.js';
import { initNotebook } from './notebook.js';
import { el, show, hide, toast } from './ui.js';
import releasesData from './data/releases.json';
import theatersData from './data/theaters.json';
import routesData from './data/routes.json';
import gazetteerData from './data/gazetteer.json';
import sourcesData from './data/sources.json';
import './style.css';

const app = {
  releases: [], theaters: [], routes: [], gazetteer: [],
  theaterMeta: {}, routeMeta: {},
  map: null, mapB: null,
  state: {
    mode: 'explore',
    releaseIdx: 0,
    compare: { earlyIdx: 0, lateIdx: 0, split: 0.5, angle: 0 },
    activeTheater: null, activeRoute: null, follow: null, detailParent: null
  }
};
window.__app = app;

const NO_PADDING = { top: 0, right: 0, bottom: 0, left: 0 };
const MOBILE_BREAKPOINT = 860;
const INTRO_EXIT_MS = 1200;

function introPadding() {
  return window.innerWidth < MOBILE_BREAKPOINT
    ? { ...NO_PADDING, bottom: Math.round(window.innerHeight * 0.5) }
    : { ...NO_PADDING, left: Math.round(window.innerWidth * 0.42) };
}

function wireUI() {
  const tabs = [...document.querySelectorAll('.sidebar-tab')];
  const sidebar = document.getElementById('sidebar');
  const sidebarToggle = document.getElementById('sidebar-toggle');
  let autoCollapsed = false;
  document.querySelector('.sidebar-tabs').setAttribute('role', 'tablist');
  function selectTab(tab) {
    tabs.forEach(t => {
      const active = t === tab;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
      t.tabIndex = active ? 0 : -1;
    });
    document.querySelectorAll('.sidebar-panel').forEach(p => p.classList.toggle('hidden', p.id !== tab.dataset.panel));
    const shown = document.getElementById(tab.dataset.panel);
    if (shown) { shown.classList.remove('stagger'); void shown.offsetWidth; shown.classList.add('stagger'); }
  }
  tabs.forEach(tab => {
    tab.id = `tab-${tab.dataset.panel}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', tab.dataset.panel);
    const panel = document.getElementById(tab.dataset.panel);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', e => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const visible = tabs.filter(t => getComputedStyle(t).display !== 'none');
      const index = visible.indexOf(tab);
      const next = e.key === 'Home' ? visible[0] : e.key === 'End' ? visible.at(-1) : visible[(index + (e.key === 'ArrowRight' ? 1 : -1) + visible.length) % visible.length];
      next.click(); next.focus();
    });
  });
  selectTab(tabs.find(t => t.classList.contains('active')));
  const sourceList = document.getElementById('source-list');
  sourceList.appendChild(el('p', { class: 'anchor-hint', text: sourcesData.meta.note }));
  for (const [key, title] of [['imagery', '现代影像'], ['chronology', '年代与单位'], ['evolution', '生命演化'], ['paleogeography', '古地理模型']]) {
    sourceList.appendChild(el('h3', { text: title }));
    for (const source of sourcesData[key]) sourceList.appendChild(el('div', { class: 'source-entry' }, [
      el('a', { href: source.url, target: '_blank', rel: 'noopener noreferrer', text: source.title }),
      el('p', { text: source.scope }),
      el('small', { text: `查阅日期：${source.accessedAt}` })
    ]));
  }
  function syncSidebar() {
    const collapsed = sidebar.classList.contains('collapsed');
    if (collapsed && sidebar.contains(document.activeElement)) sidebarToggle.focus();
    sidebar.inert = collapsed;
    sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
  }
  function setSidebar(collapsed) { sidebar.classList.toggle('collapsed', collapsed); syncSidebar(); }
  new MutationObserver(syncSidebar).observe(sidebar, { attributes: true, attributeFilter: ['class'] });
  sidebarToggle.addEventListener('click', () => { autoCollapsed = false; setSidebar(!sidebar.classList.contains('collapsed')); });
  app.selectPanel = id => selectTab(tabs.find(t => t.dataset.panel === id));
  app.openPanel = id => { app.selectPanel(id); autoCollapsed = false; setSidebar(false); };
  app.enterFocus = () => { if (!sidebar.classList.contains('collapsed')) { setSidebar(true); autoCollapsed = true; } };
  app.leaveFocus = () => { if (autoCollapsed && window.innerWidth >= MOBILE_BREAKPOINT) setSidebar(false); autoCollapsed = false; };
  app.collapseSidebarOnMobile = () => { if (window.innerWidth < MOBILE_BREAKPOINT) setSidebar(true); };
  app.collapseSidebarOnMobile();
  syncSidebar();

  // 顶栏对比按钮
  document.getElementById('btn-compare').addEventListener('click', () => {
    if (app.state.mode === 'deeptime') return;
    if (app.state.mode === 'compare') { app.pauseRoute?.(); app.exitCompare(); app.clearContext(); return; }
    app.enterCompare({ earlyIdx: app.state.releaseIdx, lateIdx: app.releases.length - 1 });
    hide(document.getElementById('interaction-hint')); // 与对比提示同处底部中央，避免叠框
    // 触屏无 Shift/滚轮，旋转提示仅对精确指针设备给出，避免误导
    const rotateTip = matchMedia('(pointer: fine)').matches ? '；按住 Shift 拖动滑杆可旋转分割线，双击回正' : '';
    toast(`对比模式：拖动中间滑杆，左右对照两期影像${rotateTip}`, rotateTip ? 5600 : 3200);
  });

  // 工具
  document.getElementById('tool-measure').addEventListener('click', () => app.toggleMeasure());
  document.getElementById('tool-heatmap').addEventListener('click', () => app.toggleHeatmap());
  document.getElementById('tool-zoomin').addEventListener('click', () => app.map.zoomIn());
  document.getElementById('tool-zoomout').addEventListener('click', () => app.map.zoomOut());
  document.getElementById('tool-globe').addEventListener('click', () => {
    app.clearRouteState(); app.setMeasure(false);
    app.exitCompare(); app.clearContext();
    flyTo(app.map, { coords: [105, 32], zoom: 1.7 }, 2000);
  });
  document.getElementById('tool-help').addEventListener('click', () => app.openPanel('panel-about'));

  // 开场
  const intro = document.getElementById('intro');
  document.getElementById('stat-releases').textContent = app.releases.length;
  document.getElementById('stat-theaters').textContent = app.theaters.length;
  document.getElementById('stat-routes').textContent = app.routes.length;
  document.getElementById('intro-span').textContent =
    `${app.releases[0].d.slice(0, 4)} — ${app.releases[app.releases.length - 1].d.slice(0, 4)}`;
  // 开场时把地球让到文字栏之外；退场后回正（对比模式的双图同步要求主图无内边距）
  app.map.setPadding(introPadding());
  const introControls = [...document.querySelectorAll('.topbar, .sidebar-toggle, .timeline-bar, .tools, #agent-ball')];
  introControls.forEach(node => { node.inert = true; });
  sidebar.inert = true;
  function dismissIntro() {
    hide(intro);
    introControls.forEach(node => { node.inert = false; });
    syncSidebar();
    document.getElementById('sidebar-toggle').focus({ preventScroll: true });
  }
  document.getElementById('intro-start').addEventListener('click', () => {
    dismissIntro();
    app.map.easeTo({ padding: NO_PADDING, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : INTRO_EXIT_MS });
    show(document.getElementById('interaction-hint'));
    app.agentIntroduce?.();
  });
  document.getElementById('intro-deeptime').addEventListener('click', () => {
    dismissIntro();
    app.map.setPadding(NO_PADDING);
    app.enterDeepTime();
    app.agentIntroduce?.();
  });
  const hint = document.getElementById('interaction-hint');
  hint.querySelector('button').addEventListener('click', () => hide(hint));
  app.map.on('dragstart', () => hide(hint));
  document.getElementById('timeline-bar').addEventListener('input', () => hide(hint));
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (app.closeAgentOverlay?.()) return;
    if (!document.getElementById('ai-panel').classList.contains('hidden')) { app.cancelAI(); return; }
    if (e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (app.state.follow) app.exitFollow();
    else if (app.state.mode === 'compare') { app.pauseRoute?.(); app.exitCompare(); app.clearContext(); }
    else if (app.state.mode === 'deeptime') app.exitDeepTime();
  });
}

function initMapStatus() {
  const panel = document.getElementById('map-status');
  const text = document.getElementById('map-status-text');
  const retry = document.getElementById('map-retry');
  const failures = new Set();
  let updateTimer = null;
  function update() {
    clearTimeout(updateTimer);
    const maps = app.state.mode === 'compare' ? [app.map, app.mapB].filter(Boolean) : [app.map];
    const failed = maps.some(map => failures.has(map));
    const pending = maps.some(map => !map.isStyleLoaded() || !map.areTilesLoaded());
    if (navigator.onLine && !failed && !pending) { hide(panel); return; }
    text.textContent = !navigator.onLine ? '网络已离线；已缓存内容仍可阅读，深时素材为本地图像。' : failed ? '部分影像未能加载；可重试，或调整缩放与版本。' : '正在载入影像，保留已加载画面…';
    retry.classList.toggle('hidden', navigator.onLine && !failed);
    panel.classList.toggle('error', failed || !navigator.onLine);
    show(panel);
  }
  const schedule = () => { clearTimeout(updateTimer); updateTimer = setTimeout(update, 180); };
  app.watchMap = map => {
    map.on('sourcedataloading', schedule);
    map.on('sourcedata', schedule);
    map.on('idle', schedule);
    map.on('movestart', () => { failures.delete(map); schedule(); });
    map.on('error', event => {
      if (event.sourceId?.startsWith('paleo-')) return;
      failures.add(map); schedule();
    });
    map.on('webglcontextlost', () => { text.textContent = '图形上下文中断，浏览器正在尝试恢复；若持续无画面，请刷新页面。'; show(panel); });
    map.on('webglcontextrestored', schedule);
  };
  retry.addEventListener('click', () => {
    failures.clear();
    for (const map of [app.map, app.state.mode === 'compare' && app.mapB].filter(Boolean)) {
      for (const id of ['wayback', 'wayback-base']) {
        const source = map.getSource(id);
        if (source) source.setTiles([...source.tiles]);
      }
    }
    update();
  });
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  app.watchMap(app.map);
  update();
}

function boot() {
  try {
    const releases = releasesData;
    app.releases = releases;
    app.theaters = normalizeTheaters(theatersData.theaters); app.theaterMeta = theatersData.meta;
    app.routes = normalizeRoutes(routesData.routes); app.routeMeta = routesData.meta;
    app.gazetteer = normalizeGazetteer(gazetteerData.places);
    loadCities(); // 后台预热离线索引：千问球报出中小城市时先查本地，再兜底 Photon
    app.state.releaseIdx = releases.length - 1;
    app.state.compare.lateIdx = releases.length - 1;

    app.setRelease = idx => {
      if (app.state.releaseIdx !== idx) { app.invalidateAnalysis?.(); app.cancelAI?.(); }
      app.state.releaseIdx = idx;
      setMapRelease(app.map, releases[idx].n);
      app.timeline.sync();
    };

    app.map = createMap('map', releases[app.state.releaseIdx].n, { center: [105, 32], zoom: 1.6 });

    initTimeline(app);
    initCompare(app);
    initTheaters(app);
    initSearch(app);
    initDiffScan(app);
    initAI(app);
    initRoutes(app);
    initMeasure(app);
    initPrefetch(app);
    initCardResize();
    initToolsDrag();
    initCompareDrag();
    initAiDrag();
    initDeepTime(app);
    initAgent(app);
    initVoice(app);
    initRotate();
    initWechatGate();
    wireUI();
    initMapStatus();
    initNotebook(app);

    // 交互外壳就绪即收起加载遮罩；影像在开场幕布后渐进流式加载，不再等全部瓦片
    document.getElementById('loading').classList.add('hidden');
    app.map.on('load', () => {
      document.getElementById('loading').classList.add('hidden');
    });
  } catch (e) {
    const loading = document.getElementById('loading');
    loading.classList.add('error');
    loading.replaceChildren(
      el('p', { text: '地球未能启动。请确认浏览器支持 WebGL，并刷新重试。' }),
      el('button', { class: 'btn', text: '刷新页面', onclick: () => location.reload() })
    );
    show(loading);
    console.error(e);
  }
}

boot();