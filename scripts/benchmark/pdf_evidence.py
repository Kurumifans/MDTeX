"""Reference PDF evidence only: extraction does not certify semantic correctness."""
import argparse
import json
from pathlib import Path
import fitz
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--split', choices=['development', 'holdout'], default='development')
    args = parser.parse_args()
    manifest = json.loads((ROOT / 'benchmarks/arxiv/manifest.json').read_text(encoding='utf-8'))
    papers = [paper for paper in manifest['papers'] if paper['split'] == args.split]
    output = ROOT / 'output/benchmark/pdf-evidence' / args.split
    output.mkdir(parents=True, exist_ok=True)
    thumbnails = []
    for paper in papers:
        folder = output / paper['id']
        folder.mkdir(exist_ok=True)
        with fitz.open(ROOT / 'output/benchmark/corpus/papers' / paper['id'] / 'reference.pdf') as document:
            pages = [page.get_text() for page in document]
            (folder / 'text.json').write_text(json.dumps(pages, ensure_ascii=False), encoding='utf-8')
            (folder / 'metadata.json').write_text(json.dumps({'pages': len(document), 'pdfSha256': paper['pdfSha256'], 'reviewStatus': 'unreviewed'}, indent=2), encoding='utf-8')
            document[0].get_pixmap(matrix=fitz.Matrix(1, 1), alpha=False).save(folder / 'page-1.png')
        thumbnails.append((paper, folder / 'page-1.png'))
    for offset in range(0, len(thumbnails), 6):
        sheet = Image.new('RGB', (1500, 1480), 'white')
        draw = ImageDraw.Draw(sheet)
        for index, (paper, filename) in enumerate(thumbnails[offset:offset + 6]):
            image = Image.open(filename)
            image.thumbnail((480, 680))
            x, y = (index % 3) * 500, (index // 3) * 740
            draw.text((x + 12, y + 8), paper['id'] + ' / ' + paper['group'], fill='black')
            sheet.paste(image, (x + (500 - image.width)//2, y + 35))
        sheet.save(output / f'contact-{offset // 6 + 1}.png')
    print(f'Extracted {len(papers)} PDFs; first-page evidence in {output}')

if __name__ == '__main__':
    main()
