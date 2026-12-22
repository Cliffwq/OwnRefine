#!/usr/bin/env python3
"""Build an empty, owner-private Sites source tree or a deterministic code-only ZIP."""
import argparse, hashlib, json, re, subprocess, tempfile, zipfile
from pathlib import Path, PurePosixPath

class Invalid(ValueError): pass

def git(root,*args):
    return subprocess.check_output(['git','-C',str(root),*args],stderr=subprocess.DEVNULL)
def safe(p):
    return (p == PurePosixPath(p).as_posix() and not p.startswith('/') and '\\' not in p and
            not any(c in ('','.','..') for c in p.split('/')) and not any(ord(c)<32 for c in p))
def runtime_file(p):
    if p.startswith('client/'):
        return (not any(c.startswith('.') for c in p.split('/')) and
                (Path(p).suffix.lower() in ('.mjs','.js','.html','.css','.svg','.ico','.png','.wasm','.pfb','.ttf','.otf','.icc','.bcmap')
                 or p.startswith('client/vendor/') and Path(p).name.startswith('LICENSE')))
    return p in {'src/api.mjs','src/entry.mjs','src/build.mjs','src/annotations.mjs','src/tex-package-presets.mjs','package.json'} or bool(re.fullmatch(r'drizzle/\d{4}_[a-z_]+\.sql',p))
def share_file(p):
    return (runtime_file(p) or p in {'AGENTS.md','docs/first-sites-deploy.md','docs/third-party.md','tools/sites_template.py','tools/sites_runtime.py','tools/sites-smoke.test.mjs','qa/fixture-db.mjs','qa/annotations-backend.test.mjs','qa/project-mcp-import.test.mjs','qa/tex-packages.test.mjs'})
def digest(b): return hashlib.sha256(b).hexdigest()
def files(root,ref):
    if (root/'DISTRIBUTION.json').exists():
        m=json.loads((root/'DISTRIBUTION.json').read_text()); src=m.get('source','')
        if ref not in ('HEAD',src):raise Invalid('The ZIP is pinned to another commit')
        paths=m.get('files',{})
        if not re.fullmatch('[0-9a-f]{40}',src) or not isinstance(paths,dict):raise Invalid('Invalid distribution manifest')
        out={}
        for p,h in paths.items():
            if not safe(p) or not share_file(p):raise Invalid('Disallowed distribution entry')
            d=root/p
            if d.is_symlink() or not d.resolve().is_relative_to(root.resolve()):raise Invalid('Link in distribution')
            b=d.read_bytes()
            if digest(b)!=h:raise Invalid('Distribution checksum mismatch: '+p)
            out[p]=b
    else:
        src=git(root,'rev-parse','--verify',ref+'^{commit}').decode().strip()
        out={}
        for z in git(root,'ls-tree','-rz','--full-tree',src).split(b'\0'):
            if not z:continue
            mode,obj,p=z.decode().split(maxsplit=2); sha,p=p.split('\t',1)
            if not share_file(p):continue
            if mode not in ('100644','100755') or obj!='blob' or not safe(p):raise Invalid('Link or unexpected distribution entry')
            out[p]=git(root,'cat-file','blob',sha)
    required={'client/index.html','client/vendor/pdf.min.mjs','client/tex-engine.mjs','src/annotations.mjs','drizzle/0000_proof.sql',
              'drizzle/0001_annotations.sql','drizzle/0002_file_history.sql','src/tex-package-presets.mjs','tools/sites_runtime.py','tools/sites-smoke.test.mjs','AGENTS.md','docs/first-sites-deploy.md'}
    if missing:=required-out.keys():raise Invalid('Missing required source: '+', '.join(sorted(missing)))
    return src,out
def main():
    a=argparse.ArgumentParser();a.add_argument('action',choices=['export','init']);a.add_argument('--ref',default='HEAD');a.add_argument('--output',required=True);a.add_argument('--site-id');o=a.parse_args()
    root=Path(__file__).resolve().parents[1];src,f=files(root,o.ref);dst=Path(o.output).resolve()
    if o.action=='export':
        if dst.exists():raise Invalid('Choose a new ZIP filename')
        ff=dict(f);ff['DISTRIBUTION.json']=(json.dumps({'source':src,'files':{p:digest(b) for p,b in sorted(f.items())}},indent=2)+'\n').encode()
        with zipfile.ZipFile(dst,'x') as z:
            for p,b in sorted(ff.items()):
                info=zipfile.ZipInfo(p,(1980,1,1,0,0,0));info.external_attr=0o100644<<16;z.writestr(info,b,compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)
        print(f'{len(ff)} code-only files; SHA256 {digest(dst.read_bytes())}');return
    if not o.site_id or not re.fullmatch(r'appgprj_[a-zA-Z0-9_-]+',o.site_id):raise Invalid('Use the fresh target ID returned by create_site')
    if not dst.is_dir() or dst==root or root.is_relative_to(dst):raise Invalid('Use a separate, empty native checkout')
    manifest=dst/'.openai/hosting.json'
    if manifest.is_symlink() or (dst/'.openai').is_symlink():raise Invalid('Unexpected manifest link')
    before=json.loads(manifest.read_text())
    if before != {'project_id':o.site_id}:raise Invalid('Refusing initialized/mismatched Site; use only a newly registered empty Site')
    target_files={x.name for x in dst.iterdir()}; allowed={'.openai','.git','.sites-runtime'}
    if target_files-allowed or set(x.name for x in manifest.parent.iterdir())!={'hosting.json'}:raise Invalid('Refusing nonblank Site checkout')
    if (dst/'.git').exists() and subprocess.run(['git','-C',str(dst),'rev-parse','--verify','HEAD'],capture_output=True).returncode==0:raise Invalid('Refusing Site with history')
    for p,b in sorted(f.items()):
        if runtime_file(p):
            to=dst/p;to.parent.mkdir(parents=True,exist_ok=True);to.write_bytes(b)
    (dst/'.gitignore').write_text('dist/\ndist-selfhost/\nnode_modules/\n.sites-runtime/\n.env\n.secrets/\n')
    (dst/'SITES_SOURCE_COMMIT').write_text(src+'\n')
    manifest.write_text(json.dumps({'project_id':o.site_id,'d1':'DB','r2':'BUCKET','capabilities':['mcp']},indent=2)+'\n')
    print('Staged an empty cloud app; no D1 rows, R2 objects, site identity, owner, or Git history were copied.')
if __name__=='__main__':main()

