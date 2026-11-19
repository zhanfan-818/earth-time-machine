import numpy as np
from PIL import Image
from unglobe import circle_fit

a = np.asarray(Image.open('.verify/paleo-globes/15-quaternary.png').convert('RGB')).astype(float)
mask = a.min(axis=2) < 235
cx, cy, R = circle_fit(mask)
lum = a.mean(axis=2)
print('cx, cy, R =', cx, cy, R)

# parallels: dark rows along central meridian strip
strip = lum[:, int(cx) - 1:int(cx) + 2].mean(axis=1)
base = np.median(strip)
rows = []
y = int(cy - R) + 4
while y < int(cy + R) - 4:
    if strip[y] < base * 0.75 and strip[y] <= strip[y - 1] and strip[y] <= strip[y + 1]:
        rows.append((round((y - cy) / R, 3), round(strip[y])))
        y += 4
    else:
        y += 1
print('parallel y/R:', [r[0] for r in rows])

# meridians: dark cols along equator strip
estrip = lum[int(cy) - 1:int(cy) + 2, :].mean(axis=0)
ebase = np.median(estrip)
cols = []
x = int(cx - R) + 4
while x < int(cx + R) - 4:
    if estrip[x] < ebase * 0.75 and estrip[x] <= estrip[x - 1] and estrip[x] <= estrip[x + 1]:
        cols.append(round((x - cx) / R, 3))
        x += 4
    else:
        x += 1
print('meridian x/R:', cols)