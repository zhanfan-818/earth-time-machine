import { el, show, hide, toast } from './ui.js';

const FRAME_DWELL_MS = 750;
const READY_TIMEOUT_MS = 8000;
const READY_POLL_MS = 100;
const RANGE_THROTTLE_MS = 120;

export function initTimeline(app) {
  const bar = document.getElementById('timeline-bar');
  const slider = el('input', { type: 'range', min: 0, max: app.releases.length - 1, value: app.state.releaseIdx, class: 'timeline-slider', 'aria-label': '影像版本发布时间轴' });
  const countText = idx => `第 ${idx + 1} / ${app.releases.length} 期`;
  const dateLabel = el('div', { class: 'timeline-date' });
  const countLabel = el('div', { class: 'timeline-count' });
  const playBtn = el('button', { class: 'timeline-play', title: '播放时间变迁', 'aria-label': '播放时间变迁', 'aria-pressed': 'false', html: '&#9654;' });
  const ticks = el('div', { class: 'timeline-ticks' });

  const years = [...new Set(app.releases.map(r => r.d.slice(0, 4)))];
  for (const y of years) {
    const idx = app.releases.findIndex(r => r.d.startsWith(y));
    const tick = el('span', { class: 'tick', text: y, 'data-idx': idx, style: `left:${(idx / (app.releases.length - 1)) * 100}%` });
    ticks.appendChild(tick);
  }

  // 播放与拖动互斥，共用一个可取消的 timeout，不积压帧或滑块提交。
  let playing = false, timer = null, pendingIdx = null;
  let waitingSince = 0, readySince = null;
  const isHidden = () => document.hidden || bar.classList.contains('hidden');

  // 滚动码表：日期逐位翻滚跳变；磁吸刻度：当前版本最近的年份刻度呼吸发光
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function renderDate(idx) {
    const prefix = '版本发布：';
    const date = app.releases[idx].d;
    const prev = dateLabel.dataset.date || '';
    dateLabel.textContent = '';
    dateLabel.appendChild(el('span', { class: 'tl-prefix', text: prefix }));
    const reel = el('span', { class: 'tl-odo' });
    [...date].forEach((ch, i) => {
      const cell = el('span', { class: 'tl-cell' }, [el('span', { class: 'tl-digit', text: ch })]);
      if (prev && prev[i] !== ch && !reduce()) {
        cell.firstChild.animate([
          { transform: 'translateY(-70%)', opacity: 0 },
          { transform: 'translateY(0)', opacity: 1 },
        ], { duration: 300, easing: 'cubic-bezier(0.22, 0.9, 0.3, 1)', delay: i * 16 });
      }
      reel.appendChild(cell);
    });
    dateLabel.appendChild(reel);
    dateLabel.dataset.date = date;
  }
  function syncTicks(idx) {
    let active = null;
    for (const tk of ticks.children) if (+tk.dataset.idx <= idx) active = tk;
    for (const tk of ticks.children) tk.classList.toggle('active', tk === active);
  }

  function preview(idx) {
    slider.value = idx;
    renderDate(idx);
    syncTicks(idx);
    countLabel.textContent = countText(idx);
    slider.setAttribute('aria-valuetext', `版本发布 ${app.releases[idx].d}，${countText(idx)}`);
  }

  function cancelTimer() {
    clearTimeout(timer);
    timer = null;
  }

  function updatePlayButton() {
    const label = playing ? '暂停时间变迁' : '播放时间变迁';
    playBtn.innerHTML = playing ? '&#10074;&#10074;' : '&#9654;';
    playBtn.classList[playing ? 'add' : 'remove']('playing');
    playBtn.setAttribute('title', label);
    playBtn.setAttribute('aria-label', label);
    playBtn.setAttribute('aria-pressed', String(playing));
  }

  function stopPlay() {
    playing = false;
    cancelTimer();
    readySince = null;
    if (pendingIdx !== null) preview(app.state.releaseIdx);
    pendingIdx = null;
    updatePlayButton();
  }

  function schedule(callback, ms) {
    cancelTimer();
    timer = setTimeout(() => { timer = null; callback(); }, ms);
  }

  function playFrame() {
    if (!playing) return;
    if (isHidden()) { stopPlay(); return; }
    const now = Date.now();
    const ready = app.map?.areTilesLoaded() && !app.map.isMoving();
    if (!ready) {
      readySince = null;
      if (now - waitingSince >= READY_TIMEOUT_MS) {
        stopPlay();
        toast('影像尚未就绪，已暂停播放；待地图加载后可点击播放重试。');
        return;
      }
      schedule(playFrame, Math.min(READY_POLL_MS, READY_TIMEOUT_MS - (now - waitingSince)));
      return;
    }
    if (readySince === null) readySince = now;
    const remaining = FRAME_DWELL_MS - (now - readySince);
    if (remaining > 0) {
      schedule(playFrame, Math.min(READY_POLL_MS, remaining));
      return;
    }
    app.setRelease((app.state.releaseIdx + 1) % app.releases.length);
    // setRelease 会同步 timeline；sync 不取消播放，而 hide/stopPlay 仍能终止它。
    if (!playing) return;
    waitingSince = Date.now();
    readySince = null;
    schedule(playFrame, READY_POLL_MS);
  }

  function commitRange() {
    const idx = pendingIdx;
    pendingIdx = null;
    if (idx === null || isHidden()) return;
    if (idx !== app.state.releaseIdx) app.setRelease(idx);
    preview(idx);
  }

  playBtn.addEventListener('click', () => {
    if (playing) { stopPlay(); return; }
    if (isHidden()) return;
    stopPlay();
    playing = true;
    waitingSince = Date.now();
    updatePlayButton();
    playFrame();
  });

  slider.addEventListener('input', () => {
    if (isHidden()) return;
    const idx = +slider.value;
    if (playing) stopPlay();
    pendingIdx = idx;
    preview(idx);
    // 不重置已有窗口：连续拖动也每 120ms 提交最新值，而不是等松手才更新。
    if (timer === null) schedule(commitRange, RANGE_THROTTLE_MS);
  });
  slider.addEventListener('change', () => {
    if (isHidden()) return;
    const idx = +slider.value;
    stopPlay();
    pendingIdx = idx;
    commitRange();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopPlay();
  });

  bar.append(playBtn, el('div', { class: 'timeline-track' }, [ticks, slider]), el('div', { class: 'timeline-readout' }, [dateLabel, countLabel]));

  app.timeline = {
    sync() { preview(pendingIdx ?? app.state.releaseIdx); },
    show() { preview(app.state.releaseIdx); show(bar); },
    hide() { stopPlay(); hide(bar); },
    stopPlay
  };
  app.timeline.sync();
}