"""Generate the fixed, fictional benchmark voices on this machine, offline.
Install the test dependency espeakng-loader==0.2.4 and run generate.py OUT_DIR.
"""
import ctypes as c
import hashlib
import json
import sys
import wave
from importlib.metadata import version
from pathlib import Path

import espeakng_loader

if version("espeakng-loader") != "0.2.4":
    sys.exit("Use espeakng-loader==0.2.4.")
dest = Path(sys.argv[1])
dest.mkdir(parents=True, exist_ok=True)
corpus = json.loads(Path(__file__).with_name("corpus.json").read_text("utf-8"))
lib = espeakng_loader.load_library()
lib.espeak_Info.argtypes = [c.c_void_p]
lib.espeak_Info.restype = c.c_char_p
engine_version = lib.espeak_Info(None).decode()
if engine_version != "1.52.0":
    sys.exit("Este ensaio usa eSpeak-NG 1.52.0.")
lib.espeak_Initialize.argtypes = [c.c_int, c.c_int, c.c_char_p, c.c_int]
rate = lib.espeak_Initialize(2, 0, espeakng_loader.get_data_path().encode(), 0)
if rate <= 0:
    sys.exit("Falha ao abrir vozes locais.")
lib.espeak_SetVoiceByName.argtypes = [c.c_char_p]
if lib.espeak_SetVoiceByName(b"pt-br") != 0 or lib.espeak_SetParameter(1, 145, 0) != 0:
    sys.exit("Voz pt-BR ou velocidade indisponível.")
callback_type = c.CFUNCTYPE(c.c_int, c.POINTER(c.c_short), c.c_int, c.c_void_p)
lib.espeak_SetSynthCallback.argtypes = [callback_type]
lib.espeak_Synth.argtypes = [c.c_void_p, c.c_size_t, c.c_uint, c.c_int, c.c_uint, c.c_uint, c.c_void_p, c.c_void_p]
chunks = []

@callback_type
def receive(pcm, length, _events):
    if pcm and length:
        chunks.append(c.string_at(pcm, length * 2))
    return 0

lib.espeak_SetSynthCallback(receive)
samples = []
for item in corpus:
    chunks.clear()
    speech = item["fala"].encode("utf-8") + b"\0"
    if lib.espeak_Synth(speech, len(speech), 0, 1, 0, 1 | 0x1000, None, None) != 0:
        sys.exit("Falha na síntese da amostra " + item["id"])
    pcm = b"".join(chunks)
    if not pcm:
        sys.exit("Amostra vazia.")
    path = dest / (item["id"] + ".wav")
    with wave.open(str(path), "wb") as wav:
        wav.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        wav.writeframes(pcm)
    samples.append({"id":item["id"],"file":path.name,"seconds":round(len(pcm)/(2*rate),3),
                    "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
lib.espeak_Terminate()
(dest / "samples.json").write_text(json.dumps({"engine":"eSpeak-NG "+engine_version, "voice":"pt-br",
    "rateWordsPerMinute":145,"Hz":rate,"samples":samples},ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
print(f"{len(samples)} amostras fictícias a {rate} Hz.")
