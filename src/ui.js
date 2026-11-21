export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined) node.setAttribute(k, v);
  }
  for (const c of [].concat(children)) {
    if (c == null) continue;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

let toastTimer = null;
export function toast(msg, ms = 3200) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

export function show(node) { node.classList.remove('hidden'); }
export function hide(node) { node.classList.add('hidden'); }

export function fmtDate(d) { return d; }

export const pad2 = n => String(n).padStart(2, '0');

/** @param {[number, number]} coords [lon, lat] @returns {[string, string]} 纬度、经度读数 */
export function fmtCoords([lon, lat]) {
  return [`${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}`, `${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`];
}

export function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// 流体胶囊形变 / 共享元素展开：从源盒子平滑流动到目标盒子，圆角与尺寸无缝过渡。
export function morphFrom(node, from, opts = {}) {
  if (!from || reducedMotion() || !node.animate) return null;
  const to = node.getBoundingClientRect();
  if (!to.width || !to.height || !from.width || !from.height) return null;
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  const sx = Math.max(0.04, from.width / to.width);
  const sy = Math.max(0.04, from.height / to.height);
  const rTo = getComputedStyle(node).borderRadius;
  const base = opts.base ? opts.base + ' ' : '';
  node.style.animation = 'none';
  const anim = node.animate([
    { transform: `${base}translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, borderRadius: opts.radius ?? '999px', opacity: 0.35 },
    { transform: `${base}translate(0px, 0px) scale(1, 1)`, borderRadius: rTo, opacity: 1 },
  ], { duration: opts.duration ?? 380, easing: 'cubic-bezier(0.22, 0.9, 0.3, 1)' });
  anim.onfinish = () => { node.style.animation = ''; };
  return anim;
}

// 反向收缩回源盒子（共享元素返回）
export function morphTo(node, to, opts = {}) {
  if (!to || reducedMotion() || !node.animate) return null;
  const from = node.getBoundingClientRect();
  if (!from.width || !from.height || !to.width || !to.height) return null;
  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  const sx = Math.max(0.04, to.width / from.width);
  const sy = Math.max(0.04, to.height / from.height);
  node.style.animation = 'none';
  return node.animate([
    { transform: 'translate(0px, 0px) scale(1, 1)', opacity: 1 },
    { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, borderRadius: opts.radius ?? '12px', opacity: 0 },
  ], { duration: opts.duration ?? 260, easing: 'cubic-bezier(0.4, 0, 0.6, 1)' });
}