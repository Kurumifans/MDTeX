import json, copy, plistlib, stat, posixpath, struct, zipfile, hashlib
from pathlib import Path
HERE=Path(__file__).resolve().parent

def build(A, Z, work, target, formats, version):
    """Build an application bundle without executing, editing or extracting Mach-O code."""
    def digest(b): return hashlib.sha256(b).hexdigest()
    def sha(f): return digest(f.read_bytes())
    prefix='MDTeX.app/Contents/'
    resources=prefix+'Resources/'
    out=work/'MDTeX.app.zip'
    def chunk(kind,data):
        return kind.encode()+struct.pack('>I',len(data)+8)+data
    icon=chunk('icns',b''.join(chunk(t,(A/f'dist/app-icon-{n}.png').read_bytes()) for n,t in zip([16,32,64,128,256,512,1024],['icp4','icp5','icp6','ic07','ic08','ic09','ic10'])))
    def info(n,b):
        x=plistlib.loads(b)
        if n==prefix+'Info.plist':
            x.pop('ElectronAsarIntegrity',None)
            x.update(CFBundleIdentifier='local.mdtex.desktop',CFBundleShortVersionString=version,CFBundleVersion=version,CFBundleIconFile='mdtex.icns',LSApplicationCategoryType='public.app-category.productivity')
            x['CFBundleDocumentTypes']=[
                dict(CFBundleTypeExtensions=f['extensions'],CFBundleTypeName=f['name'],
                     CFBundleTypeRole='Editor' if f.get('edit') else 'Viewer',LSHandlerRank='Alternate')
                for f in formats]
        else:
            x['CFBundleExecutable']=x['CFBundleName']
            suffix=x['CFBundleExecutable'].split('(')[-1].rstrip(')').lower() if '(' in x['CFBundleExecutable'] else 'main'
            x['CFBundleIdentifier']='local.mdtex.desktop.helper.'+suffix
        for k in ['CFBundleExecutable','CFBundleName','CFBundleDisplayName']:
            if k in x:x[k]=x[k].replace('Electron','MDTeX')
        return plistlib.dumps(x)
    def add(name,b,mode=0o644):
        i=zipfile.ZipInfo(name,(2026,12,24,0,0,0))
        i.create_system=3
        i.external_attr=(stat.S_IFREG|mode)<<16
        z.writestr(i,b,compress_type=zipfile.ZIP_DEFLATED,compresslevel=5)
    with zipfile.ZipFile(Z) as src,zipfile.ZipFile(out,'w') as z:
        for old in src.infolist():
            n=old.filename
            if not n.startswith('Electron.app/'):
                if n.startswith('LICENSE'):add(resources+n,src.read(old))
                continue
            if n.endswith(('/default_app.asar','/electron.icns')) or '/_CodeSignature/' in n:continue
            n=n.replace('Electron.app/','MDTeX.app/',1).replace('Electron Helper','MDTeX Helper')
            if n==prefix+'MacOS/Electron':n=prefix+'MacOS/MDTeX'
            entry=copy.copy(old)
            entry.filename=n
            b=src.read(old)
            if n.endswith('.app/Contents/Info.plist'):b=info(n,b)
            z.writestr(entry,b,compresslevel=5)
        add(resources+'mdtex.icns',icon)
        for f in sorted(A.rglob('*')):
            if f.is_file():
                n=f.relative_to(A).as_posix()
                assert not n.endswith(('.exe','.dll','.ps1','.log','.sqlite','.db','.zip','.tgz','.toml','auth.json'))
                add(resources+'app/'+n,f.read_bytes(),0o755 if n=='tools/pandoc/pandoc' or n.endswith('.node') else 0o644)
    print('payload',out.stat().st_size,hashlib.sha256(out.read_bytes()).hexdigest())
    app=out
    with zipfile.ZipFile(app) as z:
        assert z.testzip()==None
        names=set(z.namelist())
        assert len(names)==len(z.namelist())==len({n.lower() for n in names})
        links={}
        bins=set()
        plist=[]
        base='MDTeX.app/Contents/Resources/app/'
        for e in z.infolist():
            n=e.filename
            m=e.external_attr>>16
            assert n.startswith('MDTeX.app/') and '..' not in n.split('/') and '\\' not in n
            if n.endswith('.app/Contents/Info.plist'):
                info=plistlib.loads(z.read(e))
                exe=n[:-10]+'MacOS/'+info['CFBundleExecutable']
                assert exe in names,exe
                plist.append(exe)
                if n=='MDTeX.app/Contents/Info.plist':
                    assert sum(len(i['CFBundleTypeExtensions']) for i in info['CFBundleDocumentTypes'])==sum(len(f["extensions"]) for f in formats)
                    assert 'MDTeX.app/Contents/Resources/'+info['CFBundleIconFile'] in names
            if stat.S_ISLNK(m):
                assert e.create_system==3
                links[n]=z.read(e).decode()
            if stat.S_ISREG(m):
                magic=z.open(e).read(8)
                if magic[:4]==bytes.fromhex('cffaedfe'):
                    assert magic[4:]==bytes.fromhex('0c000001') and m&0o111 and e.create_system==3,n
                    bins.add(n)
                else:assert not m & 0o111,n
            if n.startswith(base) and not n.endswith('/'):
                assert digest(z.read(e))==sha(A/n[len(base):]),n
        assert len(plist)==5 and set(plist)<=bins
        assert len(bins)==17 and len(links)==14
        for n,to in links.items():
            file=posixpath.normpath(posixpath.join(posixpath.dirname(n),to))
            for _ in range(8):
                for k,v in links.items():
                    if file==k or file.startswith(k+'/'):file=posixpath.normpath(posixpath.join(posixpath.dirname(k),v+file[len(k):]))
            assert file in names or file+'/' in names,(n,file)
        assert base+json.loads(z.read(base+'package.json'))['main'] in names
        assert all(base+'dist/'+view+'.html' in names for view in ['workspace','index','native','print','reader'])
        print('ARM64',len(bins),'symlinks',len(links),'applications',len(plist),'ZIP entries',len(names))

    folder=target.stem+'/'
    payload=sha(app)
    install=(HERE/'Install.template').read_text('utf8').replace('@DIGEST@',payload)
    def save(n,b,mode):
        e=zipfile.ZipInfo(folder+n,(2026,12,24,0,0,0))
        e.create_system=3;e.external_attr=(stat.S_IFREG|mode)<<16
        z.writestr(e,b)
    readme=(HERE/'mac-howto.txt').read_text('utf8')
    with zipfile.ZipFile(target,'w') as z:
        save(app.name,app.read_bytes(),0o644)
        save('Install.command',install.encode(),0o755)
        save('Check-Codex.command',(HERE/'Check-Codex.command').read_text('utf8').encode(),0o755)
        save('使用说明.txt',readme.replace('@VERSION@',version).encode(),0o644)
    with zipfile.ZipFile(target) as z:
        assert z.testzip() is None and sha(app)==digest(z.read(folder+app.name))
        assert z.getinfo(folder+'Install.command').external_attr>>16 & 0o111
