// 内置 gazetteer.json 的 38 处大陆地点当年从高德抄录，存的是 GCJ-02（火星坐标），
// 直接落到 WGS-84 的 Esri 底图上会系统性偏出约 400~600m。该文件基线要求逐字节不动，
// 故在装载时按标准反算公式回 WGS-84（与 Esri 底图 / Photon / 离线索引同系）。
// 境外地点不存在火星偏移，名单外的条目原样保留。
// theaters.json / routes.json 与 gazetteer 同批整理（57 个点位里有 38 处与 gazetteer 逐字节同值：
// 12 处大陆 GCJ + 26 处境外 WGS），大陆点位同为 GCJ-02，同方案在装载期反算；文件同样逐字节不动。
const PI = Math.PI, A = 6378245, EE = 0.00669342162296594323;

const tLat = (x, y) => {
  let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  r += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3;
  r += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3;
  return r;
};
const tLng = (x, y) => {
  let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  r += (20 * Math.sin(x * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3;
  r += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3;
  return r;
};

// 标准 GCJ-02 → WGS-84 一次逼近反算（闭环误差 <2m），与 scripts/build-cities-cn.mjs 同源；
// dLat 只吃 tLat、dLng 只吃 tLng，任何交叉项都会引入 200~400m 的系统残差
export function gcjToWgs(lng, lat) {
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) return [lng, lat];
  const rad = lat * PI / 180, magic = 1 - EE * Math.sin(rad) ** 2, sm = Math.sqrt(magic);
  const dLat = tLat(lng - 105, lat - 35) * 180 / ((A * (1 - EE)) / (magic * sm) * PI);
  const dLng = tLng(lng - 105, lat - 35) * 180 / (A / sm * Math.cos(rad) * PI);
  return [lng - dLng, lat - dLat];
}

const MAINLAND_GCJ = new Set([
  '北京', '上海', '广州', '深圳', '珠海', '杭州', '南京', '成都', '重庆', '武汉',
  '西安', '天津', '苏州', '长沙', '郑州', '青岛', '大连', '厦门', '昆明', '哈尔滨',
  '乌鲁木齐', '拉萨', '兰州', '敦煌', '喀什', '吐鲁番', '瑞金', '遵义', '泸定', '吴起',
  '茅台', '三峡', '腾格里', '大兴机场', '霍林河', '港珠澳大桥', '前滩', '前海'
]);

const toWgs = p => ({ ...p, coords: gcjToWgs(p.coords[0], p.coords[1]) });

export function normalizeGazetteer(places) {
  return places.map(p => MAINLAND_GCJ.has(p.name) ? toWgs(p) : p);
}

// routes 站点没有 region 字段，而中国偏移 bbox 内还混着占城(越南)、满剌加(马来西亚)、
// 锡兰(斯里兰卡)、古里(印度)、麦克坦·宿务(菲律宾)等境外古地名，空间规则会误伤，只能点名。
const MAINLAND_STOPS = new Set([
  '瑞金·出发', '血战湘江', '遵义会议', '茅台渡口·四渡赤水', '巧渡金沙江',
  '飞夺泸定桥', '翻越夹金山', '穿越草地', '吴起镇会师',
  '刘家港·出发', '长乐太平港', '长安·西安', '敦煌', '吐鲁番', '喀什'
]);

// 长征折线的 31 个顶点与站点同源（9 个站点坐标逐字节出现在顶点里），必须一起反算，
// 否则跟随播放时站点标记会与折线错开约 600m；其余航线没有 waypoints，由 stops 生成大圆路径。
const MAINLAND_WAYPOINT_ROUTES = new Set(['long-march']);

export function normalizeTheaters(theaters) {
  return theaters.map(t => (t.region === 'china' ? toWgs(t) : t));
}

export function normalizeRoutes(routes) {
  return routes.map(r => {
    const route = { ...r, stops: (r.stops || []).map(s => (MAINLAND_STOPS.has(s.name) ? toWgs(s) : s)) };
    if (MAINLAND_WAYPOINT_ROUTES.has(r.id)) route.waypoints = r.waypoints.map(w => gcjToWgs(w[0], w[1]));
    return route;
  });
}
