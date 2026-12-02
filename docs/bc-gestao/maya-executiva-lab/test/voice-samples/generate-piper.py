"""Generate the six fictional pt-BR fixtures locally using a pinned engineering-only voice.

Use Python with piper-tts==1.3.0 and onnxruntime==1.32.0. Pass --prepare once
for initial asset download. Audio generation never needs a network connection.
"""
import argparse
import hashlib
import json
from importlib.metadata import version
from pathlib import Path
import urllib.request
import wave

import onnxruntime as ort
from piper import PiperVoice
from piper.config import PiperConfig

REVISION = '4ddc3e5fe132918785d98c0c8c7d6ca295c0034c'
ORIGIN = f'https://huggingface.co/rhasspy/piper-voices/resolve/{REVISION}/pt/pt_BR/faber/medium/'
LOCK = {
    'pt_BR-faber-medium.onnx': '858555e3a064209c57088fe6bd70c4c3dc54d03eaa00c45d5ecaf43a33f95aa7',
    'pt_BR-faber-medium.onnx.json': '7e694de195ae3fc36dd732c445eb04fb49b649854893cb5506b978f0d50a1d6f',
    'MODEL_CARD': '624fc8c611d29643ba30c0c1a1a0167d8dc1341cd2514ae0a0085bfed2b4741d',
}


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('model_dir', type=Path)
    parser.add_argument('output_dir', type=Path)
    parser.add_argument('--prepare', action='store_true')
    args = parser.parse_args()
    if version('piper-tts') != '1.3.0' or ort.__version__ != '1.32.0':
        parser.error('Use piper-tts==1.3.0 e onnxruntime==1.32.0.')
    args.model_dir.mkdir(parents=True, exist_ok=True)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    for file, expected in LOCK.items():
        path = args.model_dir / file
        if not path.exists() and args.prepare:
            candidate = path.with_suffix(path.suffix + '.part')
            urllib.request.urlretrieve(ORIGIN + file + '?download=true', candidate)
            if sha(candidate) != expected:
                candidate.unlink()
                parser.error(f'Integridade inválida para {file}')
            candidate.replace(path)
        if not path.exists() or sha(path) != expected:
            parser.error(f'{file} ausente ou diferente da revisão fixada. Use --prepare inicialmente.')

    corpus = json.loads(Path(__file__).with_name('corpus.json').read_text('utf-8'))
    ort.set_seed(2020)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    config = json.loads((args.model_dir / 'pt_BR-faber-medium.onnx.json').read_text('utf-8'))
    voice = PiperVoice(
        config=PiperConfig.from_dict(config),
        session=ort.InferenceSession(str(args.model_dir / 'pt_BR-faber-medium.onnx'), options,
                                     providers=['CPUExecutionProvider']),
    )
    samples = []
    for item in corpus:
        path = args.output_dir / (item['id'] + '.wav')
        with wave.open(str(path), 'wb') as out:
            voice.synthesize_wav(item['fala'], out)
        with wave.open(str(path), 'rb') as out:
            duration = round(out.getnframes() / out.getframerate(), 3)
        samples.append(dict(id=item['id'], file=path.name, seconds=duration, sha256=sha(path)))
    manifest = dict(engine='Piper 1.3.0', runtime=ort.__version__, voice='pt_BR-faber-medium',
                    revision=REVISION, modelSha256=LOCK['pt_BR-faber-medium.onnx'], seed=2020,
                    Hz=voice.config.sample_rate, samples=samples)
    (args.output_dir / 'samples.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    print(f'{len(samples)} falas fictícias geradas em {args.output_dir}.')


if __name__ == '__main__':
    main()
