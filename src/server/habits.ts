// Registro de hábitos: cada minuto, qué app tienes al frente (solo si estás
// usando la Mac). Sin IA, sin red: una línea en data/habits.jsonl.
import { appendFile, readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR } from './store.ts';
import { getFrontApp, getIdleSeconds, MAC_APPS, PROCESS_TO_APP, type MacAppId } from './mac.ts';

const FILE = join(DATA_DIR, 'habits.jsonl');
const EVERY_MS = 60_000;
const IDLE_LIMIT_S = 300; // más de 5 min sin tocar nada = no cuenta
const WINDOW_DAYS = 30;

type Sample = { t: number; app: string };
let samples: Sample[] = [];
let loaded = false;

async function load(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const cutoff = Date.now() - WINDOW_DAYS * 86_400_000;
    samples = (await readFile(FILE, 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l) as Sample;
        } catch {
          return null;
        }
      })
      .filter((s): s is Sample => !!s && s.t >= cutoff);
  } catch {
    samples = [];
  }
}

async function sample(): Promise<void> {
  try {
    if ((await getIdleSeconds()) > IDLE_LIMIT_S) return;
    const app = await getFrontApp();
    if (!app) return;
    const s = { t: Date.now(), app };
    samples.push(s);
    await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
    await appendFile(FILE, `${JSON.stringify(s)}\n`, { mode: 0o600 });
  } catch {
    /* una muestra perdida no importa */
  }
}

export async function startHabits(): Promise<void> {
  await load();
  setInterval(() => void sample(), EVERY_MS).unref();
}

/** Minutos por app, totales y en la franja horaria actual (±1 h). */
export async function habitsSummary() {
  await load();
  const cutoff = Date.now() - WINDOW_DAYS * 86_400_000;
  const hour = new Date().getHours();
  const inWindow = (t: number) => {
    const h = new Date(t).getHours();
    return Math.min(Math.abs(h - hour), 24 - Math.abs(h - hour)) <= 1;
  };
  const total = new Map<string, number>();
  const now = new Map<string, number>();
  for (const s of samples) {
    if (s.t < cutoff) continue;
    total.set(s.app, (total.get(s.app) ?? 0) + 1);
    if (inWindow(s.t)) now.set(s.app, (now.get(s.app) ?? 0) + 1);
  }
  const top = [...total.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  // Sugerencias: solo apps de la lista fija (las que el panel puede abrir).
  const suggest: MacAppId[] = [];
  for (const [app] of [...now.entries()].sort((a, b) => b[1] - a[1])) {
    const id = PROCESS_TO_APP[app];
    if (id && !suggest.includes(id)) suggest.push(id);
    if (suggest.length === 4) break;
  }
  return {
    days: WINDOW_DAYS,
    samples: samples.length,
    top: top.map(([app, minutes]) => ({ app, minutes, appId: PROCESS_TO_APP[app] ?? null })),
    suggest: suggest.map((id) => ({ id, label: MAC_APPS[id].label })),
  };
}
