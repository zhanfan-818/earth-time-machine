# 手动控制点 TPS 反投影（第四纪面板标定，全局面板共用）
import numpy as np
from PIL import Image
from scipy import interpolate
from unglobe import land_mask

# (lon, lat, x900, y900)
PTS = [
    (-70, -55, 270, 720), (-35, -8, 345, 545), (-100, 40, 170, 350),
    (-45, 60, 330, 250), (15, 23, 490, 440), (20, -35, 500, 630),
    (77, 8, 640, 480), (134, -25, 790, 610), (47, -20, 565, 580),
    (-2, 54, 445, 285), (138, 36, 800, 330), (45, 23, 575, 430),
    (172, -42, 870, 690), (-150, 64, 60, 230), (15, 62, 510, 230),
    (0, 90, 450, 2), (0, -90, 450, 898),
]

panel_img = Image.open('.verify/paleo-globes/15-quaternary.png').convert('RGB')
pw, ph = panel_img.size
panel = np.asarray(panel_img).astype(float)
ll = np.array([(p[0], p[1]) for p in PTS])
px = np.array([(p[2] * pw / 900.0, p[3] * ph / 900.0) for p in PTS])
rbf = interpolate.RBFInterpolator(ll, px, kernel='thin_plate_spline', smoothing=0.5)
np.savez('.verify/paleo-eq/tps-manual.npz', ll=ll, px=px)

W, H = 1024, 512
lon = (np.arange(W) + 0.5) / W * 360 - 180
lat = 90 - (np.arange(H) + 0.5) / H * 180
LON, LAT = np.meshgrid(lon, lat)
XY = rbf(np.stack([LON.ravel(), LAT.ravel()], axis=1)).reshape(H, W, 2)
np.savez('.verify/paleo-eq/tps-map.npz', XY=XY)

x = np.clip(XY[:, :, 0], 0, pw - 1.001)
y = np.clip(XY[:, :, 1], 0, ph - 1.001)
x0, y0 = x.astype(int), y.astype(int)
fx, fy = x - x0, y - y0
out = np.empty((H, W, 3))
for c in range(3):
    ch = panel[:, :, c]
    out[:, :, c] = (ch[y0, x0] * (1 - fx) * (1 - fy) + ch[y0, x0 + 1] * fx * (1 - fy)
                    + ch[y0 + 1, x0] * (1 - fx) * fy + ch[y0 + 1, x0 + 1] * fx * fy)
out = out.astype(np.uint8)
Image.fromarray(out).save('.verify/paleo-eq/cand-tps.png')
ref = np.asarray(Image.open('public/paleo/t0000.jpg').convert('RGB').resize((W, H)))
m1, m2 = land_mask(out), land_mask(ref)
print('TPS manual IoU:', round(float((m1 & m2).sum() / (m1 | m2).sum()), 3))