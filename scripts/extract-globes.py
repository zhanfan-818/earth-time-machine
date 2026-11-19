# 从用户联系表提取 15 个圆形全球面板（5 列 x 3 行），保存为独立 PNG
import numpy as np
from PIL import Image
from scipy import ndimage

SRC = r'C:\Users\Lenovo\.qoder-cn\tmp\E--quoder-work\images\7184b810-f056-4b4f-a20d-e36c6f443cb8\7f5cc055-cb49-4dd5-b05d-b9adb563fde5.jpg'
OUT = '.verify/paleo-globes'
import os
os.makedirs(OUT, exist_ok=True)

im = Image.open(SRC).convert('RGB')
a = np.asarray(im).astype(int)
H, W, _ = a.shape
mask = (a.min(axis=2) < 235)

names = ['hadean', 'archean', 'proterozoic', 'cambrian', 'ordovician',
         'silurian', 'devonian', 'carboniferous', 'permian', 'triassic',
         'jurassic', 'cretaceous', 'paleogene', 'neogene', 'quaternary']

cw, ch = W / 5.0, H / 3.0
for idx, name in enumerate(names):
    r, c = divmod(idx, 5)
    y0, y1 = int(r * ch), int((r + 1) * ch)
    x0, x1 = int(c * cw), int((c + 1) * cw)
    sub = mask[y0:y1, x0:x1]
    lab, n = ndimage.label(sub)
    sizes = ndimage.sum(sub, lab, range(1, n + 1))
    biggest = int(np.argmax(sizes)) + 1
    ys, xs = np.where(lab == biggest)
    by0, by1 = ys.min(), ys.max()
    bx0, bx1 = xs.min(), xs.max()
    crop = im.crop((x0 + bx0, y0 + by0, x0 + bx1 + 1, y0 + by1 + 1))
    crop.save(f'{OUT}/{idx + 1:02d}-{name}.png')
    print(name, crop.size)