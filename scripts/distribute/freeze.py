"""Rebuild from a snapshot, with no installed MDTeX application as a dependency."""
from pathlib import Path
import argparse
import json
import shutil
import sys
from build import ROOT, tree, manifest, write


def freeze(dest, native, fixtures=True):
    dest.mkdir(parents=True)
    for name in ('package-lock.json', 'package.json', 'tools/convert/package.json',
                 'tools/convert/package-lock.json'):
        write(dest/name, (ROOT/name).read_bytes())
    for d in ('apps/desktop', 'scripts/distribute', 'launcher-src', 'styles/csl'):
        def keep(f):
            rel = f.relative_to(ROOT/d)
            return (not set(rel.parts).intersection(
                ('node_modules', 'dist', '__pycache__', 'bin', 'obj', '.git', '.benchmark-baseline'))
                and not f.name.endswith(('.tsbuildinfo', '.map', '.log', '.pyc', '.bak', '.o'))
                and f.name not in ('auth.json','.env','.npmrc'))
        tree(ROOT/d, dest/d, keep)
    if fixtures:
        for n in ('arXiv-2507.21534v2/draft.tex',):
            write(dest/n,(ROOT/n).read_bytes())
    if native:
        for d in ('tools/convert/Calibre2', 'tools/pandoc/pandoc-3.9.0.2', 'tools/pandoc-crossref',
                  'tools/tectonic'):
            tree(ROOT/d, dest/d)
    files=manifest(dest)
    write(dest/'frozen.json', json.dumps(files,ensure_ascii=False,indent=2).encode())
    print('Frozen',len(files),'input files')


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('out',type=Path)
    p.add_argument('--windows-tools',action='store_true',help='Include pinned Windows converter binaries')
    p.add_argument('--without-paper',action='store_true',help='Do not copy the local test paper')
    a=p.parse_args()
    freeze(a.out,a.windows_tools,not a.without_paper)
