# 将古生物复原图统一缩到最长边 480px 的 JPEG（q82），供深时卡片展示
import os
from PIL import Image

SRC = 'E:/quoder/work/earth-timemachine/.verify/life-src'
OUT = 'E:/quoder/work/earth-timemachine/public/paleo/life'
os.makedirs(OUT, exist_ok=True)
for fn in sorted(os.listdir(SRC)):
    if not fn.lower().endswith(('.png', '.jpg', '.jpeg')):
        continue
    name = os.path.splitext(fn)[0]
    im = Image.open(os.path.join(SRC, fn)).convert('RGB')
    im.thumbnail((480, 480), Image.LANCZOS)
    dst = os.path.join(OUT, name + '.jpg')
    im.save(dst, 'JPEG', quality=82, optimize=True)
    print(f'{fn} -> {name}.jpg  {im.size}  {os.path.getsize(dst)//1024}KB')
print('done')