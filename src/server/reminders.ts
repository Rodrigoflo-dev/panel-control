// Temporizadores y agenda. Viven en la Mac (data/reminders.json) para que el aviso
// llegue al teléfono aunque tenga la pantalla apagada o el panel cerrado.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { run } from './exec.ts';
import { notify, registerActs } from './push.ts';
import { DATA_DIR } from './store.ts';

const FILE = `${DATA_DIR}reminders.json`;
const MAX_ITEMS = 300;
const KEEP_DONE_MS = 2 * 24 * 3600_000; // lo ya avisado se guarda 2 días y se borra

export type Reminder = {
  id: string;
  kind: 'timer' | 'note';
  text: string; // etiqueta del temporizador o el apunte
  at: number; // ms desde epoch: fin del temporizador o hora del apunte
  remind: number; // minutos de aviso previo (solo apuntes; 0 = solo a la hora)
  pre: boolean; // aviso previo ya enviado
  done: boolean; // aviso a la hora ya enviado
  createdAt: string;
};

let items: Reminder[] = [];
let loaded = false;

async function load(): Promise<void> {
  if (loaded) return;
  try {
    const v = JSON.parse(await readFile(FILE, 'utf8')) as Reminder[];
    items = Array.isArray(v) ? v : [];
  } catch {
    items = [];
  }
  loaded = true;
}
async function save(): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${FILE}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(items, null, 2), { mode: 0o600 });
  await rename(tmp, FILE);
}

export async function listReminders(): Promise<Reminder[]> {
  await load();
  return [...items].sort((a, b) => a.at - b.at);
}

export async function addReminder(r: { kind: 'timer' | 'note'; text: string; at: number; remind?: number }): Promise<Reminder> {
  await load();
  if (items.filter((x) => !x.done).length >= MAX_ITEMS) throw new Error('Demasiados pendientes');
  const item: Reminder = {
    id: randomUUID(),
    kind: r.kind,
    text: r.text.trim().slice(0, 200),
    at: r.at,
    remind: r.kind === 'note' ? (r.remind ?? 0) : 0,
    pre: false,
    done: false,
    createdAt: new Date().toISOString(),
  };
  // Si la hora del aviso previo ya pasó, no mandarlo.
  if (item.remind && item.at - item.remind * 60_000 <= Date.now()) item.pre = true;
  items.push(item);
  await save();
  return item;
}

export async function removeReminder(id: string): Promise<boolean> {
  await load();
  const before = items.length;
  items = items.filter((x) => x.id !== id);
  if (items.length === before) return false;
  await save();
  return true;
}

async function snooze(id: string, minutes: number): Promise<string> {
  const r = items.find((x) => x.id === id);
  if (!r) return 'Ya no existe';
  r.at = Date.now() + minutes * 60_000;
  r.done = false;
  r.pre = true;
  await save();
  return `Te aviso otra vez en ${minutes} min`;
}

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('es', { hour: 'numeric', minute: '2-digit', hour12: true });

async function fire(r: Reminder, early: boolean): Promise<void> {
  if (r.kind === 'timer') {
    // También suena en la Mac, por si estás frente a ella.
    run('/usr/bin/afplay', ['/System/Library/Sounds/Glass.aiff']).catch(() => undefined);
    await notify({
      title: '⏰ Se acabó el tiempo',
      body: r.text || 'Tu temporizador terminó.',
      tag: `rem-${r.id}`,
      url: '/#agenda',
      sticky: true,
      actions: [{ action: 'snooze', title: '+5 min' }],
      nonce: registerActs(['snooze'], () => snooze(r.id, 5)),
    });
    return;
  }
  if (early) {
    await notify({
      title: `🗓️ En ${r.remind >= 60 ? `${r.remind / 60} h` : `${r.remind} min`}`,
      body: `${r.text} · ${hhmm(r.at)}`,
      tag: `rem-${r.id}`,
      url: '/#agenda',
    });
    return;
  }
  await notify({
    title: '🗓️ Es hora',
    body: r.text,
    tag: `rem-${r.id}`,
    url: '/#agenda',
    sticky: true,
    actions: [{ action: 'snooze', title: 'Posponer 10 min' }],
    nonce: registerActs(['snooze'], () => snooze(r.id, 10)),
  });
}

let busy = false;
async function tick(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const now = Date.now();
    let changed = false;
    for (const r of items) {
      if (r.done) continue;
      if (!r.pre && r.remind && now >= r.at - r.remind * 60_000 && now < r.at) {
        r.pre = true;
        changed = true;
        await fire(r, true);
      }
      if (now >= r.at) {
        r.done = true;
        r.pre = true;
        changed = true;
        // Si la Mac estuvo dormida y el aviso es muy viejo, no molestar con él.
        if (now - r.at < 6 * 3600_000) await fire(r, false);
      }
    }
    const keep = items.filter((r) => !r.done || now - r.at < KEEP_DONE_MS);
    if (keep.length !== items.length) {
      items = keep;
      changed = true;
    }
    if (changed) await save();
  } catch (err) {
    console.error('[reminders]', (err as Error).message);
  } finally {
    busy = false;
  }
}

export async function startReminders(): Promise<void> {
  await load();
  setInterval(() => void tick(), 1000).unref();
}
