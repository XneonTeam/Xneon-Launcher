"""Обновление закреплённых хешей из локальной копии исходного репозитория."""
import hashlib, io, json, pathlib, subprocess, sys, zipfile

revision = '51ad6fb6981445d9af6f782fcb96cae70f48bc89'
git = ['git', '-C', sys.argv[1]]
files = subprocess.check_output(git + ['ls-tree', '-r', '--name-only', revision + ':ZalithLauncher']).decode().splitlines()
catalog = []
for source in files:
    name = source.split('/')[-1]
    if not (source.startswith(('src/main/assets/app_runtime/lwjgl/', 'src/main/assets/components/caciocavallo')) and name.endswith('.jar')
            or source.startswith('src/main/assets/runtimes/jre-') and name in ('bin-arm64.tar.xz', 'universal.tar.xz')
            or source.startswith('src/main/assets/runtimes/jna/') and source.endswith('/arm64-v8a/libjnidispatch.so')
            or source.startswith('src/main/jniLibs/arm64-v8a/') and name.endswith('.so') and name != 'libunpack200.so'
            or source.startswith('libs/') and name.endswith('.aar')):
        continue
    data = subprocess.check_output(git + ['show', revision + ':ZalithLauncher/' + source])
    assert not data.startswith(b'version https://git-lfs')
    outputs = []
    if source.endswith('.aar'):
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for entry in archive.namelist():
                if '/arm64-v8a/' in entry and entry.endswith('.so'):
                    content = archive.read(entry)
                    outputs.append(dict(entry=entry, sha256=hashlib.sha256(content).hexdigest(), size=len(content)))
        assert outputs, source
    catalog.append(dict(source=source,size=len(data),sha256=hashlib.sha256(data).hexdigest(),outputs=outputs))
target = pathlib.Path(__file__).resolve().parents[1] / 'src/install/android-lock.generated.ts'
target.write_text('// Генератор: scripts/android-lock.py\nexport const revision = ' + repr(revision) + ';\nexport const catalog = [\n' + ''.join('  '+json.dumps(x)+',\n' for x in catalog) + '];\n', encoding='utf-8')
