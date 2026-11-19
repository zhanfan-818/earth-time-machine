# 按用户提供的正射投影(Orthographic, 赤道视角 φ0=0, λ0=0)解析公式验证圆形面板
import numpy as np
from PIL import Image
from unglobe import circle_fit, land_mask

img = Image.open('.verify/paleo-globes/15-quaternary.png').convert('RGB')
a = np.asarray(img).astype(float)
cx, cy, R = circle_fit(a.min(axis=2) < 235)
print(f'circle: cx={cx:.1f} cy={cy:.1f} R={R:.1f}')

# --- 用户逆向公式：圆盘像素 -> 经纬度，检查经度覆盖范围 ---
uu, vv = np.meshgrid(np.linspace(-0.999, 0.999, 400), np.linspace(-0.999, 0.999, 400))
rr = np.hypot(uu, vv)
ok = rr <= 1
lat = np.degrees(np.arcsin(np.clip(vv, -1, 1)))
lon = np.degrees(np.arcsin(np.clip(uu / np.sqrt(np.clip(1 - vv * vv, 1e-9, None)), -1, 1)))
print('inverse lon range: [%.1f, %.1f]  lat range: [%.1f, %.1f]' % (
    np.nanmin(lon[ok]), np.nanmax(lon[ok]), np.nanmin(lat[ok]), np.nanmax(lat[ok])))

# 面板上澳大利亚中心(900网格约790,610) -> 用户公式给出的经纬度 vs 真实值
px, py = 790 * img.size[0] / 900, 610 * img.size[1] / 900
u, v = (px - cx) / R, (cy - py) / R
print('Australia panel point -> formula lon=%.1f lat=%.1f (true ~134E, 25S)' % (
    np.degrees(np.arcsin(u / np.sqrt(1 - v * v))), np.degrees(np.arcsin(v))))

# --- 用户正向公式：等距圆柱每个像素 -> 圆盘采样；背面(cos c<0)无数据 ---
W, H = 1024, 512
lonG = np.radians((np.arange(W) + 0.5) / W * 360 - 180)
latG = np.radians(90 - (np.arange(H) + 0.5) / H * 180)
LON, LAT = np.meshgrid(lonG, latG)
cosc = np.cos(LAT) * np.cos(LON)          # φ0=0, λ0=0
x = np.cos(LAT) * np.sin(LON)
y = np.sin(LAT)
vis = cosc >= 0
Rin = R * 0.98
sx = np.clip(cx + x * Rin, 0, a.shape[1] - 1.001)
sy = np.clip(cy - y * Rin, 0, a.shape[0] - 1.001)
x0, y0 = sx.astype(int), sy.astype(int)
fx, fy = sx - x0, sy - y0
out = np.empty((H, W, 3))
for c in range(3):
    ch = a[:, :, c]
    out[:, :, c] = (ch[y0, x0] * (1 - fx) * (1 - fy) + ch[y0, x0 + 1] * fx * (1 - fy)
                    + ch[y0 + 1, x0] * (1 - fx) * fy + ch[y0 + 1, x0 + 1] * fx * fy)
out[~vis] = (40, 40, 40)   # 正射背面：无数据
Image.fromarray(out.astype(np.uint8)).save('.verify/paleo-eq/cand-ortho-user.png')
print('visible hemisphere fraction of equirect: %.3f' % vis.mean())
ref = np.asarray(Image.open('.verify/paleo-eq/quaternary.png').convert('RGB').resize((W, H)))
m1, m2 = land_mask(out.astype(np.uint8)), land_mask(ref)
print('IoU vs TPS equirect (land): %.3f' % ((m1 & m2).sum() / (m1 | m2).sum()))