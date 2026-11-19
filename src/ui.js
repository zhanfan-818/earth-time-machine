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