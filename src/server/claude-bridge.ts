// Puente entre los hooks de Claude Code y el teléfono:
// - Stop: "Claude terminó" (solo si no estás frente a la Mac, salvo que elijas siempre).
// - PermissionRequest: te pregunta en el teléfono; TÚ decides Permitir o Denegar.
//   Si no contestas, o vuelves a la Mac, el hook no decide nada y sale el aviso
//   normal en la terminal.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { run } from './exec.ts';
import { dropActs, notify, registerActs } from './push.ts';
import { DATA_DIR } from './store.ts';

const SECRET_FILE = `${DATA_DIR}hook-secret`;
const CONFIG_FILE = `${DATA_DIR}claude-bridge.json`;
const AWAY_AFTER_S = 120; // 2 min sin teclado ni ratón = no estás en la Mac
const MAX_WAIT_MS = 9 * 60_000; // el hook tiene 10 min de margen

export type BridgeMode = 'off' | 'away' | 'always';
export type BridgeConfig = { permissions: BridgeMode; done: BridgeMode };
export type Pending = { id: string; tool: string; summary: string; project: string; createdAt: number };

let config: BridgeConfig = { permissions: 'away', done: 'away' };
let secret: Buffer | null = null;

async function writePrivate(file: string, text: string): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, text, { mode: 0o600 });
  await rename(tmp, file);
}

export async function startBridge(): Promise<void> {
  try {
    config = { ...config, ...(JSON.parse(await readFile(CONFIG_FILE, 'utf8')) as Partial<BridgeConfig>) };
  } catch {
    /* valores por defecto */
  }
  try {
    secret = Buffer.from((await readFile(SECRET_FILE, 'utf8')).trim(), 'hex');
  } catch {
    secret = randomBytes(32);
    await writePrivate(SECRET_FILE, secret.toString('hex'));
  }
}

export function hookAuthorized(header: unknown): boolean {
  if (!secret || typeof header !== 'string' || !/^[0-9a-f]{64}$/.test(header)) return false;
  return timingSafeEqual(Buffer.from(header, 'hex'), secret);
}

export const getConfig = () => config;
export async function setConfig(patch: Partial<BridgeConfig>): Promise<BridgeConfig> {
  config = { ...config, ...patch };
  await writePrivate(CONFIG_FILE, JSON.stringify(config, null, 2));
  return config;
}

/** Segundos sin tocar teclado ni ratón en la Mac. */
async function idleSeconds(): Promise<number> {
  try {
    const { stdout } = await run('/usr/sbin/ioreg', ['-c', 'IOHIDSystem', '-d', '4'], { timeout: 3000 });
    const m = /"HIDIdleTime" = (\d+)/.exec(stdout);
    return m ? Number(m[1]) / 1e9 : 0;
  } catch {
    return 0;
  }
}
const wanted = async (mode: BridgeMode) => mode === 'always' || (mode === 'away' && (await idleSeconds()) >= AWAY_AFTER_S);

const projectOf = (cwd: unknown) => (typeof cwd === 'string' && cwd ? basename(cwd) : 'Claude');
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Resumen legible de lo que Claude quiere hacer. */
function describe(tool: string, input: Record<string, unknown>): string {
  const str = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
  switch (tool) {
    case 'Bash':
      return clip(str('command').replace(/\s+/g, ' '), 220);
    case 'Edit':
    case 'Write':
    case 'Read':
    case 'NotebookEdit':
      return `${tool === 'Read' ? 'Leer' : 'Editar'} ${basename(str('file_path') || str('notebook_path'))}`;
    case 'WebFetch':
      return `Abrir ${clip(str('url'), 160)}`;
    case 'WebSearch':
      return `Buscar: ${clip(str('query'), 160)}`;
    default:
      return clip(`${tool}: ${JSON.stringify(input)}`, 220);
  }
}

// ---------- Claude terminó ----------
export async function onStop(body: { cwd?: unknown; last_assistant_message?: unknown }): Promise<void> {
  if (!(await wanted(config.done))) return;
  const last = typeof body.last_assistant_message === 'string' ? body.last_assistant_message.replace(/[#*`_>\[\]]/g, '').replace(/\s+/g, ' ').trim() : '';
  await notify({
    title: `✅ Claude terminó · ${projectOf(body.cwd)}`,
    body: last ? clip(last, 160) : 'Tu tarea está lista.',
    tag: `claude-done-${projectOf(body.cwd)}`,
    url: '/#claude',
  });
}

// ---------- Permisos ----------
const pending = new Map<string, Pending & { resolve: (d: 'allow' | 'deny' | null, quiet?: boolean) => void; nonce: string }>();
export const listPending = (): Pending[] => [...pending.values()].map(({ resolve: _r, nonce: _n, ...p }) => p);

export function decide(id: string, decision: 'allow' | 'deny'): boolean {
  const p = pending.get(id);
  if (!p) return false;
  p.resolve(decision);
  return true;
}

export async function onPermission(body: { cwd?: unknown; tool_name?: unknown; tool_input?: unknown }): Promise<'allow' | 'deny' | null> {
  if (!(await wanted(config.permissions))) return null;
  const tool = typeof body.tool_name === 'string' ? body.tool_name : 'herramienta';
  const input = body.tool_input && typeof body.tool_input === 'object' ? (body.tool_input as Record<string, unknown>) : {};
  const id = randomUUID();
  const summary = describe(tool, input);
  const project = projectOf(body.cwd);
  return new Promise((resolveOuter) => {
    let finished = false;
    let watch: ReturnType<typeof setInterval> | undefined;
    // Botón en la notificación: el teléfono ya muestra el resultado (quiet).
    const nonce = registerActs(['allow', 'deny'], (action) => {
      pending.get(id)?.resolve(action as 'allow' | 'deny', true);
      return action === 'allow' ? 'Permitido: Claude sigue' : 'Denegado';
    }, MAX_WAIT_MS);
    const finish = (d: 'allow' | 'deny' | null, quiet = false) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (watch) clearInterval(watch);
      dropActs(nonce);
      pending.delete(id);
      // Reemplaza la notificación con botones (misma etiqueta) para que no quede colgada.
      if (!quiet) void notify({ title: d === 'allow' ? '✅ Permitido' : d === 'deny' ? '⛔ Denegado' : '↩️ Lo resuelves en la Mac', body: summary, tag: `perm-${id}`, url: '/#claude' });
      resolveOuter(d);
    };
    const timer = setTimeout(() => finish(null), MAX_WAIT_MS);
    pending.set(id, { id, tool, summary, project, createdAt: Date.now(), resolve: finish, nonce });
    void notify({
      title: `🔐 Claude pide permiso · ${project}`,
      body: summary,
      tag: `perm-${id}`,
      url: '/#claude',
      sticky: true,
      actions: [
        { action: 'allow', title: 'Permitir' },
        { action: 'deny', title: 'Denegar' },
      ],
      nonce,
    });
    // Si vuelves a la Mac (modo "away"), suelta: decides allí con el aviso normal.
    if (config.permissions === 'away') {
      watch = setInterval(() => {
        void idleSeconds().then((s) => {
          if (s < 5) finish(null);
        });
      }, 3000);
    }
  });
}
