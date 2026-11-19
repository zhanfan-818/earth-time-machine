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
import { initToolsDrag, initCompareDrag } from './toolsdrag.js';
import { initDeepTime } from './deeptime.js';
import { el, show, hide, toast } from './ui.js';
import releasesData from './data/releases.json';
import theatersData from './data/theaters.json';
import routesData from './data/routes.json';
import gazetteerData from './data/gazetteer.json';
import './style.css';

const app = {
  releases: [], theaters: [], routes: [], gazetteer: [],
  theaterMeta: {}, routeMeta: {},
  map: null, mapB: null,
  state: {
    mode: 'explore',
    releaseIdx: 0,
    compare: { earlyIdx: 0, lateIdx: 0, split: 0.5 },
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
  // 侧栏标签
  const tabs = document.querySelectorAll('.sidebar-tab');
  tabs.forEach(tab => tab.addEventListener('click', () => {
    tabs.forEach(t => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.sidebar-panel').forEach(p => p.classList.toggle('hidden', p.id !== tab.dataset.panel));
  }));

  const sidebar = document.getElementById('sidebar');
  // 进入剧场/航行/搜索结果后目录自动收起，把画面让给影像；离开时恢复
  let autoCollapsed = false;
  document.getElementById('sidebar-toggle').addEventListener('click', () => {
    autoCollapsed = false;
    sidebar.classList.toggle('collapsed');
  });
  app.enterFocus = () => {
    if (sidebar.classList.contains('collapsed')) return;
    sidebar.classList.add('collapsed');
    autoCollapsed = true;
  };
  app.leaveFocus = () => {
    if (autoCollapsed && window.innerWidth >= MOBILE_BREAKPOINT) sidebar.classList.remove('collapsed');
    autoCollapsed = false;
  };
  app.collapseSidebarOnMobile = () => { if (window.innerWidth < MOBILE_BREAKPOINT) sidebar.classList.add('collapsed'); };
  // 手机端目录是覆盖层，默认收起，把首屏留给地球
  app.collapseSidebarOnMobile();

  // 顶栏对比按钮
  document.getElementById('btn-compare').addEventListener('click', () => {
    if (app.state.mode === 'deeptime') return;
    if (app.state.mode === 'compare') { app.exitCompare(); app.clearContext(); return; }
    app.enterCompare({ earlyIdx: app.state.releaseIdx, lateIdx: app.releases.length - 1 });
    toast('对比模式：拖动中间滑杆，左右对照两期影像');
  });

  // 工具
  document.getElementById('tool-measure').addEventListener('click', () => app.toggleMeasure());
  document.getElementById('tool-heatmap').addEventListener('click', async () => {
    const on = await app.toggleHeatmap();
    document.getElementById('tool-heatmap').classList.toggle('active', on);
  });
  document.getElementById('tool-zoomin').addEventListener('click', () => app.map.zoomIn());
  document.getElementById('tool-zoomout').addEventListener('click', () => app.map.zoomOut());
  document.getElementById('tool-globe').addEventListener('click', () => {
    if (app.state.mode === 'deeptime') { app.map.easeTo({ center: [10, 15], zoom: 1.35, pitch: 0, duration: 1200 }); return; }
    if (app.state.follow) app.exitFollow();
    else { app.exitCompare(); app.clearContext(); flyTo(app.map, { coords: [105, 32], zoom: 1.7 }, 2000); }
  });
  document.getElementById('tool-help').addEventListener('click', () => {
    document.querySelector('.sidebar-tab[data-panel="panel-about"]').click();
    autoCollapsed = false;
    sidebar.classList.remove('collapsed');
  });

  // 开场
  const intro = document.getElementById('intro');
  document.getElementById('stat-releases').textContent = app.releases.length;
  document.getElementById('stat-theaters').textContent = app.theaters.length;
  document.getElementById('stat-routes').textContent = app.routes.length;
  document.getElementById('intro-span').textContent =
    `${app.releases[0].d.slice(0, 4)} — ${app.releases[app.releases.length - 1].d.slice(0, 4)}`;
  // 开场时把地球让到文字栏之外；退场后回正（对比模式的双图同步要求主图无内边距）
  app.map.setPadding(introPadding());
  document.getElementById('intro-start').addEventListener('click', () => {
    hide(intro);
    app.map.easeTo({ padding: NO_PADDING, duration: INTRO_EXIT_MS });
  });
  document.getElementById('intro-deeptime').addEventListener('click', () => {
    hide(intro);
    app.map.setPadding(NO_PADDING);
    app.enterDeepTime();
  });

  // 键盘
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (app.state.follow) app.exitFollow();
      else if (app.state.mode === 'compare') { app.exitCompare(); app.clearContext(); }
      else if (app.state.mode === 'deeptime') app.exitDeepTime();
    }
  });
}

function boot() {
  try {
    const releases = releasesData;
    app.releases = releases;
    app.theaters = theatersData.theaters; app.theaterMeta = theatersData.meta;
    app.routes = routesData.routes; app.routeMeta = routesData.meta;
    app.gazetteer = gazetteerData.places;
    app.state.releaseIdx = releases.length - 1;
    app.state.compare.lateIdx = releases.length - 1;

    app.setRelease = idx => {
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
    initDeepTime(app);
    wireUI();

    // 交互外壳就绪即收起加载遮罩；影像在开场幕布后渐进流式加载，不再等全部瓦片
    document.getElementById('loading').classList.add('hidden');
    app.map.on('load', () => {
      document.getElementById('loading').classList.add('hidden');
    });
  } catch (e) {
    document.getElementById('loading').textContent = '加载失败：' + e.message;
    console.error(e);
  }
}

boot();