# 将等距圆柱（equirectangular）古地理图重投影为 Web Mercator，
# 使 MapLibre image source（墨卡托线性映射）在 globe 上正确贴合，避免极地放射状拉伸。
import os
import numpy as np
from PIL import Image

SRC = 'E:/quoder/work/earth-timemachine/.verify/paleo-src'
OUT = 'E:/quoder/work/earth-timemachine/public/paleo'
REMAP = {65: 66}
MAXLAT = 89.99
W, H = 2048, 1024


def merc_y(latdeg):
    return np.log(np.tan(np.pi / 4 + np.radians(latdeg) / 2))


def warp(im):
    src = np.asarray(im.convert('RGB'), dtype=np.float32)
    sh, sw, _ = src.shape
    maxY = merc_y(MAXLAT)
    j = np.arange(H)
    mercY = maxY * (1 - 2 * j / (H - 1))
    lat = np.degrees(np.arctan(np.sinh(mercY)))
    srcRow = (90 - lat) / 180 * (sh - 1)
    r0 = np.floor(srcRow).astype(int)
    r1 = np.minimum(r0 + 1, sh - 1)
    fr = (srcRow - r0)[:, None, None]
    i = np.arange(W)
    srcCol = i * (sw - 1) / (W - 1)
    c0 = np.floor(srcCol).astype(int)
    c1 = np.minimum(c0 + 1, sw - 1)
    fc = (srcCol - c0)[None, :, None]
    top = src[r0][:, c0] * (1 - fc) + src[r0][:, c1] * fc
    bot = src[r1][:, c0] * (1 - fc) + src[r1][:, c1] * fc
    out = top * (1 - fr) + bot * fr
    return Image.fromarray(out.astype(np.uint8))


for fn in sorted(os.listdir(SRC)):
    if not fn.lower().endswith(('.png', '.jpg', '.jpeg')):
        continue
    ma = int(fn[:4])
    target = REMAP.get(ma, ma)
    im = warp(Image.open(os.path.join(SRC, fn)))
    dst = os.path.join(OUT, f't{target:04d}.jpg')
    im.save(dst, 'JPEG', quality=84, optimize=True)
    print(f'{fn} -> t{target:04d}.jpg (mercator) {os.path.getsize(dst)//1024}KB')

# 艺术想象图同为等距圆柱，一并重投影
for fn in ['art-hadean.jpg', 'art-archean.jpg', 'art-proterozoic.jpg']:
    path = os.path.join(OUT, fn)
    im = warp(Image.open(path))
    im.save(path, 'JPEG', quality=84, optimize=True)
    print(f'{fn} (mercator) {os.path.getsize(path)//1024}KB')
print('done')