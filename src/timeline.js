import { el, show, hide } from './ui.js';

export function initTimeline(app) {
  const bar = document.getElementById('timeline-bar');
  const slider = el('input', { type: 'range', min: 0, max: app.releases.length - 1, value: app.state.releaseIdx, class: 'timeline-slider', 'aria-label': '时间轴' });
  const countText = idx => `第 ${idx + 1} / ${app.releases.length} 期`;
  const dateLabel = el('div', { class: 'timeline-date', text: app.releases[app.state.releaseIdx].d });
  const countLabel = el('div', { class: 'timeline-count', text: countText(app.state.releaseIdx) });
  const playBtn = el('button', { class: 'timeline-play', title: '播放时间变迁', 'aria-label': '播放时间变迁', html: '&#9654;' });
  const ticks = el('div', { class: 'timeline-ticks' });

  const years = [...new Set(app.releases.map(r => r.d.slice(0, 4)))];
  for (const y of years) {
    const idx = app.releases.findIndex(r => r.d.startsWith(y));
    const tick = el('span', { class: 'tick', text: y, style: `left:${(idx / (app.releases.length - 1)) * 100}%` });
    ticks.appendChild(tick);
  }

  let playing = false, timer = null;
  function stopPlay() {
    playing = false; clearInterval(timer);
    playBtn.innerHTML = '&#9654;'; playBtn.classList.remove('playing');
  }
  playBtn.addEventListener('click', () => {
    if (playing) { stopPlay(); return; }
    playing = true; playBtn.innerHTML = '&#10074;&#10074;'; playBtn.classList.add('playing');
    timer = setInterval(() => {
      let next = app.state.releaseIdx + 1;
      if (next >= app.releases.length) { next = 0; }
      app.setRelease(next);
    }, 650);
  });

  slider.addEventListener('input', () => { stopPlay(); app.setRelease(+slider.value); });

  bar.append(playBtn, el('div', { class: 'timeline-track' }, [ticks, slider]), el('div', { class: 'timeline-readout' }, [dateLabel, countLabel]));

  app.timeline = {
    sync() {
      slider.value = app.state.releaseIdx;
      dateLabel.textContent = app.releases[app.state.releaseIdx].d;
      countLabel.textContent = countText(app.state.releaseIdx);
    },
    show() { show(bar); },
    hide() { stopPlay(); hide(bar); },
    stopPlay
  };
}