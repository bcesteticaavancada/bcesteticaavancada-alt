# Recursos de voz local da Maya

Na raiz da cópia de homologação, use Python 3.11 ou superior.

```bash
python3 docs/bc-gestao/maya-executiva-lab/voice-assets/prepare.py --model tiny
```

O preparo instala arquivos em `.assets/voice/` para o servidor de homologação servi-los pela própria origem. O primeiro download consulta as origens de distribuição descritas em `manifest.lock.json`. Cada arquivo é conferido por tamanho e SHA-256 antes que o manifesto da instalação o anuncie. Executar novamente o comando verifica e reutiliza os bytes existentes. A preparação pode ser feita antes de qualquer captação de áudio.

Para o comparativo de engenharia, use `--model both`. Isso disponibiliza dois conjuntos de arquivos no disco do laboratório, e o worker escolhe um conjunto por sessão. A pasta `licenses/` na instalação inclui os créditos e avisos que acompanham os artefatos.

| Recurso | Origem e licença | Bytes de inferência |
| --- | --- | ---: |
| Bibliotecas compartilhadas | Transformers.js 3.8.1 (Apache-2.0) com ONNX Runtime Web 1.22.0-dev.20250409-89f8206ba4 (MIT) | 22.528.676 |
| Whisper Tiny multilíngue Q8 | Xenova/whisper-tiny, revisão 5332fcc35e32a33b86612b9a57a89be7906102b1 | 43.622.127 |
| Whisper Base multilíngue Q8 | Xenova/whisper-base, revisão 64da57285918e20ea79ea5c88eed7197933abaa8 | 79.677.901 |

As fichas das duas conversões ONNX indicam Apache-2.0. A distribuição original de Whisper declara MIT para o código e os pesos. Essas licenças permitem uso comercial sob suas condições de atribuição, avisos e redistribuição. O instalador inclui a licença original, a do runtime, os avisos de terceiros do ONNX Runtime e ambas as fichas do modelo. As revisões, URLs exatas e hashes dos avisos constam do manifesto.

Fontes: [Transformers.js](https://github.com/huggingface/transformers.js/tree/2ec882e739e4cb461f8d440d4d7394cbf5372429), [ONNX Runtime](https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@89f8206ba4f1c22c39e0297fb55272e8ce8cd7d0/LICENSE), [Whisper upstream](https://github.com/openai/whisper/tree/31243bad24cc746f07d4c8bfdd2d974872cb1803), [Tiny convertido](https://huggingface.co/Xenova/whisper-tiny/tree/5332fcc35e32a33b86612b9a57a89be7906102b1), [Base convertido](https://huggingface.co/Xenova/whisper-base/tree/64da57285918e20ea79ea5c88eed7197933abaa8) e [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0).
