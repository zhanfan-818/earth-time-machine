// 航线行进标记：每条航线一个剪影，代表沿线行进的队伍或船只。
// 24×24 画布，单色（currentColor）；镂空细节用面板底色描线。

const CUT = 'stroke="var(--bg)" stroke-width="0.9" fill="none"';
const svg = body => `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${body}</svg>`;

function starPath(cx, cy, outer, inner) {
  const points = Array.from({ length: 10 }, (_, i) => {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    return `${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`;
  });
  return `M${points.join('L')}Z`;
}

const STAR = svg(`<path d="${starPath(12, 12.6, 10.4, 4)}"/>`);

// 宝船：三面带撑条的硬帆
const JUNK = svg(`
  <path d="M2 15.2 21.8 13.6 19.4 19.6H5.4Z"/>
  <path d="M9.6 3.2h6.2l1.1 9.6H9.1Z"/>
  <path d="M4.4 7.2h3.4l.5 6.2H3.9Z"/>
  <path d="M18.1 7.6h2.6l.4 5.2h-3Z"/>
  <path d="M9.4 6.4h6.9M9.2 9.6h7.3" ${CUT}/>`);

// 骆驼：双峰、朝左
const CAMEL = svg(`
  <path d="M2.2 8.6c.5-1.9 1.9-2.4 3-1.6l.7 3.4c.3 1.2 1 1.5 1.7 1 .5-3.1 1.6-4.9 3-4.9 1.300 0 2 1.300 2.500 3.200.6-2.100 1.500-3.200 2.800-3.200 1.700 0 2.800 2.200 3.200 5.100 1.200.800 1.700 2.100 1.700 3.700V20h-1.500v-4.200l-1.300-1V20h-1.500v-4.900h-5.800V20H9.200v-5.300l-1.200-.2V20H6.500v-6.100C4.700 13.300 3.800 12 3.600 10.100l-.2-1.200-1.200.4Z"/>`);

// 克拉克帆船：横帆、首尾楼
const CARRACK = svg(`
  <path d="M2.6 13.200h3.200v1.700h10.600v-2.500h4.900l-1.700 7.200H5.600Z"/>
  <path d="M8.2 4.200h7.200c1.100 2.700 1.100 5.500 0 8.200H8.200c1.100-2.700 1.100-5.500 0-8.200Z"/>
  <path d="M17 6.200h3c.6 1.400.6 2.800 0 4.200h-3Z"/>
  <path d="M11.500 1.800l3.200 1-3.200 1Z"/>`);

// 邮轮：四根烟囱
const LINER = svg(`
  <path d="M1.400 14.400h21.400l-2.600 5.200H4.200Z"/>
  <path d="M5 11.800h14v2.600H5Z"/>
  <path d="M6.200 6.800h2l.5 5h-2ZM9.500 6.800h2l.5 5h-2ZM12.800 6.800h2l.5 5h-2ZM16.100 6.800h2l.5 5h-2Z"/>
  <path d="M3.200 9.200v5.200M21 9.200v5.200" stroke="currentColor" stroke-width="0.8" fill="none"/>`);

// 卡拉维尔帆船：三角帆
const CARAVEL = svg(`
  <path d="M3 15h18.400l-2 4.600H5.800Z"/>
  <path d="M5.400 13.600 16.800 2.800l-1.600 10.800Z"/>
  <path d="M17 13.600l3.800-6.800v6.800Z"/>`);

const DOT = svg('<circle cx="12" cy="12" r="5"/>');

const MARKERS = {
  'long-march': { glyph: STAR, facing: 1, label: '红星' },
  'zheng-he': { glyph: JUNK, facing: 1, label: '宝船' },
  'silk-road': { glyph: CAMEL, facing: -1, label: '驼队' },
  magellan: { glyph: CARRACK, facing: 1, label: '帆船' },
  titanic: { glyph: LINER, facing: 1, label: '邮轮' },
  columbus: { glyph: CARAVEL, facing: 1, label: '帆船' },
};

/** @param {string} routeId @returns {{ glyph: string, facing: 1 | -1, label: string }} facing 为剪影默认朝向（1 朝东） */
export function markerFor(routeId) {
  return MARKERS[routeId] || { glyph: DOT, facing: 1, label: '标记' };
}
