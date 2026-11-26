import { ERAS, PERIODS, LIFE_EVENTS, DEEP_META } from './deeptime-data.js';
import { TEXTURES, ART_TEXTURES, PALEO_ATTRIBUTION, PALEO_CITATION } from './deeptime-textures.js';
import { PALEO_PROTOCOL, masterKey, loadMaster, preloadMaster } from './paleo-tiles.js';
import { el, show, hide, toast } from './ui.js';
import { toolsDock } from './toolsdrag.js';

const PLAY_INTERVAL = 6000;
const FADE_MS = 1100;
const ROTATE_DEG_PER_MS = 0.0012;
const ROTATE_FRAME_MS = 1000 / 30;
const TEXTURE_TIMEOUT = 25000;

const eraOf = p => ERAS.find(e => e.id === p.era);
const maText = p => `${p.start}–${p.end === 0 ? '今' : p.end} Ma`;
const LIFE_KIND_LABEL = { origin: '出现', radiation: '辐射', extinction: '灭绝', transition: '转折' };
const lifeMaText = ma => ma < 1 ? `≈${Math.round(ma * 1000)} ka` : `≈${ma} Ma`;

function textureFor(period) {
  if (period.art) return { url: ART_TEXTURES[period.art] || null, ma: null };
  if (!Number.isFinite(period.tex) || !TEXTURES.length) return null;
  return TEXTURES.reduce((best, t) => Math.abs(t.ma - period.tex) < Math.abs(best.ma - period.tex) ? t : best);
}
const texUrlFor = period => textureFor(period)?.url || null;
const textureDate = period => {
  const texture = textureFor(period);
  return period.art ? '理论模型复原（AI 生成，非单一年代实测图）'
    : texture?.label ? texture.label : texture ? `图代表年代：约 ${texture.ma} Ma（AI 科学复原时间片，非整个时期）` : '暂无对应复原图';
};

export function initDeepTime(app) {
  const bar = document.getElementById('deeptime-bar');
  const strip = document.getElementById('deep-strip');
  const list = document.getElementById('deeptime-list');
  const lifeList = document.getElementById('life-list');
  const aiPanel = document.getElementById('ai-panel');
  const nameEl = document.getElementById('deep-name');
  const maEl = document.getElementById('deep-ma');
  const playBtn = document.getElementById('deep-play');
  const modeBtn = document.getElementById('btn-deeptime');
  const controls = bar.querySelector('.deep-controls');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const rotateBtn = el('button', { id: 'deep-rotate', class: 'btn', type: 'button', 'aria-pressed': 'false', text: '开启自转' });
  const textureStatus = el('div', { id: 'deep-texture-status', class: 'deep-texture-status', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const retryBtn = el('button', { id: 'deep-texture-retry', class: 'btn hidden', type: 'button', text: '重试古地理图' });
  controls.append(rotateBtn, textureStatus, retryBtn);

  // 底部纪元栏整条收起：只留一条「展开时间轴」窄柄，画面完全让给地球；再点复位
  const collapseBtn = document.getElementById('deep-collapse');
  const collapseGlyph = collapseBtn.querySelector('.deep-collapse-glyph');
  const collapseText = collapseBtn.querySelector('.deep-collapse-text');
  function setDeepCollapsed(on) {
    bar.classList.toggle('deep-collapsed', on);
    collapseBtn.setAttribute('aria-expanded', String(!on));
    collapseGlyph.textContent = on ? '▴' : '▾';
    collapseText.textContent = on ? '展开时间轴' : '收起';
    collapseBtn.setAttribute('aria-label', on ? '展开演化时间轴' : '收起演化时间轴');
    collapseBtn.title = on ? '展开时间轴' : '收起时间轴，把画面还给地球';
    scheduleLayout();
    scheduleRefit(60);
  }
  collapseBtn.addEventListener('click', () => setDeepCollapsed(!bar.classList.contains('deep-collapsed')));

  let active = false;
  let current = 0, selectedEvent = null;
  let playing = false, timer = null;
  let rotating = false, rafId = null, lastT = 0;
  let curSlot = null, displayedPeriod = null;
  let textureSession = null, textureState = 'idle', textureError = '';
  let savedTab = 'panel-theaters';
  let savedMaxZoom = 19, savedCamera = null;
  let savedTools = null, toolsAuto = false;
  // 深时介绍只内嵌在侧栏面板：点击目录小板块才展示，不再使用右侧浮动讲解卡
  const detailHosts = {
    'panel-deeptime': { detail: document.getElementById('deeptime-detail'), list: document.getElementById('deeptime-list-view') },
    'panel-life': { detail: document.getElementById('life-detail'), list: document.getElementById('life-list-view') }
  };
  let inlineFrom = null;
  const contentRoots = () => Object.values(detailHosts).map(h => h.detail);
  const motionAllowed = () => active && !document.hidden && !reducedMotion.matches;

  /* ---------- 纹理层 ---------- */
  function ensureLayers() {
    const map = app.map;
    if (map.getLayer('paleo-a')) return;
    // 标准 XYZ 瓦片源（母图为原生 z3 的方形 Web Mercator）：globe 任意缩放无缝，
    // 替代 image source（其在球面 zoom≳2 时破裂/错位）。
    // 512px 瓦片 + maxzoom 2：与 256/z3 同等或更清晰的深zoom表现，但首帧理想层少一级、
    // 单块裁切缩放比减半，放大球体后不再因 64 块 z3 即时裁切而长时间黑球。
    const firstKey = masterKey(texUrlFor(PERIODS[0]) || 'paleo/unavailable.jpg');
    for (const slot of ['a', 'b']) {
      map.addSource('paleo-' + slot, {
        type: 'raster',
        tiles: [`${PALEO_PROTOCOL}://${firstKey}/{z}/{x}/{y}`],
        tileSize: 512,
        maxzoom: 2
      });
      map.addLayer({
        id: 'paleo-' + slot, type: 'raster', source: 'paleo-' + slot,
        paint: {
          'raster-opacity': 0,
          'raster-opacity-transition': { duration: FADE_MS },
          'raster-fade-duration': 0,
          'raster-resampling': 'linear'
        }
      });
    }
  }

  function setOpacity(layerId, value, duration) {
    app.map.setPaintProperty(layerId, 'raster-opacity-transition', { duration });
    app.map.setPaintProperty(layerId, 'raster-opacity', value);
  }

  function syncTextureStatus() {
    const p = PERIODS[current];
    const shown = displayedPeriod ? `${displayedPeriod.name} · ${textureDate(displayedPeriod)}` : '暂无深时画面（不以现代图替代）';
    const state = textureState === 'loading' ? '正在加载所选时期，保留当前画面'
      : textureState === 'error' ? `古地理图加载失败：${textureError}；保留当前画面，可重试`
      : textureState === 'paused' ? '页面已隐藏，加载暂停；返回页面后重试加载'
      : '复原图已就绪';
    const text = `所选时期：${p.name}；当前画面：${shown}；${state}`;
    textureStatus.textContent = `画面：${displayedPeriod?.name || '尚未就绪'} · ${textureState === 'loading' ? '所选期加载中' : textureState === 'error' ? '加载失败，可重试' : textureState === 'paused' ? '加载暂停' : 'AI 复原已就绪'}`;
    textureStatus.title = text;
    textureStatus.dataset.state = textureState;
    retryBtn.classList.toggle('hidden', textureState !== 'error');
    for (const root of contentRoots()) {
      root.querySelectorAll('.deep-card-texture-status').forEach(n => { n.textContent = text; });
      root.querySelector('.deep-card-texture-retry')?.classList.toggle('hidden', textureState !== 'error');
      root.setAttribute('aria-busy', String(textureState === 'loading'));
    }
    scheduleLayout();
  }

  function cancelTexture() {
    const session = textureSession;
    textureSession = null;
    if (session) {
      session.controller.abort();
      for (const timer of session.timers) clearTimeout(timer);
      session.cleanup?.();
    }
    fadeBusy = false;
    // 中途再选时先完成已提交的画面，绝不复用尚在淡出的可见槽。
    for (const slot of ['a', 'b']) {
      if (app.map.getLayer('paleo-' + slot)) setOpacity('paleo-' + slot, slot === curSlot ? 1 : 0, 0);
    }
  }

  function showTexture(p, instant = false) {
    cancelTexture();
    if (!active) return;
    if (document.hidden) {
      textureState = 'paused';
      syncTextureStatus();
      return;
    }
    if (displayedPeriod?.id === p.id) {
      textureState = 'ready';
      syncTextureStatus();
      syncRotation();
      schedulePlay();
      return;
    }
    const session = { controller: new AbortController(), timers: new Set(), cleanup: null };
    textureSession = session;
    const valid = () => active && textureSession === session && !session.controller.signal.aborted;
    const later = (fn, ms) => {
      const timer = setTimeout(() => { session.timers.delete(timer); if (valid()) fn(); }, ms);
      session.timers.add(timer);
      return timer;
    };
    const next = curSlot === 'a' ? 'b' : 'a';
    const sourceId = 'paleo-' + next;
    setOpacity(sourceId, 0, 0);
    fadeBusy = true;
    textureState = 'loading';
    textureError = '';
    syncTextureStatus();
    syncRotation();
    const fail = error => {
      if (!valid()) return;
      cancelTexture();
      textureState = 'error';
      textureError = error?.name === 'TimeoutError' ? '等待超时' : error?.message || '请检查网络后重试';
      stopPlay();
      syncTextureStatus();
      syncRotation();
    };
    const deadline = later(() => fail(new DOMException('等待瓦片就绪超时', 'TimeoutError')), TEXTURE_TIMEOUT);
    const url = texUrlFor(p);
    if (!url) { fail(new Error('暂无该时期对应的复原图')); return; }
    const key = masterKey(url);
    loadMaster(key, session.controller.signal).then(() => {
      if (!valid()) return;
      const map = app.map, src = map.getSource(sourceId);
      if (!src) throw new Error('古地理图层不可用');
      let contentSeen = false, rendered = false, stable = 0;
      const onData = e => { if (e.sourceId === sourceId && e.sourceDataType === 'content') contentSeen = true; };
      const onRender = () => { rendered = true; };
      const onError = e => { if (e.sourceId === sourceId && e.error?.name !== 'AbortError') fail(e.error); };
      map.on('sourcedata', onData);
      map.on('render', onRender);
      map.on('error', onError);
      session.cleanup = () => { map.off('sourcedata', onData); map.off('render', onRender); map.off('error', onError); };
      src.setTiles([`${PALEO_PROTOCOL}://${key}/{z}/{x}/{y}`]);
      if (!valid()) return;
      const poll = () => {
        // 新 source 的 content 事件 + 渲染帧 + 两次稳定检查；不能把 setTiles 前的 loaded 当就绪。
        // 自有构图 ease 期间允许提交（isSourceLoaded 已按当前视口把关），避免收敛链饿死首帧。
        stable = contentSeen && rendered && (!map.isMoving() || deepEaseActive) && map.isSourceLoaded(sourceId) ? stable + 1 : 0;
        if (stable < 2) { map.triggerRepaint(); later(poll, 120); return; }
        clearTimeout(deadline);
        session.timers.delete(deadline);
        session.cleanup();
        session.cleanup = null;
        const prev = curSlot;
        curSlot = next; // 唯一提交点：新图已就绪，才改变当前可见槽和画面标签。
        displayedPeriod = p;
        textureState = 'ready';
        const duration = instant || reducedMotion.matches ? 0 : FADE_MS;
        setOpacity(sourceId, 1, duration);
        if (prev) setOpacity('paleo-' + prev, 0, duration);
        syncTextureStatus();
        later(() => {
          fadeBusy = false;
          syncRotation();
          schedulePlay();
          preloadNeighbors(current);
        }, duration);
      };
      later(poll, 120);
    }).catch(fail);
  }

  retryBtn.addEventListener('click', () => showTexture(PERIODS[current]));

  function preloadNeighbors(idx) {
    for (const d of [-1, 1]) {
      const p = PERIODS[idx + d];
      if (p) preloadMaster(texUrlFor(p));
    }
  }

  /* ---------- 自转 ---------- */
  // 意图与实际运行分离；setBearing 的同步 move 事件不能反过来启动第二个循环。
  let rotWanted = false, fadeBusy = false, easing = false, ownedCamera = false;
  let rotationWriting = false, deepEaseActive = false;
  function startRotation() {
    if (rotating) return;
    rotating = true;
    lastT = performance.now();
    const step = t => {
      rafId = null;
      if (!motionAllowed() || !rotating || !rotWanted || fadeBusy || easing || app.map.isMoving()) { syncRotation(); return; }
      if (t - lastT >= ROTATE_FRAME_MS) {
        const dt = Math.min(100, t - lastT);
        lastT = t;
        rotationWriting = true;
        try { app.map.setBearing(app.map.getBearing() + dt * ROTATE_DEG_PER_MS, { deepRotation: true }); }
        finally { rotationWriting = false; }
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  }
  function stopRotation() {
    rotating = false;
    if (rafId !== null) cancelAnimationFrame(rafId);
    rafId = null;
  }
  function syncRotation() {
    if (motionAllowed() && rotWanted && !fadeBusy && !easing && !app.map.isMoving()) startRotation();
    else stopRotation();
    rotateBtn.disabled = reducedMotion.matches;
    rotateBtn.setAttribute('aria-pressed', String(rotWanted));
    rotateBtn.textContent = reducedMotion.matches ? '自转已停用'
      : !rotWanted ? '开启自转' : rotating ? '暂停自转' : '关闭自转';
    rotateBtn.title = reducedMotion.matches ? '已按减少动态效果偏好停用自转' : '切换自动自转；加载或相机移动时暂缓，拖动地图后可重新开启';
  }
  let fitCenter = null;
  function cameraEase(opts) {
    stopRotation();
    const duration = motionAllowed() ? opts.duration || 0 : 0;
    if (opts.anchor) fitCenter = opts.anchor;
    if (duration > 0) deepEaseActive = true;
    // padding 归零：避免打断 intro 的 padding 收束动画留下残值；构图不用 offset（v6 下其像素语义随视口缩放），改为反解相机中心
    app.map.easeTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 }, ...opts, offset: [0, 0], duration }, { deepCamera: true });
    syncRotation();
  }
  // 构图状态（球心地理坐标/zoom），供回归与调试读取
  app.deepCamera = () => ({ center: fitCenter || app.map.getCenter().toArray(), offset: [0, 0], zoom: app.map.getZoom() });
  /* ---------- 自适应构图：球体填满侧栏/讲解卡/纪元轴让出的自由画布 ---------- */
  const GLOBE_FILL = 0.9;
  function freeRect() {
    const vw = innerWidth, vh = innerHeight, gap = 16;
    let left = gap, right = vw - gap, top = gap, bottom = vh - gap;
    const tb = document.querySelector('.topbar');
    if (tb) top = Math.max(top, tb.getBoundingClientRect().bottom + 8);
    const sb = document.querySelector('.sidebar');
    if (sb && !sb.classList.contains('collapsed')) {
      const r = sb.getBoundingClientRect();
      // 移动端侧栏为覆盖层，不参与构图挤压
      if (r.width > 40 && r.right < vw * 0.6) left = Math.max(left, r.right + gap);
    }
    // 工具栏（深时顶部横条）也参与让位，球体不压在其下
    const tl = document.querySelector('.tools');
    if (tl && !tl.classList.contains('hidden') && !tl.classList.contains('docked')) {
      const r = tl.getBoundingClientRect();
      if (r.width > 20 && r.height > 20) {
        if (r.width > r.height) {
          if (r.top + r.height / 2 <= vh / 2) top = Math.max(top, r.bottom + gap);
          else bottom = Math.min(bottom, r.top - gap);
        } else if (r.left + r.width / 2 <= vw / 2) left = Math.max(left, r.right + gap);
        else right = Math.min(right, r.left - gap);
      }
    }
    if (!bar.classList.contains('hidden')) bottom = Math.min(bottom, bar.getBoundingClientRect().top - gap);
    if (right - left < 200) { left = gap; right = vw - gap; }
    if (bottom - top < 200) { top = gap; bottom = vh - gap; }
    return { left, right, top, bottom };
  }
  // 标定球体像素直径/2^zoom（实测标定，宽夹取防异常），
  // 再反解：让球心落在自由画布中心所需的 zoom 与相机中心（offset 恒 0）
  function deepFit(anchor) {
    const r = freeRect();
    const fw = r.right - r.left, fh = r.bottom - r.top;
    const map = app.map, z = map.getZoom();
    const c = anchor || fitCenter || map.getCenter().toArray();
    // 标定球体屏幕直径：取相机中心（恒投影于视口中心）两侧对跖地平线点，
    // 弦长与画布偏移/方位/锚点纬度无关，避免构图中心移动时标定漂移导致球体缩胀
    const cc = map.getCenter();
    const d2r = Math.PI / 180;
    const az = Math.PI / 2 + map.getBearing() * d2r;
    const lat1 = cc.lat * d2r;
    const lat2 = Math.asin(Math.cos(lat1) * Math.cos(az));
    const lng2 = cc.lng + Math.atan2(Math.sin(az) * Math.cos(lat1), -Math.sin(lat1) * Math.sin(lat2)) / d2r;
    const a = map.project([lng2, lat2 / d2r]);
    const b = map.project([lng2 + 180, -lat2 / d2r]);
    const k = Math.min(420, Math.max(80, Math.hypot(a.x - b.x, a.y - b.y) / Math.pow(2, z)));
    // k 随 zoom 轻微漂移（透视），不动点迭代预补偿，减少收敛轮数
    const F = GLOBE_FILL * Math.min(fw, fh);
    let zt = Math.log2(F / k);
    for (let i = 0; i < 4; i++) {
      const drift = Math.min(1.4, Math.max(0.7, Math.pow(Math.max(0.3, zt) / z, -0.185)));
      zt = Math.log2(F / (k * drift));
    }
    const zoom = Math.min(3.4, Math.max(0.55, zt));
    const target = [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
    const sp = map.project(c);
    const scale = Math.pow(2, zoom - z);
    const g = map.unproject([sp.x - (target[0] - innerWidth / 2) / scale, sp.y - (target[1] - innerHeight / 2) / scale]);
    return { zoom, center: [g.lng, g.lat], target };
  }
  let refitTimer = null;
  function scheduleRefit(ms = 160) {
    if (!active) return;
    clearTimeout(refitTimer);
    refitTimer = setTimeout(() => {
      refitTimer = null;
      if (!active || document.hidden) return;
      // 等相机停稳再构图：打断进行中的 ease 会使球心地理坐标失准、标定发散
      if (app.map.isMoving()) { scheduleRefit(120); return; }
      const t = deepFit();
      const sp = app.map.project(fitCenter || t.center);
      const err = Math.hypot(sp.x - t.target[0], sp.y - t.target[1]);
      if (err < 8 && Math.abs(t.zoom - app.map.getZoom()) < 0.04) return; // 已构图到位，终止收敛链
      cameraEase({ ...t, pitch: 0, duration: 700 });
      refitTimer = setTimeout(() => scheduleRefit(60), 850); // 一轮收敛复核（球面非线性残差）
    }, ms);
  }
  // 侧栏收展、视口变化 => 球体平滑重新构图
  const layoutMut = new MutationObserver(() => scheduleRefit());
  layoutMut.observe(document.querySelector('.sidebar'), { attributes: true, attributeFilter: ['class'] });
  // 入场动画/收展过渡结束后的几何落位也要重新构图
  document.querySelector('.sidebar').addEventListener('transitionend', () => scheduleRefit(120));
  window.addEventListener('resize', () => scheduleRefit(220));
  function stopOwnedCamera() {
    if (ownedCamera && app.map.isMoving()) app.map.stop();
    ownedCamera = false;
  }
  app.map.on('movestart', e => {
    if (rotationWriting || e.deepRotation) return;
    easing = true;
    ownedCamera = !!e.deepCamera;
    syncRotation();
  });
  app.map.on('moveend', e => {
    if (rotationWriting || e.deepRotation) return;
    if (e.deepCamera) deepEaseActive = false;
    easing = false;
    ownedCamera = false;
    syncRotation();
  });
  const haltRotation = () => { if (active) { rotWanted = false; syncRotation(); } };
  app.map.on('mousedown', haltRotation);
  app.map.on('touchstart', haltRotation);
  app.map.on('wheel', haltRotation);
  rotateBtn.addEventListener('click', () => {
    if (!active || reducedMotion.matches) return;
    rotWanted = !rotWanted;
    syncRotation();
  });
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) {
      stopPlay();
      stopOwnedCamera();
      if (active && textureState === 'ready') cancelTexture();
    }
    syncRotation();
    syncPlayButtons();
  });
  document.addEventListener('visibilitychange', () => {
    if (!active) return;
    if (document.hidden) {
      stopPlay();
      stopRotation();
      stopOwnedCamera();
      const wasLoading = textureState === 'loading';
      cancelTexture();
      if (wasLoading) textureState = 'paused';
      if (layoutRaf !== null) cancelAnimationFrame(layoutRaf);
      layoutRaf = null;
      syncTextureStatus();
    } else {
      if (textureState === 'paused') showTexture(PERIODS[current], true);
      syncRotation();
      syncPlayButtons();
      scheduleLayout();
    }
  });

  /* ---------- 目录与时间轴 ---------- */
  function activateTab(panelId) {
    if (app.selectPanel) { app.selectPanel(panelId); return; }
    document.querySelectorAll('.sidebar-tab').forEach(t => {
      const selected = t.dataset.panel === panelId;
      t.classList.toggle('active', selected);
      t.setAttribute('aria-selected', String(selected));
      t.tabIndex = selected ? 0 : -1;
    });
    document.querySelectorAll('.sidebar-panel').forEach(p => p.classList.toggle('hidden', p.id !== panelId));
  }

  function buildLists() {
    for (const era of ERAS) {
      const periods = PERIODS.filter(p => p.era === era.id);
      // 冥古/太古/元古宙为单板块：不挂子纪元，板块头本身即入口
      const single = periods.length === 1 && periods[0].id === era.id;
      // 侧栏目录
      list.appendChild(el('div', { class: 'list-group', text: `${era.name} ${era.en} · ${era.start}–${era.end === 0 ? '今' : era.end} Ma` }));
      for (const p of periods) {
        const item = el('button', { class: 'theater-item deep-item', 'data-id': p.id }, [
          el('span', { class: 'item-main' }, [
            el('span', { class: 'theater-name', text: p.name }),
            el('span', { class: 'theater-en', text: `${p.en} · ${maText(p)}` })
          ])
        ]);
        item.addEventListener('click', () => selectPeriod(p.id, { inlineFrom: 'panel-deeptime' }));
        list.appendChild(item);
      }
      // 底部时间轴：大板块（宙/代）下挂小板块（代/纪）；单板块宙只保留可点击的板块头
      const head = el(single ? 'button' : 'div', {
        class: 'deep-era-head' + (single ? ' deep-era-single' : ''),
        ...(single ? { type: 'button', 'data-id': era.id, title: `${era.en} · ${era.start}–${era.end === 0 ? '今' : era.end} Ma` } : {})
      }, [
        el('span', { class: 'deep-era-name', text: era.name }),
        el('small', { text: `${era.start}–${era.end === 0 ? '今' : era.end} Ma` })
      ]);
      const group = el('div', { class: 'deep-era', style: `--era-color:${era.color}` }, [
        head,
        single ? null : el('div', { class: 'deep-periods' }, periods.map(p =>
          el('button', { class: 'deep-period', 'data-id': p.id, title: `${p.en} · ${maText(p)}` }, [
            p.name,
            p.extinction ? el('span', { class: 'deep-extinct', title: p.extinction, text: '●' }) : null
          ])
        ))
      ]);
      strip.appendChild(group);
    }
    // 纪元轴末尾「现代」板块：点击退出深时回到 2014–2026 现代影像
    strip.appendChild(el('div', { class: 'deep-era deep-modern', style: '--era-color:#f5f7fb' }, [
      el('button', {
        class: 'deep-era-head deep-era-single', type: 'button',
        title: 'Modern · 2014–2026', 'aria-label': '进入现代模式',
        onclick: () => app.exitDeepTime()
      }, [
        el('span', { class: 'deep-era-name', text: '现代' }),
        el('small', { text: '2014–2026' })
      ])
    ]));
    strip.addEventListener('click', e => {
      const btn = e.target.closest('.deep-period, .deep-era-head[data-id]');
      if (btn) selectPeriod(btn.dataset.id);
    });
    buildLifeList();
    document.getElementById('deep-note').textContent = '前寒武纪约占地球历史 88% · 时间轴非等比。AI 科学复原，非实测；参考 PALEOMAP / Blakey / GPlates。';
    document.getElementById('deep-note').title = `${DEEP_META.precambrianShare} ${PALEO_ATTRIBUTION}`;
    document.getElementById('about-paleo').textContent = PALEO_CITATION;
  }

  function buildLifeList() {
    for (const ev of LIFE_EVENTS) {
      const btn = el('button', { class: 'life-event', 'data-id': ev.id, 'data-period': ev.period, title: `${ev.name} · ${lifeMaText(ev.ma)}` }, [
        el('span', { class: 'life-ma', text: lifeMaText(ev.ma) }),
        el('span', { class: 'life-main' }, [
          el('span', { class: 'life-name' }, [
            ev.name,
            el('i', { class: `life-kind kind-${ev.kind}`, text: LIFE_KIND_LABEL[ev.kind] })
          ]),
          el('span', { class: 'life-desc', text: ev.desc })
        ])
      ]);
      lifeList.appendChild(btn);
    }
    lifeList.addEventListener('click', e => {
      const btn = e.target.closest('.life-event');
      if (btn) app.gotoLifeEvent(btn.dataset.id);
    });
  }

  function syncSelection() {
    const id = PERIODS[current].id;
    document.querySelectorAll('.deep-period, .deep-item, .deep-era-head[data-id]').forEach(n => n.classList.toggle('active', n.dataset.id === id));
    document.querySelectorAll('.life-event').forEach(n => {
      const isSelected = n.dataset.id === selectedEvent;
      n.classList.toggle('active', isSelected);
      n.setAttribute('aria-pressed', String(isSelected));
    });
    const chip = strip.querySelector(`.deep-period[data-id="${id}"], .deep-era-head[data-id="${id}"]`);
    if (chip && !document.hidden) chip.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
    nameEl.textContent = PERIODS[current].name;
    maEl.textContent = `时期范围：${maText(PERIODS[current])}`;
    maEl.title = textureDate(PERIODS[current]);
  }

  /* ---------- 侧栏内嵌介绍内容 ---------- */
  const questionNode = question => question ? el('p', { class: 'anchor-text deep-question', text: `思考问题：${question}` }) : null;

  function lifeCard(l) {
    let media = null;
    if (l.img) {
      const path = `paleo/life/${l.img}`;
      let retries = 0;
      const status = el('p', { class: 'deep-image-status', role: 'status', text: '图片加载中' });
      const retry = el('button', { type: 'button', class: 'btn deep-image-retry hidden', text: '重试图片', 'aria-label': `重试${l.name}复原图` });
      const img = el('img', {
        src: path, alt: `${l.name}复原图`, width: 104, height: 78, loading: 'lazy', decoding: 'async',
        onload: () => { status.textContent = ''; retry.classList.add('hidden'); img.dataset.state = 'ready'; },
        onerror: () => { status.textContent = '图片加载失败，文字与作者署名仍保留。'; retry.classList.remove('hidden'); img.dataset.state = 'error'; }
      });
      retry.addEventListener('click', () => {
        status.textContent = '图片重新加载中';
        retry.classList.add('hidden');
        img.dataset.state = 'loading';
        img.src = `${path}?retry=${++retries}`;
      });
      media = el('div', { class: 'deep-life-media' }, [
        el('a', { href: path, target: '_blank', rel: 'noopener noreferrer', title: `查看${l.name}原图`, 'aria-label': `在新窗口查看${l.name}原图` }, [img, el('span', { class: 'deep-image-open', text: '查看原图' })]),
        status, retry
      ]);
    }
    return el('div', { class: 'deep-life' }, [
      media,
      el('div', { class: 'deep-life-text' }, [
        el('div', { class: 'anchor-title', text: l.name }),
        el('p', { class: 'anchor-text', text: l.desc }),
        l.credit ? el('p', { class: 'deep-credit', text: `复原图：${l.credit} · via Wikimedia Commons` }) : null,
        questionNode(l.question)
      ])
    ]);
  }

  function renderInto(node, p) {
    const era = eraOf(p);
    const lifeEvent = LIFE_EVENTS.find(ev => ev.id === selectedEvent && ev.period === p.id);
    const prefix = node.id;
    node.innerHTML = '';
    node.appendChild(el('button', { type: 'button', class: 'btn deep-detail-back', text: '← 返回上一级', 'aria-label': '返回上一级目录', onclick: () => closeInline() }));
    node.appendChild(el('div', { class: 'card-head' }, [
      el('div', {}, [
        el('div', { class: 'card-kicker', text: `地球演化 · ${era.name}` }),
        el('div', { class: 'card-title', text: lifeEvent?.name || p.name }),
        el('div', { class: 'card-sub', text: `${p.name} ${p.en} · 时期范围：${maText(p)} · ${textureDate(p)}` })
      ])
    ]));
    node.appendChild(el('p', { class: 'deep-card-texture-status' }));
    node.appendChild(el('button', { type: 'button', class: 'btn deep-card-texture-retry hidden', text: '重试古地理图', onclick: () => showTexture(p) }));
    if (era.intro) node.appendChild(el('p', { class: 'deep-era-intro', text: `${era.name}导读：${era.intro}` }));
    node.appendChild(el('p', { class: 'card-narration', text: p.summary }));

    const sections = [
      { id: 'geo', label: '海陆与气候', body: [
        el('div', { class: 'anchor-title', text: '海陆格局' }),
        el('p', { class: 'anchor-text', text: p.geo }),
        el('div', { class: 'anchor-title deep-gap', text: '气候' }),
        el('p', { class: 'anchor-text', text: p.climate })
      ] },
      { id: 'life', label: '生物变迁', body: [
        lifeEvent ? el('section', { class: 'deep-selected-life-event', 'aria-label': '已选生命事件' }, [
          el('div', { class: 'anchor-title', text: `${lifeEvent.name} · ${lifeMaText(lifeEvent.ma)}` }),
          el('p', { class: 'anchor-text', text: lifeEvent.desc }),
          questionNode(lifeEvent.question)
        ]) : null,
        ...p.life.map(lifeCard)
      ] },
      { id: 'events', label: '关键事件', body: p.events.map(ev =>
        el('div', { class: 'deep-event' }, [
          el('div', { class: 'anchor-title', text: ev.title }),
          el('p', { class: 'anchor-text', text: ev.desc }),
          questionNode(ev.question)
        ])
      ) }
    ];
    const tabs = el('div', { class: 'card-tabs', role: 'tablist', 'aria-label': '时期内容', 'aria-orientation': 'horizontal' });
    const panels = sections.map(s => el('div', { id: `${prefix}-panel-${s.id}`, class: `anchor ${s.id}`, role: 'tabpanel', 'aria-labelledby': `${prefix}-tab-${s.id}`, tabindex: '0' }, s.body));
    const select = id => sections.forEach((s, i) => {
      const isOn = s.id === id;
      tabs.children[i].classList.toggle('active', isOn);
      tabs.children[i].setAttribute('aria-selected', String(isOn));
      tabs.children[i].tabIndex = isOn ? 0 : -1;
      panels[i].hidden = !isOn;
      panels[i].classList.toggle('hidden', !isOn);
    });
    sections.forEach((s, i) => tabs.appendChild(el('button', {
      id: `${prefix}-tab-${s.id}`, type: 'button', class: 'card-tab', role: 'tab', 'aria-controls': `${prefix}-panel-${s.id}`, text: s.label,
      onclick: () => select(s.id),
      onkeydown: e => {
        let next;
        if (e.key === 'ArrowRight') next = (i + 1) % sections.length;
        else if (e.key === 'ArrowLeft') next = (i + sections.length - 1) % sections.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = sections.length - 1;
        else return;
        e.preventDefault();
        select(sections[next].id);
        tabs.children[next].focus();
      }
    })));
    node.append(tabs, ...panels);
    select(lifeEvent ? 'life' : 'geo');

    const learning = p.learning;
    if (learning) {
      const items = [['observe', '观察方法'], ['evidence', '证据线索'], ['caution', '证据边界'], ['question', '思考问题']];
      node.appendChild(el('section', { class: 'deep-learning', 'aria-label': '观察、证据与问题' }, items.flatMap(([key, label]) => learning[key] ? [
        el('div', { class: 'anchor-title', text: label }), el('p', { class: 'anchor-text', text: learning[key] })
      ] : [])));
    }
    node.appendChild(el('div', { class: 'card-actions' }, [
      el('button', { class: 'btn', text: 'AI 解说', onclick: () => app.deepCommentary(p) }),
      el('button', { class: 'btn deep-card-play', onclick: () => togglePlay() })
    ]));
    syncPlayButtons();
    syncTextureStatus();
    node.appendChild(el('div', { class: 'card-note', text: `${DEEP_META.disclaimer} ${DEEP_META.dating}` }));
    const prev = PERIODS[(current - 1 + PERIODS.length) % PERIODS.length];
    const next = PERIODS[(current + 1) % PERIODS.length];
    node.appendChild(el('div', { class: 'card-nav' }, [
      el('button', { class: 'card-nav-btn', text: `上一个：${prev.name}`, onclick: () => selectPeriod(prev.id) }),
      el('button', { class: 'card-nav-btn', text: `下一个：${next.name}`, onclick: () => selectPeriod(next.id) })
    ]));
  }
  function openInline(panelId, p) {
    inlineFrom = panelId;
    // 跨面板跳转时复原另一面板的目录，避免留下隐藏列表/残留介绍
    for (const [id, other] of Object.entries(detailHosts)) {
      if (id !== panelId) { hide(other.detail); show(other.list); }
    }
    const host = detailHosts[panelId];
    activateTab(panelId);
    if (document.querySelector('.sidebar').classList.contains('collapsed')) app.openPanel?.(panelId);
    hide(host.list);
    renderInto(host.detail, p);
    show(host.detail);
    document.getElementById(panelId).scrollTop = 0;
  }
  function closeInline() {
    if (!inlineFrom) return;
    const host = detailHosts[inlineFrom];
    inlineFrom = null;
    hide(host.detail);
    show(host.list);
    host.list.querySelector('.deep-item.active, .life-event.active')?.focus();
  }
  function resetInline() {
    inlineFrom = null;
    for (const host of Object.values(detailHosts)) { hide(host.detail); show(host.list); }
  }

  function selectPeriod(id, { instant = false, eventId = null, autoplay = false, inlineFrom: from = null } = {}) {
    const idx = PERIODS.findIndex(p => p.id === id);
    if (idx < 0 || !active) return;
    if (!autoplay) stopPlay();
    else { clearTimeout(timer); timer = null; }
    current = idx;
    selectedEvent = eventId;
    app.state.deepPeriod = id;
    app.state.deepLifeEvent = eventId;
    const p = PERIODS[idx];
    showTexture(p, instant);
    // 每个时代的陆块位置不同：镜头对准该期最大陆块，避免定格在大洋上。
    const anchor = p.center || [10, 15];
    cameraEase({ anchor, ...deepFit(anchor), pitch: 0, duration: instant ? 0 : 1400 });
    syncSelection();
    if (from) openInline(from, p);
    else if (inlineFrom) {
      // 内嵌视图内的上一/下一与播放推进：介绍留在侧栏目录面板内
      const host = detailHosts[inlineFrom];
      renderInto(host.detail, p);
      document.getElementById(inlineFrom).scrollTop = 0;
    }
    scheduleLayout();
  }

  /* ---------- 播放 ---------- */
  function syncPlayButtons() {
    const disabled = reducedMotion.matches || document.hidden;
    const label = disabled ? '播放已停用（减少动态效果或页面隐藏）' : playing ? '暂停漂移' : '播放漂移';
    playBtn.innerHTML = '&#9632;';
    playBtn.classList.toggle('playing', playing);
    playBtn.setAttribute('aria-label', label);
    playBtn.setAttribute('aria-pressed', String(playing));
    playBtn.title = label;
    playBtn.disabled = disabled;
    contentRoots().forEach(root => root.querySelectorAll('.deep-card-play').forEach(btn => {
      btn.textContent = label;
      btn.disabled = disabled;
      btn.setAttribute('aria-pressed', String(playing));
    }));
  }
  function stopPlay() {
    playing = false;
    clearTimeout(timer);
    timer = null;
    syncPlayButtons();
  }
  function schedulePlay() {
    clearTimeout(timer);
    timer = null;
    if (!playing || !motionAllowed() || textureState !== 'ready' || fadeBusy) return;
    timer = setTimeout(() => {
      timer = null;
      if (playing && motionAllowed()) selectPeriod(PERIODS[(current + 1) % PERIODS.length].id, { autoplay: true });
    }, PLAY_INTERVAL);
  }
  function togglePlay() {
    if (playing) { stopPlay(); return; }
    if (!motionAllowed()) return;
    playing = true;
    if (textureState === 'error') showTexture(PERIODS[current]);
    syncPlayButtons();
    schedulePlay();
  }
  playBtn.addEventListener('click', togglePlay);
  document.getElementById('deep-prev').addEventListener('click', () => selectPeriod(PERIODS[(current - 1 + PERIODS.length) % PERIODS.length].id));
  document.getElementById('deep-next').addEventListener('click', () => selectPeriod(PERIODS[(current + 1) % PERIODS.length].id));
  document.getElementById('deep-exit').addEventListener('click', () => app.exitDeepTime());

  /* ---------- AI 讲解：委托实时视觉通道判读当前深时屏幕；离线时面板内可阅读预先撰写的本地参考 ---------- */
  app.deepCommentary = function (p) {
    app.cancelAI?.();
    return app.aiCommentary?.({ paleo: p });
  };

  /* ---------- 外部跳转入口（导览向导/笔记恢复用）：介绍同样内嵌侧栏 ---------- */
  app.gotoPeriod = function (id) {
    if (!PERIODS.some(p => p.id === id)) return;
    if (!active) app.enterDeepTime(id, null, 'panel-deeptime');
    else selectPeriod(id, { inlineFrom: 'panel-deeptime' });
  };
  app.gotoLifeEvent = function (id) {
    const event = LIFE_EVENTS.find(ev => ev.id === id);
    if (!event) return;
    if (!active) app.enterDeepTime(event.period, event.id, 'panel-life');
    else selectPeriod(event.period, { eventId: id, inlineFrom: 'panel-life' });
  };
  app.deepGlobe = function () {
    if (!active) return false;
    const anchor = PERIODS[current].center || [10, 15];
    cameraEase({ anchor, ...deepFit(anchor), pitch: 0, bearing: 0, duration: 1200 });
    return true;
  };

  /* ---------- 布局：仅提供实测尺寸，不覆盖响应式 CSS 的断点/位置/限高 ---------- */
  function clearDeepLayout() {
    if (layoutRaf !== null) cancelAnimationFrame(layoutRaf);
    layoutRaf = null;
    clearTimeout(refitTimer);
    refitTimer = null;
    layoutObserver?.disconnect();
    document.body.style.removeProperty('--deep-bar-height');
  }

  function layoutDeep() {
    if (!active || document.hidden) return;
    const barRect = bar.getBoundingClientRect();
    document.body.style.setProperty('--deep-bar-height', `${barRect.height}px`);
  }

  // 入场把工具栏旋成横条贴顶固定（锁定不可拖/不收起），不随侧栏收展移动；退出还原现代布局
  function redockTools() {
    if (!active || !toolsAuto) return;
    const tl = document.querySelector('.tools');
    tl.classList.add('horizontal');
    toolsDock.lock(true);
    // 窄屏顶栏按钮占左上，横条让到其右侧避免重叠
    let center = innerWidth / 2;
    const mb = document.getElementById('btn-deeptime');
    if (mb) {
      const minLeft = mb.getBoundingClientRect().right + 12;
      const w = tl.getBoundingClientRect().width;
      if (center - w / 2 < minLeft) center = minLeft + w / 2;
    }
    toolsDock.place('top', center);
    scheduleRefit(320);
  }
  function syncToolsDock() {
    if (!active || toolsAuto) return;
    savedTools = toolsDock.save();
    toolsAuto = true;
    redockTools();
  }

  let layoutRaf = null;
  const layoutObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { scheduleLayout(); scheduleRefit(240); });
  function scheduleLayout() {
    if (!active || document.hidden || layoutRaf !== null) return;
    layoutRaf = requestAnimationFrame(() => { layoutRaf = null; layoutDeep(); });
  }
  window.addEventListener('resize', () => { scheduleLayout(); redockTools(); });

  /* ---------- 模式切换 ---------- */
  app.enterDeepTime = function (id = PERIODS[0].id, eventId = null, inlinePanel = null) {
    if (active) return;
    if (app.state.mode === 'compare') app.exitCompare();
    if (app.state.follow) app.exitFollow();
    const center = app.map.getCenter();
    savedCamera = { center: center.toArray(), zoom: app.map.getZoom(), bearing: app.map.getBearing(), pitch: app.map.getPitch() };
    app.clearRouteState?.();
    app.clearContext();
    app.setMeasure(false);
    resetInline();
    active = true;
    app.state.mode = 'deeptime';
    document.body.classList.add('deeptime');
    modeBtn.classList.add('active');
    modeBtn.setAttribute('aria-pressed', 'true');

    savedTab = document.querySelector('.sidebar-tab.active')?.dataset.panel || 'panel-theaters';
    activateTab('panel-deeptime');
    app.collapseSidebarOnMobile();

    document.getElementById('tool-measure').disabled = true;
    document.getElementById('tool-heatmap').disabled = true;
    app.timeline.hide();
    setDeepCollapsed(false);

    const map = app.map;
    savedMaxZoom = map.getMaxZoom();
    map.setMaxZoom(4.5);
    map.setLayoutProperty('wayback', 'visibility', 'none');
    map.setLayoutProperty('wayback-base', 'visibility', 'none');
    ensureLayers();
    for (const slot of ['a', 'b']) map.setLayoutProperty('paleo-' + slot, 'visibility', 'visible');
    show(bar);
    layoutObserver?.observe(bar);
    syncToolsDock();

    curSlot = null;
    displayedPeriod = null;
    rotWanted = true;
    selectPeriod(PERIODS.some(p => p.id === id) ? id : PERIODS[0].id, { instant: true, eventId, inlineFrom: inlinePanel });
    app.deepGlobe();
    toast('深时模式：古地理图为科学复原示意；在左侧「地球演化 / 生物变迁」目录点击小板块查看介绍');
  };

  app.exitDeepTime = function () {
    if (!active) return;
    active = false;
    stopPlay();
    stopRotation();
    rotWanted = false;
    stopOwnedCamera();
    cancelTexture();
    curSlot = null;
    displayedPeriod = null;
    textureState = 'idle';
    app.state.mode = 'explore';
    document.body.classList.remove('deeptime');
    modeBtn.classList.remove('active');
    modeBtn.setAttribute('aria-pressed', 'false');
    hide(bar);
    resetInline();
    hide(aiPanel);
    clearDeepLayout();
    if (toolsAuto) {
      toolsDock.restore(savedTools);
      toolsDock.lock(false);
      savedTools = null;
      toolsAuto = false;
    }

    const map = app.map;
    setOpacity('paleo-a', 0, 0);
    setOpacity('paleo-b', 0, 0);
    for (const slot of ['a', 'b']) map.setLayoutProperty('paleo-' + slot, 'visibility', 'none');
    map.setLayoutProperty('wayback', 'visibility', 'visible');
    map.setLayoutProperty('wayback-base', 'visibility', 'visible');
    map.setMaxZoom(savedMaxZoom);
    app.timeline.show();
    document.getElementById('tool-measure').disabled = false;
    document.getElementById('tool-heatmap').disabled = false;
    activateTab(savedTab);
    app.setRelease(app.state.releaseIdx);
    if (savedCamera) {
      if (reducedMotion.matches || document.hidden) map.jumpTo(savedCamera);
      else map.easeTo({ ...savedCamera, duration: 1000 });
    }
  };

  modeBtn.addEventListener('click', () => {
    if (active) app.exitDeepTime();
    else app.enterDeepTime();
  });

  buildLists();
  // 开场即预热首幅母图：放大后的球体首帧需切更多瓦片，避免进入深时后长时间黑球
  preloadMaster(texUrlFor(PERIODS[0]));
}