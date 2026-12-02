#!/usr/bin/env python3
"""Stage integrity-checked ASR assets on the existing lab origin (Python 3.11+, Linux)."""
import argparse
import concurrent.futures
import fcntl
import hashlib
import json
from pathlib import Path
import tempfile
import time
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
DEFAULT_OUTPUT = HERE.parent / '.assets' / 'voice'
CHUNK = 1024 * 1024


def verified(path, entry):
    if not path.is_file() or path.is_symlink() or path.stat().st_size != entry['bytes']:
        return False
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest() == entry['sha256']


def fetch(entry, destination):
    path = destination / entry['path']
    if verified(path, entry):
        return 0
    path.parent.mkdir(parents=True, exist_ok=True)
    request = Request(entry['url'], headers={'User-Agent': 'BC-Maya-Voice-020/1', 'Accept-Encoding': 'identity'})
    for attempt in range(2):
        temporary = None
        try:
            actual = hashlib.sha256()
            downloaded = 0
            with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
                temporary = Path(out.name)
                with urlopen(request, timeout=90) as stream:
                    if not stream.geturl().startswith('https://'):
                        raise ValueError('Redirecionamento sem HTTPS')
                    while block := stream.read(CHUNK):
                        downloaded += len(block)
                        if downloaded > entry['bytes']:
                            raise ValueError('Tamanho excedido')
                        actual.update(block)
                        out.write(block)
            if downloaded != entry['bytes'] or actual.hexdigest() != entry['sha256']:
                raise ValueError('Tamanho ou SHA-256 diferente do manifesto')
            temporary.replace(path)
            return downloaded
        except (OSError, ValueError) as err:
            if attempt:
                raise SystemExit(f"Falha verificando {entry['path']}: {err}") from None
            time.sleep(1)
        finally:
            if temporary:
                temporary.unlink(missing_ok=True)


def stage(root, requested):
    lock = json.loads((HERE / 'manifest.lock.json').read_text())
    entries = lock['files']
    selected = {'shared', 'tiny', 'base'} if requested == 'both' else {'shared', requested}
    wanted = [f for f in entries if f['group'] in selected] + lock['credits']
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        downloaded = sum(pool.map(lambda row: fetch(row, root), wanted))
    groups = {
        group for group in ('shared', 'tiny', 'base')
        if all(verified(root / row['path'], row) for row in entries if row['group'] == group)
    }
    # Publish last. An interrupted install never advertises a newly incomplete model.
    manifest = {
        'version': lock['version'],
        'files': [{k: row[k] for k in ('path', 'group', 'bytes', 'sha256')}
                  for row in entries if row['group'] in groups],
    }
    with tempfile.NamedTemporaryFile(dir=root, mode='w', encoding='utf-8', delete=False) as stream:
        json.dump(manifest, stream, ensure_ascii=False, indent=2)
        stream.write('\n')
    Path(stream.name).replace(root / 'manifest.json')
    return {'version': lock['version'], 'modelos': sorted(groups - {'shared'}), 'bytes_baixados': downloaded}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--model', choices=('tiny', 'base', 'both'), default='tiny')
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT, help='Diretório de staging do laboratório.')
    args = parser.parse_args()
    root = args.output.resolve()
    root.mkdir(parents=True, exist_ok=True)
    started = time.monotonic()
    with (root / '.prepare.lock').open('a') as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        result = stage(root, args.model)
    result['segundos_preparo'] = round(time.monotonic() - started, 3)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
