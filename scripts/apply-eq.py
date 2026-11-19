# 用户等距圆柱规范贴图 -> 球面无缝母图：2:1 规范化 + 接缝渐变修正 + 极帽平滑。
# 用法: python apply-eq.py <src.png> <target-name>
import sys
import json
import numpy as np
from PIL import Image
from scipy import ndimage
from unglobe import land_mask

SRC, TARGET = sys.argv[1], sys.argv[2]
MAXLAT = 85.051129
W = H = 2048
SEAM_K = 48

img = Image.open(SRC).convert('RGB')
eq = np.asarray(img.resize((2048, 1024), Image.LANCZOS)).astype(float)
d = eq[:, 0] - eq[:, -1]
k = np.arange(SEAM_K)
wl = (1 - k / SEAM_K) * 0.5
eq[:, :SEAM_K] -= d[:, None, :] * wl[None, :, None]
eq[:, -SEAM_K:] += d[:, None, :] * wl[::-1][None, :, None]
eq = np.clip(eq, 0, 255)
print('seam corrected, mean |d| was %.1f' % np.abs(d).mean())

src = eq.astype(np.float32)
sh, sw, _ = src.shape
rTop = int(round((90 - 85) / 180 * (sh - 1)))
rBot = int(round((90 + 85) / 180 * (sh - 1)))
maxY = np.log(np.tan(np.pi / 4 + np.radians(MAXLAT) / 2))
j = np.arange(H)
mercY = maxY * (1 - 2 * j / (H - 1))
lat = np.degrees(np.arctan(np.sinh(mercY)))
srcRow = np.clip((90 - lat) / 180 * (sh - 1), rTop, rBot)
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
Image.fromarray(out.astype(np.uint8)).save(f'public/paleo/{TARGET}.jpg', 'JPEG', quality=88, optimize=True)

land = land_mask(eq.astype(np.uint8))
sh2, sw2 = land.shape
lat2 = 90 - np.arange(sh2) / (sh2 - 1) * 180
w = np.cos(np.radians(lat2))[:, None] * land
lab, n = ndimage.label(land)
if n:
    sizes = ndimage.sum(w, lab, range(1, n + 1))
    ys, xs = np.nonzero(lab == int(np.argmax(sizes)) + 1)
    ww = np.cos(np.radians(lat2[ys]))
    rad = np.radians(xs / sw2 * 360 - 180)
    lon = np.degrees(np.arctan2((np.sin(rad) * ww).sum(), (np.cos(rad) * ww).sum()))
    clat = float((lat2[ys] * ww).sum() / ww.sum())
    center = [round(float(lon), 1), round(max(-40.0, min(40.0, clat)), 1)]
else:
    center = [0.0, 20.0]
print('CENTER', json.dumps(center))