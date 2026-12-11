"""Proceso de voz Kokoro para el panel.

Lo arranca src/server/tts.ts y habla por stdin/stdout, una línea JSON por
petición: {"id", "text", "voice", "lang", "out"} -> {"id", "ok", "error"?}.
Escribe el audio (WAV 16 bits) en `out`, que el servidor elige dentro de
data/tts-cache. Solo acepta voces e idiomas de una lista fija.
"""

import json
import sys
from pathlib import Path

import soundfile as sf
from kokoro_onnx import Kokoro

ROOT = Path(__file__).resolve().parent
VOICES = {"af_bella", "af_heart", "af_nicole", "bf_emma", "ef_dora"}
LANGS = {"en-us", "en-gb", "es"}
CACHE = (ROOT.parent / "data" / "tts-cache").resolve()

kokoro = Kokoro(
    str(ROOT / "models" / "kokoro-v1.0.int8.onnx"),
    str(ROOT / "models" / "voices-v1.0.bin"),
)


def handle(req: dict) -> dict:
    text = str(req.get("text", ""))[:400]
    voice = req.get("voice")
    lang = req.get("lang")
    out = Path(str(req.get("out", ""))).resolve()
    if voice not in VOICES or lang not in LANGS:
        return {"ok": False, "error": "voz o idioma no permitidos"}
    if out.parent != CACHE or out.suffix != ".wav":
        return {"ok": False, "error": "ruta de salida no permitida"}
    if not text.strip():
        return {"ok": False, "error": "texto vacío"}
    samples, rate = kokoro.create(text, voice=voice, speed=1.0, lang=lang)
    tmp = out.with_suffix(".tmp.wav")
    sf.write(tmp, samples, rate, subtype="PCM_16")
    tmp.replace(out)
    return {"ok": True}


print(json.dumps({"ready": True}), flush=True)
for line in sys.stdin:
    try:
        req = json.loads(line)
    except json.JSONDecodeError:
        continue
    try:
        res = handle(req)
    except Exception as err:  # noqa: BLE001 - se informa al servidor
        res = {"ok": False, "error": str(err)[:200]}
    res["id"] = req.get("id")
    print(json.dumps(res), flush=True)
