#!/usr/bin/env python3
"""Install publicly released Siglum into ONLY the new Site's R2. Python 3.11+."""
import argparse, base64, concurrent.futures as cf, getpass, hashlib, http.client, json, os, re, shutil, sys, tarfile, tempfile, threading, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path, PurePosixPath
VERSION='0.2.2'; RELEASE='tl2026-0cc2592f50103429'
BASE='https://github.com/SiglumProject/siglum/releases/download/v0.2.2/'
LOCK={'sdk.tgz':('https://registry.npmjs.org/@siglum/engine/-/engine-0.2.2.tgz',78150,'7ece3a28307a66b72cc08c1aac526348f34c5259a54e1907aed05a24c5e29b95'),
'runtime.tgz':(BASE+'siglum-runtime-v0.2.2.tar.gz',216558392,'7d09309610344e7b89570aa22192505b4064bc3bc629e5a9c3a7952d919224b6'),
'runtime-manifest.json':(BASE+'runtime.json',17887,'ad16c58e79097e14a148a913adadca9797f6228b7468426ad18b032193f79198')}
def sha(b):return hashlib.sha256(b).hexdigest()
def check(p,h,n):
    if not p.is_file() or p.is_symlink() or p.stat().st_size!=n:return False
    with p.open('rb') as r:return hashlib.file_digest(r,'sha256').hexdigest()==h
def download(cache):
    cache.mkdir(parents=True,exist_ok=True)
    for name,(url,n,h) in LOCK.items():
        p=cache/name
        if check(p,h,n):continue
        if p.exists():raise ValueError('Unexpected existing cache file '+name+'; use a clean cache')
        tmp=p.with_suffix('.partial')
        req=urllib.request.Request(url,headers={'User-Agent':'OwnRefine/1'})
        try:
            with urllib.request.urlopen(req,timeout=120) as resp,tmp.open('xb') as w:shutil.copyfileobj(resp,w,1<<20)
            if not check(tmp,h,n):raise ValueError('Invalid release bytes: '+name)
            tmp.replace(p)
        finally:tmp.unlink(missing_ok=True)
def public_inputs(cache):
    download(cache);m=json.loads((cache/'runtime-manifest.json').read_bytes())
    if (m['releaseId'],m['engineVersion'],str(m['texLiveYear']))!=(RELEASE,VERSION,'2026'):raise ValueError('Unexpected manifest identity')
    return m
def stage(cache,out):
    m=public_inputs(cache)
    select={k for k in m['files'] if k.startswith('wasm/') or k in ('worker.js','xzwasm.js','bundles.json','file-manifest.json','package-deps.json','file-to-package.json','font-file-to-package.json','font-name-to-package.json','bundle-deps.json','registry.json','package-map.json') or k.endswith(('.data.gz','.meta.json'))}
    files={};seen=set()
    if out.exists():raise ValueError('Use a new output directory; staged output cannot be overwritten')
    out.mkdir(parents=True);files['runtime.json']=(cache/'runtime-manifest.json').read_bytes()
    with tarfile.open(cache/'runtime.tgz','r|gz') as ar:
        for e in ar:
            p=e.name.removeprefix('./')
            if p not in select:continue
            if p in seen or not e.isfile():raise ValueError('Duplicate or non-regular upstream file')
            seen.add(p); b=ar.extractfile(e).read()
            if len(b)!=m['files'][p]['size'] or sha(b)!=m['files'][p]['sha256']:raise ValueError('Upstream file mismatch: '+p)
            if p=='worker.js':
                old=b'importScripts(URL.createObjectURL(blob));'
                if b.count(old)!=1:raise ValueError('Worker integration has changed')
                b=b"importScripts('/engine-wire.js');\n"+b.replace(old,b"importScripts(new URL(jsUrl,self.location.href).href);").replace(b'.data.gz',b'.bundle'); files[p]=b
            elif p.startswith('wasm/') or p=='xzwasm.js':files[p]=b
            else:
                key='bundles/'+p
                # Only keep the neutral transport name when every SDK consumer
                # uses that name. Keep the .data.gz alias for registry callers.
                files[key]=b
                if p.endswith('.data.gz'):files[key[:-8]+'.bundle']=b
    if seen!=select:raise ValueError('Missing runtime assets: '+', '.join(sorted(select-seen)))
    mods=set()
    with tarfile.open(cache/'sdk.tgz','r:gz') as ar:
        pkg=json.load(ar.extractfile('package/package.json'))
        if (pkg['name'],pkg['version'])!=('@siglum/engine',VERSION):raise ValueError('Unexpected SDK')
        # The SDK has an MIT notice that needs to accompany every installed copy.
        files['sdk/LICENSE.txt']=ar.extractfile('package/LICENSE').read()
        for e in ar:
            if not e.isfile() or not re.fullmatch(r'package/src/[a-z0-9-]+\.js',e.name):continue
            p='sdk/'+e.name.rsplit('/',1)[1];mods.add(p)
            b=ar.extractfile(e).read().replace(b"'@siglum/filesystem'",b"'./no-persistent-files.js'").replace(b"'blake3-wasm/browser.js'",b"'./no-blake.js'")
            if p=='sdk/bundles.js':b=b.replace(b'.data.gz',b'.bundle')
            files[p]=b
    if not {'sdk/index.js','sdk/storage.js','sdk/bundles.js','sdk/project-paths.js','sdk/compiler.js'}.issubset(mods):raise ValueError('Missing SDK modules')
    files['sdk/no-persistent-files.js']=b'export const fileSystem={mountAuto:async()=>{},readBinary:async()=>{throw Error("Not stored")},writeBinary:async()=>{},writeFile:async()=>{},readFile:async()=>{throw Error("Not stored")},exists:async()=>false};\n'
    files['sdk/no-blake.js']=b'throw Error("Optional BLAKE3 disabled");\n'
    for k,b in files.items():
        d=out/k;d.parent.mkdir(parents=True,exist_ok=True);d.write_bytes(b)
    (out/'INSTALL-INVENTORY.json').write_text(json.dumps({k:{'sha256':sha(b),'bytes':len(b)} for k,b in sorted(files.items())},sort_keys=True,indent=2)+'\n')
    print('Verified staged distribution:',len(files),'R2 keys;',sum(map(len,files.values())),'bytes')
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):return None

class SiteTransport:
    """Keep one TLS connection per upload worker. Never follow redirects."""
    def __init__(self,origin):
        self.origin=origin; self.host=urllib.parse.urlsplit(origin).hostname
        config='' if urllib.request.proxy_bypass(self.host) else urllib.request.getproxies().get('https','')
        self.proxy=urllib.parse.urlsplit(config if '://' in config else 'http://'+config) if config else None
        self.fallback=self.proxy and (self.proxy.scheme!='http' or self.proxy.username or self.proxy.password)
        self.local=threading.local()
        self.opener=urllib.request.build_opener(NoRedirect)
    def request(self,method,path,headers,timeout,body=None):
        if self.fallback:
            req=urllib.request.Request(self.origin+path,data=body,headers=headers,method=method)
            try:r=self.opener.open(req,timeout=timeout)
            except urllib.error.HTTPError as e:r=e
            with r:return r.status,r.headers,r.read(65537)
        c=getattr(self.local,'connection',None)
        if c is None:
            if self.proxy:
                c=http.client.HTTPSConnection(self.proxy.hostname,self.proxy.port or 80,timeout=timeout)
                c.set_tunnel(self.host,443)
            else:c=http.client.HTTPSConnection(self.host,timeout=timeout)
            self.local.connection=c
        try:
            c.timeout=timeout
            if c.sock:c.sock.settimeout(timeout)
            c.request(method,path,body=body,headers=headers)
            r=c.getresponse();data=r.read(65537)
            if r.will_close or len(data)>65536:
                c.close();self.local.connection=None
            return r.status,r.headers,data
        except Exception:
            c.close();self.local.connection=None
            raise
def upload(out,origin,checkout):
    u=urllib.parse.urlsplit(origin)
    if u.scheme!='https' or not re.fullmatch(r'(?:[a-z0-9-]+\.)+chatgpt\.site',u.netloc) or u.path not in ('','/') or u.query or u.fragment:raise ValueError('Supply the exact platform live HTTPS origin')
    origin=u.scheme+'://'+u.netloc
    mid=json.loads((checkout/'.openai/hosting.json').read_text())['project_id']
    if not re.fullmatch('appgprj_[a-zA-Z0-9_-]+',mid):raise ValueError('Invalid target ID')
    # Read one hidden JSON input. Never put credentials in the command, an env file,
    # a URL, or a log. Validate independently obtained Site metadata as well.
    print('Ready for install credential JSON on stdin (input is hidden).',flush=True)
    raw=getpass.getpass('') if sys.stdin.isatty() else sys.stdin.readline()
    cred=json.loads(raw)
    if cred.get('id')!=mid or cred.get('origin')!=origin:raise ValueError('Target metadata does not match the new instance')
    if not all(isinstance(cred.get(k),str) and len(cred[k])>=24 for k in ('service','site')):raise ValueError('Missing target-scoped credentials')
    headers={'OAI-Sites-Authorization':'Bearer '+cred['site'],'X-Proof-Key':cred['service'],'X-Proof-Install-Only':'1'}
    transport=SiteTransport(origin)
    index=json.loads((out/'INSTALL-INVENTORY.json').read_text());jobs=[]
    for k,i in index.items():
        p=PurePosixPath(k);d=out/p
        if p.is_absolute() or '..' in p.parts or d.is_symlink() or not d.resolve().is_relative_to(out.resolve()) or not check(d,i['sha256'],i['bytes']):raise ValueError('Changed/invalid staged runtime file; rebuild')
        jobs.append((k,d,i))
    def put(job):
        k,d,i=job
        for attempt in range(4):
            try:
                path='/internal/runtime?'+urllib.parse.urlencode({'path':k})
                status,r,_=transport.request('HEAD',path,headers,45)
                if status==200:
                    if r.get('X-Proof-SHA256')==i['sha256'] and r.get('X-Proof-Bytes')==str(i['bytes']):return 'reused'
                    raise ValueError('Existing different or unverified asset in target: '+k)
                if status==404:
                    h={**headers,'X-Proof-SHA256':i['sha256'],'Content-Type':'application/octet-stream'}
                    status,_,data=transport.request('PUT',path,h,120,d.read_bytes())
                    if status==200:
                        report=json.loads(data)
                        if report.get('bytes')!=i['bytes'] or report.get('sha256')!=i['sha256']:raise ValueError('Failed integrity receipt: '+k)
                        return 'written'
                    if status==412 and attempt<3:continue
                if status in (401,403):raise RuntimeError('Site or installer authorization failed; renew access for this target only')
                if status not in (408,429,500,502,503,504):raise RuntimeError('Asset '+k+' returned HTTP '+str(status))
                if attempt==3:raise RuntimeError('Target temporarily unavailable at '+k)
            except (OSError,TimeoutError,http.client.HTTPException):
                if attempt==3:raise RuntimeError('Network failed at asset '+k) from None
            time.sleep(1+attempt)
    # Publish the existing runtime-ready sentinel last, after every other checksum.
    sentinel='bundles/file-manifest.json';s=[x for x in jobs if x[0]==sentinel]
    if len(s)!=1:raise ValueError('Missing runtime readiness sentinel')
    with cf.ThreadPoolExecutor(max_workers=4) as ex:
        states=list(ex.map(put,[x for x in jobs if x[0]!=sentinel]))
        states.append(ex.submit(put,s[0]).result())
    print('Runtime installed:',states.count('written'),'written,',states.count('reused'),'verified and reused')
def main():
    a=argparse.ArgumentParser();a.add_argument('action',choices=['prepare','upload']);a.add_argument('--output',required=True,type=Path);a.add_argument('--cache',type=Path);a.add_argument('--origin');a.add_argument('--checkout',type=Path);o=a.parse_args()
    if o.action=='prepare':
        if not o.cache:a.error('prepare requires --cache')
        stage(o.cache,o.output)
    else:
        if not o.origin or not o.checkout:a.error('upload requires --origin and --checkout')
        upload(o.output,o.origin,o.checkout)
if __name__=='__main__':main()

