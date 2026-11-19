import { el, show, hide } from './ui.js';

const OCCLUSION_TOLERANCE_DEG = 1;

// 航线行进标记。放在两张对比地图之上的独立图层里（由主图投影定位），
// 这样对比滑杆左右两侧看到的是同一个完整标记，而不是被裁掉一半。
export function createVoyager(app) {
  const disc = el('div', { class: 'voyager-disc' });
  const node = el('div', { class: 'voyager hidden', 'aria-hidden': 'true' }, [disc]);
  document.getElementById('voyager-layer').appendChild(node);

  let coords = null;
  let facing = 1;

  // 屏幕点反投影回来若不是原坐标，说明该点在地球背面（投影落在了地平线上）
  function isBehindGlobe(point, lngLat) {
    const back = app.map.unproject(point);
    const lonGap = Math.abs(((((back.lng - lngLat[0]) % 360) + 540) % 360) - 180) * Math.cos(lngLat[1] * Math.PI / 180);
    return Math.abs(back.lat - lngLat[1]) > OCCLUSION_TOLERANCE_DEG || lonGap > OCCLUSION_TOLERANCE_DEG;
  }

  function place() {
    if (!coords) return;
    // 航线经度是连续展开的（可能超出 ±180°）：取离镜头最近的那一份世界副本
    const lng = coords[0] + Math.round((app.map.getCenter().lng - coords[0]) / 360) * 360;
    const lngLat = [lng, coords[1]];
    const point = app.map.project(lngLat);
    node.style.transform = `translate(${point.x}px, ${point.y}px)`;
    node.classList.toggle('occluded', isBehindGlobe(point, lngLat));
  }
  app.map.on('move', place);
  app.map.on('resize', place);

  return {
    /** @param {{ glyph: string, facing: 1 | -1 }} marker @param {string} color @param {[number, number]} at */
    show(marker, color, at) {
      disc.innerHTML = marker.glyph;
      facing = marker.facing;
      node.style.setProperty('--voyager-color', color);
      node.style.setProperty('--voyager-flip', '1');
      coords = at;
      show(node);
      place();
    },
    /** 移动到新位置；剪影朝向跟随东西向行进方向 */
    moveTo(next) {
      if (coords && Math.abs(next[0] - coords[0]) > 1e-6) {
        const heading = next[0] > coords[0] ? 1 : -1;
        node.style.setProperty('--voyager-flip', String(heading * facing));
      }
      coords = next;
      place();
    },
    hide() {
      coords = null;
      hide(node);
    },
  };
}
