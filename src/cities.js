/* 中国省市区「名称 → 中心点」离线索引：千问球与搜索框的第一级地名解析。
   命中即本地跳转，不依赖外网；未命中或有歧义才交给 Photon / OSM（见 search.js 的 geocodePlace）。
   数据由 scripts/build-cities-cn.mjs 从 MIT 许可的 AreaCity 区划数据生成，坐标为 WGS-84。 */

const norm = s => String(s || '').trim().toLowerCase().replace(/[\s·・.,，。、'"'“”（）()]/g, '');
// 口语里「商丘」与「商丘市」等价，检索键统一去掉行政级别后缀
const stem = s => norm(s).replace(/(特别行政区|自治区|自治州|自治县|地区|林区|市|县|区|盟)$/, '');
const LEVEL = { 0: '省级', 1: '地级', 2: '县级' };
// 同城多名时先取市区而不是辖县：「伊宁」应落到伊宁市，而非二十公里外的伊宁县
const SUFFIX_ORDER = [/(市|特别行政区)$/, /州$/, /盟$/, /县$/, /区$/, /旗$/];
const suffixRank = name => {
  const i = SUFFIX_ORDER.findIndex(re => re.test(name));
  return i < 0 ? SUFFIX_ORDER.length : i;
};
const tier = p => p.level * 10 + suffixRank(p.name);
const sortKey = p => `${String(tier(p)).padStart(3, '0')}|${norm(p.name)}`;

let index = null;
let ambiguous = null;
let pending = null;

// 检索键优先级：正式名 > 别名（全称/拼音）> 去后缀正式名 > 去后缀别名。
// 同一键位指向两个地点时，级别/市县域更优者胜出；难分高下（如两个「朝阳区」）则标记歧义，交给在线地理编码。
function build(places) {
  const map = new Map(), amb = new Set();
  const put = (key, place) => {
    if (!key || key.length < 2) return;
    const held = map.get(key);
    if (!held) { map.set(key, place); return; }
    if (held === place) return;
    const gap = tier(place) - tier(held);
    if (gap < 0) { map.set(key, place); amb.delete(key); }
    else if (gap === 0) amb.add(key);
  };
  const passes = [p => norm(p.name), p => (p.alias || []).map(norm), p => stem(p.name),
    p => (p.alias || []).map(stem)];
  for (const of of passes) for (const p of places) for (const key of [].concat(of(p))) put(key, p);
  for (const key of amb) map.delete(key);
  return { map, amb };
}

// 纯数据入口，便于单测直接注入条目；浏览器侧走 loadCities() 的懒加载分片
export function setCities(places) {
  const { map, amb } = build(Array.isArray(places) ? places : []);
  index = map;
  ambiguous = amb;
  return map.size;
}

export function loadCities() {
  if (!pending) {
    pending = import('./data/cities-cn.json')
      .then(({ default: data }) => setCities(data.places))
      .catch(() => null);
  }
  return pending;
}

export function citiesReady() { return index !== null; }

const toPlace = p => {
  // 展示用补一句更完整的官方名（商丘→商丘市）；只有全称长于口语名时才有信息量
  const fuller = (p.alias || []).find(a => a.length > p.name.length && /[一-鿿]/.test(a));
  return { name: p.name, sub: `内置索引 · ${LEVEL[p.level] || ''}${fuller ? ` · ${fuller}` : ''}`, coords: p.coords };
};

// 只接受整体等同的地名，绝不做子串匹配：「南京路」不该跳到南京市。
// 「朝阳区」这类本身歧义（北京/长春）的写法直接交给在线地理编码，不得退化成去后缀后的「朝阳」市。
export function lookupCity(query) {
  if (!index) return null;
  const key = norm(query), bare = stem(query);
  if (key.length < 2 || key.length > 12 || ambiguous.has(key)) return null;
  const hit = index.get(key) || (bare !== key && bare.length >= 2 ? index.get(bare) : null);
  return hit && Array.isArray(hit.coords) ? toPlace(hit) : null;
}

// 搜索框候选：前缀优先、级别高者优先，让用户在断网时也能命中国内城市
export function searchCities(query, limit = 6) {
  if (!index) return [];
  const s = norm(query);
  if (!s) return [];
  const hits = [];
  for (const place of new Set(index.values())) {
    const n = norm(place.name);
    const al = (place.alias || []).map(norm);
    if (!(n.startsWith(s) || al.some(a => a.startsWith(s)) || n.includes(s) || al.includes(s))) continue;
    hits.push({ place, score: (n.startsWith(s) ? 8 : n.includes(s) ? 5 : 3) - (place.level || 0) });
  }
  return hits.sort((a, b) => b.score - a.score || sortKey(a.place).localeCompare(sortKey(b.place)))
    .slice(0, limit).map(x => toPlace(x.place));
}
