import zipfile, os
root = 'E:/quoder/work/earth-timemachine'
out = root + '/submission/earth-timemachine-source.zip'
tops = ['src', 'functions', 'public', 'scripts', 'index.html', 'package.json', 'package-lock.json', 'vite.config.js', 'HANDOFF.md']
n = 0
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for t in tops:
        p = os.path.join(root, t)
        if os.path.isfile(p):
            z.write(p, t); n += 1
        else:
            for dirpath, dirnames, filenames in os.walk(p):
                dirnames[:] = [d for d in dirnames if d not in ('node_modules', '.git')]
                for f in filenames:
                    full = os.path.join(dirpath, f)
                    rel = os.path.relpath(full, root).replace(os.sep, '/')
                    z.write(full, rel); n += 1
print('files:', n, 'size:', os.path.getsize(out))