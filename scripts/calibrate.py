# 用现代面板（第四纪）对 VdG 反投影做块级配准，生成平滑校正场，供全部面板共用
import numpy as np
from PIL import Image
from scipy import signal, ndimage
from unglobe import unproject, land_mask

W, H = 1024, 512
img = Image.open('.verify/paleo-globes/15-quaternary.png')
eq = unproject(img, W=W, Hh=H)
ref = np.asarray(Image.open('public/paleo/t0000.jpg').convert('RGB').resize((W, H)))
m1 = land_mask(eq).astype(float)
m2 = land_mask(ref).astype(float)

BS = 64
gx, gy = W // BS, H // BS
dxs = np.zeros((gy, gx))
dys = np.zeros((gy, gx))
for by in range(gy):
    for bx in range(gx):
        y0, x0 = by * BS, bx * BS
        w1 = m1[y0:y0 + BS, x0:x0 + BS]
        w2 = m2[y0:y0 + BS, x0:x0 + BS]
        if w1.std() < 0.05 or w2.std() < 0.05:
            continue
        w1 = w1 - w1.mean()
        w2 = w2 - w2.mean()
        corr = signal.fftconvolve(w2, w1[::-1, ::-1], mode='same')
        py, px = np.unravel_index(np.argmax(corr), corr.shape)
        dy, dx = py - BS // 2, px - BS // 2
        if abs(dx) > 24 or abs(dy) > 24:
            dx = dy = 0
        dxs[by, bx] = dx
        dys[by, bx] = dy

dxs = ndimage.gaussian_filter(dxs, 1.2)
dys = ndimage.gaussian_filter(dys, 1.2)

# 上采样到像素级（双线性）
ys = (np.arange(H) + 0.5) / BS - 0.5
xs = (np.arange(W) + 0.5) / BS - 0.5
DX = ndimage.map_coordinates(dxs, [ys[:, None] * np.ones((1, W)), np.ones((H, 1)) * xs[None, :]], order=1, mode='wrap')
DY = ndimage.map_coordinates(dys, [ys[:, None] * np.ones((1, W)), np.ones((H, 1)) * xs[None, :]], order=1, mode='nearest')
np.savez('.verify/paleo-eq/warp-field.npz', dx=DX, dy=DY)

# 验证：应用校正场后的 IoU
X = (np.arange(W)[None, :] + DX) % W
Y = np.clip(np.arange(H)[:, None] + DY, 0, H - 1)
warped = m1[Y.astype(int), X.astype(int)] > 0.5
iou = (warped & m2.astype(bool)).sum() / (warped | m2.astype(bool)).sum()
print('warped IoU:', round(float(iou), 3))
print('dx range', round(float(DX.min()), 1), round(float(DX.max()), 1), 'dy range', round(float(DY.min()), 1), round(float(DY.max()), 1))
Image.fromarray(eq).save('.verify/paleo-eq/cand-vdg-raw.png')
out = np.asarray(eq)[Y.astype(int), X.astype(int)]
Image.fromarray(out).save('.verify/paleo-eq/cand-vdg-warped.png')