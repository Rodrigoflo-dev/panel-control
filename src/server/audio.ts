// Sonido por app y salida de audio: habla con el ayudante nativo panel-audio
// (audio/panel-audio.swift, se compila con `npm run audio:build`).
// Solo acepta salidas y apps que el propio ayudante listó.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DATA_DIR } from './store.ts';

export const AUDIO_BIN = join(homedir(), 'Library/Application Support/panel-control/panel-audio');
const GAINS_FILE = join(DATA_DIR, 'audio-gains.json');

export type AudioDevice = { uid: string; name: string; kind: string; default: boolean };
export type AudioApp = { key: string; name: string; playing: boolean; gain: number; active: boolean; level: number };
export type AudioState = { available: boolean; devices: AudioDevice[]; apps: AudioApp[]; permission: boolean; error?: string };

let child: ChildProcessWithoutNullStreams | null = null;
let seq = 0;
const waiting = new Map<number, (r: Record<string, unknown>) => void>();
let gains: Record<string, number> = {};
let last: AudioState | null = null;
let restartDelay = 2000;

async function loadGains(): Promise<void> {
  try {
    const j = JSON.parse(await readFile(GAINS_FILE, 'utf8')) as Record<string, unknown>;
    gains = Object.fromEntries(Object.entries(j).filter(([k, v]) => typeof v === 'number' && v >= 0 && v <= 2 && k.length < 600)) as Record<string, number>;
  } catch {
    gains = {};
  }
}

const saveGains = () => writeFile(GAINS_FILE, JSON.stringify(gains), { mode: 0o600 });

function launch(): void {
  if (!existsSync(AUDIO_BIN)) return;
  const c = spawn(AUDIO_BIN, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  child = c;
  createInterface({ input: c.stdout }).on('line', (line) => {
    try {
      const msg = JSON.parse(line) as Record<string, unknown>;
      const done = waiting.get(Number(msg.id));
      waiting.delete(Number(msg.id));
      done?.(msg);
    } catch {
      /* línea rara: se ignora */
    }
  });
  c.stderr.resume();
  c.on('spawn', () => {
    restartDelay = 2000;
    // Devuelve a cada app el volumen que tenía guardado.
    for (const [key, gain] of Object.entries(gains)) void send({ cmd: 'gain', key, gain }).catch(() => undefined);
  });
  c.on('exit', () => {
    child = null;
    for (const done of waiting.values()) done({ ok: false, error: 'El ayudante de audio se cerró' });
    waiting.clear();
    setTimeout(launch, restartDelay);
    restartDelay = Math.min(restartDelay * 2, 60_000);
  });
}

function send(req: Record<string, unknown>): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    if (!child) return reject(new Error('El ayudante de audio no está instalado'));
    const id = ++seq;
    const t = setTimeout(() => {
      waiting.delete(id);
      reject(new Error('El ayudante de audio no respondió'));
    }, 5000);
    waiting.set(id, (r) => {
      clearTimeout(t);
      resolve(r);
    });
    child.stdin.write(`${JSON.stringify({ ...req, id })}\n`);
  });
}

function toState(r: Record<string, unknown>): AudioState {
  const devices = ((Array.isArray(r.devices) ? r.devices : []) as AudioDevice[]).sort((a, b) => Number(b.default) - Number(a.default));
  const all = (Array.isArray(r.apps) ? r.apps : []) as AudioApp[];
  // Apps de verdad (o que suenan, o que ya tienen volumen): fuera los demonios del sistema.
  const apps = all
    .filter((a) => a.key.startsWith('app:') || a.playing || a.gain !== 1)
    .filter((a) => !/\/(CoreServices|PrivateFrameworks)\//.test(a.key) || a.playing)
    .sort((a, b) => Number(b.playing) - Number(a.playing) || Number(b.gain !== 1) - Number(a.gain !== 1) || a.name.localeCompare(b.name, 'es'));
  last = { available: true, devices, apps, permission: r.permission !== false, ...(typeof r.error === 'string' ? { error: r.error } : {}) };
  return last;
}

export async function audioState(): Promise<AudioState> {
  if (!child) return { available: false, devices: [], apps: [], permission: true };
  return toState(await send({ cmd: 'state' }));
}

export async function setOutput(uid: string): Promise<AudioState> {
  const known = last ?? (await audioState());
  if (!known.devices.some((d) => d.uid === uid)) throw new Error('Esa salida no está en la lista');
  const r = await send({ cmd: 'output', uid });
  if (r.ok === false) throw new Error(String(r.error ?? 'No se pudo'));
  return toState(r);
}

/** percent: 0–200 (100 = normal). */
export async function setAppVolume(key: string, percent: number): Promise<AudioState> {
  const known = last ?? (await audioState());
  if (!known.apps.some((a) => a.key === key) && !(key in gains)) throw new Error('Esa app no está en la lista');
  const gain = Math.round(Math.min(200, Math.max(0, percent))) / 100;
  const r = await send({ cmd: 'gain', key, gain });
  if (r.ok === false) throw new Error(String(r.error ?? 'No se pudo'));
  if (gain === 1) delete gains[key];
  else gains[key] = gain;
  await saveGains();
  return toState(r);
}

export async function startAudio(): Promise<void> {
  await loadGains();
  launch();
}
