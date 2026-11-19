import numpy as np
from PIL import Image
from unglobe import unproject, land_mask, vdg_forward, az_eq_forward, lambert_forward, ortho_forward


def ortho_half_forward(lon, lat):
    return np.cos(lat) * np.sin(lon / 2), np.sin(lat)


def circ_lin_forward(lon, lat):
    return (lon / np.pi) * np.cos(lat), np.sin(lat)


img = Image.open('.verify/paleo-globes/15-quaternary.png')
ref = np.asarray(Image.open('public/paleo/t0000.jpg').convert('RGB').resize((1024, 512)))
m2 = land_mask(ref)

for name, fwd in [('vdg', vdg_forward), ('az_eq', az_eq_forward), ('lambert', lambert_forward), ('ortho', ortho_forward), ('ortho_half', ortho_half_forward), ('circ_lin', circ_lin_forward)]:
    eq = unproject(img, fwd=fwd)
    m1 = land_mask(eq)
    best = (0, 0)
    for shift in range(-30, 31, 5):
        s = int(shift / 360 * 1024)
        mm = np.roll(m1, s, axis=1)
        iou = (mm & m2).sum() / (mm | m2).sum()
        if iou > best[0]:
            best = (iou, shift)
    print(name, 'IoU', round(float(best[0]), 3), 'shift', best[1])
    Image.fromarray(eq).save(f'.verify/paleo-eq/cand-{name}.png')