# v3：去黑线 + 统一写实渲染 + 等距圆柱 -> Web Mercator 无缝重投影。
# PALEOMAP 源图自带现代国界/海岸黑色参考线：按"暗+低饱和"检测并最近邻修复；
# 随后统一写实渲染：伪 DEM（离海岸距离 + 棕色高地）山体阴影 + 自然陆地色带 +
# 海洋深度渐变 + 细噪声；冥古/太古艺术想象图走同一渲染（冥古保留岩浆裂纹）。
# 重投影/极冠沿用 v2 无缝流程（经度周期采样 + ±85° 钳制）。
import os
import json
import numpy as np
from PIL import Image
from scipy import ndimage

SRC = 'E:/quoder/work/earth-timemachine/.verify/paleo-src'
ART = 'E:/quoder/work/vibe_images'
OUT = 'E:/quoder/work/earth-timemachine/public/paleo'
SHEET = 'E:/quoder/work/earth-timemachine/.verify/shots/135-masters-sheet.png'
REMAP = {65: 66}
# 标准 Web Mercator 方形世界（±85.051°，maxY=π）：母图即原生 z3，XYZ 瓦片可直接方形裁切
MAXLAT = 85.051129
W, H = 2048, 2048
ART_FILES = {
    'art-hadean.jpg': ('hadean', 'art-hadean-equirect_1794580869978_4c3f3b60.png'),
    'art-archean.jpg': ('archean', 'art-archean-equirect_1794580899839_f0e520d5.png'),
}


def merc_y(latdeg):
    return np.log(np.tan(np.pi / 4 + np.radians(latdeg) / 2))


def polar_clamp(src):
    # 源图 ±85° 以外是噪声填充行，墨卡托极地放大会将其拉成放射状伪影；
    # 与 Wayback 瓦片覆盖一致钳制到 ±85°，极冠铺钳制行中位数色（经度一致 => 无缝）
    sh = src.shape[0]
    rTop = int(round((90 - 85) / 180 * (sh - 1)))
    rBot = int(round((90 + 85) / 180 * (sh - 1)))
    return rTop, rBot


def warp(src, rTop, rBot):
    sh, sw, _ = src.shape
    maxY = merc_y(MAXLAT)
    j = np.arange(H)
    mercY = maxY * (1 - 2 * j / (H - 1))
    lat = np.degrees(np.arctan(np.sinh(mercY)))
    srcRow = (90 - lat) / 180 * (sh - 1)
    srcRow = np.clip(srcRow, rTop, rBot)
    r0 = np.floor(srcRow).astype(int)
    r1 = np.minimum(r0 + 1, sh - 1)
    fr = (srcRow - r0)[:, None, None]
    i = np.arange(W)
    # 经度按周期采样（末列与首列环绕插值），母图左右边缘天然连续 => 球面反经线无缝
    srcCol = i * sw / W
    c0 = np.floor(srcCol).astype(int)
    c1 = (c0 + 1) % sw
    fc = (srcCol - c0)[None, :, None]
    top = src[r0][:, c0] * (1 - fc) + src[r0][:, c1] * fc
    bot = src[r1][:, c0] * (1 - fc) + src[r1][:, c1] * fc
    out = top * (1 - fr) + bot * fr
    # 极冠用钳制行的中位数色铺平：经度方向完全一致 => 球面极区无缝；
    # 冠边缘 3° 内线性混入，避免 ±85° 处出现一圈硬边
    dRow = 3 / 180 * (sh - 1)
    if rTop > 0:
        cap = np.median(src[rTop], axis=0)
        t = np.clip((rTop + dRow - srcRow) / dRow, 0, 1)[:, None, None]
        out = out * (1 - t) + cap * t
    if rBot < sh - 1:
        cap = np.median(src[rBot], axis=0)
        t = np.clip((srcRow - (rBot - dRow)) / dRow, 0, 1)[:, None, None]
        out = out * (1 - t) + cap * t
    return out


def clean_lines(a):
    # 经度周期：wrap  padding 后再检测/修复，避免反经线两侧修复来源不同产生竖直接缝
    p = 16
    aw = np.pad(a, ((0, 0), (p, p), (0, 0)), mode='wrap')
    R, G, B = aw[..., 0], aw[..., 1], aw[..., 2]
    maxc = aw.max(-1)
    minc = aw.min(-1)
    # 黑色参考线=近黑+中性灰（R≈G≈B）；排除暗绿/暗棕陆地与深色海洋，避免误删内容
    mask = (maxc < 60) & ((maxc - minc) < 40) & (np.abs(R - B) < 20) & (np.abs(G - B) < 20)
    n = int(mask[:, p:p + a.shape[1]].sum())
    mask = ndimage.binary_dilation(mask, iterations=2)
    if mask.any():
        _, (iy, ix) = ndimage.distance_transform_edt(mask, return_indices=True)
        aw = aw[iy, ix]
    return aw[:, p:p + a.shape[1]], n


def edt_wrap(mask):
    # 经度周期的距离变换：海岸距离在反经线处连续
    p = 80
    pad = np.pad(mask, ((0, 0), (p, p)), mode='wrap')
    return ndimage.distance_transform_edt(pad)[:, p:p + mask.shape[1]]


def ramp(t, pos, cols):
    return np.stack([np.interp(t, pos, [c[i] for c in cols]) for i in range(3)], -1)


def render_realistic(a, kind):
    s = a.shape[1] / 2000.0
    # 源图极带含非周期竖条纹噪声：先沿经度 wrap 平滑，掩膜与距离场在反经线处才连续
    lat0 = np.abs(90 - np.arange(a.shape[0]) / (a.shape[0] - 1) * 180)
    pr = lat0 > 70
    if pr.any():
        sm = ndimage.gaussian_filter(a, (0, 3 * s, 0), mode=('nearest', 'wrap', 'nearest'))
        a = np.where(pr[:, None, None], sm, a)
    R, G, B = a[..., 0], a[..., 1], a[..., 2]
    rng = np.random.default_rng(7)
    if kind == 'hadean':
        warm = R > B + 12
        filled = ndimage.binary_fill_holes(warm)
        land = ndimage.binary_opening(filled, structure=np.ones((9, 9)))
        crack = warm & ~ndimage.binary_dilation(land, iterations=6)
        ice = np.zeros_like(land)
    else:
        # 海洋/陆架为蓝-青主导（B≫R），冰为中性白；其余（棕/绿陆地）即陆地，兼容两种源配色
        land = ~(B > R + 15)
        # 冰必须中性（R≈B）且够亮：亮陆架晕偏蓝、青藏高原等高地为中性浅灰(≈190)，都会误判成冰
        ice = (a.min(-1) > 215) & ((a.max(-1) - a.min(-1)) < 40) & ((B - R) < 12)
        land &= ~ice
        crack = None
    # 极区填充带含细竖条纹噪声：在 |lat|>70 用横向开运算去除"窄于 7px"的竖条，
    # 保留格陵兰/南极等宽陆块，避免墨卡托极地放大把条纹拉成放射状伪影
    lat = 90 - np.arange(a.shape[0]) / (a.shape[0] - 1) * 180
    polar = (np.abs(lat) > 70)[:, None]
    wide = np.ones((1, 7), bool)

    def open_wrap(m):
        pad = np.pad(m, ((0, 0), (3, 3)), mode='wrap')
        return ndimage.binary_opening(pad, structure=wide)[:, 3:3 + m.shape[1]]

    land = np.where(polar, open_wrap(land), land)
    ice = np.where(polar, open_wrap(ice), ice)
    dl = edt_wrap(land)
    do = edt_wrap(~land)
    brown = ndimage.gaussian_filter(np.clip((R - G) / 50.0, 0, 1) * land, 2 * s, mode=('nearest', 'wrap'))
    # 高程以源图自身棕色山带为主；离海岸距离只作弱提示，
    # 否则每个大陆内部都被推到顶色带，看起来像冰盖
    elev = np.clip(dl / (60 * s), 0, 1) * 0.18 + brown * 0.85
    elev = ndimage.gaussian_filter(elev, 1.2 * s, mode=('nearest', 'wrap'))
    depth = np.clip(do / (70 * s), 0, 1)
    # 极区陆架晕在墨卡托下会被拉成放射状竖条：极带海洋压向深色、减弱横向变化；
    # 用 62°–72° 平滑过渡，避免硬 cutoff 在全球上留下一圈色调台阶
    latv = np.abs(90 - np.arange(a.shape[0]) / (a.shape[0] - 1) * 180)
    w = np.clip((latv - 62) / 10.0, 0, 1)
    w = (w * w * (3 - 2 * w))[:, None]
    depth = depth * (1 - w) + np.clip(depth * 0.3 + 0.7, 0, 1) * w
    dem = ndimage.gaussian_filter(np.where(land, elev, -0.3 * depth), 1.5 * s, mode=('nearest', 'wrap'))
    gy = np.gradient(dem, axis=0)
    gx = (np.roll(dem, -1, axis=1) - np.roll(dem, 1, axis=1)) * 0.5
    shade = np.clip(0.88 + (gx + gy) * 10.0, 0.66, 1.16)
    fine = rng.normal(0, 2.0, a.shape[:2])
    mottle = ndimage.gaussian_filter(rng.normal(0, 1, a.shape[:2]), 6 * s, mode=('nearest', 'wrap')) * 5
    if kind == 'hadean':
        landcol = ramp(elev, [0, .5, 1], [(52, 46, 44), (92, 78, 66), (126, 106, 88)])
        seacol = ramp(depth, [0, .4, 1], [(16, 26, 40), (8, 14, 26), (4, 8, 16)])
    elif kind == 'barren':
        # 泥盆纪之前陆地无植被：裸岩/荒漠色带；山顶为岩色而非雪白
        landcol = ramp(elev, [0, .35, .7, 1], [(146, 124, 96), (176, 152, 112), (140, 106, 76), (164, 148, 128)])
        seacol = ramp(depth, [0, .25, 1], [(64, 132, 150), (24, 78, 112), (8, 30, 58)])
    else:
        landcol = ramp(elev, [0, .3, .65, 1], [(98, 120, 76), (150, 146, 98), (170, 140, 102), (158, 142, 122)])
        seacol = ramp(depth, [0, .25, 1], [(64, 132, 150), (24, 78, 112), (8, 30, 58)])
    out = np.where(land[..., None], landcol, seacol)
    out = np.where(ice[..., None], np.array((232, 240, 246), np.float32), out)
    out *= shade[..., None]
    out += (fine + mottle)[..., None] * np.where(land, 1.0, 0.5)[..., None]
    if crack is not None:
        glow = ndimage.gaussian_filter(crack.astype(np.float32), 2.5 * s, mode=('nearest', 'wrap'))
        out[crack] = (250, 110, 40)
        out += glow[..., None] * np.array((120, 40, 10), np.float32)
    return np.clip(out, 0, 255), land


def land_center(land):
    # 面积加权（cos lat）：等距圆柱下极区像素数虚高，按像素计数会把镜头定到南极
    sh, sw = land.shape
    lat = 90 - np.arange(sh) / (sh - 1) * 180
    w = np.cos(np.radians(lat))[:, None] * land
    lab, n = ndimage.label(land)
    if n == 0:
        return [0.0, 20.0]
    sizes = ndimage.sum(w, lab, range(1, n + 1))
    ys, xs = np.nonzero(lab == int(np.argmax(sizes)) + 1)
    ww = np.cos(np.radians(lat[ys]))
    rad = np.radians(xs / sw * 360 - 180)
    lon = np.degrees(np.arctan2((np.sin(rad) * ww).sum(), (np.cos(rad) * ww).sum()))
    clat = float((lat[ys] * ww).sum() / ww.sum())
    return [round(float(lon), 1), round(max(-40.0, min(40.0, clat)), 1)]


masters = []
centers = {}
for fn in sorted(os.listdir(SRC)):
    if not fn.lower().endswith(('.png', '.jpg', '.jpeg')):
        continue
    ma = int(fn[:4])
    target = REMAP.get(ma, ma)
    src = np.asarray(Image.open(os.path.join(SRC, fn)).convert('RGB'), dtype=np.float32)
    src, nline = clean_lines(src)
    ren, land = render_realistic(src, 'barren' if ma >= 420 else 'paleo')
    rTop, rBot = polar_clamp(ren)
    out = warp(ren, rTop, rBot)
    dst = os.path.join(OUT, f't{target:04d}.jpg')
    Image.fromarray(out.astype(np.uint8)).save(dst, 'JPEG', quality=84, optimize=True)
    centers[f't{target:04d}'] = land_center(land)
    print(f'{fn} -> t{target:04d}.jpg blackline px={nline} center={centers[f"t{target:04d}"]}')
    masters.append((f't{target:04d}', dst))

for dst_name, (kind, src_name) in ART_FILES.items():
    a = np.asarray(Image.open(os.path.join(ART, src_name)).convert('RGB'), dtype=np.float32)
    ren, land = render_realistic(a, 'hadean' if kind == 'hadean' else 'barren')
    rTop, rBot = polar_clamp(ren)
    out = warp(ren, rTop, rBot)
    dst = os.path.join(OUT, dst_name)
    Image.fromarray(out.astype(np.uint8)).save(dst, 'JPEG', quality=84, optimize=True)
    centers[dst_name[:-4]] = land_center(land)
    print(f'{src_name} -> {dst_name} (realistic {kind}) center={centers[dst_name[:-4]]}')
    masters.append((dst_name[:-4], dst))

old = os.path.join(OUT, 'art-proterozoic.jpg')
if os.path.exists(old):
    os.remove(old)
    print('removed art-proterozoic.jpg (元古宙改用科学复原 t0750)')

cols = 4
tw, th = 256, 256
rows = (len(masters) + cols - 1) // cols
sheet = Image.new('RGB', (cols * tw, rows * th), (20, 20, 20))
for idx, (name, path) in enumerate(masters):
    im = Image.open(path).resize((tw, th), Image.LANCZOS)
    sheet.paste(im, ((idx % cols) * tw, (idx // cols) * th))
sheet.save(SHEET)
print('sheet ->', SHEET, len(masters), 'masters')
print('CENTERS', json.dumps(centers))