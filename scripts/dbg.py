import numpy as np
from PIL import Image
from unglobe import vdg_forward, circle_fit

for latd, lond in [(0, 0), (0, 90), (0, 180), (30, 60), (45, 90), (60, 120), (80, 0), (89, 45), (-45, -90)]:
    lon = np.radians([lond]); lat = np.radians([latd])
    x, y = vdg_forward(lon, lat)
    print(latd, lond, '->', round(float(x[0]) / np.pi, 3), round(float(y[0]) / np.pi, 3), 'r=', round(float(np.hypot(x[0], y[0])) / np.pi, 3))

img = Image.open('.verify/paleo-globes/15-quaternary.png')
a = np.asarray(img.convert('RGB')).astype(float)
mask = a.min(axis=2) < 235
print('circle fit (cx, cy, R):', circle_fit(mask))

lon = (np.arange(1024) + 0.5) / 1024 * 2 * np.pi - np.pi
lat = np.pi / 2 - (np.arange(512) + 0.5) / 512 * np.pi
LON, LAT = np.meshgrid(lon, lat)
x, y = vdg_forward(LON, LAT)
r = np.hypot(x, y) / np.pi
print('r stats: min', round(float(r.min()), 3), 'max', round(float(r.max()), 3), 'frac>1:', round(float((r > 1).mean()), 3))