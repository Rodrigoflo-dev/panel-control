// Control de las teles LG (webOS) por la red de casa, sin dependencias:
// protocolo SSAP sobre WebSocket (wss://tele:3001). La primera vez la tele
// muestra un aviso que se acepta con el control; la clave que devuelve se
// guarda en data/tv-keys.json (fuera del repo). Encender = Wake-on-LAN.
import { createHash, randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import tls from 'node:tls';
import { join } from 'node:path';
import { run } from './exec.ts';
import { DATA_DIR } from './store.ts';

// Lista fija de teles (IP por DHCP: si cambia, se busca por la MAC en ARP).
export const TVS = {
  uq75: { label: 'Tele de la sala', ip: '192.168.1.50', mac: '00:00:00:00:00:01' },
  nano80: { label: 'Tele del cuarto', ip: '192.168.1.51', mac: '00:00:00:00:00:02' },
} as const;
export type TvId = keyof typeof TVS;

// Apps: se buscan por nombre en la lista de la tele (los id cambian por modelo).
export const TV_APPS = {
  netflix: { label: 'Netflix', match: /^netflix$/i },
  youtube: { label: 'YouTube', match: /^youtube$/i },
  crunchyroll: { label: 'Crunchyroll', match: /crunchyroll/i },
  disney: { label: 'Disney+', match: /disney/i },
  prime: { label: 'Prime Video', match: /prime video|amazon/i },
  max: { label: 'Max', match: /^(hbo )?max$/i },
  spotify: { label: 'Spotify', match: /^spotify/i },
  livetv: { label: 'TV en vivo', match: /^(live tv|tv en vivo|tv en directo|tv)$/i, id: 'com.webos.app.livetv' },
} as const;
export type TvAppId = keyof typeof TV_APPS;

export const TV_BUTTONS = ['UP', 'DOWN', 'LEFT', 'RIGHT', 'ENTER', 'BACK', 'HOME'] as const;
export type TvButton = (typeof TV_BUTTONS)[number];

const REGISTER_PAYLOAD = JSON.parse(readFileSync(new URL('./lg-manifest.json', import.meta.url), 'utf8')) as Record<string, unknown>;
const KEYS_FILE = join(DATA_DIR, 'tv-keys.json');

// ---------- WebSocket mínimo (solo cliente, mensajes de texto) ----------
class MiniWs extends EventEmitter {
  private buf = Buffer.alloc(0);
  private frags: Buffer[] = [];
  private sock: net.Socket;
  private constructor(sock: net.Socket) {
    super();
    this.sock = sock;
  }

  static connect(url: string, timeout = 4000): Promise<MiniWs> {
    const u = new URL(url);
    const port = Number(u.port || (u.protocol === 'wss:' ? 443 : 80));
    return new Promise((resolve, reject) => {
      // La tele usa un certificado autofirmado: solo se habla con IPs fijas de casa.
      const sock =
        u.protocol === 'wss:'
          ? tls.connect({ host: u.hostname, port, rejectUnauthorized: false })
          : net.connect({ host: u.hostname, port });
      const timer = setTimeout(() => sock.destroy(new Error('La tele no responde')), timeout);
      const key = randomBytes(16).toString('base64');
      const onConnect = () =>
        sock.write(
          `GET ${u.pathname || '/'} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
            `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        );
      sock.once(u.protocol === 'wss:' ? 'secureConnect' : 'connect', onConnect);
      let head = Buffer.alloc(0);
      const onData = (d: Buffer) => {
        head = Buffer.concat([head, d]);
        const end = head.indexOf('\r\n\r\n');
        if (end < 0) return;
        sock.off('data', onData);
        clearTimeout(timer);
        const status = head.subarray(0, end).toString();
        const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        if (!/^HTTP\/1\.1 101/.test(status) || !status.includes(accept)) {
          sock.destroy();
          return reject(new Error('La tele rechazó la conexión'));
        }
        const ws = new MiniWs(sock);
        sock.on('data', (c: Buffer) => ws.onData(c));
        sock.on('close', () => ws.emit('close'));
        sock.on('error', () => sock.destroy());
        resolve(ws);
        const rest = head.subarray(end + 4);
        if (rest.length) ws.onData(rest);
      };
      sock.on('data', onData);
      sock.once('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
  }

  private onData(chunk: Buffer): void {
    this.buf = Buffer.concat([this.buf, chunk]);
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0]!;
      const b1 = this.buf[1]!;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        len = Number(this.buf.readBigUInt64BE(2));
        off = 10;
      }
      const masked = (b1 & 0x80) !== 0;
      const maskOff = off;
      if (masked) off += 4;
      if (this.buf.length < off + len) return;
      let payload = this.buf.subarray(off, off + len);
      if (masked) {
        const m = this.buf.subarray(maskOff, maskOff + 4);
        payload = Buffer.from(payload.map((v, i) => v ^ m[i % 4]!));
      }
      this.buf = this.buf.subarray(off + len);
      const op = b0 & 0x0f;
      const fin = (b0 & 0x80) !== 0;
      if (op === 0x1 || op === 0x0) {
        this.frags.push(payload);
        if (fin) {
          const text = Buffer.concat(this.frags).toString('utf8');
          this.frags = [];
          this.emit('message', text);
        }
      } else if (op === 0x8) this.sock.end();
      else if (op === 0x9) this.frame(0xa, payload);
    }
  }

  private frame(op: number, data: Buffer): void {
    const mask = randomBytes(4);
    const len = data.length;
    const head = len < 126 ? Buffer.alloc(2) : len < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
    head[0] = 0x80 | op;
    if (len < 126) head[1] = 0x80 | len;
    else if (len < 65536) {
      head[1] = 0x80 | 126;
      head.writeUInt16BE(len, 2);
    } else {
      head[1] = 0x80 | 127;
      head.writeBigUInt64BE(BigInt(len), 2);
    }
    const body = Buffer.from(data.map((v, i) => v ^ mask[i % 4]!));
    this.sock.write(Buffer.concat([head, mask, body]));
  }

  send(text: string): void {
    this.frame(0x1, Buffer.from(text, 'utf8'));
  }
  close(): void {
    this.sock.destroy();
  }
}

// ---------- Claves de emparejado ----------
async function loadKeys(): Promise<Partial<Record<TvId, string>>> {
  try {
    return JSON.parse(await readFile(KEYS_FILE, 'utf8'));
  } catch {
    return {};
  }
}
async function saveKey(id: TvId, key: string): Promise<void> {
  const keys = await loadKeys();
  keys[id] = key;
  await writeFile(KEYS_FILE, JSON.stringify(keys, null, 1), { mode: 0o600 });
}

// ---------- Dirección ----------
async function currentIp(id: TvId): Promise<string> {
  const tv = TVS[id];
  // Si la IP fija contesta, vale; si no, buscar la MAC en la tabla ARP.
  if (await reachable(tv.ip, 3001, 700)) return tv.ip;
  const { stdout } = await run('/usr/sbin/arp', ['-an'], { timeout: 3000 }).catch(() => ({ stdout: '' }));
  const norm = (m: string) => m.split(':').map((p) => p.padStart(2, '0')).join(':').toLowerCase();
  for (const line of stdout.split('\n')) {
    const m = line.match(/\((\d+\.\d+\.\d+\.\d+)\) at ([0-9a-f:]+)/i);
    if (m && norm(m[2]!) === tv.mac) return m[1]!;
  }
  return tv.ip;
}

function reachable(host: string, port: number, timeout: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (ok: boolean) => {
      s.destroy();
      resolve(ok);
    };
    s.setTimeout(timeout, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

// ---------- Sesión con cada tele ----------
type Pending = {
  resolve: (v: Record<string, unknown>) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  wanted?: string;
};

class LgTv {
  private ws: MiniWs | null = null;
  private ready: Promise<void> | null = null;
  private pending = new Map<string, Pending>();
  private n = 0;
  private ip = '';
  readonly id: TvId;
  constructor(id: TvId) {
    this.id = id;
  }

  private connect(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      this.ip = await currentIp(this.id);
      const ws = await MiniWs.connect(`wss://${this.ip}:3001/`);
      this.ws = ws;
      ws.on('message', (t: string) => this.onMessage(t));
      ws.on('close', () => this.reset(new Error('Se cortó la conexión con la tele')));
      const key = (await loadKeys())[this.id];
      const payload = { ...REGISTER_PAYLOAD, ...(key ? { 'client-key': key } : {}) };
      // Sin clave, la tele pregunta en pantalla: hay 60 s para aceptar con el control.
      const res = await this.send('register', undefined, payload, key ? 10_000 : 60_000, 'registered');
      const newKey = res['client-key'];
      if (typeof newKey === 'string' && newKey !== key) await saveKey(this.id, newKey);
    })();
    this.ready.catch((e: Error) => this.reset(e));
    return this.ready;
  }

  private reset(err: Error): void {
    this.ws?.close();
    this.ws = null;
    this.ready = null;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  private onMessage(text: string): void {
    let msg: { id?: string; type?: string; payload?: Record<string, unknown>; error?: string };
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    const p = msg.id ? this.pending.get(msg.id) : undefined;
    if (!p) return;
    if (msg.type === 'error') {
      this.pending.delete(msg.id!);
      clearTimeout(p.timer);
      console.error("[tv] error", text.slice(0, 300));
      return p.reject(new Error(friendlyError(msg.error)));
    }
    // Al registrarse llega primero {pairingType: PROMPT}: hay que esperar a "registered".
    if (p.wanted && msg.type !== p.wanted) return;
    this.pending.delete(msg.id!);
    clearTimeout(p.timer);
    if (msg.payload?.returnValue === false) return p.reject(new Error(friendlyError(String(msg.payload.errorText ?? ''))));
    p.resolve(msg.payload ?? {});
  }

  private send(type: string, uri: string | undefined, payload: unknown, timeout = 8000, wanted?: string): Promise<Record<string, unknown>> {
    const ws = this.ws;
    if (!ws) return Promise.reject(new Error('La tele no está conectada'));
    const id = `p${++this.n}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(type === 'register' ? 'No aceptaste el aviso en la tele a tiempo' : 'La tele no contestó'));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer, wanted });
      ws.send(JSON.stringify({ id, type, ...(uri ? { uri } : {}), ...(payload ? { payload } : {}) }));
    });
  }

  async request(uri: string, payload?: unknown): Promise<Record<string, unknown>> {
    await this.connect();
    return this.send('request', uri, payload);
  }

  /** Botones del control (flechas, OK, atrás, inicio) por el socket de puntero. */
  async button(name: TvButton): Promise<void> {
    const res = await this.request('ssap://com.webos.service.networkinput/getPointerInputSocket');
    const path = String(res.socketPath ?? '');
    if (!/^wss?:\/\//.test(path)) throw new Error('La tele no dio el control remoto');
    // Solo a la tele: se ignora el host que mande y se usa su IP conocida.
    const u = new URL(path);
    const ws = await MiniWs.connect(`${u.protocol}//${this.ip}:${u.port}${u.pathname}`);
    ws.send(`type:button\nname:${name}\n\n`);
    setTimeout(() => ws.close(), 300);
  }
}

function friendlyError(e?: string): string {
  if (!e) return 'La tele dio un error';
  if (/denied|reject|cancel/i.test(e)) return 'Rechazaste el aviso en la tele';
  if (/401|insufficient permissions|not registered/i.test(e)) return 'La tele no tiene permiso: vuelve a vincularla';
  return `La tele dijo: ${e.slice(0, 120)}`;
}

const sessions = new Map<TvId, LgTv>();
const tv = (id: TvId) => {
  let s = sessions.get(id);
  if (!s) sessions.set(id, (s = new LgTv(id)));
  return s;
};

// ---------- Acciones ----------
export async function tvPair(id: TvId): Promise<string> {
  await tv(id).request('ssap://com.webos.applicationManager/getForegroundAppInfo');
  invalidateTvStatus();
  return `${TVS[id].label} vinculada`;
}

export async function tvPowerOff(id: TvId): Promise<void> {
  await tv(id).request('ssap://system/turnOff');
  invalidateTvStatus();
}

/** Wake-on-LAN: necesita "Encender con Wi‑Fi" activado en la tele. */
export async function tvPowerOn(id: TvId): Promise<string> {
  const mac = Buffer.from(TVS[id].mac.split(':').map((h) => parseInt(h, 16)));
  const packet = Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => mac)]);
  const sock = createSocket('udp4');
  await new Promise<void>((resolve) => sock.bind(() => resolve()));
  sock.setBroadcast(true);
  const send = (host: string, port: number) => new Promise<void>((r) => sock.send(packet, port, host, () => r()));
  for (let i = 0; i < 3; i++) {
    await send('255.255.255.255', 9);
    await send('192.168.0.255', 9);
    await send(TVS[id].ip, 9);
  }
  sock.close();
  invalidateTvStatus();
  return 'Encendiendo… (si no prende, activa "Encender con Wi‑Fi" en la tele)';
}

export const tvVolumeUp = (id: TvId) => tv(id).request('ssap://audio/volumeUp').then(() => undefined);
export const tvVolumeDown = (id: TvId) => tv(id).request('ssap://audio/volumeDown').then(() => undefined);
export async function tvMute(id: TvId): Promise<string> {
  const s = await tv(id).request('ssap://audio/getStatus');
  const muted = Boolean(s.mute ?? (s.volumeStatus as { muteStatus?: boolean } | undefined)?.muteStatus);
  await tv(id).request('ssap://audio/setMute', { mute: !muted });
  return muted ? 'Sonido activado' : 'Silenciada';
}
export const tvChannelUp = (id: TvId) => tv(id).request('ssap://tv/channelUp').then(() => undefined);
export const tvChannelDown = (id: TvId) => tv(id).request('ssap://tv/channelDown').then(() => undefined);
export async function tvOpenChannel(id: TvId, number: string): Promise<string> {
  const n = number.trim();
  if (!/^\d{1,4}(-\d{1,3})?$/.test(n)) throw new Error('Escribe solo el número del canal (p. ej. 7 o 5-1)');
  await tv(id).request('ssap://tv/openChannel', { channelNumber: n });
  return `Canal ${n}`;
}
export const tvPlay = (id: TvId) => tv(id).request('ssap://media.controls/play').then(() => undefined);
export const tvPause = (id: TvId) => tv(id).request('ssap://media.controls/pause').then(() => undefined);
export const tvButton = (id: TvId, b: TvButton) => tv(id).button(b);
export async function tvInput(id: TvId, n: 1 | 2 | 3): Promise<void> {
  await tv(id).request('ssap://tv/switchInput', { inputId: `HDMI_${n}` });
}

export async function tvOpenApp(id: TvId, app: TvAppId): Promise<void> {
  const spec = TV_APPS[app];
  let appId = 'id' in spec ? spec.id : '';
  if (!appId) {
    const res = await tv(id).request('ssap://com.webos.applicationManager/listApps');
    const apps = (res.apps as { id: string; title: string }[] | undefined) ?? [];
    appId = apps.find((a) => spec.match.test(a.title))?.id ?? '';
    if (!appId) throw new Error(`${spec.label} no está instalada en ${TVS[id].label}`);
  }
  await tv(id).request('ssap://system.launcher/launch', { id: appId });
  invalidateTvStatus();
}

// ---------- Estado (cacheado 10 s: no molestar a la tele cada 8 s) ----------
export type TvStatus = { id: TvId; label: string; on: boolean; paired: boolean; app: string | null; volume: number | null; muted: boolean };
let cache: { at: number; value: Promise<TvStatus[]> } | null = null;

async function readOne(id: TvId): Promise<TvStatus> {
  const base: TvStatus = { id, label: TVS[id].label, on: false, paired: Boolean((await loadKeys())[id]), app: null, volume: null, muted: false };
  if (!(await reachable(await currentIp(id), 3001, 800))) return base;
  if (!base.paired) return { ...base, on: true };
  try {
    const [fg, vol] = await Promise.all([
      tv(id).request('ssap://com.webos.applicationManager/getForegroundAppInfo'),
      tv(id).request('ssap://audio/getVolume').catch(() => ({}) as Record<string, unknown>),
    ]);
    const appId = String(fg.appId ?? '');
    const vs = vol.volumeStatus as { volume?: number; muteStatus?: boolean } | undefined;
    return {
      ...base,
      // En espera rápida la tele sigue en la red pero sin app al frente.
      on: appId !== '',
      app: prettyApp(appId),
      volume: typeof vol.volume === 'number' ? vol.volume : (vs?.volume ?? null),
      muted: Boolean(vol.muted ?? vs?.muteStatus),
    };
  } catch {
    return base;
  }
}

function prettyApp(appId: string): string | null {
  if (!appId) return null;
  if (appId === 'com.webos.app.livetv') return 'TV en vivo';
  if (appId.startsWith('com.webos.app.hdmi')) return `HDMI ${appId.slice(-1)}`;
  if (/netflix/i.test(appId)) return 'Netflix';
  if (/youtube/i.test(appId)) return 'YouTube';
  if (/crunchyroll/i.test(appId)) return 'Crunchyroll';
  if (/disney/i.test(appId)) return 'Disney+';
  if (/amazon/i.test(appId)) return 'Prime Video';
  if (/home|launcher/i.test(appId)) return 'Inicio';
  return appId.split('.').pop() ?? appId;
}

export function tvStatus(): Promise<TvStatus[]> {
  if (!cache || Date.now() - cache.at > 10_000) {
    cache = { at: Date.now(), value: Promise.all((Object.keys(TVS) as TvId[]).map(readOne)) };
  }
  return cache.value;
}
export function invalidateTvStatus(): void {
  cache = null;
}
