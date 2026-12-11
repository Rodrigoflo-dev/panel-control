"""Genera muestras de voces Kokoro para la página /voces.html (uso único)."""
import subprocess, sys, time
from pathlib import Path
import soundfile as sf
from kokoro_onnx import Kokoro

ROOT = Path(__file__).resolve().parent
OUT = ROOT.parent / "web" / "public" / "voces"
k = Kokoro(str(ROOT / "models" / "kokoro-v1.0.int8.onnx"), str(ROOT / "models" / "voices-v1.0.bin"))
print("voces:", ",".join(sorted(k.get_voices())))

EN = "Hey there! I checked your Mac and everything looks good. Now get back to work, okay? I'm watching you."
ES = "¡Hola! Ya revisé tu Mac y todo está en orden. Ahora sí, ponte a trabajar, ¿eh? Yo te vigilo."
JA = "こんにちは!マックは全部大丈夫だよ。さあ、お仕事がんばってね!"

MUESTRAS = [
    ("af_heart", EN, "en-us"), ("af_bella", EN, "en-us"), ("af_nicole", EN, "en-us"),
    ("af_sky", EN, "en-us"), ("af_nova", EN, "en-us"), ("af_jessica", EN, "en-us"),
    ("af_river", EN, "en-us"), ("bf_emma", EN, "en-gb"), ("bf_isabella", EN, "en-gb"),
    ("bf_alice", EN, "en-gb"),
    ("ef_dora", ES, "es"), ("af_heart", ES, "es"), ("af_bella", ES, "es"), ("af_nicole", ES, "es"),
    ("jf_alpha", JA, "ja"), ("jf_nezumi", JA, "ja"),
]
for voice, text, lang in MUESTRAS:
    t = time.time()
    samples, sr = k.create(text, voice=voice, speed=1.0, lang=lang)
    wav = ROOT / "tmp.wav"
    sf.write(wav, samples, sr)
    name = f"k-{voice}-{lang[:2]}"
    subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", "-b", "64000", str(wav), str(OUT / f"{name}.m4a")], check=True)
    print(f"{name}: {time.time() - t:.1f}s para {len(samples) / sr:.1f}s de audio")
(ROOT / "tmp.wav").unlink(missing_ok=True)
