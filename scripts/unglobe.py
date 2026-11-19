# 将用户联系表的圆形全球面板（Van der Grinten I）反投影为 2:1 等距圆柱图
import os
import numpy as np
from PIL import Image
from scipy import ndimage

SRC_DIR = '.verify/paleo-globes'
OUT_DIR = '.verify/paleo-eq'
os.makedirs(OUT_DIR, exist_ok=True)

NAMES = ['hadean', 'archean', 'proterozoic', 'cambrian', 'ordovician',
         'silurian', 'devonian', 'carboniferous', 'permian', 'triassic',
         'jurassic', 'cretaceous', 'paleogene', 'neogene', 'quaternary']


def circle_fit(mask):
    lab, n = ndimage.label(mask)
    sizes = ndimage.sum(mask, lab, range(1, n + 1))
    comp = (lab == (int(np.argmax(sizes)) + 1))
    ys, xs = np.where(comp)
    y0, y1 = ys.min(), ys.max()
    x0, x1 = xs.min(), xs.max()
    D = x1 - x0 + 1
    widths = comp.sum(axis=1)
    rows = np.where(widths > 0.6 * D)[0]
    rows = rows[(rows > y0 + 3) & (rows < y1 - 3)]
    cy = float(np.average(rows, weights=widths[rows]))
    cx = (x0 + x1) / 2.0
    R = D / 2.0
    return cx, cy, R


def vdg_forward(lon, lat):
    # lon/lat radians -> normalized (x, y) in unit disk
    x = np.zeros_like(lon)
    y = np.zeros_like(lat)
    eq = lat == 0
    x[eq] = lon[eq] / np.pi
    pole = (np.abs(lat) == np.pi / 2) | (lon == 0)
    th = np.arcsin(np.clip(np.abs(2 * lat / np.pi), 0, 1))
    y[pole] = np.sign(lat[pole]) * np.tan(th[pole] / 2)
    m = ~(eq | pole)
    l = lon[m]
    p = lat[m]
    t = th[m]
    A = 0.5 * np.abs(np.pi / l - l / np.pi)
    G = np.cos(t) / (np.sin(t) + np.cos(t) - 1)
    P = G * (2 / np.sin(t) - 1)
    Q = A * A + G
    den = P * P + A * A
    sx = A * (G - P * P)
    disc = np.clip(sx * sx - den * (G * G - P * P), 0, None)
    xm = (sx + np.sqrt(disc)) / den
    sy = (P * Q - A * np.sqrt(np.clip((A * A + 1) * den - Q * Q, 0, None))) / den
    x[m] = np.sign(l) * np.abs(xm)
    y[m] = np.sign(p) * np.abs(sy)
    return x, y


def az_eq_forward(lon, lat):
    c = np.arccos(np.clip(np.cos(lat) * np.cos(lon), -1, 1))
    s = np.sin(c)
    k = np.where(s > 1e-9, c / np.where(s > 1e-9, s, 1), 1.0) / np.pi
    return k * np.cos(lat) * np.sin(lon), k * np.sin(lat)


def lambert_forward(lon, lat):
    cc = np.clip(np.cos(lat) * np.cos(lon), -1, 1)
    k = np.sqrt(2 / (1 + cc)) / 2
    return k * np.cos(lat) * np.sin(lon), k * np.sin(lat)


def ortho_forward(lon, lat):
    return np.cos(lat) * np.sin(lon), np.sin(lat)


def unproject(img, W=1024, Hh=512, inset=None, fwd=None):
    a = np.asarray(img.convert('RGB')).astype(float)
    mask = a.min(axis=2) < 235
    cx, cy, R = circle_fit(mask)
    Re = R - (R * 0.02 if inset is None else inset)
    lon = (np.arange(W) + 0.5) / W * 2 * np.pi - np.pi
    lat = np.pi / 2 - (np.arange(Hh) + 0.5) / Hh * np.pi
    LON, LAT = np.meshgrid(lon, lat)
    x, y = (fwd or vdg_forward)(LON, LAT)
    px = cx + x * Re
    py = cy - y * Re
    h, w, _ = a.shape
    px = np.clip(px, 0, w - 1.001)
    py = np.clip(py, 0, h - 1.001)
    x0 = px.astype(int)
    y0 = py.astype(int)
    fx = px - x0
    fy = py - y0
    out = np.empty((Hh, W, 3))
    for c in range(3):
        ch = a[:, :, c]
        out[:, :, c] = (ch[y0, x0] * (1 - fx) * (1 - fy) + ch[y0, x0 + 1] * fx * (1 - fy)
                        + ch[y0 + 1, x0] * (1 - fx) * fy + ch[y0 + 1, x0 + 1] * fx * fy)
    return out.astype(np.uint8)


def land_mask(a):
    r = a[:, :, 0].astype(float)
    g = a[:, :, 1].astype(float)
    b = a[:, :, 2].astype(float)
    mx = np.maximum(np.maximum(r, g), b)
    mn = np.minimum(np.minimum(r, g), b)
    d = mx - mn
    h = np.zeros_like(d)
    mr = (mx == r) & (d > 0)
    mg = (mx == g) & (d > 0) & ~mr
    mb = (d > 0) & ~mr & ~mg
    h[mr] = 60 * (((g - b) / np.where(d > 0, d, 1)) % 6)[mr]
    h[mg] = 60 * (((b - r) / np.where(d > 0, d, 1)) + 2)[mg]
    h[mb] = 60 * (((r - g) / np.where(d > 0, d, 1)) + 4)[mb]
    return (d > 25) & (h < 140)


if __name__ == '__main__':
    import sys
    if len(sys.argv) > 1 and sys.argv[1] == 'check':
        img = Image.open(f'{SRC_DIR}/15-quaternary.png')
        eq = unproject(img)
        Image.fromarray(eq).save(f'{OUT_DIR}/check-quaternary.png')
        ref = np.asarray(Image.open('public/paleo/t0000.jpg').convert('RGB').resize((1024, 512)))
        m1, m2 = land_mask(eq), land_mask(ref)
        iou = (m1 & m2).sum() / (m1 | m2).sum()
        print('IoU vs modern master:', round(float(iou), 3))
    else:
        for i, name in enumerate(NAMES):
            img = Image.open(f'{SRC_DIR}/{i + 1:02d}-{name}.png')
            eq = unproject(img, W=2048, Hh=1024)
            Image.fromarray(eq).save(f'{OUT_DIR}/{name}.png')
            print('saved', name)