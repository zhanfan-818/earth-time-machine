import { el, show, hide, pad2, fmtCoords } from './ui.js';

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
  map.addSource('focus', { type: 'geojson', data });
  map.addLayer({ id: 'focus-fill', type: 'fill', source: 'focus', paint: { 'fill-color': '#e8a33d', 'fill-opacity': 0.05 } });
  map.addLayer({ id: 'focus-line', type: 'line', source: 'focus', paint: { 'line-color': '#e8a33d', 'line-width': 1.5, 'line-dasharray': [3, 2], 'line-opacity': 0.95 } });
}

export function initTheaters(app) {
  const listEl = document.getElementById('theater-list');
  const card = document.getElementById('context-card');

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
    app.state.activeTheater = id;
    app.state.activeRoute = null;
    document.querySelectorAll('.theater-item').forEach(n => n.classList.toggle('active', n.dataset.id === id));
    document.querySelectorAll('.route-item').forEach(n => n.classList.remove('active'));

    const earlyIdx = app.releases.findIndex(r => r.n === app.theaterMeta.earlyRelease);
    const lateIdx = app.releases.findIndex(r => r.n === app.theaterMeta.lateRelease);
    app.enterCompare({ earlyIdx, lateIdx, center: t.coords, zoom: t.zoom, pitch: t.pitch, bearing: t.bearing });

    const focus = focusPolygon(t);
    setTimeout(() => { setFocus(app.map, focus); setFocus(app.mapB, focus); }, 400);

    renderCard(t);
    show(card);
    app.enterFocus();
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
    // 学习锚点：知识点与判读任务一次只展开一项，卡片不再拉得很长
    const sections = [
      { id: 'knowledge', label: '课程知识点', body: [
        el('div', { class: 'anchor-title', text: t.knowledge.title }),
        el('p', { class: 'anchor-text', text: t.knowledge.text })
      ] },
      { id: 'task', label: '判读小任务', body: [
        el('p', { class: 'anchor-text', text: t.task.prompt }),
        el('p', { class: 'anchor-hint', text: t.task.hint })
      ] }
    ];
    const tabs = el('div', { class: 'card-tabs', role: 'tablist' });
    const panels = sections.map(s => el('div', { class: `anchor ${s.id}`, role: 'tabpanel' }, s.body));
    const select = id => sections.forEach((s, i) => {
      const isOn = s.id === id;
      tabs.children[i].classList.toggle('active', isOn);
      tabs.children[i].setAttribute('aria-selected', String(isOn));
      panels[i].classList.toggle('hidden', !isOn);
    });
    for (const s of sections) tabs.appendChild(el('button', { class: `card-tab ${s.id}`, role: 'tab', text: s.label, onclick: () => select(s.id) }));
    card.append(tabs, ...panels);
    select('knowledge');
    card.appendChild(el('div', { class: 'card-actions' }, [
      el('button', { class: 'btn', text: '找变化最大时刻', onclick: () => app.diffScan() }),
      el('button', { class: 'btn', text: 'AI 解说', onclick: () => app.aiCommentary() })
    ]));
    card.appendChild(el('div', { class: 'card-note', text: '虚线框为变化关注区（示意）。解说仅描述影像可见变化。' }));
    const position = numberOf(t.id);
    const prev = ordered[(position - 2 + ordered.length) % ordered.length];
    const next = ordered[position % ordered.length];
    card.appendChild(el('div', { class: 'card-nav' }, [
      el('button', { class: 'card-nav-btn', text: `上一个：${prev.name}`, onclick: () => app.showTheater(prev.id) }),
      el('button', { class: 'card-nav-btn', text: `下一个：${next.name}`, onclick: () => app.showTheater(next.id) })
    ]));
  }

  app.clearContext = function () {
    hide(card);
    app.leaveFocus?.();
    app.state.activeTheater = null;
    document.querySelectorAll('.theater-item').forEach(n => n.classList.remove('active'));
    setFocus(app.map, null); setFocus(app.mapB, null);
  };

  app.theatersUI = { setFocus };
}