// Lecturas y acciones de la Mac con herramientas que ya trae macOS.
import { spawn, type ChildProcess } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { cpus, freemem, hostname, loadavg, totalmem, tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { osascript, run, toSmallJpeg } from './exec.ts';

// ---------- Apps permitidas (lista fija) ----------
export const MAC_APPS = {
  discord: { label: 'Discord', name: 'Discord' },
  vscode: { label: 'VS Code', name: 'Visual Studio Code' },
  terminal: { label: 'Terminal', name: 'Terminal' },
  safari: { label: 'Safari', name: 'Safari' },
  whatsapp: { label: 'WhatsApp', name: 'WhatsApp' },
  chrome: { label: 'Chrome', name: 'Google Chrome' },
  music: { label: 'Apple Music', name: 'Music' },
  obs: { label: 'OBS', name: 'OBS' },
} as const;
export type MacAppId = keyof typeof MAC_APPS;

// Nombre que da lsappinfo -> id de la lista (para sugerencias por hábitos).
export const PROCESS_TO_APP: Record<string, MacAppId> = {
  Discord: 'discord',
  Code: 'vscode',
  'Visual Studio Code': 'vscode',
  Terminal: 'terminal',
  Safari: 'safari',
  WhatsApp: 'whatsapp',
  'Google Chrome': 'chrome',
  Music: 'music',
  Música: 'music',
  OBS: 'obs',
};

export async function openApp(id: MacAppId): Promise<void> {
  await run('/usr/bin/open', ['-a', MAC_APPS[id].name]);
}

export async function quitApp(id: MacAppId): Promise<void> {
  // El nombre viene de la lista fija, nunca del cliente.
  await osascript(`tell application ${JSON.stringify(MAC_APPS[id].name)} to quit`);
}

export async function openInApp(app: MacAppId, path: string): Promise<void> {
  await run('/usr/bin/open', ['-a', MAC_APPS[app].name, path]);
}

// ---------- Proyectos (lista fija) ----------
export const PROJECTS = {
  'proyecto-a': {
    label: 'Proyecto A',
    path: '/Users/tu-usuario/proyectos/proyecto-a',
  },
  'proyecto-b': {
    label: 'Proyecto B',
    path: '/Users/tu-usuario/proyectos/proyecto-b',
  },
} as const;
export type ProjectId = keyof typeof PROJECTS;

// ---------- Volumen ----------
export async function getVolume(): Promise<{ volume: number; muted: boolean }> {
  const { stdout } = await osascript('get volume settings');
  const volume = Number(/output volume:(\d+)/.exec(stdout)?.[1] ?? 0);
  const muted = /output muted:true/.test(stdout);
  return { volume, muted };
}

export async function setVolume(level: number): Promise<void> {
  const v = Math.max(0, Math.min(100, Math.round(level)));
  await osascript(`set volume output volume ${v} without output muted`);
}

export async function setMuted(muted: boolean): Promise<void> {
  await osascript(`set volume ${muted ? 'with' : 'without'} output muted`);
}

// ---------- Batería ----------
export type Battery = { percent: number | null; charging: boolean; source: string; remaining: string | null };

export async function getBattery(): Promise<Battery> {
  const { stdout } = await run('/usr/bin/pmset', ['-g', 'batt']);
  const percent = /(\d+)%/.exec(stdout)?.[1];
  const source = /'(.+?)'/.exec(stdout)?.[1] ?? 'desconocido';
  const state = /\d+%;\s*([^;]+);/.exec(stdout)?.[1]?.trim() ?? '';
  const remaining = /(\d+:\d+) remaining/.exec(stdout)?.[1] ?? null;
  return {
    percent: percent ? Number(percent) : null,
    charging: state === 'charging' || state === 'charged' || state === 'finishing charge',
    source: source === 'AC Power' ? 'corriente' : source === 'Battery Power' ? 'batería' : source,
    remaining,
  };
}

// ---------- CPU (muestreo entre lecturas, sin procesos extra) ----------
let lastCpu = cpus().map((c) => c.times);
export function getCpuPercent(): number {
  const now = cpus().map((c) => c.times);
  let idle = 0;
  let total = 0;
  now.forEach((t, i) => {
    const p = lastCpu[i] ?? t;
    const d = (k: keyof typeof t) => t[k] - p[k];
    const sum = d('user') + d('nice') + d('sys') + d('idle') + d('irq');
    idle += d('idle');
    total += sum;
  });
  lastCpu = now;
  return total > 0 ? Math.round((1 - idle / total) * 100) : 0;
}

// ---------- Memoria (vm_stat: libre + inactiva + purgable cuentan como disponibles) ----------
export async function getMemory(): Promise<{ usedGB: number; totalGB: number; percent: number }> {
  const total = totalmem();
  let available = freemem();
  try {
    const { stdout } = await run('/usr/bin/vm_stat', []);
    const pageSize = Number(/page size of (\d+)/.exec(stdout)?.[1] ?? 16384);
    const pages = (label: string) =>
      Number(new RegExp(`${label}:\\s+(\\d+)`).exec(stdout)?.[1] ?? 0);
    available = (pages('Pages free') + pages('Pages inactive') + pages('Pages purgeable')) * pageSize;
  } catch {
    /* si falla vm_stat, usamos freemem */
  }
  const used = Math.max(0, total - available);
  const gb = (b: number) => Math.round((b / 1024 ** 3) * 10) / 10;
  return { usedGB: gb(used), totalGB: gb(total), percent: Math.round((used / total) * 100) };
}

// ---------- App al frente e inactividad ----------
export async function getFrontApp(): Promise<string | null> {
  try {
    const { stdout: asn } = await run('/usr/bin/lsappinfo', ['front'], { timeout: 3000 });
    const { stdout } = await run('/usr/bin/lsappinfo', ['info', '-only', 'name', asn.trim()], {
      timeout: 3000,
    });
    return /"LSDisplayName"="(.+?)"/.exec(stdout)?.[1] ?? /"(.+?)"/.exec(stdout)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** Segundos desde la última tecla o movimiento del ratón. */
export async function getIdleSeconds(): Promise<number> {
  const { stdout } = await run('/usr/sbin/ioreg', ['-c', 'IOHIDSystem', '-d', '4'], { timeout: 3000 });
  const ns = /"HIDIdleTime" = (\d+)/.exec(stdout)?.[1];
  return ns ? Math.floor(Number(ns) / 1e9) : 0;
}

// ---------- Pantalla y energía ----------
export const sleepDisplay = () => run('/usr/bin/pmset', ['displaysleepnow']).then(() => undefined);
export const wakeDisplay = () =>
  run('/usr/bin/caffeinate', ['-u', '-t', '2'], { timeout: 5000 }).then(() => undefined);
export const sleepMac = () => run('/usr/bin/pmset', ['sleepnow']).then(() => undefined);
export const restartMac = () =>
  osascript('tell application "System Events" to restart').then(() => undefined);
export const shutdownMac = () =>
  osascript('tell application "System Events" to shut down').then(() => undefined);

// "Mantener despierta": caffeinate mientras esté activo.
let caffeinate: ChildProcess | null = null;
export function setKeepAwake(on: boolean): void {
  if (on && !caffeinate) {
    caffeinate = spawn('/usr/bin/caffeinate', ['-di'], { stdio: 'ignore' });
    caffeinate.on('exit', () => {
      caffeinate = null;
    });
  } else if (!on && caffeinate) {
    caffeinate.kill();
    caffeinate = null;
  }
}
export const isKeepAwake = () => caffeinate !== null;
process.on('exit', () => caffeinate?.kill());

// ---------- Música (Apple Music) ----------
export async function musicCommand(cmd: 'play' | 'playpause' | 'next track' | 'previous track'): Promise<void> {
  // "play" abre Apple Music si no está abierta y sigue con lo último que sonaba.
  if (cmd === 'play') await run('/usr/bin/open', ['-a', 'Music']);
  await osascript(`tell application "Music" to ${cmd}`);
}

export type QueueItem = { index: number; name: string; artist: string };
export type NowPlaying = {
  state: 'playing' | 'paused' | 'stopped';
  track: string;
  artist: string;
  album: string;
  duration: number;
  position: number;
  shuffle: boolean;
  playlist: string;
  /** Las 5 siguientes de la playlist en su orden (con aleatorio puede variar). */
  upNext: QueueItem[];
  /** Cambia con la canción: sirve para pedir la portada solo cuando hace falta. */
  key: string;
} | null;

// Separadores de control ASCII: no aparecen en nombres de canciones.
const US = String.fromCharCode(31);
const RS = String.fromCharCode(30);
const NOW_PLAYING_SCRIPT = `
set US to ASCII character 31
set RS to ASCII character 30
tell application "Music"
  set s to player state as text
  if s is "stopped" then return s
  set t to current track
  set o to s & US & (name of t) & US & (artist of t) & US & (album of t) & US & (duration of t) & US & player position & US & shuffle enabled
  try
    set p to current playlist
    set o to o & US & (name of p)
    set i to index of t
    set n to count of tracks of p
    repeat with k from (i + 1) to (i + 5)
      if k > n then exit repeat
      set q to track k of p
      set o to o & RS & k & US & (name of q) & US & (artist of q)
    end repeat
  on error
    set o to o & US & ""
  end try
  return o
end tell`;

/** Qué suena y qué sigue. No abre Apple Music: si no está abierta devuelve null. */
export async function nowPlaying(): Promise<NowPlaying> {
  try {
    await run('/usr/bin/pgrep', ['-x', 'Music'], { timeout: 2000 });
  } catch {
    return null; // Apple Music cerrada
  }
  try {
    const { stdout } = await run('/usr/bin/osascript', ['-e', NOW_PLAYING_SCRIPT], { timeout: 5000 });
    const [head = '', ...queue] = stdout.replace(/\n$/, '').split(RS);
    const [state = 'stopped', track = '', artist = '', album = '', dur = '0', pos = '0', shuffle = 'false', playlist = ''] = head.split(US);
    const num = (x: string) => Math.round(Number(x.replace(',', '.')) || 0);
    return {
      state: (['playing', 'paused'].includes(state) ? state : 'stopped') as 'playing' | 'paused' | 'stopped',
      track,
      artist,
      album,
      duration: num(dur),
      position: num(pos),
      shuffle: shuffle === 'true',
      playlist,
      upNext: queue.map((q) => {
        const [i = '0', name = '', a = ''] = q.split(US);
        return { index: Number(i), name, artist: a };
      }),
      key: `${track}${US}${artist}${US}${album}`,
    };
  } catch {
    return null; // sin permiso de Automatización todavía
  }
}

// Portada de la canción actual (JPEG reducido), cacheada por canción.
let artCache: { key: string; img: Buffer | null } | null = null;
export async function musicArtwork(): Promise<Buffer | null> {
  const np = await nowPlaying();
  if (!np || np.state === 'stopped') return null;
  if (artCache?.key === np.key) return artCache.img;
  const file = join(tmpdir(), `panel-art-${randomUUID()}`);
  let img: Buffer | null = null;
  try {
    await run(
      '/usr/bin/osascript',
      [
        '-e', 'on run argv',
        '-e', 'tell application "Music" to set d to raw data of artwork 1 of current track',
        '-e', 'set fh to open for access (POSIX file (item 1 of argv)) with write permission',
        '-e', 'set eof fh to 0',
        '-e', 'write d to fh',
        '-e', 'close access fh',
        '-e', 'end run',
        file,
      ],
      { timeout: 8000 },
    );
    img = await toSmallJpeg(await readFile(file), 400);
  } catch {
    img = null; // canción sin portada
  } finally {
    await rm(file, { force: true });
  }
  artCache = { key: np.key, img };
  return img;
}

export async function setShuffle(on: boolean): Promise<void> {
  await osascript(`tell application "Music" to set shuffle enabled to ${on ? 'true' : 'false'}`);
}

/** Pone la canción n de la playlist actual (n validado como entero por la acción). */
export async function playPlaylistIndex(n: number): Promise<void> {
  if (!Number.isInteger(n) || n < 1 || n > 100_000) throw new Error('Número de canción no válido');
  await osascript(`tell application "Music" to play track ${n} of current playlist`);
}

// ---------- Portapapeles ----------
export async function setClipboard(text: string): Promise<void> {
  await run('/usr/bin/pbcopy', [], { input: text, env: { LANG: 'en_US.UTF-8' } });
}

// ---------- Captura ----------
export async function screenshotMac(): Promise<Buffer> {
  const file = join(tmpdir(), `panel-${randomUUID()}.jpg`);
  try {
    // -x sin sonido, -t jpg para que pese menos en el teléfono.
    await run('/usr/sbin/screencapture', ['-x', '-t', 'jpg', file], { timeout: 15_000 });
    return await toSmallJpeg(await readFile(file), 2000);
  } finally {
    await rm(file, { force: true });
  }
}

// ---------- Resumen (cacheado 3 s: varios teléfonos no multiplican el trabajo) ----------
let statusCache: { at: number; value: Promise<Awaited<ReturnType<typeof readMacStatus>>> } | null = null;
export function macStatus() {
  if (!statusCache || Date.now() - statusCache.at > 3000) {
    statusCache = { at: Date.now(), value: readMacStatus() };
  }
  return statusCache.value;
}

async function readMacStatus() {
  const [battery, volume, memory, frontApp, idle, music] = await Promise.all([
    getBattery().catch(() => null),
    getVolume().catch(() => null),
    getMemory(),
    getFrontApp(),
    getIdleSeconds().catch(() => 0),
    nowPlaying(),
  ]);
  return {
    music,
    name: hostname().replace(/\.local$/, ''),
    battery,
    volume,
    memory,
    cpu: getCpuPercent(),
    load: loadavg()[0],
    frontApp,
    idleSeconds: idle,
    keepAwake: isKeepAwake(),
  };
}
