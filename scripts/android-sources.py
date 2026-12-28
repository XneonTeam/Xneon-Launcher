"""Снимок исходников для распространения рядом с собранным APK."""
import hashlib
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

repo, output = map(Path, sys.argv[1:3])
if len(sys.argv) == 3:
    apk = output
else:
    started = int(sys.argv[3]) / 1000
    apk, = [p for p in output.glob('*.apk') if p.stat().st_mtime >= started]
with ZipFile(apk) as bundle:
    for name in ('NOTICE.md', 'LICENSE'):
        if bundle.read('assets/notices/game-runtime/' + name) != (Path('android') / name).read_bytes():
            raise SystemExit(f'APK notice mismatch: {name}')

def add_tree(archive, root, prefix, paths):
    files = subprocess.check_output(['git', 'ls-files', '-z', '-co', '--exclude-standard', '--', *paths], cwd=root)
    for name in sorted(set(files.decode().split('\0')) - {''}):
        path = root / name
        if not path.is_file() or path.is_symlink() or not path.resolve().is_relative_to(root.resolve()):
            continue
        if path.name.startswith('.env') or path.name in {'.npmrc', 'local.properties', 'credentials.generated.ts'}:
            continue
        if path.suffix.lower() in {'.jks', '.keystore', '.p12', '.pfx', '.pem', '.key'}:
            continue
        archive.write(path, prefix + '/' + name)

target = apk.with_name(apk.stem + '-sources.zip')
temp = target.with_suffix('.zip.tmp')
with ZipFile(temp, 'w', ZIP_DEFLATED, compresslevel=3) as archive:
    add_tree(archive, Path.cwd(), 'xneon', [
        'android', 'assets', 'build/icon.png', 'build/icon.ico', 'components', 'electrobun', 'lib',
        'packages', 'public', 'scripts', 'src', 'tests', 'LICENSE', 'README.md', 'index.html',
        'bun.lock', 'bunfig.toml', 'package.json', 'tsconfig*.json', '*.config.*', '.gitignore',
        '.github/workflows/release.yml', '.github/workflows/pre-release.yml', '.github/actions/setup/action.yml',
    ])
    add_tree(archive, repo, 'electrobun-android', ['package', 'LICENSE*', 'README*', 'package.json', 'bun.lock*', 'tsconfig*.json'])
    digest = hashlib.sha256(apk.read_bytes()).hexdigest()
    archive.writestr('BUILD.txt', f'{digest}  {apk.name}\nSee xneon/android/NOTICE.md\n')
with ZipFile(temp) as archive:
    for required in ('xneon/android/NOTICE.md', 'xneon/android/build/runtime.gradle.kts',
                     'xneon/android/input/java/com/movtery/layer_controller/data/JoystickDirection.kt',
                     'electrobun-android/package/src/mobile/cli.ts'):
        archive.getinfo(required)
    if archive.testzip() is not None:
        raise SystemExit('Invalid source archive')
temp.replace(target)
print(target)
