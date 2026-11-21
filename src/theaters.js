import { el, show, hide, pad2, fmtCoords, morphFrom, morphTo } from './ui.js';

function focusPolygon(t) {
  const [lon, lat] = t.coords, [dx, dy] = t.focusSpan;
  return {
    type: 'Feature', properties: {},
    geometry: { type: 'Polygon', coordinates: [[
      [lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]
    ]] }
  };
}

function setFocus(map, feature) {
  if (!map || !map.getStyle()) return;
  const data = feature ? { type: 'FeatureCollection', features: [feature] } : { type: 'FeatureCollection', features: [] };
  if (map.getSource('focus')) { map.getSource('focus').setData(data); return; }
  // 清理无需新建图层，尤其不能向尚未 load 的右图添加 source。
  if (!feature) return;
  map.addSource('focus', { type: 'geojson', data });
  map.addLayer({ id: 'focus-fill', type: 'fill', source: 'focus', paint: { 'fill-color': '#e8a33d', 'fill-opacity': 0.05 } });
  map.addLayer({ id: 'focus-line', type: 'line', source: 'focus', paint: { 'line-color': '#e8a33d', 'line-width': 1.5, 'line-dasharray': [3, 2], 'line-opacity': 0.95 } });
}

export function initTheaters(app) {
  const listEl = document.getElementById('theater-list');
  const card = document.getElementById('context-card');
  let focusSession = 0;
  let cardGen = 0;
  const pendingFocus = new Map();
  function cancelFocus() {
    focusSession++;
    for (const [map, loaded] of pendingFocus) map.off('load', loaded);
    pendingFocus.clear();
  }
  function focusTheater(t) {
    const session = focusSession;
    const feature = focusPolygon(t);
    for (const map of [app.map, app.mapB]) {
      if (!map) continue;
      const paint = () => {
        if (pendingFocus.get(map) === paint) pendingFocus.delete(map);
        if (session === focusSession && app.state.activeTheater === t.id) setFocus(map, feature);
      };
      if (map === app.map || app.mapBLoaded) paint();
      else { pendingFocus.set(map, paint); map.once('load', paint); }
    }
  }

  const groups = { china: '中国 · 本土变迁', world: '世界 · 全球地标' };
  const ordered = Object.keys(groups).flatMap(region => app.theaters.filter(x => x.region === region));
  const numberOf = id => ordered.findIndex(x => x.id === id) + 1;
  document.querySelector('.sidebar-tab[data-panel="panel-theaters"]').dataset.count = ordered.length;
  for (const [region, label] of Object.entries(groups)) {
    listEl.appendChild(el('div', { class: 'list-group', text: label }));
    for (const t of app.theaters.filter(x => x.region === region)) {
      const item = el('button', { class: 'theater-item', 'data-id': t.id }, [
        el('span', { class: 'item-idx', text: pad2(numberOf(t.id)) }),
        el('span', { class: 'item-main' }, [
          el('span', { class: 'theater-name', text: t.name }),
          el('span', { class: 'theater-en', text: t.nameEn })
        ])
      ]);
      item.addEventListener('click', () => app.showTheater(t.id));
      // 悬停 180ms 后预热该剧场最早/最新两期瓦片，点击时直接命中缓存
      let hoverTimer = null;
      item.addEventListener('mouseenter', () => {
        clearTimeout(hoverTimer);
        hoverTimer = setTimeout(() => {
          app.prefetchStop?.({ coords: t.coords, zoom: t.zoom }, [app.theaterMeta.earlyRelease, app.theaterMeta.lateRelease]);
        }, 180);
      });
      item.addEventListener('mouseleave', () => clearTimeout(hoverTimer));
      listEl.appendChild(item);
    }
  }

  app.showTheater = function (id) {
    const t = app.theaters.find(x => x.id === id);
    if (!t) return;
    if (app.state.mode === 'deeptime') app.exitDeepTime();
    app.clearRouteState?.();
    // 先取消旧场景，再建立新关注会话；clearContext 不取消剧场悬停预热。
    app.clearContext();
    app.state.activeTheater = id;
    app.state.activeRoute = null;
    document.querySelectorAll('.theater-item').forEach(n => n.classList.toggle('active', n.dataset.id === id));
    document.querySelectorAll('.route-item').forEach(n => n.classList.remove('active'));

    const earlyIdx = Math.max(0, app.releases.findIndex(r => r.n === app.theaterMeta.earlyRelease));
    const lateMatch = app.releases.findIndex(r => r.n === app.theaterMeta.lateRelease);
    const lateIdx = lateMatch < 0 ? app.releases.length - 1 : lateMatch;
    app.enterCompare({ earlyIdx, lateIdx, center: t.coords, zoom: t.zoom, pitch: t.pitch, bearing: t.bearing });
    focusTheater(t);

    renderCard(t);
    show(card);
    cardGen++;
    card.getAnimations?.().forEach(a => a.cancel());
    const src = document.querySelector('.theater-item.active')?.getBoundingClientRect();
    app.enterFocus();
    app.syncTheaterZoom?.();
    morphFrom(card, src, { radius: '12px', duration: 420 });
  };

  function renderCard(t) {
    card.innerHTML = '';
    card.appendChild(el('div', { class: 'card-head' }, [
      el('div', {}, [
        el('div', { class: 'card-kicker', text: `变化剧场 ${pad2(numberOf(t.id))} / ${pad2(ordered.length)}` }),
        el('div', { class: 'card-title', text: t.name }),
        el('div', { class: 'card-sub', text: `${t.nameEn} · ${fmtCoords(t.coords).join(' ')}` })
      ]),
      el('button', { class: 'card-close', title: '关闭', 'aria-label': '关闭', html: '&times;', onclick: () => { app.exitCompare(); app.clearContext(); } })
    ]));
    card.appendChild(el('p', { class: 'card-narration', text: t.narration }));
    const learning = (key, label) => t.learning?.[key]
      ? el('p', { class: 'anchor-text', text: `${label}：${[].concat(t.learning[key]).join('；')}` }) : null;
    const sources = [].concat(t.sources || app.theaterMeta.sources || []).map(source => {
      const url = typeof source === 'string' ? source : source.url;
      const label = typeof source === 'string' ? source : source.title || source.name || source.label || url;
      return el('p', { class: 'anchor-hint' }, [
        '来源：', /^https?:\/\//i.test(url || '')
          ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: label })
          : el('span', { text: label })
      ]);
    });
    // 单图量测只切地图，不 clearContext / 重绘：保留当前剧场、任务页和用户所选两期。
    let measurementPair = null;
    const measure = side => {
      if (app.state.activeTheater !== t.id) return;
      if (!measurementPair || app.state.mode === 'compare') {
        const { earlyIdx, lateIdx } = app.state.compare;
        measurementPair = { earlyIdx, lateIdx };
      }
      app.invalidateAnalysis?.(); app.cancelAI?.();
      app.exitCompare();
      app.setRelease(measurementPair[side]);
      app.setMeasure(true);
      measureStatus.textContent = `正在单图量测${side === 'earlyIdx' ? '早期' : '晚期'}版本（${app.releases[measurementPair[side]].d}）。仅量距离，非面积；完成后可返回双期对比。`;
    };
    const measureStatus = el('p', { class: 'anchor-hint', role: 'status', text: '双期对比下不可测距。请选择单图早期或晚期，在地图点击两点量距离（非面积），再返回双期对比。' });
    const measureActions = el('div', { class: 'card-actions' }, [
      el('button', { class: 'btn', text: '单图量测早期', onclick: () => measure('earlyIdx') }),
      el('button', { class: 'btn', text: '单图量测晚期', onclick: () => measure('lateIdx') }),
      el('button', { class: 'btn', text: '返回双期对比', onclick: () => {
        if (app.state.activeTheater !== t.id) return;
        app.invalidateAnalysis?.(); app.cancelAI?.();
        app.setMeasure(false);
        app.enterCompare(measurementPair || { earlyIdx: app.state.compare.earlyIdx, lateIdx: app.state.compare.lateIdx });
        measurementPair = null;
        measureStatus.textContent = '已恢复所选两期对比，测距已关闭。可再次选择单图量距离（非面积）。';
      } })
    ]);
    // 学习内容放入原有两页，不另建空 tab。
    const sections = [
      { id: 'knowledge', label: '课程知识点', body: [
        el('div', { class: 'anchor-title', text: t.knowledge.title }),
        el('p', { class: 'anchor-text', text: t.knowledge.text }),
        learning('observe', '观察'), learning('evidence', '证据'), ...sources
      ] },
      { id: 'task', label: '判读小任务', body: [
        el('p', { class: 'anchor-text', text: t.task.prompt }),
        el('p', { class: 'anchor-hint', text: t.task.hint }),
        learning('caution', '判读边界'), learning('question', '思考问题'), measureStatus, measureActions
      ] }
    ];
    const tabs = el('div', { class: 'card-tabs', role: 'tablist', 'aria-label': '剧场学习内容' });
    const panels = sections.map(s => el('div', { id: `theater-panel-${s.id}`, class: `anchor ${s.id}`, role: 'tabpanel', 'aria-labelledby': `theater-tab-${s.id}`, tabindex: '0' }, s.body));
    const select = id => sections.forEach((s, i) => {
      const isOn = s.id === id;
      tabs.children[i].classList.toggle('active', isOn);
      tabs.children[i].setAttribute('aria-selected', String(isOn));
      tabs.children[i].tabIndex = isOn ? 0 : -1;
      panels[i].classList.toggle('hidden', !isOn);
    });
    sections.forEach((s, i) => tabs.appendChild(el('button', {
      id: `theater-tab-${s.id}`, class: `card-tab ${s.id}`, role: 'tab', 'aria-controls': `theater-panel-${s.id}`, text: s.label,
      onclick: () => select(s.id),
      onkeydown: e => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? sections.length - 1 : (i + 1) % sections.length;
        select(sections[next].id); tabs.children[next].focus();
      }
    })));
    card.append(tabs, ...panels);
    select('knowledge');
    card.appendChild(el('div', { class: 'card-actions' }, [
      el('button', { class: 'btn', text: '抽样寻找变化', onclick: () => app.diffScan() }),
      el('button', { class: 'btn', text: 'AI 解说', onclick: () => app.aiCommentary() })
    ]));
    card.appendChild(el('div', { class: 'card-note', text: '虚线框为变化关注区（示意）。解说仅描述影像可见变化。现代影像版本的日期是发布日期，不是拍摄日期，也不等同于叙事年代。' }));
    const position = numberOf(t.id);
    const prev = ordered[(position - 2 + ordered.length) % ordered.length];
    const next = ordered[position % ordered.length];
    card.appendChild(el('div', { class: 'card-nav' }, [
      el('button', { class: 'card-nav-btn', text: `上一个：${prev.name}`, onclick: () => app.showTheater(prev.id) }),
      el('button', { class: 'card-nav-btn', text: `下一个：${next.name}`, onclick: () => app.showTheater(next.id) })
    ]));
  }

  app.clearContext = function () {
    cancelFocus();
    app.invalidateAnalysis?.();
    app.cancelAI?.();
    app.setMeasure?.(false);
    app.leaveFocus?.();
    const item = document.querySelector('.theater-item.active');
    app.state.activeTheater = null;
    document.querySelectorAll('.theater-item').forEach(n => n.classList.remove('active'));
    // 共享元素返回：卡片反向收缩回列表条目原位
    const gen = ++cardGen;
    const target = item && !card.classList.contains('hidden') && !card.classList.contains('moved') && !card.classList.contains('zoom-away')
      ? item.getBoundingClientRect() : null;
    const anim = target ? morphTo(card, target, { radius: '12px' }) : null;
    if (anim) {
      document.getElementById('card-chrome')?.classList.add('hidden');
      anim.onfinish = () => { if (gen === cardGen) { hide(card); card.style.animation = ''; } };
    } else hide(card);
    setFocus(app.map, null); setFocus(app.mapB, null);
  };

  app.theatersUI = { setFocus };

  // 缩放感知：拉远到明显不再是该剧场尺度时，收起讲解卡与主动提示；拉近后恢复。
  app.theaterZoomOk = function () {
    const id = app.state.activeTheater;
    if (!id) return true;
    const t = app.theaters.find(x => x.id === id);
    if (!t) return true;
    return app.map.getZoom() >= t.zoom - 4;
  };
  function syncZoomVisibility() {
    const ok = app.theaterZoomOk();
    card.classList.toggle('zoom-away', !ok);
    document.getElementById('card-chrome')?.classList.toggle('zoom-away', !ok);
    document.getElementById('compare-controls')?.classList.toggle('zoom-away', !ok);
    app.agent?.sceneVisibility?.(ok);
  }
  app.map.on('moveend', syncZoomVisibility);
  app.map.on('zoomend', syncZoomVisibility);
  app.syncTheaterZoom = syncZoomVisibility;
}