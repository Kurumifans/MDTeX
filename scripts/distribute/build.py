"""Stage the exact same app in the three Electron runtimes. Requires Python >= 3.10."""
import argparse, base64, hashlib, json, os, platform, re, shutil, sys, tarfile, tempfile, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DESK = ROOT / "apps/desktop"
CONVERT = ROOT / "tools/convert"
VERSION = json.loads((DESK / 'package.json').read_bytes())['version']
FORMATS = json.loads((DESK / 'electron/formats.json').read_bytes())
DEPENDENCY_CATALOG = json.loads((DESK / 'electron/dependency-catalog.json').read_bytes())
ELECTRON = json.loads((ROOT / 'node_modules/electron/package.json').read_bytes())['version']
RUNTIME = {
    'linux': ('linux-x64','linux-x64-gnu','canvas-linux.tgz','pandoc-linux.tar.gz',
              'a69abfababda8a56969a254b09f9553a7be89ddec00d4e0fe9fd585d71a67508'),
    'mac': ('darwin-arm64','darwin-arm64','canvas.tgz','pandoc.zip',
            '6e9eca844076bcbb599bbeebbba78a70f93b5307782b85c2c272872812c88875')
}
REPAIR_FILES = ('electron/formats.json', 'electron/commands.json', 'electron/dependency-catalog.json',
                'dist/workspace.html', 'dist/index.html', 'dist/native.html',
                'dist/print.html', 'dist/reader.html')


def sha(file):
    h = hashlib.sha256()
    with file.open('rb') as fd:
        for chunk in iter(lambda: fd.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def manifest(root):
    return {p.relative_to(root).as_posix(): sha(p) for p in sorted(root.rglob('*')) if p.is_file()}


def write(dest, content):
    dest.parent.mkdir(parents=True, exist_ok=True)
    with dest.open('xb') as fd:
        fd.write(content)


def tree(src, dest, keep=lambda f: True):
    if not src.is_dir():
        raise FileNotFoundError(src)
    for f in sorted(src.rglob('*')):
        if f.is_file() and keep(f):
            assert not f.is_symlink() and f.resolve().is_relative_to(src.resolve())
            target = dest / f.relative_to(src)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(f, target)


def dependency_manifest(app, runtime_platform, runtime_arch):
    files = {rel: sha(app / rel) for rel in REPAIR_FILES if (app / rel).is_file()}
    result = {
        'version': VERSION,
        'platform': runtime_platform,
        'arch': runtime_arch,
        'files': files,
        'repair': {'builtin': True,
                   'packages': {f'{runtime_platform}-{runtime_arch}': DEPENDENCY_CATALOG.get(f'{runtime_platform}-{runtime_arch}', {})}},
    }
    repair_base = os.environ.get('MDTEX_REPAIR_BASE_URL', '').strip()
    if repair_base:
        result['repair']['baseUrl'] = repair_base.rstrip('/') + '/'
    default_signing_home = (Path(os.environ['APPDATA']) / 'MDTeX' / 'secrets'
                            if os.name == 'nt' and os.environ.get('APPDATA')
                            else Path.home() / '.config' / 'mdtex' / 'secrets')
    config_dir = Path(os.environ.get('MDTEX_SIGNING_HOME', default_signing_home))
    private = os.environ.get('MDTEX_DEPENDENCY_SIGNING_KEY') or str(config_dir / 'dependency-signing-key.pem')
    public = os.environ.get('MDTEX_DEPENDENCY_PUBLIC_KEY') or str(config_dir / 'dependency-signing-public.pem')
    if not Path(private).is_file() or not Path(public).is_file():
        private = public = None
    if private and public:
        payload = json.dumps({
            'version': result['version'], 'platform': result['platform'],
            'arch': result['arch'], 'files': result['files'],
            'repair': result['repair'],
        }, separators=(',', ':'))
        # Node verifies Ed25519 signatures. OpenSSL keeps the build dependency-free.
        import subprocess
        try:
            with tempfile.NamedTemporaryFile('wb', delete=False, suffix='.mdtex-sign') as fd:
                fd.write(payload.encode())
                payload_file = fd.name
            sig = subprocess.run(['openssl', 'pkeyutl', '-sign', '-inkey', private,
                                  '-rawin', '-in', payload_file], capture_output=True,
                                 check=True).stdout
        except (FileNotFoundError, subprocess.CalledProcessError) as error:
            raise RuntimeError('MDTEX_DEPENDENCY_SIGNING_KEY configured but OpenSSL signing failed') from error
        finally:
            if 'payload_file' in locals():
                Path(payload_file).unlink(missing_ok=True)
        result.update(publicKey=Path(public).read_text(encoding='utf-8'), signature=base64.b64encode(sig).decode())
    return result


def common(app, root, runtime_platform='any', runtime_arch='any'):
    tree(DESK / 'dist', app / 'dist', lambda f: f.suffix not in ('.map', '.ico'))
    tree(DESK / 'electron', app / 'electron', lambda f:
         f.suffix in ('.cjs', '.json') or f.name == 'citation.mjs'
         or ('skills' in f.parts and f.suffix in ('.md', '.yaml')))
    for rel in ('electron/formats.json', 'electron/commands.json'):
        write(app / 'repair' / rel, (DESK / rel).read_bytes())
    manifest_bytes = json.dumps(
        dependency_manifest(app, runtime_platform, runtime_arch),
        ensure_ascii=False, indent=2).encode()
    write(app / 'dependency-manifest.json', manifest_bytes)
    publish_root = os.environ.get('MDTEX_REPAIR_PUBLISH_DIR', '').strip()
    if publish_root:
        publish = Path(publish_root) / VERSION / f'{runtime_platform}-{runtime_arch}'
        publish.mkdir(parents=True, exist_ok=True)
        for rel in REPAIR_FILES:
            source = app / rel
            if source.is_file():
                target = publish / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(source, target)
        (publish / 'dependency-manifest.json').write_bytes(manifest_bytes)
    write(app / 'package.json', (DESK / 'package.json').read_bytes())
    # Fingerprint the actual JS, UI and skill payload before adding native files.
    code = manifest(app)
    assert all('dist/'+name+'.html' in code for name in ('workspace','index','native','print','reader'))
    assert 'dist/djvuTitles.cjs' in code and 'electron/skills/mdtex-citations/SKILL.md' in code
    tree(ROOT/'styles/csl', root/'styles/csl', lambda f: f.suffix == '.csl')
    for dep in ('iconv-lite', 'safer-buffer', 'yaml'):
        tree(ROOT / 'node_modules' / dep, root / 'node_modules' / dep)
    tools = root / 'tools/convert'
    write(tools / 'package.json', (CONVERT/'package.json').read_bytes())
    for dep in ('@xmldom/xmldom', 'fflate', '@napi-rs/canvas', 'pdfjs-dist'):
        rel = Path('node_modules')/dep
        tree(CONVERT/rel, tools/rel,
             lambda f: f.suffix not in ('.node','.map') and
             (dep != 'pdfjs-dist' or f.name in ('package.json','LICENSE','pdf.mjs','pdf.worker.mjs')
              and ('legacy' in f.parts or f.parent==CONVERT/rel)))
    return code


def posix(which, work, target, cache):
    osid, canvasid, tar, pandoc, checksum = RUNTIME[which]
    app = work / 'app'
    code = common(app, app, 'darwin' if which == 'mac' else 'linux', 'arm64' if which == 'mac' else 'x64')
    runtime = cache / f'electron-v{ELECTRON}-{osid}.zip'
    expected = json.loads((ROOT / 'node_modules/electron/checksums.json').read_bytes())[runtime.name]
    assert sha(runtime) == expected, runtime.name
    package = 'node_modules/@napi-rs/canvas-' + canvasid
    lock = json.loads((CONVERT/'package-lock.json').read_bytes())['packages'][package]
    assert lock['integrity'] == 'sha512-' + base64.b64encode(hashlib.sha512((cache/tar).read_bytes()).digest()).decode()
    with tarfile.open(cache/tar) as t:
        for m in t:
            if m.isfile() and re.fullmatch(r'package/[\w.-]+',m.name):
                write(app/'tools/convert'/package/Path(m.name).name,t.extractfile(m).read())
    assert len(list(app.rglob('*.node'))) == 1
    assert sha(cache/pandoc) == checksum, pandoc
    binary = app/'tools/pandoc/pandoc'
    if which == 'mac':
        import macos as builder
        with zipfile.ZipFile(cache/pandoc) as z:
            write(binary,z.read('pandoc-3.9.0.2-arm64/bin/pandoc'))
    else:
        import linux as builder
        with tarfile.open(cache/pandoc) as t:
            write(binary,t.extractfile('pandoc-3.9.0.2/bin/pandoc').read())
    builder.build(app, runtime, work, target, FORMATS, VERSION)
    return code, {f.name:sha(f) for f in [runtime,cache/tar,cache/pandoc]}


def windows(work, target, launcher):
    # Keep the installation slot and file association executable stable across upgrades.
    root = target / '_mdtex_internal/release-1.0.0'
    desk = root / 'apps/desktop'
    code = common(desk, root, 'win32', 'x64')
    runtime = Path('node_modules/electron/dist')
    assert (ROOT/runtime/'version').read_text().strip() == ELECTRON
    tree(ROOT/runtime, root/runtime)
    write(target/'MDTeX.exe', launcher.read_bytes())
    rel = Path('tools/convert/node_modules/@napi-rs/canvas-win32-x64-msvc')
    tree(ROOT/rel, root/rel)
    for name in ('pandoc/pandoc-3.9.0.2', 'tectonic', 'pandoc-crossref', 'convert/Calibre2'):
        tree(ROOT/'tools'/name, root/'tools'/name)
    return code, {"MDTeX.exe":sha(target/'MDTeX.exe'),"electron.exe":sha(root/runtime/'electron.exe')}


def run():
    if not __debug__:
        sys.exit('Refusing to skip verification. Run without -O.')
    p = argparse.ArgumentParser()
    p.add_argument('kind', choices=('windows','linux','mac'))
    p.add_argument('--cache',type=Path, required=True, help="Pinned native artifacts or the launcher directory")
    p.add_argument('--work',type=Path, required=True, help="New temporary directory")
    p.add_argument('--out',type=Path, required=True, help="New folder for Windows or archive file for Linux/macOS")
    o=p.parse_args()
    if o.out.exists():
        sys.exit('Refusing to overwrite an existing release.')
    o.work.mkdir(parents=True)
    o.out.parent.mkdir(parents=True, exist_ok=True)
    if o.kind == 'windows':
        code, native = windows(o.work, o.out, o.cache / 'MDTeX.exe')
    else:
        code, native = posix(o.kind, o.work, o.out, o.cache)
    report = dict(version=VERSION, platform=o.kind, python=platform.python_version(), electron=ELECTRON,
        app_sha256=hashlib.sha256(json.dumps(code,sort_keys=True).encode()).hexdigest(),
        source_locks={n:sha(ROOT/n) for n in ('package-lock.json','tools/convert/package-lock.json')},
        native=native, app_files=code,
        artifacts=manifest(o.out) if o.out.is_dir() else {o.out.name:sha(o.out)})
    report_file = o.out.with_name(o.out.name+'.manifest.json')
    write(report_file, json.dumps(report, ensure_ascii=False, indent=2).encode())
    print(o.kind,'application',report['app_sha256'],len(code),'files;', len(report['artifacts']), 'artifacts')


if __name__ == '__main__':
    run()
