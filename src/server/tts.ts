// Voz neuronal Kokoro (local, gratis) generada en la Mac.
// Un proceso de Python (tts/worker.py) mantiene el modelo cargado; se arranca
// al primer uso y se cierra tras 5 min sin peticiones. Voces e idiomas: lista
// fija. Los audios se guardan en caché por texto (las frases se repiten).
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, sha256Hex } from './store.ts';

const TTS_DIR = fileURLToPath(new URL('../../tts/', import.meta.url));
const PYTHON = join(TTS_DIR, '.venv', 'bin', 'python');
const CACHE_DIR = join(DATA_DIR, 'tts-cache');
const MAX_CACHE = 300;
const IDLE_MS = 5 * 60_000;
const TIMEOUT_MS = 30_000;

export const TTS_VOICES = { bella: 'af_bella', heart: 'af_heart', nicole: 'af_nicole', emma: 'bf_emma', dora: 'ef_dora' } as const;
export type TtsVoice = keyof typeof TTS_VOICES;
export const TTS_LANGS = { en: 'en-us', es: 'es' } as const;
export type TtsLang = keyof typeof TTS_LANGS;

export const ttsAvailable = () => existsSync(PYTHON) && existsSync(join(TTS_DIR, 'models', 'voices-v1.0.bin'));

type Pending = { resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout };
let worker: ChildProcessWithoutNullStreams | null = null;
let ready: Promise<void> | null = null;
let idleTimer: NodeJS.Timeout | undefined;
let nextId = 1;
const pending = new Map<number, Pending>();

function startWorker(): Promise<void> {
  const child = spawn(PYTHON, ['-I', join(TTS_DIR, 'worker.py')], { cwd: TTS_DIR, stdio: ['pipe', 'pipe', 'pipe'] });
  worker = child;
  child.stderr.on('data', () => {}); // avisos de onnxruntime: se ignoran
  const failAll = (err: Error) => {
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      p.reject(err);
      pending.delete(id);
    }
  };
  child.on('exit', () => {
    if (worker === child) {
      worker = null;
      ready = null;
    }
    failAll(new Error('el proceso de voz se cerró'));
  });
  return new Promise((resolve, reject) => {
    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      let msg: { ready?: boolean; id?: number; ok?: boolean; error?: string };
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.ready) return resolve();
      const p = msg.id != null ? pending.get(msg.id) : undefined;
      if (!p) return;
      pending.delete(msg.id!);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve();
      else p.reject(new Error(msg.error ?? 'error de voz'));
    });
    child.on('error', reject);
    child.on('exit', () => reject(new Error('el proceso de voz no arrancó')));
  });
}

function touchIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    worker?.kill();
    worker = null;
    ready = null;
  }, IDLE_MS);
  idleTimer.unref();
}

async function pruneCache() {
  const files = (await readdir(CACHE_DIR)).filter((f) => f.endsWith('.wav'));
  if (files.length <= MAX_CACHE) return;
  const withTime = await Promise.all(
    files.map(async (f) => ({ f, t: (await stat(join(CACHE_DIR, f))).mtimeMs })),
  );
  withTime.sort((a, b) => a.t - b.t);
  await Promise.all(withTime.slice(0, files.length - MAX_CACHE).map(({ f }) => rm(join(CACHE_DIR, f), { force: true })));
}

/** Devuelve el audio WAV de `text` con la voz y el idioma dados. */
export async function speak(text: string, voice: TtsVoice, lang: TtsLang): Promise<Buffer> {
  await mkdir(CACHE_DIR, { recursive: true, mode: 0o700 });
  const out = join(CACHE_DIR, `${sha256Hex(`${voice}|${lang}|${text}`)}.wav`);
  if (existsSync(out)) return readFile(out);

  ready ??= startWorker();
  await ready;
  touchIdle();
  const id = nextId++;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('la voz tardó demasiado'));
    }, TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    worker!.stdin.write(`${JSON.stringify({ id, text, voice: TTS_VOICES[voice], lang: TTS_LANGS[lang], out })}\n`);
  });
  void pruneCache().catch(() => {});
  return readFile(out);
}
