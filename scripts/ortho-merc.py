# 正射反演结果 -> Web Mercator 母图（仅第四纪验证用）
import numpy as np
from PIL import Image

MAXLAT = 85.051129
W = H = 2048
src = np.asarray(Image.open('.verify/paleo-eq/cand-ortho-user.png').convert('RGB'), dtype=np.float32)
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
Image.fromarray(out.astype(np.uint8)).save('.verify/paleo-eq/ortho-master.jpg', 'JPEG', quality=90)
print('saved ortho-master.jpg')