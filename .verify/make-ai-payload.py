import json, math, base64, io, urllib.request
from PIL import Image, ImageDraw

ROOT = 'E:/quoder/work/earth-timemachine'
rel = json.load(open(ROOT + '/src/data/releases.json', encoding='utf-8'))
if isinstance(rel, dict):
    rel = rel.get('releases', rel)
early, late = rel[0], rel[-1]
lat, lon, z = 45.0, 60.0, 8
n = 2 ** z
x = int((lon + 180) / 360 * n)
y = int((1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n)
BASE = 'https://wayback-usw2.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile'
imgs = []
for r in (early, late):
    url = f"{BASE}/{r['n']}/{z}/{y}/{x}"
    req = urllib.request.Request(url, headers={'User-Agent': 'curl/8.0'})
    imgs.append(Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=60).read())).convert('RGB'))
c = Image.new('RGB', (512, 280), (0, 0, 0))
c.paste(imgs[0].resize((256, 256)), (0, 24))
c.paste(imgs[1].resize((256, 256)), (256, 24))
d = ImageDraw.Draw(c)
d.text((100, 6), early['d'], fill=(255, 209, 102))
d.text((356, 6), late['d'], fill=(255, 209, 102))
buf = io.BytesIO()
c.save(buf, format='JPEG', quality=85)
c.save(ROOT + '/.verify/ai-e2e-pair.jpg')
payload = {'image': 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode(), 'earlyDate': early['d'], 'lateDate': late['d']}
json.dump(payload, open(ROOT + '/.verify/ai-e2e-payload.json', 'w', encoding='utf-8'))
print('pair', early['d'], '->', late['d'], 'tile', z, x, y, 'bytes', len(buf.getvalue()))