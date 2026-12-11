// Tokens de Claude Code leídos de ~/.claude/projects/**/*.jsonl.
// Lectura incremental: por archivo se guarda hasta qué byte se leyó, y solo se
// procesan las líneas nuevas. El índice vive en data/claude-usage.json.
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat, writeFile, rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { DATA_DIR } from './store.ts';

const ROOT = join(homedir(), '.claude', 'projects');
const CACHE_FILE = join(DATA_DIR, 'claude-usage.json');
const CACHE_VERSION = 1;
const RESCAN_MS = 10_000;
const ACTIVE_MS = 5 * 60_000;
const MAX_LINE_BYTES = 1024 * 1024;

/** [timestampMs, input, output, cacheWrite, cacheRead] */
type Msg = [number, number, number, number, number];

type FileEntry = {
  offset: number;
  mtimeMs: number;
  sessionId: string;
  project: string;
  model: string;
  messages: Record<string, Msg>; // por message.id: la última línea gana
};

type Cache = { version: number; files: Record<string, FileEntry> };

export type Totals = { input: number; output: number; cacheWrite: number; cacheRead: number; total: number };

let cache: Cache = { version: CACHE_VERSION, files: {} };
let loaded = false;
let lastScan = 0;
let scanning: Promise<void> | null = null;
let progress = { done: 0, total: 0 };

async function loadCache(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const parsed = JSON.parse(await readFile(CACHE_FILE, 'utf8')) as Cache;
    if (parsed.version === CACHE_VERSION) cache = parsed;
  } catch {
    /* sin índice: escaneo completo */
  }
}

async function saveCache(): Promise<void> {
  const tmp = `${CACHE_FILE}.tmp`;
  await writeFile(tmp, JSON.stringify(cache), { mode: 0o600 });
  await rename(tmp, CACHE_FILE);
}

async function listJsonl(dir: string, depth = 0): Promise<string[]> {
  if (depth > 3) return [];
  const out: string[] = [];
  for (const ent of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...(await listJsonl(p, depth + 1)));
    else if (ent.isFile() && ent.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

const projectName = (cwd: string | undefined, file: string): string => {
  if (cwd) return basename(cwd);
  // Carpeta tipo -Volumes-...-panel-control: el último tramo.
  const folder = file.slice(ROOT.length + 1).split('/')[0] ?? '';
  return folder.split('-').filter(Boolean).slice(-2).join('-') || 'desconocido';
};

/** Lee desde entry.offset hasta el último salto de línea completo. */
async function readNew(file: string, entry: FileEntry, size: number): Promise<void> {
  if (size < entry.offset) {
    // El archivo se truncó o se reescribió: empezar de cero.
    entry.offset = 0;
    entry.messages = {};
  }
  if (size === entry.offset) return;

  // Se trabaja en bytes: así un carácter UTF‑8 partido entre dos trozos no
  // descuadra el offset. Solo se decodifican las líneas que interesan.
  const stream = createReadStream(file, { start: entry.offset, end: size - 1 });
  let carry: Buffer = Buffer.alloc(0);
  let consumed = 0;
  // Las líneas enormes (resultados de herramientas con imágenes) no traen
  // tokens: se saltan sin acumularlas en memoria.
  let skipping = 0; // bytes de la línea gigante ya descartados
  for await (const chunk of stream) {
    let buf: Buffer = chunk as Buffer;
    if (skipping) {
      const nl = buf.indexOf(0x0a);
      if (nl === -1) {
        skipping += buf.length;
        continue;
      }
      consumed += skipping + nl + 1;
      skipping = 0;
      buf = buf.subarray(nl + 1);
    }
    if (carry.length) buf = Buffer.concat([carry, buf]);
    let start = 0;
    let nl: number;
    while ((nl = buf.indexOf(0x0a, start)) !== -1) {
      const raw = buf.subarray(start, nl);
      consumed += nl - start + 1;
      start = nl + 1;
      // Filtro barato en bytes antes de decodificar y parsear.
      if (raw.indexOf('"usage"') === -1 || raw.indexOf('"assistant"') === -1) continue;
      const line = raw.toString('utf8');
      try {
        const d = JSON.parse(line);
        const m = d.message;
        const u = m?.usage;
        if (!u || !m.id) continue;
        if (!entry.sessionId && d.sessionId) entry.sessionId = d.sessionId;
        if (entry.project === '' || entry.project === 'desconocido') entry.project = projectName(d.cwd, file);
        if (m.model && m.model !== '<synthetic>') entry.model = m.model;
        entry.messages[m.id] = [
          Date.parse(d.timestamp) || 0,
          u.input_tokens ?? 0,
          u.output_tokens ?? 0,
          u.cache_creation_input_tokens ?? 0,
          u.cache_read_input_tokens ?? 0,
        ];
      } catch {
        /* línea incompleta o rara: se ignora */
      }
    }
    const rest = buf.subarray(start);
    if (rest.length > MAX_LINE_BYTES) {
      skipping = rest.length;
      carry = Buffer.alloc(0);
    } else {
      carry = Buffer.from(rest);
    }
  }
  entry.offset += consumed;
}

async function scan(): Promise<void> {
  await loadCache();
  const files = await listJsonl(ROOT);
  progress = { done: 0, total: files.length };
  const seen = new Set(files);
  for (const f of Object.keys(cache.files)) if (!seen.has(f)) delete cache.files[f];

  let changed = false;
  for (const file of files) {
    const st = await stat(file).catch(() => null);
    progress.done++;
    if (!st) continue;
    const entry = (cache.files[file] ??= {
      offset: 0,
      mtimeMs: 0,
      sessionId: '',
      project: '',
      model: '',
      messages: {},
    });
    if (entry.mtimeMs === st.mtimeMs && entry.offset === st.size) continue;
    await readNew(file, entry, st.size);
    entry.mtimeMs = st.mtimeMs;
    changed = true;
    // Ceder el hilo entre archivos para no bloquear las peticiones.
    await new Promise((r) => setImmediate(r));
  }
  if (changed) await saveCache();
  lastScan = Date.now();
}

export function refreshUsage(): Promise<void> {
  if (!scanning) {
    scanning = scan().finally(() => {
      scanning = null;
    });
  }
  return scanning;
}

const empty = (): Totals => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0, total: 0 });
function add(t: Totals, m: Msg): void {
  t.input += m[1];
  t.output += m[2];
  t.cacheWrite += m[3];
  t.cacheRead += m[4];
  t.total += m[1] + m[2] + m[3] + m[4];
}

const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Límites del plan que guarda scripts/claude-statusline.sh (barra de estado).
type Window = { used_percentage: number; resets_at: number };
const PLAN_FILE = join(homedir(), '.claude', 'panel-plan-usage.json');

async function planUsage() {
  try {
    const d = JSON.parse(await readFile(PLAN_FILE, 'utf8')) as {
      captured_at: number;
      rate_limits: { five_hour?: Window; seven_day?: Window };
    };
    const now = Date.now() / 1000;
    // Una ventana cuyo reinicio ya pasó no dice nada útil.
    const win = (w?: Window) =>
      w && w.resets_at > now
        ? { usedPercent: Math.round(w.used_percentage), resetsAt: new Date(w.resets_at * 1000).toISOString() }
        : null;
    return {
      capturedAt: new Date(d.captured_at * 1000).toISOString(),
      fiveHour: win(d.rate_limits.five_hour),
      sevenDay: win(d.rate_limits.seven_day),
    };
  } catch {
    return null; // la barra de estado aún no se activó o no ha escrito nada
  }
}

export async function claudeUsage() {
  await loadCache();
  if (Date.now() - lastScan > RESCAN_MS) {
    // Primera vez: esperar como mucho 1,5 s y devolver lo que haya.
    const p = refreshUsage();
    await Promise.race([p, new Promise((r) => setTimeout(r, 1500))]);
  }

  const now = Date.now();
  const todayKey = dayKey(now);
  const today = empty();
  const last5h = empty();
  const days = new Map<string, Totals>();
  for (let i = 6; i >= 0; i--) days.set(dayKey(now - i * 86_400_000), empty());

  type S = { sessionId: string; project: string; model: string; first: number; last: number; totals: Totals; messages: number };
  const sessions = new Map<string, S>();

  for (const entry of Object.values(cache.files)) {
    const id = entry.sessionId || 'sin-id';
    let s = sessions.get(id);
    if (!s) {
      s = { sessionId: id, project: entry.project, model: entry.model, first: Infinity, last: 0, totals: empty(), messages: 0 };
      sessions.set(id, s);
    }
    if (entry.model) s.model = entry.model;
    for (const m of Object.values(entry.messages)) {
      add(s.totals, m);
      s.messages++;
      if (m[0] < s.first) s.first = m[0];
      if (m[0] > s.last) s.last = m[0];
      const k = dayKey(m[0]);
      if (k === todayKey) add(today, m);
      if (now - m[0] <= 5 * 3600_000) add(last5h, m);
      const d = days.get(k);
      if (d) add(d, m);
    }
  }

  const recent = [...sessions.values()]
    .filter((s) => s.messages > 0)
    .sort((a, b) => b.last - a.last)
    .slice(0, 12)
    .map((s) => ({
      sessionId: s.sessionId.slice(0, 8),
      project: s.project,
      model: s.model,
      started: new Date(s.first).toISOString(),
      lastActivity: new Date(s.last).toISOString(),
      active: now - s.last < ACTIVE_MS,
      messages: s.messages,
      totals: s.totals,
    }));

  return {
    plan: await planUsage(),
    scanning: scanning !== null,
    progress,
    today,
    last5h,
    week: [...days.entries()].map(([day, totals]) => ({ day, totals })),
    sessions: recent,
  };
}
