# 检验等距圆柱(EPSG:4326)贴图规范：2:1、左右无缝、极区水平拉伸、无框线
import sys
import numpy as np
from PIL import Image

path = sys.argv[1]
a = np.asarray(Image.open(path).convert('RGB')).astype(float)
H, W, _ = a.shape
print(f'size={W}x{H} aspect={W/H:.3f} (need 2.0)')

seam = np.abs(a[:, 0] - a[:, -1]).mean()
inner = np.abs(a[:, 1] - a[:, 0]).mean()
inner2 = np.abs(a[:, W // 2] - a[:, W // 2 - 1]).mean()
print(f'seam |col0-colLast| mean={seam:.2f}; interior adjacent col diff={inner:.2f}/{inner2:.2f} (seam should be ~interior)')

rowstd = a.std(axis=(1, 2))
print(f'polar row std: top0={rowstd[0]:.1f} top1={rowstd[1]:.1f} bot0={rowstd[-1]:.1f} bot1={rowstd[-2]:.1f}; mid rows mean={rowstd[H//4:3*H//4].mean():.1f} (polar rows should be much flatter)')

border = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
frac_black = (border.max(axis=1) < 30).mean()
frac_white = (border.min(axis=1) > 225).mean()
print(f'border black frac={frac_black:.3f} white frac={frac_white:.3f} (frame lines would spike these)')