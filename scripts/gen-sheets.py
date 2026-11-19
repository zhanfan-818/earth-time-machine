# 用户 15 纪元圆形全球面板 -> 等距圆柱 -> Web Mercator 球面无缝母图。
# 反投影用第四纪面板手动标定的 TPS（圆相对坐标，全 15 面板共用同一投影）。
import os
import json
import numpy as np
from PIL import Image
from scipy import interpolate, ndimage
from unglobe import circle_fit, land_mask

SRC_DIR = '.verify/paleo-globes'
EQ_DIR = '.verify/paleo-eq'
OUT = 'public/paleo'
SHEET = '.verify/shots/135-masters-sheet.png'
MAXLAT = 85.051129
W, H = 2048, 2048
EW, EH = 2048, 1024
CLAMP_R = 0.98
SEAM_K = 48

NAMES = ['hadean', 'archean', 'proterozoic', 'cambrian', 'ordovician',
         'silurian', 'devonian', 'carboniferous', 'permian', 'triassic',
         'jurassic', 'cretaceous', 'paleogene', 'neogene', 'quaternary']
TARGETS = ['art-hadean', 'art-archean', 't1000', 't0500', 't0460', 't0430',
           't0390', 't0330', 't0270', 't0225', 't0170', 't0100', 't0045',
           't0015', 't0000']

# (lon, lat, x900, y900) 第四纪面板 900x900 网格手动读取
PTS = [
    (-70, -55, 270, 720), (-35, -8, 345, 545), (-100, 40, 170, 350),
    (-45, 60, 330, 250), (15, 23, 490, 440), (20, -35, 500, 630),
    (77, 8, 640, 480), (134, -25, 790, 610), (47, -20, 565, 580),
    (-2, 54, 445, 285), (138, 36, 800, 330), (45, 23, 575, 430),
    (172, -42, 870, 690), (-150, 64, 60, 230), (15, 62, 510, 230),
    (0, 90, 450, 2), (0, -90, 450, 898),
]


def merc_y(latdeg):
    return np.log(np.tan(np.pi / 4 + np.radians(latdeg) / 2))


def warp(src):
    sh, sw, _ = src.shape
    rTop = int(round((90 - 85) / 180 * (sh - 1)))
    rBot = int(round((90 + 85) / 180 * (sh - 1)))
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
    cap = np.median(src[rTop], axis=0)
    t = np.clip((rTop + dRow - srcRow) / dRow, 0, 1)[:, None, None]
    out = out * (1 - t) + cap * t
    cap = np.median(src[rBot], axis=0)
    t = np.clip((srcRow - (rBot - dRow)) / dRow, 0, 1)[:, None, None]
    out = out * (1 - t) + cap * t
    return out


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


def bilinear(a, px, py):
    h, w, _ = a.shape
    px = np.clip(px, 0, w - 1.001)
    py = np.clip(py, 0, h - 1.001)
    x0, y0 = px.astype(int), py.astype(int)
    fx, fy = px - x0, py - y0
    out = np.empty((px.shape[0], px.shape[1], 3))
    for c in range(3):
        ch = a[:, :, c]
        out[:, :, c] = (ch[y0, x0] * (1 - fx) * (1 - fy) + ch[y0, x0 + 1] * fx * (1 - fy)
                        + ch[y0 + 1, x0] * (1 - fx) * fy + ch[y0 + 1, x0 + 1] * fx * fy)
    return out


ref_img = Image.open(f'{SRC_DIR}/15-quaternary.png').convert('RGB')
rcx, rcy, rR = circle_fit(np.asarray(ref_img).min(axis=2) < 235)
ll = np.array([(p[0], p[1]) for p in PTS], dtype=float)
uv = np.array([(((p[2] * ref_img.size[0] / 900.0) - rcx) / rR,
                (rcy - (p[3] * ref_img.size[1] / 900.0)) / rR) for p in PTS])
# 手动点目标限制在圆内，避免圆外读点引起过冲
mr = np.hypot(uv[:, 0], uv[:, 1])
uv *= np.minimum(1.0, 0.97 / np.maximum(mr, 1e-9))[:, None]
rbf = interpolate.RBFInterpolator(ll, uv, kernel='thin_plate_spline', smoothing=0.5)

lon = (np.arange(EW) + 0.5) / EW * 360 - 180
lat = 90 - (np.arange(EH) + 0.5) / EH * 180
LON, LAT = np.meshgrid(lon, lat)
UV = rbf(np.stack([LON.ravel(), LAT.ravel()], axis=1)).reshape(EH, EW, 2)
rad = np.hypot(UV[:, :, 0], UV[:, :, 1])
scale = np.minimum(1.0, CLAMP_R / np.maximum(rad, 1e-9))
UN, VN = UV[:, :, 0] * scale, UV[:, :, 1] * scale
print('clamp frac', round(float((rad > CLAMP_R).mean()), 3), 'max r', round(float(rad.max()), 2))

masters = []
centers = {}
for i, name in enumerate(NAMES):
    img = Image.open(f'{SRC_DIR}/{i + 1:02d}-{name}.png').convert('RGB')
    a = np.asarray(img).astype(float)
    cx, cy, R = circle_fit(a.min(axis=2) < 235)
    px = cx + UN * R
    py = cy - VN * R
    eq = bilinear(a, px, py)
    M = rad > CLAMP_R
    if M.any():
        # 圆外采样区（极缘/角落）用最近有效像素填充+羽化模糊，消除径向拉丝
        idx = ndimage.distance_transform_edt(M, return_distances=False, return_indices=True)
        filled = eq[idx[0], idx[1]]
        blur = ndimage.gaussian_filter(filled, sigma=(6, 6, 0))
        feather = np.clip(ndimage.gaussian_filter(M.astype(float), sigma=4), 0, 1)
        eq = eq * (1 - feather[:, :, None]) + blur * feather[:, :, None]
    d = eq[:, 0] - eq[:, -1]
    k = np.arange(SEAM_K)
    wl = (1 - k / SEAM_K) * 0.5
    eq[:, :SEAM_K] -= d[:, None, :] * wl[None, :, None]
    eq[:, -SEAM_K:] += d[:, None, :] * wl[::-1][None, :, None]
    eq = np.clip(eq, 0, 255).astype(np.uint8)
    Image.fromarray(eq).save(f'{EQ_DIR}/{name}.png')
    src = eq.astype(np.float32)
    out = warp(src)
    dst = os.path.join(OUT, TARGETS[i] + '.jpg')
    Image.fromarray(out.astype(np.uint8)).save(dst, 'JPEG', quality=88, optimize=True)
    centers[TARGETS[i]] = land_center(land_mask(eq))
    print(f'{name} -> {TARGETS[i]}.jpg center={centers[TARGETS[i]]} seam_d_mean={np.abs(d).mean():.1f}')
    masters.append((TARGETS[i], dst))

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