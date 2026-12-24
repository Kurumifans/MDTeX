"""Local arXiv corpus acquisition. No TeX is executed; archives remain immutable."""
import argparse
import gzip
import hashlib
import html
import io
import json
from pathlib import Path
import random
import re
import tarfile
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / 'output' / 'benchmark' / 'corpus'
SEED = 20260923
GROUPS = {
    'hep': ['hep-ph', 'hep-th'], 'astro': ['astro-ph'],
    'condmat': ['cond-mat'], 'quantum': ['quant-ph'],
    'puremath': ['math.AG', 'math.NT'], 'appliedmath': ['math.NA', 'math.AP'],
    'ai': ['cs.AI', 'cs.LG'], 'computing': ['cs.DS', 'cs.DC'],
    'statistics': ['stat.ME', 'stat.TH'], 'signals': ['eess.SP'],
    'biology': ['q-bio'], 'economics': ['econ', 'q-fin'],
}
last_request = 0.0

def dump(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
    temporary.replace(path)

def fetch(url, path):
    global last_request
    if path.exists():
        return path.read_bytes()
    path.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(3):
        time.sleep(max(0, 3.1 - (time.monotonic() - last_request)))
        last_request = time.monotonic()
        try:
            request = urllib.request.Request(url, headers={'User-Agent': 'MDTeX-Compatibility-Benchmark/1.0 (local research)'})
            with urllib.request.urlopen(request, timeout=60) as response:
                data = response.read(100 * 1024 * 1024 + 1)
                if len(data) > 100 * 1024 * 1024:
                    raise ValueError('download exceeds 100 MiB')
            temporary = path.with_suffix(path.suffix + '.part')
            temporary.write_bytes(data)
            temporary.replace(path)
            return data
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == 2:
                raise
            time.sleep(min(60, max(10 * 2 ** attempt, int(error.headers.get('Retry-After', '0') or 0))))
        except (TimeoutError, urllib.error.URLError):
            if attempt == 2:
                raise
            time.sleep(10 * 2 ** attempt)

def extract(data, destination):
    if (destination / '.complete.json').exists():
        return
    destination.mkdir(parents=True, exist_ok=True)
    # Bound decompression before passing data to tarfile.
    if data[:2] == b'\x1f\x8b':
        with gzip.GzipFile(fileobj=io.BytesIO(data)) as compressed:
            data = compressed.read(250 * 1024 * 1024 + 1)
        if len(data) > 250 * 1024 * 1024:
            raise ValueError('expanded source exceeds 250 MiB')
    try:
        archive = tarfile.open(fileobj=io.BytesIO(data), mode='r:')
    except tarfile.ReadError:
        if b'\\documentclass' not in data and b'\\begin{document}' not in data:
            raise ValueError('source is neither a TeX source nor a tar archive')
        (destination / 'main.tex').write_bytes(data)
    else:
        with archive:
            members = archive.getmembers()
            if len(members) > 10000 or sum(m.size for m in members) > 250 * 1024 * 1024:
                raise ValueError('archive limits exceeded')
            for member in members:
                target = (destination / member.name).resolve()
                if not target.is_relative_to(destination.resolve()) or member.issym() or member.islnk():
                    raise ValueError('unsafe archive member: ' + member.name)
                if member.isdir():
                    target.mkdir(parents=True, exist_ok=True)
                elif member.isfile():
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(archive.extractfile(member).read())
                else:
                    raise ValueError('unsupported archive member type')
    dump(destination / '.complete.json', {'complete': True})

def inspect_source(directory):
    files = sorted(directory.rglob('*.tex'))
    if not files:
        raise ValueError('no .tex files')
    entries, dependencies = [], []
    macros = environments = figures = tables = 0
    for file in files:
        text = file.read_text(encoding='utf-8', errors='replace')
        stripped = re.sub(r'(?<!\\)%[^\n]*', '', text)
        relative = file.relative_to(directory).as_posix()
        if re.search(r'\\documentclass(?:\[[\s\S]*?\])?\s*\{', stripped) and '\\begin{document}' in stripped:
            entries.append(relative)
        dependencies += [{'file': relative, 'target': m.group(2), 'command': m.group(1)} for m in re.finditer(r'\\(input|include|bibliography|includegraphics)\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}', stripped)]
        macros += len(re.findall(r'\\(?:newcommand|renewcommand|def|DeclareMathOperator)\b', stripped))
        environments += len(set(re.findall(r'\\begin\{([^}]+)\}', stripped)))
        figures += stripped.count('\\includegraphics')
        tables += stripped.count('\\begin{tabular')
    return {'texFiles': len(files), 'entryCandidates': entries, 'entryFile': entries[0] if len(entries) == 1 else None,
            'dependencies': dependencies, 'complexity': len(files) * 3 + macros + environments * 2 + figures + tables * 3,
            'features': {'macros': macros, 'environmentTypesSum': environments, 'figures': figures, 'tables': tables}}

def acquire_candidate(identifier, group, category):
    folder = CACHE / 'papers' / identifier
    page = fetch('https://arxiv.org/abs/' + identifier, folder / 'abstract.html').decode('utf-8')
    # Freeze v1: its date is the sampled monthly submission date, regardless of later updates.
    version = identifier + 'v1'
    source_url = 'https://arxiv.org/src/' + version
    data = fetch(source_url, folder / 'source.archive')
    extract(data, folder / 'source')
    info = inspect_source(folder / 'source')
    title = re.search(r'<meta\s+name="citation_title"\s+content="([^"]+)"', page)
    license_match = re.search(r'href="(https?://(?:creativecommons.org|arxiv.org/licenses)/[^"]+)"', page)
    return dict(id=identifier, version=version, group=group, category=category,
                title=html.unescape(title.group(1)) if title else identifier,
                license=license_match.group(1) if license_match else 'See abstract.html; not inferred',
                sourceUrl=source_url, pdfUrl='https://arxiv.org/pdf/' + version,
                sourceSha256=hashlib.sha256(data).hexdigest(), **info)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--resume', action='store_true')
    parser.add_argument('--verify', action='store_true', help='Verify frozen corpus hashes without network access')
    args = parser.parse_args()
    manifest_path = ROOT / 'benchmarks' / 'arxiv' / 'manifest.json'
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
        for paper in manifest['papers']:
            folder = CACHE / 'papers' / paper['id']
            for url_key, filename, hash_key in [('sourceUrl', 'source.archive', 'sourceSha256'), ('pdfUrl', 'reference.pdf', 'pdfSha256')]:
                data = (folder / filename).read_bytes() if args.verify else fetch(paper[url_key], folder / filename)
                if hashlib.sha256(data).hexdigest() != paper[hash_key]:
                    raise ValueError(f'Hash mismatch: {paper["id"]}/{filename}')
            if not args.verify:
                extract((folder / 'source.archive').read_bytes(), folder / 'source')
        print(f'Verified {len(manifest["papers"])} frozen papers; no resampling.', flush=True)
        return
    CACHE.mkdir(parents=True, exist_ok=True)
    checkpoint = CACHE / 'acquisition.json'
    state = json.loads(checkpoint.read_text(encoding='utf-8')) if args.resume and checkpoint.exists() else {'seed': SEED, 'groups': {}, 'failures': []}
    for group_index, (group, categories) in enumerate(GROUPS.items()):
        if group in state['groups']:
            continue
        rng = random.Random(f'{SEED}:{group}')
        candidates = []
        # Fixed monthly sampling frame, not claimed to be uniform over all arXiv.
        months = [f'{year}-{month:02}' for year in range(2021, 2026) for month in (3, 7, 11)]
        rng.shuffle(months)
        for month in months[:3]:
            pool = []
            for category in categories:
                try:
                    listing_url = f'https://arxiv.org/list/{category}/{month}?show=2000'
                    listing = fetch(listing_url, CACHE / 'listings' / f'{category}-{month}.html').decode('utf-8')
                    identifiers = sorted(set(re.findall(r'href\s*=\s*"/abs/(\d{4}\.\d{4,5})(?:v\d+)?"', listing)))
                    rng.shuffle(identifiers)
                    pool += [(identifier, category) for identifier in identifiers[:8]]
                except Exception as error:
                    state['failures'].append({'group': group, 'url': listing_url, 'reason': str(error)})
            rng.shuffle(pool)
            for identifier, category in pool:
                if len(candidates) >= 6:
                    break
                if any(identifier == p['id'] for values in state['groups'].values() for p in values):
                    continue
                try:
                    print(f'[{group_index + 1}/12] {group} {identifier}: source', flush=True)
                    record = acquire_candidate(identifier, group, category)
                    # Fetch PDF before selection so download failures are not tied to translation results.
                    pdf = fetch(record['pdfUrl'], CACHE / 'papers' / identifier / 'reference.pdf')
                    if not pdf.startswith(b'%PDF'):
                        raise ValueError('PDF endpoint returned non-PDF')
                    record['pdfSha256'] = hashlib.sha256(pdf).hexdigest()
                    candidates.append(record)
                    dump(CACHE / 'papers' / identifier / 'record.json', record)
                except Exception as error:
                    state['failures'].append({'group': group, 'id': identifier, 'reason': str(error)})
                    print(f'  unavailable: {error}', flush=True)
                dump(checkpoint, state)
            if len(candidates) >= 4:
                break
        if len(candidates) < 4:
            dump(checkpoint, state)
            raise RuntimeError(f'{group}: only {len(candidates)} complete candidates; see acquisition.json')
        candidates.sort(key=lambda p: (p['complexity'], p['id']))
        chosen = [candidates[i] for i in sorted(set([0, len(candidates)//3, 2*len(candidates)//3, len(candidates)-1]))]
        holdout_index = rng.randrange(4)
        for i, record in enumerate(chosen):
            record['split'] = 'holdout' if i == holdout_index else 'development'
        state['groups'][group] = chosen
        dump(checkpoint, state)
        print(f'{group}: frozen 3 development + 1 holdout', flush=True)
    papers = [paper for group in state['groups'].values() for paper in group]
    dump(manifest_path, {'schemaVersion': 1, 'seed': SEED, 'cutoff': '2026-09-23',
                        'sampling': 'Seeded monthly lists (2021-2025); six available candidates/group; four complexity strata; v1 frozen; no translation used in selection.',
                        'papers': papers, 'replacements': state['failures']})
    print(f'Frozen {len(papers)} papers in {manifest_path}', flush=True)

if __name__ == '__main__':
    main()
