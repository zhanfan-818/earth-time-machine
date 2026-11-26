import { el, show, hide, debounce } from './ui.js';
import { PERIODS } from './deeptime-data.js';
import { geocodePlace } from './search.js';

const AI_ENDPOINT = '/functions/v1/app';
const LOGO = './qwen-logo.png';
const POS_KEY = 'etm-agent-ball';
const MAX_BUBBLES = 4;

const THEATER_ALIASES = {
  shenzhen: ['深圳', '前海'], aral: ['咸海'], hkzm: ['港珠澳', '跨海大桥'],
  pudong: ['浦东', '前滩', '上海'], palm: ['棕榈岛', '迪拜'], amazon: ['亚马逊', '雨林'],
  upsala: ['乌普萨拉', '冰川'], vegas: ['拉斯维加斯', '赌城'], tengger: ['腾格里', '光伏'],
  daxing: ['大兴', '机场'], coal: ['霍林河', '煤矿'], antakya: ['安塔基亚', '地震'],
};
const PERIOD_ALIASES = {
  jurassic: ['恐龙', '恐龙时代'], hadean: ['地球诞生', '岩浆海', '月球形成'],
  archean: ['生命起源', '最早的生命'], proterozoic: ['雪球地球', '大氧化'],
  cambrian: ['生命大爆发'], permian: ['最大灭绝'], cretaceous: ['恐龙灭绝', '小行星撞击'],
  quaternary: ['冰期', '人类文明'],
};
const ROUTE_ALIASES = {
  'long-march': ['长征'], 'zheng-he': ['郑和'], 'silk-road': ['丝绸'],
  magellan: ['麦哲伦'], titanic: ['泰坦尼克'], columbus: ['哥伦布'],
};
const KNOWLEDGE_RE = /知识点|课程|考点/;
const COMMENTARY_RE = /解说|讲解|讲讲|讲一讲|介绍|说说/;
const QUESTION_RE = /[？?]|为什么|为何|如何|怎么|什么|多少|是否|哪里|哪些|能否|吗/;
const NAV_RE = /带我(?:去|看|回)|我想(?:去|看)|想去|前往|回到|打开|切换到|导航(?:到|去)|跳转到|定位到|飞到|^(?:去|看|看看)/;
const NAV_LEAD_RE = /^(?:请|麻烦|帮我|给我)?(?:带我去看|带我看|带我去|带我回|我想去看|我想去|我想看|想去看看|想去|想看|前往|导航到|导航去|跳转到|跳到|定位到|飞到|回到|打开|切换到|去看看|去看|看看|去|看)(?:一下|到|去|往)?/;
const NAV_TAIL_RE = /(?:的)?(?:变迁|变化|今昔对比|对比|影像|卫星影像|卫星图|地图|样子|现状|发展)?(?:吧|呀|啊|呢|看看|看一下|一下)?[。！!，,、\s]*$/;
const NOT_PLACE_RE = /恐龙|三叶虫|菊石|化石|冰期|冰盖|大灭绝|演化|板块|泛大陆|盘古|古生物|深时|寒武|奥陶|志留|泥盆|石炭|二叠|三叠|侏罗|白垩|古近|新近|第四纪|冥古|太古|元古|显生|(?:纪|世|宙)$/;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const vw = () => window.innerWidth, vh = () => window.innerHeight;
const firstSentence = s => (s.split('。')[0] + '。');

export function initAgent(app) {
  const ball = document.getElementById('agent-ball');
  const panel = document.getElementById('agent-panel');
  const messages = document.getElementById('agent-messages');
  const chipsRow = document.getElementById('agent-chips');
  const form = document.getElementById('agent-form');
  const input = document.getElementById('agent-input');
  const stack = document.getElementById('agent-stack');
  const col = document.getElementById('agent-bubbles');
  const quickForm = document.getElementById('agent-quick-form');
  const quickInput = document.getElementById('agent-quick-input');
  const ask = document.getElementById('agent-ask');

  const timings = { idleMs: 20000, nudgeMs: 2600, fadeMs: 5000, fadeDurMs: 900, edgeMs: 8500 };
  const catalog = [
    ...app.theaters.map(t => ({ type: 'theater', id: t.id, name: t.name })),
    ...PERIODS.map(p => ({ type: 'period', id: p.id, name: p.name })),
    ...app.routes.map(r => ({ type: 'route', id: r.id, name: r.name })),
    ...app.gazetteer.map(g => ({ type: 'place', id: g.name, name: g.name })),
  ];
  const history = [];
  const dismissed = new Set();
  let ctx = null;
  let panelOpen = false;
  let stackOpen = false;
  let busy = false;
  let welcomed = false;
  let greeted = false;
  let lastActive = Date.now();
  let nudgeTimer = null;
  let sceneVisible = true;
  let drag = null;
  let askText = '';
  let activeTurn = null, executingAction = false, conversationStart = 0;
  let suppressClick = false;
  const cancelButtons = [form, quickForm].map(target => {
    const button = el('button', { type: 'button', class: 'agent-chip hidden', text: '停止', onclick: () => cancelChat() });
    target.appendChild(button);
    return button;
  });
  function setBusy(value) {
    busy = value;
    for (const button of cancelButtons) button.classList.toggle('hidden', !value);
    for (const target of [form, quickForm]) {
      target.setAttribute('aria-busy', String(value));
      target.querySelector('[type="submit"]').disabled = value;
    }
  }
  function finishTurn(turn) {
    clearTimeout(turn.timer);
    turn.typingPanel?.remove(); turn.typingBub?.remove();
    if (activeTurn === turn) { activeTurn = null; setBusy(false); }
  }
  function cancelChat() {
    app.stopVoice?.();
    if (!activeTurn) return;
    activeTurn.cancelled = true;
    activeTurn.controller.abort();
    finishTurn(activeTurn);
  }

  /* ---------- 打字机：文字逐个蹦出 ---------- */
  const typers = new Set();
  function typeText(p, text, onDone) {
    const total = text.length;
    const tick = total > 160 ? 12 : 20;
    let i = 0;
    p.textContent = '';
    const timer = setInterval(() => {
      if (!p.isConnected) { clearInterval(timer); typers.delete(timer); return; }
      i = Math.min(total, i + 1);
      p.textContent = text.slice(0, i);
      if (p.closest('.agent-bub')) placeStack();
      else messages.scrollTop = messages.scrollHeight;
      if (i >= total) { clearInterval(timer); typers.delete(timer); onDone?.(); }
    }, tick);
    typers.add(timer);
    return timer;
  }

  /* ---------- 悬浮球：全屏拖动 ---------- */
  function setBallPos(x, y) {
    ball.style.left = x + 'px'; ball.style.top = y + 'px';
    ball.style.right = 'auto'; ball.style.bottom = 'auto';
  }
  function ballSize() { return ball.offsetWidth || 56; }
  try {
    const saved = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
    if (saved && typeof saved.x === 'number') setBallPos(clamp(saved.x, 4, vw() - ballSize() - 4), clamp(saved.y, 4, vh() - ballSize() - 4));
    else setBallPos(vw() - ballSize() - 16, vh() - 170);
  } catch { setBallPos(vw() - 72, vh() - 170); }

  ball.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    cancelEdge();
    suppressClick = false;
    const r = ball.getBoundingClientRect();
    drag = { x: e.clientX, y: e.clientY, left: r.left, top: r.top, moved: false };
    ball.setPointerCapture(e.pointerId);
  });
  ball.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    drag.moved = true;
    hide(ask);
    document.body.classList.add('agent-dragging');
    setBallPos(clamp(drag.left + dx, 4, vw() - ballSize() - 4), clamp(drag.top + dy, 4, vh() - ballSize() - 4));
    placeStack();
  });
  ball.addEventListener('pointerup', () => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    document.body.classList.remove('agent-dragging');
    suppressClick = true; // The following synthetic click must not toggle a second time.
    if (moved) {
      const r = ball.getBoundingClientRect();
      try { localStorage.setItem(POS_KEY, JSON.stringify({ x: r.left, y: r.top })); } catch { /* 隐私模式忽略 */ }
      placeStack();
      armEdge();
    } else activateBall();
  });
  function activateBall() {
    if (panelOpen) { hide(panel); panelOpen = false; openStack(); }
    else toggleStack();
  }
  if (ball.tagName !== 'BUTTON') { ball.setAttribute('role', 'button'); ball.tabIndex = 0; }
  ball.setAttribute('aria-controls', 'agent-stack agent-panel');
  ball.setAttribute('aria-expanded', 'false');
  ball.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    if (e.repeat) return;
    suppressClick = false;
    activateBall();
  });
  ball.addEventListener('click', () => {
    if (suppressClick) { suppressClick = false; return; }
    activateBall();
  });
  ball.addEventListener('pointercancel', () => { drag = null; suppressClick = true; document.body.classList.remove('agent-dragging'); });
  ball.addEventListener('contextmenu', e => {
    e.preventDefault();
    panelOpen ? closePanel() : openPanel();
  });
  window.addEventListener('resize', () => {
    const r = ball.getBoundingClientRect();
    setBallPos(clamp(r.left, 4, vw() - ballSize() - 4), clamp(r.top, 4, vh() - ballSize() - 4));
    placeStack();
  });

  function wiggle() {
    ball.classList.remove('agent-wiggle');
    void ball.offsetWidth;
    ball.classList.add('agent-wiggle');
    setTimeout(() => ball.classList.remove('agent-wiggle'), 1100);
  }

  /* ---------- 气泡自动隐去：输入结束约 5 秒后逐渐透明 ---------- */
  let fadeTimer = null, fadeHideTimer = null, lastInputAt = 0;
  function cancelFade() {
    clearTimeout(fadeTimer); clearTimeout(fadeHideTimer);
    stack.classList.remove('fading');
  }
  function armFade() {
    clearTimeout(fadeTimer);
    fadeTimer = setTimeout(startFade, timings.fadeMs);
  }
  function startFade() {
    if (stack.classList.contains('hidden') || panelOpen) return;
    // 正在输入 / 回复进行中不打断；指针停留不再阻止隐去
    if (busy || activeTurn || typers.size || Date.now() - lastInputAt < 2500) {
      fadeTimer = setTimeout(startFade, 1200);
      return;
    }
    if (![...col.children].some(n => !n.classList.contains('nudge'))) return;
    stack.style.transitionDuration = timings.fadeDurMs + 'ms';
    stack.classList.add('fading');
    fadeHideTimer = setTimeout(() => {
      stack.classList.remove('fading');
      hide(stack); hide(quickForm);
      stackOpen = false;
      ball.setAttribute('aria-expanded', 'false');
      armEdge();
    }, timings.fadeDurMs);
  }
  // 主动交互（点按/滚动阅读）重置 5 秒计时，松手后照常隐去
  stack.addEventListener('pointerdown', () => { cancelFade(); armFade(); });
  quickInput.addEventListener('input', () => { lastInputAt = Date.now(); cancelFade(); armFade(); });

  /* ---------- 对话结束 8~9 秒后慢慢回到屏幕左右边缘 ---------- */
  let edgeTimer = null, glideTimer = null;
  function cancelEdge() {
    clearTimeout(edgeTimer); clearTimeout(glideTimer);
    ball.classList.remove('gliding');
  }
  function armEdge() {
    clearTimeout(edgeTimer);
    edgeTimer = setTimeout(glideToEdge, timings.edgeMs);
  }
  function glideToEdge() {
    if (panelOpen || stackOpen || drag || !stack.classList.contains('hidden')) return;
    const r = ball.getBoundingClientRect(), s = ballSize();
    if (r.left <= 24 || r.right >= vw() - 24) return;
    const x = r.left + r.width / 2 < vw() / 2 ? 12 : vw() - s - 12;
    const y = clamp(r.top, 76, vh() - s - 64);
    ball.classList.add('gliding');
    setBallPos(x, y);
    glideTimer = setTimeout(() => {
      ball.classList.remove('gliding');
      try { localStorage.setItem(POS_KEY, JSON.stringify({ x, y })); } catch { /* 隐私模式忽略 */ }
      placeStack();
    }, 1700);
  }

  /* ---------- 滚动展开动画：起点为球，方向朝屏幕中心 ---------- */
  function rollFromBall(node) {
    const b = ball.getBoundingClientRect(), r = node.getBoundingClientRect();
    node.style.setProperty('--roll-x', (b.left + b.width / 2 - (r.left + r.width / 2)) + 'px');
    node.style.setProperty('--roll-y', (b.top + b.height / 2 - (r.top + r.height / 2)) + 'px');
    node.classList.remove('rolling');
    void node.offsetWidth;
    node.classList.add('rolling');
    setTimeout(() => {
      node.classList.remove('rolling');
      if (node === stack) placeStack();
    }, 450);
  }

  /* ---------- 气泡列（默认对话形态） ---------- */
  function placeStack() {
    if (stack.classList.contains('hidden')) return;
    const r = stack.getBoundingClientRect(), b = ball.getBoundingClientRect();
    const left = clamp(b.left + b.width / 2 - r.width / 2, 8, vw() - r.width - 8);
    stack.style.left = left + 'px';
    // 上方用 bottom 锚定：气泡增多时向上长，不会盖住球
    const above = b.top - 12 - r.height >= 8;
    stack.classList.toggle('below', !above);
    if (above) {
      stack.style.top = 'auto';
      stack.style.bottom = (vh() - b.top + 12) + 'px';
    } else {
      stack.style.bottom = 'auto';
      stack.style.top = clamp(b.bottom + 12, 8, Math.max(8, vh() - r.height - 8)) + 'px';
    }
    setTailX();
  }
  function setTailX() {
    const tail = col.querySelector('.agent-bub.tail');
    if (!tail) return;
    const b = ball.getBoundingClientRect(), r = tail.getBoundingClientRect();
    tail.style.setProperty('--tail-x', clamp(b.left + b.width / 2 - r.left - 9, 10, Math.max(10, r.width - 28)) + 'px');
  }
  function tailTo(node) {
    col.querySelectorAll('.agent-bub.tail').forEach(n => n.classList.remove('tail'));
    node.classList.add('tail');
    setTailX();
  }
  function addBubble(role, text, badge, extraClass, animate) {
    const node = el('div', { class: 'agent-bub ' + role + (extraClass ? ' ' + extraClass : '') }, [el('p', { text: animate ? '' : text })]);
    if (badge) node.appendChild(el('span', { class: 'agent-badge', text: badge }));
    col.appendChild(node);
    tailTo(node);
    if (animate) typeText(node.querySelector('p'), text, armFade);
    return node;
  }
  function addOptionBubble(o) {
    const node = el('button', {
      class: 'agent-bub opt nudge', type: 'button', text: o.label,
      onclick: () => pickOption(o),
    });
    col.appendChild(node);
    tailTo(node);
    return node;
  }
  function addTypingBubble() {
    const node = el('div', { class: 'agent-bub agent' }, [el('span', { class: 'agent-typing', text: '思考中…' })]);
    col.appendChild(node);
    tailTo(node);
    return node;
  }
  function clearNudge() { col.querySelectorAll('.nudge').forEach(n => n.remove()); }
  function trimBubbles() {
    const msgs = [...col.children].filter(n => !n.classList.contains('nudge'));
    while (msgs.length > MAX_BUBBLES) msgs.shift().remove();
  }
  function hideStackIfEmpty() {
    if (!stackOpen && col.childElementCount === 0) {
      hide(stack);
      cancelFade();
      armEdge();
    }
  }
  function rebuildBubbles() {
    col.innerHTML = '';
    for (const m of history.slice(-MAX_BUBBLES)) addBubble(m.role === 'user' ? 'user' : 'agent', m.content, m.badge);
  }

  function openStack(focus = true) {
    if (panelOpen) { hide(panel); panelOpen = false; }
    clearTimeout(nudgeTimer);
    cancelFade();
    cancelEdge();
    stackOpen = true;
    ball.classList.remove('agent-has-nudge');
    ball.setAttribute('aria-expanded', 'true');
    show(stack); show(quickForm);
    rebuildBubbles();
    ensureWelcome();
    placeStack();
    rollFromBall(stack);
    if (focus) quickInput.focus();
    armFade();
  }
  function closeStack() {
    cancelChat();
    cancelFade();
    hide(stack); hide(quickForm);
    stackOpen = false;
    ball.setAttribute('aria-expanded', 'false');
    scheduleNudge();
    armEdge();
  }
  function toggleStack() { stackOpen ? closeStack() : openStack(); }
  quickForm.addEventListener('submit', e => {
    e.preventDefault();
    const v = quickInput.value;
    if (busy || !v.trim()) return;
    quickInput.value = '';
    void handleUser(v);
  });

  /* ---------- 完整聊天框（右键，滚向屏幕中央） ---------- */
  function openPanel() {
    hide(stack); hide(quickForm);
    stackOpen = false;
    clearTimeout(nudgeTimer);
    cancelFade();
    cancelEdge();
    show(panel);
    panelOpen = true;
    ball.classList.remove('agent-has-nudge');
    ball.setAttribute('aria-expanded', 'true');
    ensureWelcome();
    renderChips();
    rollFromBall(panel);
    input.focus();
  }
  function closePanel() {
    cancelChat(); hide(panel); panelOpen = false;
    panel.style.height = ''; panel.style.maxHeight = ''; panel.style.transition = '';
    ball.setAttribute('aria-expanded', 'false');
    scheduleNudge();
    armEdge();
  }
  document.getElementById('agent-close').addEventListener('click', () => { closePanel(); ball.focus(); });

  /* ---------- 阻尼弹性抽屉（移动端）：拉顶/拉底橡皮筋阻尼，松手按速度吸附 ---------- */
  const head = panel.querySelector('.agent-head');
  let drawer = null;
  const stops = () => { const h = vh(); return [132, Math.round(h * 0.62), Math.round(h * 0.88)]; };
  function rubber(h, lo, hi) {
    if (h > hi) return hi + (h - hi) * 0.22;
    if (h < lo) return Math.max(72, lo - (lo - h) * 0.22);
    return h;
  }
  head.addEventListener('pointerdown', e => {
    if (vw() >= 860 || !panelOpen) return;
    if (e.target.closest('button, a, input')) return;
    drawer = { y: e.clientY, h: panel.offsetHeight, lastY: e.clientY, lastT: performance.now(), v: 0 };
    panel.style.transition = 'none';
    head.setPointerCapture(e.pointerId);
    document.body.classList.add('agent-drawer');
    e.preventDefault();
  });
  head.addEventListener('pointermove', e => {
    if (!drawer) return;
    const now = performance.now(), dt = Math.max(1, now - drawer.lastT);
    drawer.v = (e.clientY - drawer.lastY) / dt;
    drawer.lastY = e.clientY; drawer.lastT = now;
    const [lo, , hi] = stops();
    const h = rubber(drawer.h - (e.clientY - drawer.y), lo, hi);
    panel.style.maxHeight = 'none';
    panel.style.height = `${h}px`;
  });
  const endDrawer = () => {
    if (!drawer) return;
    const cur = panel.offsetHeight;
    const projected = cur - drawer.v * 140;
    const nearest = stops().reduce((a, b) => Math.abs(b - projected) < Math.abs(a - projected) ? b : a);
    drawer = null;
    document.body.classList.remove('agent-drawer');
    panel.style.transition = 'height 0.34s cubic-bezier(0.34, 1.56, 0.64, 1)';
    panel.style.maxHeight = 'none';
    panel.style.height = `${nearest}px`;
  };
  head.addEventListener('pointerup', endDrawer);
  head.addEventListener('pointercancel', endDrawer);
  form.addEventListener('submit', e => {
    e.preventDefault();
    const v = input.value;
    if (busy || !v.trim()) return;
    input.value = '';
    void handleUser(v);
  });
  // Escape is owned by the application so only its topmost overlay closes.
  app.closeAgentOverlay = () => {
    if (!ask.classList.contains('hidden')) { hide(ask); return true; }
    if (panelOpen) closePanel();
    else if (stackOpen || !stack.classList.contains('hidden')) closeStack();
    else return false;
    ball.focus();
    return true;
  };

  function ensureWelcome() {
    if (welcomed) return;
    welcomed = true;
    record('assistant', '你好，我是千问时光向导。告诉我你想去哪：比如「深圳的变迁」「侏罗纪」「郑和下西洋」，也可以随便聊聊。', '内置向导');
  }

  // 仅开场进入任一模式时自动自我介绍一次（气泡+语音+摆球吸引注意）；演化/现代互切不重复
  let autoIntro = false, agentTouched = false;
  for (const n of [ball, stack, panel]) n.addEventListener('pointerdown', () => { agentTouched = true; }, { passive: true });
  // 自动介绍的气泡不挡内容卡：卡片一出现就让位（语音继续），用户碰过球/气泡后不再自动让位
  const contextCard = document.getElementById('context-card');
  new MutationObserver(() => {
    if (autoIntro && !agentTouched && !contextCard.classList.contains('hidden')) {
      autoIntro = false;
      cancelFade();
      hide(stack); hide(quickForm);
      stackOpen = false;
      ball.setAttribute('aria-expanded', 'false');
    }
  }).observe(contextCard, { attributes: true, attributeFilter: ['class'] });
  app.agentIntroduce = function () {
    if (welcomed) return;
    autoIntro = true;
    openStack(false);
    wiggle();
  };

  /* ---------- 双视图消息记录 ---------- */
  function addMsg(role, text, badge, animate) {
    const node = el('div', { class: 'agent-msg ' + role });
    if (role === 'assistant') node.appendChild(el('img', { class: 'agent-avatar', src: LOGO, alt: '' }));
    const box = el('div', { class: 'agent-bubblemsg' }, [el('p', { text: animate ? '' : text })]);
    if (badge) box.appendChild(el('span', { class: 'agent-badge', text: badge }));
    node.appendChild(box);
    messages.appendChild(node);
    messages.scrollTop = messages.scrollHeight;
    if (animate) typeText(box.querySelector('p'), text);
    return node;
  }
  function addTyping() {
    const node = el('div', { class: 'agent-msg assistant' }, [
      el('img', { class: 'agent-avatar', src: LOGO, alt: '' }),
      el('div', { class: 'agent-bubblemsg' }, [el('span', { class: 'agent-typing', text: '思考中…' })]),
    ]);
    messages.appendChild(node);
    messages.scrollTop = messages.scrollHeight;
    return node;
  }
  function record(role, text, badge) {
    history.push({ role, content: text, badge: badge || null });
    if (history.length > 24) {
      const removed = history.length - 24;
      history.splice(0, removed);
      conversationStart = Math.max(0, conversationStart - removed);
    }
    addMsg(role, text, badge, role === 'assistant');
    if (role === 'assistant') app.speak?.(text);
    if (!stack.classList.contains('hidden')) {
      cancelFade();
      clearNudge();
      addBubble(role === 'user' ? 'user' : 'agent', text, badge, null, role === 'assistant');
      trimBubbles();
      placeStack();
      armFade();
    }
  }

  /* ---------- 上下文感知（桌宠主动搭话） ---------- */
  function setCtx(kind, id, name) {
    if (ctx && ctx.kind === kind && ctx.id === id) return;
    if (!executingAction) cancelChat();
    conversationStart = history.length;
    ctx = { kind, id, name };
    if (panelOpen) renderChips();
    scheduleNudge();
  }
  function invalidateScene(keepContext = false) {
    if (!executingAction) cancelChat();
    app.cancelAI?.();
    conversationStart = history.length;
    if (!keepContext) ctx = null;
    clearTimeout(nudgeTimer); clearNudge(); hideStackIfEmpty();
    ball.classList.remove('agent-has-nudge');
    if (panelOpen) renderChips();
  }
  const wrap = (key, fn, keepContext = false) => {
    if (typeof app[key] !== 'function') return;
    const orig = app[key].bind(app);
    app[key] = (...a) => { invalidateScene(keepContext); const r = orig(...a); fn?.(...a); return r; };
  };
  wrap('showTheater', id => { const t = app.theaters.find(x => x.id === id); if (t) setCtx('theater', t.id, t.name); });
  wrap('showRoute', id => { const r = app.routes.find(x => x.id === id); if (r) setCtx('route', r.id, r.name); });
  wrap('gotoPlace', p => setCtx('place', p.name, p.name));
  const syncPeriod = () => {
    if (app.state.mode !== 'deeptime') return;
    const p = currentPeriod();
    if (p) setCtx('period', p.id, p.name);
  };
  wrap('gotoPeriod', syncPeriod);
  wrap('enterDeepTime', syncPeriod);
  for (const key of ['clearContext', 'exitDeepTime', 'exitCompare', 'enterCompare']) wrap(key);
  for (const key of ['setCompareEarly', 'setCompareLate', 'setRelease']) wrap(key, null, true);
  app.map.on('movestart', e => { if (e.originalEvent) invalidateScene(); });
  const deepName = document.getElementById('deep-name');
  if (deepName) new MutationObserver(syncPeriod).observe(deepName, { childList: true, characterData: true, subtree: true });

  // 地图拉远到非剧场尺度时，主动提示与讲解一并退场；拉近后恢复
  function sceneVisibility(ok) {
    sceneVisible = ok;
    if (!ok) {
      clearTimeout(nudgeTimer); clearNudge(); hideStackIfEmpty();
      ball.classList.remove('agent-has-nudge');
    } else scheduleNudge();
  }

  function scheduleNudge() {
    clearTimeout(nudgeTimer);
    if (panelOpen || stackOpen || !ctx || !sceneVisible) return;
    if (dismissed.has(ctx.kind + ':' + ctx.id)) return;
    nudgeTimer = setTimeout(() => { if (!panelOpen && !stackOpen && ctx && sceneVisible) showNudge(contextBubble()); }, timings.nudgeMs);
  }

  function currentPeriod() {
    const name = document.getElementById('deep-name')?.textContent;
    return PERIODS.find(x => x.name === name) || null;
  }

  /* ---------- 主动气泡组：介绍 + 多个可选气泡 ---------- */
  function showNudge({ text, options }) {
    if (!sceneVisible) return;
    if (vw() <= 860 || vh() <= 520) {
      ball.classList.add('agent-has-nudge');
      ball.title = text + ' 点击或按 Enter 开始聊天。';
      return;
    }
    col.innerHTML = '';
    addBubble('agent', text, '内置向导', 'nudge');
    for (const o of options) addOptionBubble(o);
    cancelFade();
    cancelEdge();
    show(stack);
    placeStack();
    wiggle();
  }
  function pickOption(o) {
    if (o.dismiss) {
      dismissed.add(o.dismiss);
      clearNudge();
      hideStackIfEmpty();
      return;
    }
    openStack();
    if (o.run) {
      o.run();
      if (o.reply) record('assistant', o.reply, '内置向导');
      renderChips();
      return;
    }
    handleUser(o.say || o.label);
  }
  function contextBubble() {
    if (ctx.kind === 'theater') {
      const t = app.theaters.find(x => x.id === ctx.id);
      const next = app.theaters[(app.theaters.indexOf(t) + 1) % app.theaters.length];
      return {
        text: `注意到你在看「${t.name}」。${firstSentence(t.narration)}想听听吗？`,
        options: [
          { label: '给我讲讲这里', say: '给我讲讲这里的变迁' },
          { label: '课程知识点', say: '这里的课程知识点' },
          { label: `换个剧场：${next.name}`, say: `带我去${next.name}` },
          { label: '先不用', dismiss: 'theater:' + t.id },
        ],
      };
    }
    if (ctx.kind === 'period') {
      const p = PERIODS.find(x => x.id === ctx.id);
      const next = PERIODS[(PERIODS.indexOf(p) + 1) % PERIODS.length];
      return {
        text: `现在是「${p.name}」。${firstSentence(p.summary)}想了解这个时代吗？`,
        options: [
          { label: '讲讲这个时代', say: '讲讲这个时代' },
          { label: `下一纪：${next.name}`, say: `带我去${next.name}` },
          { label: '先不用', dismiss: 'period:' + p.id },
        ],
      };
    }
    if (ctx.kind === 'route') {
      return {
        text: `「${ctx.name}」已铺开（复原示意）。要不要跟随出发，逐站重走？`,
        options: [
          { label: '跟随出发', run: () => app.startFollow(ctx.id), reply: `跟随已出发，逐站重走「${ctx.name}」（复原示意）。` },
          { label: '先不用', dismiss: 'route:' + ctx.id },
        ],
      };
    }
    return {
      text: `已为「${ctx.name}」生成今昔对比。拖动滑杆看变迁，或让我解说？`,
      options: [
        { label: 'AI 解说这里', say: '给我解说这里' },
        { label: '先不用', dismiss: 'place:' + ctx.id },
      ],
    };
  }
  function greetingBubble() {
    return {
      text: '你好，我是千问时光向导。左键小球输入想去的地方，右键看完整对话。也可以先试试：',
      options: [
        { label: '看深圳的变迁', say: '我想去看深圳的变迁' },
        { label: '回到侏罗纪', say: '带我去侏罗纪' },
        { label: '先不用', dismiss: 'greeting' },
      ],
    };
  }

  /* ---------- 选中文字 → 问问千问 ---------- */
  const updateAsk = () => {
    const sel = window.getSelection();
    const text = sel && !sel.isCollapsed && sel.rangeCount ? sel.toString().trim() : '';
    if (!text) { hide(ask); return; }
    const n = sel.anchorNode;
    const host = n && (n.nodeType === 1 ? n : n.parentElement);
    if (host?.closest('input, textarea, [contenteditable="true"], .agent-quick, .agent-inputrow')) { hide(ask); return; }
    const rect = sel.getRangeAt(sel.rangeCount - 1).getBoundingClientRect();
    if (!rect.width && !rect.height) { hide(ask); return; }
    askText = text.slice(0, 120);
    show(ask);
    const w = ask.offsetWidth, h = ask.offsetHeight;
    ask.style.left = clamp(rect.left + rect.width / 2 - w / 2, 8, vw() - w - 8) + 'px';
    ask.style.top = clamp(rect.bottom + 8, 8, vh() - h - 8) + 'px';
  };
  document.addEventListener('selectionchange', debounce(updateAsk, 180));
  window.addEventListener('scroll', () => hide(ask), true);
  document.addEventListener('pointerdown', e => { if (!e.target.closest?.('#agent-ask')) hide(ask); }, true);
  ask.addEventListener('click', () => {
    const t = askText;
    hide(ask);
    window.getSelection()?.removeAllRanges();
    if (t) { openStack(); handleUser(t); }
  });

  /* ---------- 意图与执行 ---------- */
  function localMatch(text) {
    const s = text.toLowerCase();
    for (const p of PERIODS) {
      if (s.includes(p.name.toLowerCase()) || (PERIOD_ALIASES[p.id] || []).some(a => s.includes(a))) return { type: 'period', id: p.id };
    }
    for (const t of app.theaters) {
      if (s.includes(t.name.toLowerCase()) || (THEATER_ALIASES[t.id] || []).some(a => s.includes(a.toLowerCase()))) return { type: 'theater', id: t.id };
    }
    for (const r of app.routes) {
      if (s.includes(r.name.toLowerCase()) || (ROUTE_ALIASES[r.id] || []).some(a => s.includes(a))) return { type: 'route', id: r.id };
    }
    for (const g of app.gazetteer) {
      if (s.includes(g.name.toLowerCase()) || (g.alias || []).some(a => s.includes(a.toLowerCase()))) return { type: 'place', id: g.name };
    }
    return null;
  }
  function localNavigation(text) {
    if (QUESTION_RE.test(text) || KNOWLEDGE_RE.test(text) || COMMENTARY_RE.test(text)) return null;
    const nav = localMatch(text);
    if (!nav) return null;
    if (NAV_RE.test(text)) return nav;
    const entry = catalog.find(c => c.type === nav.type && c.id === nav.id);
    const aliases = nav.type === 'theater' ? THEATER_ALIASES[nav.id] : nav.type === 'period' ? PERIOD_ALIASES[nav.id] : nav.type === 'route' ? ROUTE_ALIASES[nav.id] : app.gazetteer.find(g => g.name === nav.id)?.alias;
    const name = text.toLowerCase().replace(/[。！!\s]+$/g, '').replace(/(?:的)?(?:变迁|变化)$/, '');
    return [entry?.name, ...(aliases || [])].some(alias => alias?.toLowerCase() === name) ? nav : null;
  }
  // 模型对目录外中小城市常只闲聊反问、不给 action；导航意图明确时前端自己抽地名兜底
  function geoIntent(text) {
    if (QUESTION_RE.test(text) || KNOWLEDGE_RE.test(text) || COMMENTARY_RE.test(text)) return null;
    if (!NAV_RE.test(text) || localMatch(text)) return null;
    let name = text.trim();
    for (let i = 0; i < 3; i++) {
      const next = name.replace(NAV_LEAD_RE, '').replace(NAV_TAIL_RE, '').trim();
      if (next === name) break;
      name = next;
    }
    name = name.replace(/^[去到往看]\s*/, '').trim();
    if (name.length < 2 || name.length > 20 || NOT_PLACE_RE.test(name)) return null;
    return { type: 'geo', id: name };
  }
  function validateAction(a) {
    if (!a || typeof a !== 'object') return null;
    if (a.type === 'theater' && app.theaters.some(t => t.id === a.id)) return a;
    if (a.type === 'period' && PERIODS.some(p => p.id === a.id)) return a;
    if (a.type === 'route' && app.routes.some(r => r.id === a.id)) return a;
    if (a.type === 'place') {
      const g = app.gazetteer.find(x => x.name === a.id || x.name === a.name);
      if (g) return { type: 'place', id: g.name };
    }
    if (a.type === 'geo' && typeof a.id === 'string') {
      const id = a.id.trim();
      if (id && id.length <= 40) return { type: 'geo', id };
    }
    return null;
  }
  async function execAction(a) {
    if (!a) return;
    if (a.type === 'theater') app.showTheater(a.id);
    else if (a.type === 'period') app.gotoPeriod(a.id);
    else if (a.type === 'route') app.showRoute(a.id);
    else if (a.type === 'place') {
      const g = app.gazetteer.find(x => x.name === a.id);
      if (g) app.gotoPlace({ name: g.name, coords: g.coords });
    } else if (a.type === 'geo') {
      // 先查内置区划索引（国内城市离线可达），未命中再走与顶部搜索相同的 Photon 地理编码
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const hit = await geocodePlace(a.id, controller.signal);
        if (hit) app.gotoPlace({ name: hit.name || a.id, coords: hit.coords });
        else record('assistant', `没找到「${a.id}」的坐标，换个名称或检查网络后再试；也可以直接用顶部搜索框。`, '本地向导');
      } catch {
        record('assistant', `地理编码服务暂不可用，「${a.id}」未能跳转；检查网络后可重试，或直接用顶部搜索框。`, '本地向导');
      } finally { clearTimeout(timer); }
    }
  }
  function navReply(a) {
    if (a.type === 'theater') {
      const t = app.theaters.find(x => x.id === a.id);
      return `好，带你去「${t.name}」。${firstSentence(t.narration)}`;
    }
    if (a.type === 'period') {
      const p = PERIODS.find(x => x.id === a.id);
      return `好，回到「${p.name}」。${firstSentence(p.summary)}`;
    }
    if (a.type === 'route') return `好，铺开「${app.routes.find(x => x.id === a.id).name}」（复原示意），可以跟随出发逐站重走。`;
    return `好，为「${a.id}」生成最早与最新两期影像对比，拖动滑杆看变迁。`;
  }
  function knowledgeAnswer(text) {
    const named = localMatch(text);
    const target = named ? { kind: named.type, id: named.id } : ctx;
    if (!target) return null;
    if (target.kind === 'theater') {
      const t = app.theaters.find(x => x.id === target.id);
      return { reply: `课程知识点 · ${t.knowledge.title}：${t.knowledge.text}`, action: null, badge: '内置卡片' };
    }
    if (target.kind === 'period') {
      const p = PERIODS.find(x => x.id === target.id);
      return { reply: `${p.name} · 海陆格局：${p.geo}`, action: null, badge: '内置卡片' };
    }
    return null;
  }
  function commentaryAnswer() {
    if (app.state.mode === 'deeptime') {
      const p = currentPeriod();
      if (!p) return null;
      app.deepCommentary(p);
      return { reply: `已打开「${p.name}」的 AI 解说面板，判读当前深时复原屏幕；服务状态见面板。`, action: null, badge: '内置向导' };
    }
    if (app.state.mode === 'compare') {
      app.aiCommentary();
      return { reply: '已打开 AI 解说面板；仅请求地图中心一块瓦片的两期影像判读，服务状态见面板。', action: null, badge: '内置向导' };
    }
    app.aiCommentary();
    return { reply: '已打开 AI 解说面板；仅请求当前屏幕的一张截图判读，服务状态见面板。', action: null, badge: '内置向导' };
  }
  async function modelTurn(signal, text) {
    try {
      const turns = history.slice(Math.max(conversationStart, history.length - 10)).map(({ role, content }) => ({ role, content }));
      const res = await fetch(AI_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ mode: 'chat', catalog, messages: [
          { role: 'user', content: `当前浏览场景（仅上下文）：${ctx?.name || '自由探索，无指定地点'}。` }, ...turns,
        ] }), signal,
      });
      const j = await res.json().catch(() => null);
      signal.throwIfAborted();
      if (!res.ok || !j || j.ok !== true || typeof j.reply !== 'string' || !j.reply) return null;
      const question = QUESTION_RE.test(text) || KNOWLEDGE_RE.test(text) || COMMENTARY_RE.test(text);
      return { reply: j.reply, action: question ? null : validateAction(j.action), badge: 'AI 生成' };
    } catch { return null; }
  }
  function localTurn() {
    return {
      reply: 'AI 暂不可用，当前为本地向导。可查看内置课程卡片，或说「带我去深圳」「带我去丽江」「侏罗纪」「郑和下西洋」。检查连接后可重新发送问题；不会自动上传影像。',
      action: null, badge: '本地向导',
    };
  }
  function sceneKey() {
    const center = app.map.getCenter();
    return JSON.stringify([ctx, app.state.mode, app.state.activeTheater, app.state.activeRoute, app.state.compare.earlyIdx, app.state.compare.lateIdx, center.lat, center.lng, app.map.getZoom()]);
  }

  async function handleUser(text) {
    text = (text || '').trim().slice(0, 120);
    if (!text || busy) return;
    app.stopVoice?.();
    const turn = { controller: new AbortController(), scene: sceneKey(), cancelled: false };
    activeTurn = turn;
    try {
      setBusy(true);
      if (!panelOpen && !stackOpen) openStack();
      record('user', text);
      turn.typingPanel = addTyping();
      turn.typingBub = stack.classList.contains('hidden') ? null : addTypingBubble();
      turn.timer = setTimeout(() => turn.controller.abort(), 20000);
      let out = null;
      if (KNOWLEDGE_RE.test(text)) out = knowledgeAnswer(text);
      const nav = !out && localNavigation(text);
      if (nav) out = { reply: navReply(nav), action: nav, badge: '本地向导' };
      const subject = localMatch(text);
      const currentSubject = !subject || (ctx?.kind === subject.type && ctx.id === subject.id);
      if (!out && COMMENTARY_RE.test(text) && currentSubject) out = commentaryAnswer();
      if (!out) out = await modelTurn(turn.controller.signal, text);
      if (turn.cancelled || activeTurn !== turn || turn.scene !== sceneKey()) return;
      if (!out) out = localTurn();
      if (!out.action) {
        const geo = geoIntent(text);
        if (geo) out = { reply: navReply(geo), action: geo, badge: '本地向导' };
      }
      record('assistant', out.reply, out.badge);
      executingAction = true;
      try { await execAction(out.action); } finally { executingAction = false; }
      renderChips();
    } catch {
      if (!turn.cancelled && activeTurn === turn) record('assistant', '本次操作未完成，请重试；也可从侧栏打开本地内容。', '本地向导');
    } finally { finishTurn(turn); }
  }

  /* ---------- 完整框内快捷选项 ---------- */
  function chipDefs() {
    if (ctx?.kind === 'theater') {
      const t = app.theaters.find(x => x.id === ctx.id);
      const next = app.theaters[(app.theaters.indexOf(t) + 1) % app.theaters.length];
      return [
        { label: '给我讲讲这里', say: '给我讲讲这里的变迁' },
        { label: '课程知识点', say: '这里的课程知识点' },
        { label: `下一个：${next.name}`, say: `带我去${next.name}` },
      ];
    }
    if (ctx?.kind === 'period') {
      const p = PERIODS.find(x => x.id === ctx.id);
      const next = PERIODS[(PERIODS.indexOf(p) + 1) % PERIODS.length];
      return [
        { label: '讲讲这个时代', say: '讲讲这个时代' },
        { label: `下一纪：${next.name}`, say: `带我去${next.name}` },
        { label: '回到现代地球', run: () => { app.exitDeepTime(); record('assistant', '已回到现代地球。想看哪里的变迁？', '内置向导'); } },
      ];
    }
    if (ctx?.kind === 'route') return [{ label: '跟随出发', run: () => app.startFollow(ctx.id), reply: `跟随已出发，逐站重走「${ctx.name}」（复原示意）。` }];
    if (ctx?.kind === 'place') return [{ label: 'AI 解说这里', say: '给我解说这里' }];
    return [
      { label: '看深圳的变迁', say: '我想去看深圳的变迁' },
      { label: '回到侏罗纪', say: '带我去侏罗纪' },
      { label: '郑和下西洋', say: '带我去郑和下西洋' },
    ];
  }
  function renderChips() {
    chipsRow.innerHTML = '';
    for (const c of chipDefs()) {
      chipsRow.appendChild(el('button', {
        class: 'agent-chip', type: 'button', text: c.label,
        onclick: () => { c.run ? (c.run(), renderChips()) : handleUser(c.say || c.label); },
      }));
    }
  }

  /* ---------- 空闲桌宠搭话 ---------- */
  const bump = () => { lastActive = Date.now(); };
  document.addEventListener('pointerdown', bump, true);
  document.addEventListener('keydown', bump, true);
  setInterval(() => {
    if (greeted || panelOpen || stackOpen || drag) return;
    if (!document.getElementById('intro')?.classList.contains('hidden')) return;
    if (Date.now() - lastActive < timings.idleMs) return;
    greeted = true;
    showNudge(greetingBubble());
  }, 1500);

  app.agent = {
    timings,
    resetGreeting: () => { greeted = false; lastActive = Date.now(); },
    open: openPanel,
    close: closePanel,
    openBubbles: openStack,
    closeBubbles: closeStack,
    cancel: cancelChat,
    sceneVisibility,
  };
  armEdge();
}