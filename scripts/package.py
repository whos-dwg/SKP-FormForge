"""Offline build. No npm dependency or external resource in the delivered panel."""
from pathlib import Path
import hashlib
import base64
import json
import re
import sys
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
out = root / ('outputs/formforge' if '--formforge' in sys.argv else 'outputs/product-7' if '--round7' in sys.argv else 'outputs/product-6' if '--weave' in sys.argv else 'outputs/product-5' if '--assist' in sys.argv else 'outputs/product-4' if '--workshop' in sys.argv else 'outputs/product-3' if '--poang' in sys.argv else 'outputs/product-2' if '--product' in sys.argv else 'dist')
out.mkdir(parents=True,exist_ok=True)
version = json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
stem = ('Autosad-FormForge' if '--formforge' in sys.argv else 'Autosad-Model-Canvas') + f'-v{version}'
if '--round7' in sys.argv:
    stem += '-r7'
elif '--weave' in sys.argv:
    stem += '-weave'
elif '--assist' in sys.argv:
    stem += '-assist'
elif '--workshop' in sys.argv:
    stem += '-workshop'
elif '--poang' in sys.argv:
    stem += '-poang'
elif '--product' in sys.argv:
    stem += '-local'
extension = root / 'extension'
ui = extension / 'autosad_furniture_studio' / 'ui'
registration = extension / 'autosad_furniture_studio.rb'
if f"VERSION = '{version}'" not in registration.read_text(encoding='utf-8'):
    raise ValueError('Version mismatch between SketchUp entry point and package.json')

def archive(path, members):
    # Store POSIX names for SketchUp on all platforms. Only explicit source roots
    # enter the source archive, and the extension has a flat registration file.
    with ZipFile(path, 'w', compression=ZIP_DEFLATED, compresslevel=9) as z:
        for name, src in sorted(members.items()):
            # Stable metadata keeps an unchanged RBZ identical when only the
            # handoff or validation report is updated in the source archive.
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            z.writestr(entry, src.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(path) as z:
        if z.testzip() is not None or set(z.namelist()) != set(members):
            raise ValueError(f'Unexpected archive structure in {path.name}')
        for name, src in members.items():
            if z.read(name) != src.read_bytes():
                raise ValueError(f'Byte mismatch in {name}')

def source_files(directory):
    for src in directory.rglob('*'):
        rel = src.relative_to(directory)
        if any(part.startswith('.') or part in ('node_modules','__pycache__','dist') for part in rel.parts):
            continue
        if src.is_file() and (src.parent==ui/'finishes' and src.suffix=='.png' or src.suffix.lower() in {'.rb','.py','.html','.css','.js','.cjs','.md','.json','.cs','.csproj','.Config'}):
            yield src

rbz = out / (stem + '.rbz')
archive(rbz, {p.relative_to(extension).as_posix(): p for p in source_files(extension)})
preview = out / (stem + '.html')
html = (ui / 'index.html').read_text(encoding='utf-8')
html = html.replace('<link rel="stylesheet" href="panel.css">',
                    '<style>\n' + (ui / 'panel.css').read_text(encoding='utf-8') + '\n</style>')
def embed(match):
    js = (ui / match.group(1)).read_text(encoding='utf-8')
    if '</script' in js.lower():
        raise ValueError('Unescaped script end in '+match.group(1))
    return '<script>\n' + js + '\n</script>'
html = re.sub(r'<script src="([a-z0-9_]+\.js)"></script>', embed, html)
for tile in (ui/'finishes').glob('*.png'):
    html=html.replace("'finishes/"+tile.name+"'", "'data:image/png;base64,"+base64.b64encode(tile.read_bytes()).decode()+"'")
if '<script src=' in html or 'rel="stylesheet"' in html or '<script>' not in html:
    raise ValueError('Standalone HTML still needs local assets')
preview.write_text(html, encoding='utf-8')

sources = [root / file for file in ('README.md','LICENSE','CHANGELOG.md','WORK_HANDOFF.md','package.json') if (root / file).is_file()]
for name in ('extension','scripts','tests','docs'):
    sources.extend(source_files(root / name))
bundle = out / (stem + '-source.zip')
archive(bundle, {'sketchup-furniture-studio/'+p.relative_to(root).as_posix():p for p in sources})
for file in [rbz, preview, bundle]:
    print(hashlib.sha256(file.read_bytes()).hexdigest(), file.name, file.stat().st_size)
