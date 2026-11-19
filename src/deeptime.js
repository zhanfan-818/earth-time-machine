import { ERAS, PERIODS, LIFE_EVENTS, DEEP_META } from './deeptime-data.js';
import { TEXTURES, ART_TEXTURES, PALEO_ATTRIBUTION, PALEO_CITATION } from './deeptime-textures.js';
import { PALEO_PROTOCOL, masterKey, loadMaster, preloadMaster } from './paleo-tiles.js';
import { el, show, hide, toast } from './ui.js';

const PLAY_INTERVAL = 6000;
const FADE_MS = 1100;
const ROTATE_DEG_PER_MS = 0.0012;

const eraOf = p => ERAS.find(e => e.id === p.era);
const maText = p => `${p.start}–${p.end === 0 ? '今' : p.end} Ma`;
const LIFE_KIND_LABEL = { origin: '出现', radiation: '辐射', extinction: '灭绝', transition: '转折' };
const lifeMaText = ma => ma < 1 ? `≈${Math.round(ma * 1000)} ka` : `≈${ma} Ma`;

function texUrlFor(period) {
  if (period.art) return ART_TEXTURES[period.art] || null;
  let best = TEXTURES[0];
  for (const t of TEXTURES) {
    if (Math.abs(t.ma - period.tex) < Math.abs(best.ma - period.tex)) best = t;
  }
  return best.url;
}

export function initDeepTime(app) {
  const bar = document.getElementById('deeptime-bar');
  const strip = document.getElementById('deep-strip');
  const list = document.getElementById('deeptime-list');
  const lifeList = document.getElementById('life-list');
  const card = document.getElementById('context-card');
  const aiPanel = document.getElementById('ai-panel');
  const aiBody = document.getElementById('ai-body');
  const nameEl = document.getElementById('deep-name');
  const maEl = document.getElementById('deep-ma');
  const playBtn = document.getElementById('deep-play');
  const modeBtn = document.getElementById('btn-deeptime');
  const sidebar = document.getElementById('sidebar');
  const tools = document.querySelector('.tools');

  let active = false;
  let current = 0;
  let playing = false, timer = null;
  let rotating = false, rafId = null, lastT = 0;
  let curSlot = 'a';
  let fadeSeq = 0;
  let savedTab = 'panel-theaters';
  let savedMaxZoom = 19;

  /* ---------- 纹理层 ---------- */
  function ensureLayers() {
    const map = app.map;
    if (map.getLayer('paleo-a')) return;
    // 标准 XYZ 瓦片源（母图为原生 z3 的方形 Web Mercator）：globe 任意缩放无缝，
    // 替代 image source（其在球面 zoom≳2 时破裂/错位）
    const firstKey = masterKey(texUrlFor(PERIODS[0]));
    for (const slot of ['a', 'b']) {
      map.addSource('paleo-' + slot, {
        type: 'raster',
        tiles: [`${PALEO_PROTOCOL}://${firstKey}/{z}/{x}/{y}`],
        tileSize: 256,
        maxzoom: 3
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

  function showTexture(url, instant = false) {
    if (!url) return;
    const seq = ++fadeSeq;
    const next = curSlot === 'a' ? 'b' : 'a';
    const prev = curSlot;
    curSlot = next;
    fadeBusy = true;
    const key = masterKey(url);
    loadMaster(key).then(() => {
      if (seq !== fadeSeq || !active) return;
      const src = app.map.getSource('paleo-' + next);
      if (!src) return;
      src.setTiles([`${PALEO_PROTOCOL}://${key}/{z}/{x}/{y}`]);
      let tries = 0;
      let stable = 0;
      const poll = () => {
        if (seq !== fadeSeq || !active) return;
        // setTiles 后覆盖瓦片尚未发起请求时 isSourceLoaded 会短暂为 true，连续两次确认避免淡入半成品
        stable = app.map.isSourceLoaded('paleo-' + next) ? stable + 1 : 0;
        // 超时兜底：宁可淡入仍在补载的瓦片，也不让画面永久停在上一时代
        if (stable >= 2 || ++tries >= 100) {
          fadeBusy = false;
          setOpacity('paleo-' + next, 1, instant ? 0 : FADE_MS);
          setOpacity('paleo-' + prev, 0, instant ? 0 : FADE_MS);
          syncRotation();
        } else setTimeout(poll, 120);
      };
      setTimeout(poll, 120);
    }).catch(() => {
      if (seq !== fadeSeq) return;
      fadeBusy = false;
      syncRotation();
      toast('古地理纹理加载失败，请检查网络后重试');
    });
  }

  function preloadNeighbors(idx) {
    for (const d of [-1, 1]) {
      const p = PERIODS[idx + d];
      if (p) preloadMaster(texUrlFor(p));
    }
  }

  /* ---------- 自转 ---------- */
  // 自转每帧 setBearing 会取消进行中的 easeTo，也会不断触发瓦片重算，
  // 使 isSourceLoaded 无法稳定、新贴图淡入卡死：运镜与贴图加载期间都暂停自转
  let rotHalted = false;
  let rotWanted = false;
  let fadeBusy = false;
  let easing = false;
  let easeResumeTimer = null;
  function startRotation() {
    stopRotation();
    rotating = true;
    lastT = performance.now();
    const step = t => {
      if (!active || !rotating) return;
      const dt = Math.min(100, t - lastT);
      lastT = t;
      app.map.setBearing(app.map.getBearing() + dt * ROTATE_DEG_PER_MS);
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  }
  function stopRotation() {
    rotating = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
  }
  function syncRotation() {
    if (active && rotWanted && !rotHalted && !fadeBusy && !easing) startRotation();
    else stopRotation();
  }
  function cameraEase(opts, ms) {
    stopRotation();
    easing = true;
    app.map.easeTo(opts);
    clearTimeout(easeResumeTimer);
    easeResumeTimer = setTimeout(() => { easing = false; syncRotation(); }, ms + 100);
  }
  const haltRotation = () => { stopRotation(); rotHalted = true; };
  app.map.on('mousedown', () => { if (active) haltRotation(); });
  app.map.on('touchstart', () => { if (active) haltRotation(); });
  app.map.on('wheel', () => { if (active) haltRotation(); });

  /* ---------- 目录与时间轴 ---------- */
  function activateTab(panelId) {
    document.querySelectorAll('.sidebar-tab').forEach(t => t.classList.toggle('active', t.dataset.panel === panelId));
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
        item.addEventListener('click', () => selectPeriod(p.id));
        list.appendChild(item);
      }
      // 底部时间轴：大板块（宙/代）下挂小板块（代/纪）；单板块宙只保留可点击的板块头
      const head = el('div', {
        class: 'deep-era-head' + (single ? ' deep-era-single' : ''),
        ...(single ? { 'data-id': era.id, role: 'button', tabindex: '0', title: `${era.en} · ${era.start}–${era.end === 0 ? '今' : era.end} Ma` } : {})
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
    strip.addEventListener('click', e => {
      const btn = e.target.closest('.deep-period, .deep-era-head[data-id]');
      if (btn) selectPeriod(btn.dataset.id);
    });
    buildLifeList();
    document.getElementById('deep-note').textContent = `${DEEP_META.precambrianShare} ${PALEO_ATTRIBUTION}`;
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
      if (btn) selectPeriod(btn.dataset.period);
    });
  }

  function syncSelection() {
    const id = PERIODS[current].id;
    document.querySelectorAll('.deep-period, .deep-item, .deep-era-head[data-id]').forEach(n => n.classList.toggle('active', n.dataset.id === id));
    document.querySelectorAll('.life-event').forEach(n => n.classList.toggle('active', n.dataset.period === id));
    const chip = strip.querySelector(`.deep-period[data-id="${id}"], .deep-era-head[data-id="${id}"]`);
    if (chip) chip.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    nameEl.textContent = PERIODS[current].name;
    maEl.textContent = maText(PERIODS[current]) + (PERIODS[current].art ? ' · 理论模型复原（AI 生成）' : '');
  }

  /* ---------- 信息卡（复用讲解栏的拖动/拉伸/收起） ---------- */
  function renderCard(p) {
    const era = eraOf(p);
    card.innerHTML = '';
    card.appendChild(el('div', { class: 'card-head' }, [
      el('div', {}, [
        el('div', { class: 'card-kicker', text: `地球演化 · ${era.name}` }),
        el('div', { class: 'card-title', text: p.name }),
        el('div', { class: 'card-sub', text: `${p.en} · ${maText(p)}${p.art ? ' · 纹理为理论模型复原（AI 生成，非实测）' : ''}` })
      ]),
      el('button', { class: 'card-close', title: '关闭', 'aria-label': '关闭', html: '&times;', onclick: () => { hide(card); scheduleLayout(); } })
    ]));
    card.appendChild(el('p', { class: 'card-narration', text: p.summary }));

    const sections = [
      { id: 'geo', label: '海陆与气候', body: [
        el('div', { class: 'anchor-title', text: '海陆格局' }),
        el('p', { class: 'anchor-text', text: p.geo }),
        el('div', { class: 'anchor-title deep-gap', text: '气候' }),
        el('p', { class: 'anchor-text', text: p.climate })
      ] },
      { id: 'life', label: '生物变迁', body: p.life.map(l =>
        el('div', { class: 'deep-life' }, [
          l.img ? el('img', { src: `paleo/life/${l.img}`, alt: `${l.name}复原图`, loading: 'lazy', onerror: e => {
            const box = e.target.closest('.deep-life');
            e.target.remove();
            const credit = box && box.querySelector('.deep-credit');
            if (credit) credit.remove();
          } }) : null,
          el('div', { class: 'deep-life-text' }, [
            el('div', { class: 'anchor-title', text: l.name }),
            el('p', { class: 'anchor-text', text: l.desc }),
            l.credit ? el('p', { class: 'deep-credit', text: `复原图：${l.credit} · via Wikimedia Commons` }) : null
          ])
        ])
      ) },
      { id: 'events', label: '关键事件', body: p.events.map(ev =>
        el('div', { class: 'deep-event' }, [
          el('div', { class: 'anchor-title', text: ev.title }),
          el('p', { class: 'anchor-text', text: ev.desc })
        ])
      ) }
    ];
    const tabs = el('div', { class: 'card-tabs', role: 'tablist' });
    const panels = sections.map(s => el('div', { class: `anchor ${s.id}`, role: 'tabpanel' }, s.body));
    const select = id => sections.forEach((s, i) => {
      const isOn = s.id === id;
      tabs.children[i].classList.toggle('active', isOn);
      tabs.children[i].setAttribute('aria-selected', String(isOn));
      panels[i].classList.toggle('hidden', !isOn);
    });
    for (const s of sections) tabs.appendChild(el('button', { class: 'card-tab', role: 'tab', text: s.label, onclick: () => select(s.id) }));
    card.append(tabs, ...panels);
    select('geo');

    card.appendChild(el('div', { class: 'card-actions' }, [
      el('button', { class: 'btn', text: 'AI 讲解', onclick: () => app.deepCommentary(p) }),
      el('button', { class: 'btn', text: playing ? '暂停漂移' : '播放漂移', onclick: () => togglePlay() })
    ]));
    card.appendChild(el('div', { class: 'card-note', text: `${DEEP_META.disclaimer} ${DEEP_META.dating}` }));
    const prev = PERIODS[(current - 1 + PERIODS.length) % PERIODS.length];
    const next = PERIODS[(current + 1) % PERIODS.length];
    card.appendChild(el('div', { class: 'card-nav' }, [
      el('button', { class: 'card-nav-btn', text: `上一个：${prev.name}`, onclick: () => selectPeriod(prev.id) }),
      el('button', { class: 'card-nav-btn', text: `下一个：${next.name}`, onclick: () => selectPeriod(next.id) })
    ]));
  }

  function selectPeriod(id, { instant = false } = {}) {
    const idx = PERIODS.findIndex(p => p.id === id);
    if (idx < 0) return;
    current = idx;
    const p = PERIODS[idx];
    showTexture(texUrlFor(p), instant);
    // 每个时代的陆块位置不同：镜头对准该期最大陆块，避免定格在大洋上
    cameraEase({ center: p.center || [10, 15], pitch: 0, duration: instant ? 0 : 1400 }, instant ? 0 : 1400);
    syncSelection();
    renderCard(p);
    show(card);
    scheduleLayout();
    preloadNeighbors(idx);
  }

  /* ---------- 播放 ---------- */
  function stopPlay() {
    playing = false;
    clearInterval(timer);
    playBtn.innerHTML = '&#9654;';
    playBtn.classList.remove('playing');
    playBtn.setAttribute('aria-label', '播放大陆漂移与时间变迁');
  }
  function togglePlay() {
    if (playing) { stopPlay(); return; }
    playing = true;
    playBtn.innerHTML = '&#10074;&#10074;';
    playBtn.classList.add('playing');
    playBtn.setAttribute('aria-label', '暂停播放');
    timer = setInterval(() => selectPeriod(PERIODS[(current + 1) % PERIODS.length].id), PLAY_INTERVAL);
  }
  playBtn.addEventListener('click', togglePlay);
  document.getElementById('deep-prev').addEventListener('click', () => selectPeriod(PERIODS[(current - 1 + PERIODS.length) % PERIODS.length].id));
  document.getElementById('deep-next').addEventListener('click', () => selectPeriod(PERIODS[(current + 1) % PERIODS.length].id));
  document.getElementById('deep-exit').addEventListener('click', () => app.exitDeepTime());

  /* ---------- AI 讲解（静态撰写，未接入实时模型） ---------- */
  app.deepCommentary = function (p) {
    show(aiPanel);
    aiBody.innerHTML = '';
    aiBody.appendChild(el('div', { class: 'ai-badge', text: 'AI 生成 · 依据公开科研资料撰写（未接入实时模型）' }));
    aiBody.appendChild(el('div', { class: 'ai-dates', text: `${p.name} ${p.en} · ${maText(p)}` }));
    for (const para of p.narration) aiBody.appendChild(el('p', { class: 'ai-text', text: para }));
    aiBody.appendChild(el('p', { class: 'ai-disclaimer', text: '本讲解由 AI 依据公开古生物学与古地理学资料撰写，年代为国际地层委员会通用约值，供教学参考，不作为测绘或事实依据。' }));
  };

  /* ---------- 布局：让侧栏/卡片/工具栏避开底部纪元时间轴 ---------- */
  function clearDeepLayout() {
    sidebar.style.bottom = '';
    tools.style.bottom = '';
    card.style.bottom = '';
    card.style.maxHeight = '';
  }

  function layoutDeep() {
    if (!active) return;
    const barRect = bar.getBoundingClientRect();
    const aboveBar = window.innerHeight - barRect.top + 10;
    const mobile = window.innerWidth < 860;
    const cardOpen = !card.classList.contains('hidden') && !card.classList.contains('collapsed');
    const cardUserSized = card.classList.contains('moved') || !!card.style.height;
    // 侧栏底边抬到时间轴上方，避免盖住播放/上一纪/下一纪按钮
    sidebar.style.bottom = aboveBar + 'px';
    if (mobile && cardOpen && !cardUserSized) {
      card.style.bottom = aboveBar + 'px';
      const cardRect = card.getBoundingClientRect();
      tools.style.bottom = (window.innerHeight - cardRect.top + 8) + 'px';
    } else {
      if (mobile && !cardUserSized) card.style.bottom = '';
      tools.style.bottom = aboveBar + 'px';
    }
    // 桌面卡片限高，使其底边（含拉伸手柄）落在时间轴上方
    if (!mobile && cardOpen && !cardUserSized) {
      const cardTop = card.getBoundingClientRect().top;
      card.style.maxHeight = Math.max(160, barRect.top - cardTop - 16) + 'px';
    }
  }

  let layoutRaf = null;
  function scheduleLayout() {
    if (layoutRaf) cancelAnimationFrame(layoutRaf);
    layoutRaf = requestAnimationFrame(() => { layoutRaf = null; layoutDeep(); });
  }
  window.addEventListener('resize', () => { if (active) scheduleLayout(); });

  /* ---------- 模式切换 ---------- */
  app.enterDeepTime = function () {
    if (active) return;
    if (app.state.mode === 'compare') app.exitCompare();
    if (app.state.follow) app.exitFollow();
    app.clearRouteState?.();
    app.clearContext();
    app.setMeasure(false);
    // 深时卡片每次进入都用全新布局，清掉现代模式遗留的移动/拉伸状态
    card.classList.remove('moved', 'collapsed', 'folded');
    card.style.width = card.style.height = card.style.maxHeight = '';
    card.style.left = card.style.top = card.style.bottom = '';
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

    const map = app.map;
    savedMaxZoom = map.getMaxZoom();
    map.setMaxZoom(4.5);
    map.setLayoutProperty('wayback', 'visibility', 'none');
    map.setLayoutProperty('wayback-base', 'visibility', 'none');
    ensureLayers();
    show(bar);

    current = 0;
    rotHalted = false;
    rotWanted = true;
    selectPeriod(PERIODS[0].id, { instant: true });
    cameraEase({ zoom: 1.35, pitch: 0, bearing: 0, duration: 1200 }, 1200);
    toast('深时模式：古地理图为科学复原示意，点击底部纪元板块切换时代');
  };

  app.exitDeepTime = function () {
    if (!active) return;
    active = false;
    stopPlay();
    stopRotation();
    rotWanted = false;
    fadeBusy = false;
    easing = false;
    clearTimeout(easeResumeTimer);
    fadeSeq++;
    app.state.mode = 'explore';
    document.body.classList.remove('deeptime');
    modeBtn.classList.remove('active');
    modeBtn.setAttribute('aria-pressed', 'false');
    hide(bar);
    hide(card);
    hide(aiPanel);
    clearDeepLayout();
    card.classList.remove('moved', 'collapsed', 'folded');
    card.style.width = card.style.height = card.style.left = card.style.top = '';

    const map = app.map;
    setOpacity('paleo-a', 0, 0);
    setOpacity('paleo-b', 0, 0);
    map.setLayoutProperty('wayback', 'visibility', 'visible');
    map.setLayoutProperty('wayback-base', 'visibility', 'visible');
    map.setMaxZoom(savedMaxZoom);
    app.timeline.show();
    document.getElementById('tool-measure').disabled = false;
    document.getElementById('tool-heatmap').disabled = false;
    activateTab(savedTab);
    app.setRelease(app.state.releaseIdx);
    map.easeTo({ center: [105, 32], zoom: 1.6, pitch: 0, bearing: 0, duration: 1000 });
  };

  modeBtn.addEventListener('click', () => {
    if (active) app.exitDeepTime();
    else app.enterDeepTime();
  });

  buildLists();
}