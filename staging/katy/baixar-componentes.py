#!/usr/bin/env python3
"""Get pinned public test binaries; validate SHA-256 before using them."""
from pathlib import Path, PurePosixPath
import hashlib, io, json, tarfile, urllib.request
bin_dir=Path('bin');bin_dir.mkdir(exist_ok=True)
def write(name, data, digest):
    if hashlib.sha256(data).hexdigest()!=digest:
        raise RuntimeError(f'Checksum inesperado para {name}. Não execute o arquivo.')
    p=bin_dir/name;p.write_bytes(data);p.chmod(0o755)
def archive(url, name, digest):
    with urllib.request.urlopen(url,timeout=70) as response:
        with tarfile.open(fileobj=io.BytesIO(response.read()),mode='r:*') as tar:
            item=next(x for x in tar.getmembers() if x.isfile() and PurePosixPath(x.name).name==name)
            write(name,tar.extractfile(item).read(),digest)
archive('https://github.com/PostgREST/postgrest/releases/download/v16.8/postgrest-v16.8-linux-static-x86-64.tar.xz','postgrest','3cef965f90084b02e42d0327e81e3d329d836f315c2af69e6db2bebca0d33aa6')
archive('https://github.com/axllent/mailpit/releases/download/v1.35.1/mailpit-linux-amd64.tar.gz','mailpit','813ed9f6a54b1e4db9fbfd43a3c2aea7275d8944780027cfa450512e687e35bc')
scope='repository:supabase/gotrue:pull'
with urllib.request.urlopen('https://auth.docker.io/token?service=registry.docker.io&scope='+scope,timeout=25) as response: token=json.load(response)['token']
headers={'Authorization':'Bearer '+token,'Accept':'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json'}
def get(p): return urllib.request.urlopen(urllib.request.Request('https://registry-1.docker.io/v2/supabase/gotrue/'+p,headers=headers),timeout=70)
with get('manifests/v2.200.0') as response: manifest=json.load(response)
if 'manifests' in manifest:
    digest=next(x['digest'] for x in manifest['manifests'] if x['platform'].get('architecture')=='amd64' and x['platform'].get('os')=='linux')
    with get('manifests/'+digest) as response: manifest=json.load(response)
for layer in reversed(manifest['layers']):
    with get('blobs/'+layer['digest']) as response:
        with tarfile.open(fileobj=io.BytesIO(response.read()),mode='r:*') as tar:
            item=next((x for x in tar.getmembers() if x.isfile() and x.name.lstrip('./')=='usr/local/bin/auth'),None)
            if item:
                write('gotrue',tar.extractfile(item).read(),'6f4e67d594bc8a6530b64b10a1131715a8afac0daca5e6b43cae79073cf42b8e')
                break
else: raise RuntimeError('Binário Auth não encontrado na imagem indicada.')
