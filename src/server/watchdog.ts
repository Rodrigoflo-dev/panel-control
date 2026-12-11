// Vigilante de consumo: cada 30 s mira (con ps, sin IA) qué apps tuyas gastan mucha
// CPU o RAM y te avisa al teléfono con dos botones: "Bajar prioridad" o "Cerrar".
//
// Nunca se acepta un PID o un nombre libre desde fuera: las acciones van contra la
// clave de un grupo que este mismo módulo midió hace un momento.
import { userInfo } from 'node:os';
import { run } from './exec.ts';
import { notify, registerActs } from './push.ts';

const INTERVAL_MS = 30_000;
const CPU_LIMIT = 90; // % de un núcleo, sostenido…
const CPU_SAMPLES = 4; // …durante 4 muestras seguidas (≈ 2 min)
const MEM_LIMIT_MB = 3072; // 3 GB de un solo programa (la Mac tiene 16 GB)
const COOLDOWN_MS = 30 * 60_000; // no repetir el aviso de la misma app antes de 30 min
const MUTE_MS = 3 * 3600_000; // "Ignorar" = 3 h sin avisar de esa app

export type ProcGroup = {
  key: string; // 'app:/Applications/X.app' o 'proc:<pid>'
  name: string;
  kind: 'app' | 'proc';
  cpu: number; // % de un núcleo (100 = un núcleo entero)
  memMB: number;
  low: boolean; // ya tiene la prioridad bajada
  pids: number[];
};

let latest: ProcGroup[] = [];
let sampledAt = 0;
const hot = new Map<string, number>(); // muestras seguidas por encima del límite
const lastAlert = new Map<string, number>();
const muted = new Map<string, number>();

/** Pids del propio panel y sus hijos (voz, etc.): nunca se ofrecen para cerrar. */
function ownTree(rows: { pid: number; ppid: number }[]): Set<number> {
  const own = new Set([process.pid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of rows) if (!own.has(r.pid) && own.has(r.ppid)) (own.add(r.pid), (grew = true));
  }
  return own;
}

async function sample(): Promise<ProcGroup[]> {
  const { stdout } = await run('/bin/ps', ['-U', String(userInfo().uid), '-o', 'pid=,ppid=,pcpu=,rss=,nice=,comm='], { timeout: 5000 });
  const rows = stdout
    .split('\n')
    .map((l) => /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(-?\d+)\s+(.+)$/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), cpu: Number(m[3]), rss: Number(m[4]), nice: Number(m[5]), comm: m[6]!.trim() }));
  const own = ownTree(rows);
  const groups = new Map<string, ProcGroup>();
  for (const r of rows) {
    if (own.has(r.pid)) continue;
    const appIdx = r.comm.indexOf('.app/');
    let key: string;
    let name: string;
    let kind: 'app' | 'proc';
    if (appIdx > 0) {
      const bundle = r.comm.slice(0, appIdx + 4);
      // Solo apps de usuario (no las del sistema como Finder o WindowServer).
      if (bundle.startsWith('/System/Library/')) continue;
      key = `app:${bundle}`;
      name = bundle.slice(bundle.lastIndexOf('/') + 1, -4);
      kind = 'app';
    } else {
      key = `proc:${r.pid}`;
      name = r.comm.slice(r.comm.lastIndexOf('/') + 1);
      kind = 'proc';
    }
    const g = groups.get(key) ?? { key, name, kind, cpu: 0, memMB: 0, low: false, pids: [] };
    g.cpu += r.cpu;
    g.memMB += r.rss / 1024;
    g.pids.push(r.pid);
    if (r.nice > 0) g.low = true;
    groups.set(key, g);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, cpu: Math.round(g.cpu * 10) / 10, memMB: Math.round(g.memMB) }))
    .sort((a, b) => b.cpu - a.cpu || b.memMB - a.memMB);
}

/** Lo último medido, para el panel (sin los pids). */
export function topProcesses(n = 6): { at: number; items: Omit<ProcGroup, 'pids'>[] } {
  return { at: sampledAt, items: latest.slice(0, n).map(({ pids: _p, ...g }) => g) };
}

const quitScript = ['-e', 'on run argv', '-e', 'tell application (item 1 of argv) to quit', '-e', 'end run'];

/** "quit" o "nice" sobre un grupo medido. Devuelve el mensaje para mostrar. */
export async function actOn(key: string, action: 'quit' | 'nice'): Promise<string> {
  const g = latest.find((x) => x.key === key);
  if (!g) throw new Error('Ese programa ya no está en la lista');
  if (action === 'nice') {
    if (g.low) return `${g.name} ya tenía la prioridad baja`;
    // Valor fijo (no suma si se pulsa dos veces). Deshacerlo exige reabrir la app (o sudo).
    await run('/usr/bin/renice', ['10', '-p', ...g.pids.map(String)]).catch(() => undefined);
    return `${g.name}: prioridad bajada`;
  }
  if (g.kind === 'app') {
    // Cierre normal: si tiene algo sin guardar, la app te lo preguntará en la Mac.
    await run('/usr/bin/osascript', [...quitScript, g.name], { timeout: 10_000 });
  } else {
    await run('/bin/kill', ['-TERM', ...g.pids.map(String)]);
  }
  return `${g.name} cerrado`;
}

async function alert(g: ProcGroup, why: string): Promise<void> {
  lastAlert.set(g.key, Date.now());
  const nonce = registerActs(['nice', 'quit', 'mute'], async (action) => {
    if (action === 'mute') {
      muted.set(g.key, Date.now() + MUTE_MS);
      return `No te aviso de ${g.name} en 3 h`;
    }
    return actOn(g.key, action as 'quit' | 'nice');
  }, 20 * 60_000);
  await notify({
    title: `🔥 ${g.name} está gastando mucho`,
    body: `${why}. ¿Lo cierro o le bajo la prioridad?`,
    tag: `hog-${g.key}`,
    url: '/#mac',
    actions: [
      { action: 'nice', title: 'Bajar prioridad' },
      { action: 'quit', title: 'Cerrar' },
    ],
    nonce,
  });
}

async function tick(): Promise<void> {
  try {
    latest = await sample();
    sampledAt = Date.now();
  } catch (err) {
    console.error('[watchdog]', (err as Error).message);
    return;
  }
  const now = Date.now();
  const seen = new Set<string>();
  for (const g of latest) {
    seen.add(g.key);
    const n = g.cpu >= CPU_LIMIT ? (hot.get(g.key) ?? 0) + 1 : 0;
    hot.set(g.key, n);
    if ((muted.get(g.key) ?? 0) > now || now - (lastAlert.get(g.key) ?? 0) < COOLDOWN_MS) continue;
    if (n >= CPU_SAMPLES) await alert(g, `Lleva 2 min usando ${Math.round(g.cpu)} % de CPU`);
    else if (g.memMB >= MEM_LIMIT_MB) await alert(g, `Ocupa ${(g.memMB / 1024).toFixed(1)} GB de RAM`);
  }
  for (const k of hot.keys()) if (!seen.has(k)) hot.delete(k);
}

export function startWatchdog(): void {
  void tick();
  setInterval(() => void tick(), INTERVAL_MS).unref();
}
