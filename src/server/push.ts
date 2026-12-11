// Notificaciones al teléfono con Web Push (RFC 8291 cifrado aes128gcm + RFC 8292 VAPID),
// sin dependencias. El contenido va cifrado de extremo a extremo: el servicio de push
// del navegador (Google en Chrome) solo ve bytes opacos.
//
// Los botones de una notificación ("Cerrar", "Permitir"…) no llevan el token del
// teléfono: cada uno lleva un nonce de un solo uso que el servidor recuerda un rato.
import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  sign,
} from 'node:crypto';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { DATA_DIR } from './store.ts';

const VAPID_FILE = `${DATA_DIR}vapid.json`;
const SUBS_FILE = `${DATA_DIR}push-subs.json`;

export type PushSub = { deviceId: string; endpoint: string; p256dh: string; auth: string; createdAt: string };
type Vapid = { publicKey: string; privateKeyPem: string };

// Solo servicios de push conocidos (evita que una suscripción falsa haga que la Mac
// llame a cualquier dirección).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];
export function validEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

const b64u = (b: Buffer) => b.toString('base64url');
const unb64u = (s: string) => Buffer.from(s, 'base64url');

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}
async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await rename(tmp, file);
}

let vapid: Vapid | null = null;
async function getVapid(): Promise<Vapid> {
  if (vapid) return vapid;
  const saved = await readJson<Vapid | null>(VAPID_FILE, null);
  if (saved) return (vapid = saved);
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const pub = Buffer.concat([Buffer.from([4]), unb64u(jwk.x!), unb64u(jwk.y!)]);
  vapid = { publicKey: b64u(pub), privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }) as string };
  await writeJson(VAPID_FILE, vapid);
  return vapid;
}
export const vapidPublicKey = async () => (await getVapid()).publicKey;

// ---------- Suscripciones ----------
export const loadSubs = () => readJson<PushSub[]>(SUBS_FILE, []);
export async function addSub(sub: PushSub): Promise<void> {
  const subs = (await loadSubs()).filter((s) => s.endpoint !== sub.endpoint && s.deviceId !== sub.deviceId);
  await writeJson(SUBS_FILE, [...subs, sub]);
}
export async function removeSubsFor(deviceId: string): Promise<void> {
  await writeJson(SUBS_FILE, (await loadSubs()).filter((s) => s.deviceId !== deviceId));
}

// ---------- Botones de la notificación ----------
type ActHandler = (action: string) => Promise<string | void> | string | void;
const acts = new Map<string, { handler: ActHandler; actions: Set<string>; expires: number }>();
export function registerActs(actions: string[], handler: ActHandler, ttlMs = 30 * 60_000): string {
  for (const [k, v] of acts) if (v.expires < Date.now()) acts.delete(k);
  const nonce = b64u(randomBytes(24));
  acts.set(nonce, { handler, actions: new Set(actions), expires: Date.now() + ttlMs });
  return nonce;
}
/** Ejecuta el botón pulsado. Un nonce sirve una sola vez. */
export async function runAct(nonce: string, action: string): Promise<{ ok: boolean; message?: string }> {
  const entry = acts.get(nonce);
  if (!entry || entry.expires < Date.now() || !entry.actions.has(action)) return { ok: false };
  acts.delete(nonce);
  const message = (await entry.handler(action)) ?? undefined;
  return { ok: true, message };
}
export const dropActs = (nonce: string) => acts.delete(nonce);

// ---------- Cifrado (RFC 8291) ----------
const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();

function encrypt(sub: PushSub, plaintext: Buffer): Buffer {
  const uaPublic = unb64u(sub.p256dh);
  const authSecret = unb64u(sub.auth);
  const ecdh = createECDH('prime256v1');
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
  const salt = randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

async function vapidHeader(endpoint: string): Promise<string> {
  const v = await getVapid();
  const head = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(
    Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:panel@localhost' })),
  );
  const data = `${head}.${claims}`;
  const sig = sign('sha256', Buffer.from(data), { key: createPrivateKey(v.privateKeyPem), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${data}.${b64u(sig)}, k=${v.publicKey}`;
}

// ---------- Enviar ----------
export type Notice = {
  title: string;
  body: string;
  tag?: string; // misma etiqueta = reemplaza a la anterior
  url?: string; // sección a abrir al tocarla, p. ej. '/#claude'
  actions?: { action: string; title: string }[];
  nonce?: string; // de registerActs, si hay botones
  sticky?: boolean; // no se quita sola
};

export async function notify(n: Notice): Promise<number> {
  const subs = await loadSubs();
  if (!subs.length) return 0;
  const payload = Buffer.from(JSON.stringify({ ...n, title: n.title.slice(0, 80), body: n.body.slice(0, 300) }));
  let sent = 0;
  const dead: string[] = [];
  await Promise.all(
    subs.map(async (s) => {
      if (!validEndpoint(s.endpoint)) return;
      try {
        const res = await fetch(s.endpoint, {
          method: 'POST',
          headers: {
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            TTL: String(6 * 3600),
            Urgency: 'high',
            Authorization: await vapidHeader(s.endpoint),
          },
          body: new Uint8Array(encrypt(s, payload)),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.status === 404 || res.status === 410) dead.push(s.endpoint);
        else if (res.ok) sent++;
        else console.error('[push]', res.status, (await res.text()).slice(0, 200));
      } catch (err) {
        console.error('[push] error', (err as Error).message);
      }
    }),
  );
  if (dead.length) await writeJson(SUBS_FILE, (await loadSubs()).filter((s) => !dead.includes(s.endpoint)));
  return sent;
}
