# 自动地标匹配 + TPS 拟合反投影：不依赖投影公式假设
import numpy as np
from PIL import Image
from scipy import signal, interpolate
from unglobe import circle_fit, land_mask

W, H = 1024, 512
panel = np.asarray(Image.open('.verify/paleo-globes/15-quaternary.png').convert('RGB')).astype(float)
pm = land_mask(panel).astype(float)
ref = np.asarray(Image.open('public/paleo/t0000.jpg').convert('RGB').resize((W, H))).astype(float)
rm = land_mask(ref).astype(float)
cx, cy, R = circle_mask = circle_fit(panel.min(axis=2) < 235)

# 地标：(名称, lon0, lon1, lat0, lat1)
LANDMARKS = [
    ('australia', 112, 155, -40, -10),
    ('south-america', -82, -34, -56, 12),
    ('madagascar', 43, 51, -26, -12),
    ('india', 68, 90, 6, 32),
    ('africa', -18, 52, -36, 38),
    ('north-america', -170, -52, 12, 72),
    ('arabia', 34, 60, 12, 32),
]

pts_px, pts_ll = [], []
for name, lo0, lo1, la0, la1 in LANDMARKS:
    x0, x1 = int((lo0 + 180) / 360 * W), int((lo1 + 180) / 360 * W)
    y0, y1 = int((90 - la1) / 180 * H), int((90 - la0) / 180 * H)
    crop = rm[y0:y1, x0:x1]
    best = None
    for s in np.arange(0.30, 0.76, 0.04):
        cw, ch = max(8, int(crop.shape[1] * s)), max(8, int(crop.shape[0] * s))
        c = np.asarray(Image.fromarray((crop * 255).astype(np.uint8)).resize((cw, ch))) / 255.0
        c = c - c.mean()
        if c.std() < 0.05:
            continue
        corr = signal.fftconvolve(pm - pm.mean(), c[::-1, ::-1], mode='valid')
        py, px = np.unravel_index(np.argmax(corr), corr.shape)
        score = corr[py, px] / (c.std() * np.sqrt((pm[py:py + ch, px:px + cw] ** 2).sum()))
        if best is None or score > best[0]:
            best = (score, px + cw / 2, py + ch / 2, s)
    score, px, py, s = best
    lonc, latc = (lo0 + lo1) / 2, (la0 + la1) / 2
    pts_px.append((px, py))
    pts_ll.append((lonc, latc))
    print(name, 'px', round(px, 1), round(py, 1), 'scale', round(s, 2), 'score', round(float(score), 2))

# 全局锚点：两极与左右 rim
pts_px += [(cx, cy - R), (cx, cy + R), (cx - R, cy), (cx + R, cy)]
pts_ll += [(0, 90), (0, -90), (-180, 0), (180, 0)]

pts_px = np.array(pts_px)
pts_ll = np.array(pts_ll)
rbf = interpolate.RBFInterpolator(pts_ll, pts_px, kernel='thin_plate_spline', smoothing=2.0)

lon = (np.arange(W) + 0.5) / W * 360 - 180
lat = 90 - (np.arange(H) + 0.5) / H * 180
LON, LAT = np.meshgrid(lon, lat)
grid = np.stack([LON.ravel(), LAT.ravel()], axis=1)
XY = rbf(grid).reshape(H, W, 2)
np.savez('.verify/paleo-eq/tps-map.npz', XY=XY, cx=cx, cy=cy, R=R)

px = np.clip(XY[:, :, 0], 0, panel.shape[1] - 1.001)
py = np.clip(XY[:, :, 1], 0, panel.shape[0] - 1.001)
x0 = px.astype(int)
y0 = py.astype(int)
fx, fy = px - x0, py - y0
out = np.empty((H, W, 3))
for c in range(3):
    ch = panel[:, :, c]
    out[:, :, c] = (ch[y0, x0] * (1 - fx) * (1 - fy) + ch[y0, x0 + 1] * fx * (1 - fy)
                    + ch[y0 + 1, x0] * (1 - fx) * fy + ch[y0 + 1, x0 + 1] * fx * fy)
out = out.astype(np.uint8)
Image.fromarray(out).save('.verify/paleo-eq/cand-tps.png')
m1 = land_mask(out)
m2 = rm.astype(bool)
print('TPS IoU:', round(float((m1 & m2).sum() / (m1 | m2).sum()), 3))