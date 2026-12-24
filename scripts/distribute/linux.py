"""Minimal deterministic Debian amd64 package. No maintainer scripts or forced defaults."""
import gzip
import io
import tarfile
import zipfile
from pathlib import PurePosixPath
from xml.etree import ElementTree as ET

MIME = {
    "md": "text/markdown", "markdown": "text/markdown",
    "tex": "text/x-tex", "txt": "text/plain",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "epub": "application/epub+zip", "mobi": "application/x-mobipocket-ebook",
    "azw3": "application/vnd.amazon.mobi8-ebook", "azw": "application/vnd.amazon.ebook",
    "prc": "application/x-mobipocket-ebook",
    "fb2": "application/x-fictionbook+xml", "fb2.zip": "application/x-zip-compressed-fb2",
    "fb2z": "application/x-zip-compressed-fb2", "fbz": "application/x-zip-compressed-fb2",
    "cbz": "application/vnd.comicbook+zip", "cbr": "application/vnd.comicbook-rar",
    "cb7": "application/x-cb7", "cbt": "application/x-cbt",
    "djv": "image/vnd.djvu", "djvu": "image/vnd.djvu",
    "xhtml": "application/xhtml+xml", "xht": "application/xhtml+xml"
}


def desktop(files, formats):
    types = ET.Element("mime-info", xmlns="http://www.freedesktop.org/standards/shared-mime-info")
    entries = {}
    for item in formats:
        for ext in item['extensions']:
            mime = MIME.get(ext, "application/x-mdtex-" + item['id'])
            if mime not in entries:
                entries[mime] = ET.SubElement(types, 'mime-type', type=mime)
                if ext not in MIME:
                    ET.SubElement(entries[mime], "comment").text = item['name']
            ET.SubElement(entries[mime], "glob", pattern="*." + ext, weight="40")
    files('usr/share/mime/packages/mdtex.xml', ET.tostring(types, encoding="utf-8", xml_declaration=True))
    types = sorted(set(entries) | {"application/x-tex", "application/x-latex", "text/x-markdown",
                                   "application/x-cbz", "application/x-cbr", "image/vnd.djvu+multipage"})
    files('usr/share/applications/mdtex.desktop', ("""[Desktop Entry]
Type=Application
Name=MDTeX
Comment=Read and edit Markdown and LaTeX documents
Comment[zh_CN]=阅读与编辑 Markdown、LaTeX 和电子书
Exec=/opt/mdtex/mdtex %F
Terminal=false
StartupWMClass=MDTeX
Icon=mdtex
Categories=Office;TextEditor;Viewer;
MimeType=""" + ";".join(types) + ";\n").encode())


def new_archive(buf):
    return tarfile.open(mode="w", fileobj=buf, format=tarfile.GNU_FORMAT)


def writer(t):
    seen = set()
    def add(name, data, mode=0o644):
        assert not name.startswith("/") and ".." not in PurePosixPath(name).parts
        assert name not in seen, name
        seen.add(name)
        entry = tarfile.TarInfo("./" + name)
        entry.uname = entry.gname = 'root'
        entry.mode = mode
        entry.size = len(data)
        t.addfile(entry, io.BytesIO(data))
    return add


def ar(fd, name, data):
    header = "%-16s%-12d%-6d%-6d%-8s%-10d" % (name, 0, 0, 0, "100644", len(data))
    assert len(header) == 58
    fd.write(header.encode('ascii') + b'`\n' + data)
    if len(data) % 2:
        fd.write(b'\n')


def build(app, runtime, work, target, formats, version):
    control = io.BytesIO()
    data = io.BytesIO()
    with new_archive(data) as t, zipfile.ZipFile(runtime) as z:
        add = writer(t)
        for m in z.infolist():
            n = m.filename
            if m.is_dir() or n == 'resources/default_app.asar':
                continue
            mode = 0o755 if (m.external_attr >> 16) & 0o111 or n in ('electron', 'chrome_crashpad_handler') else 0o644
            if n == 'chrome-sandbox':
                mode = 0o4755
            add('opt/mdtex/' + ('mdtex' if n == 'electron' else n), z.read(m), mode)
        for f in sorted(app.rglob('*')):
            if f.is_file():
                rel = f.relative_to(app).as_posix()
                assert not rel.endswith(('.exe', '.dll', '.db', '.sqlite', 'auth.json'))
                add("opt/mdtex/resources/app/" + rel, f.read_bytes(), 0o755 if rel == 'tools/pandoc/pandoc' else 0o644)
        for size in (16, 24, 32, 48, 64, 128, 256, 512):
            add(f'usr/share/icons/hicolor/{size}x{size}/apps/mdtex.png',
                (app / f'dist/app-icon-{size}.png').read_bytes())
        desktop(add, formats)
    with new_archive(control) as t:
        writer(t)('control', f"""Package: mdtex
Version: {version}
Section: editors
Priority: optional
Architecture: amd64
Maintainer: MDTeX <mdtex@localhost>
Installed-Size: {len(data.getbuffer()) // 1024}
Depends: libc6 (>= 2.31), libgtk-3-0 | libgtk-3-0t64, libnss3, libnspr4, libatk-bridge2.0-0 | libatk-bridge2.0-0t64, libdrm2, libgbm1, libx11-6, libxcb1, libxcomposite1, libxdamage1, libxext6, libxfixes3, libxrandr2, libxkbcommon0, libasound2 | libasound2t64, libdbus-1-3, libcups2 | libcups2t64, libxss1, libsecret-1-0
Recommends: xdg-utils, fonts-noto-cjk, libarchive-tools, gnome-keyring | kwalletmanager
Description: MDTeX document editor and reader
 Electron desktop reader with Markdown, LaTeX and e-book support.
""".encode())
    with target.open('xb') as fd:
        fd.write(b'!<arch>\n')
        ar(fd, 'debian-binary', b'2.0\n')
        ar(fd, 'control.tar.gz', gzip.compress(control.getvalue(), mtime=0))
        ar(fd, 'data.tar.gz', gzip.compress(data.getvalue(), compresslevel=4, mtime=0))
    with tarfile.open(fileobj=io.BytesIO(data.getvalue())) as t:
        assert t.getmember('./opt/mdtex/chrome-sandbox').mode == 0o4755
        for binary in ('mdtex', 'resources/app/tools/pandoc/pandoc'):
            f = t.getmember('./opt/mdtex/' + binary)
            assert f.mode & 0o111 and t.extractfile(f).read(4) == b'\x7fELF'
        print('Linux amd64 verified', len(t.getmembers()), 'entries')
