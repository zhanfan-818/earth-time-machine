# 用户提供的 14 张古地理图（.verify/paleo-user，文件名前 4 位=Ma，古→今）-> 球面无缝母图。
# 与 convert-paleo-v2 不同：源图已是成品写实渲染，保留用户原色，不做重着色/去黑线；
# 仅做 等距圆柱 -> Web Mercator 重投影 + ±85° 极冠钳制（经度周期采样 => 反经线无缝）。
# 同时按陆块面积加权（cos lat）重算各期镜头 center，避免定格在大洋上。
import os
import json
import numpy as np
from PIL import Image
from scipy import ndimage

SRC = 'E:/quoder/work/earth-timemachine/.verify/paleo-user'
OUT = 'E:/quoder/work/earth-timemachine/public/paleo'
SHEET = 'E:/quoder/work/earth-timemachine/.verify/shots/135-masters-sheet.png'
MAXLAT = 85.051129
W, H = 2048, 2048


def merc_y(latdeg):
    return np.log(np.tan(np.pi / 4 + np.radians(latdeg) / 2))


def polar_clamp(src):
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
    srcCol = i * sw / W
    c0 = np.floor(srcCol).astype(int)
    c1 = (c0 + 1) % sw
    fc = (srcCol - c0)[None, :, None]
    top = src[r0][:, c0] * (1 - fc) + src[r0][:, c1] * fc
    bot = src[r1][:, c0] * (1 - fc) + src[r1][:, c1] * fc
    out = top * (1 - fr) + bot * fr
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


def land_mask(a, kind):
    R, G, B = a[..., 0], a[..., 1], a[..., 2]
    if kind == 'hadean':
        warm = R > B + 12
        filled = ndimage.binary_fill_holes(warm)
        return ndimage.binary_opening(filled, structure=np.ones((9, 9)))
    land = ~(B > R + 15)
    ice = (a.min(-1) > 215) & ((a.max(-1) - a.min(-1)) < 40) & ((B - R) < 12)
    return land & ~ice


def land_center(land):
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
    if ma == 4500:
        name, kind = 'art-hadean', 'hadean'
    elif ma == 3000:
        name, kind = 'art-archean', 'archean'
    else:
        name, kind = f't{ma:04d}', 'sci'
    src = np.asarray(Image.open(os.path.join(SRC, fn)).convert('RGB'), dtype=np.float32)
    rTop, rBot = polar_clamp(src)
    out = warp(src, rTop, rBot)
    dst = os.path.join(OUT, name + '.jpg')
    Image.fromarray(out.astype(np.uint8)).save(dst, 'JPEG', quality=88, optimize=True)
    centers[name] = land_center(land_mask(src, kind))
    print(f'{fn} -> {name}.jpg center={centers[name]}')
    masters.append((name, dst))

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