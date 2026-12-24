"""Offline installation from a local Electron cache, checked against npm's pinned checksums."""
from pathlib import Path
import json
import sys
import zipfile
from build import ROOT, sha, write, ELECTRON

cache = Path(sys.argv[1])
directory = ROOT/'node_modules/electron'
zname = f'electron-v{ELECTRON}-win32-x64.zip'
expected = json.loads((directory/'checksums.json').read_bytes())[zname]
archive = next((p for p in cache.rglob(zname) if sha(p)==expected),None)
if not archive:
    sys.exit('Missing verified '+zname)
out = directory/'dist'
out.mkdir()
with zipfile.ZipFile(archive) as data:
    data.extractall(out)
assert (out/'version').read_text().strip()==ELECTRON
write(directory/'path.txt',b'electron.exe')
print('Restored',zname,expected)
