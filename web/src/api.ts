// Comunicación con el servidor de la Mac. El token vive solo en este teléfono.
const TOKEN_KEY = 'panel-token';

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

/** Si la URL trae #pair=CÓDIGO, lo canjea por un token. */
export async function pairFromHash(): Promise<boolean> {
  const match = /^#pair=([A-Z2-9]{8})$/.exec(location.hash);
  if (!match) return false;
  history.replaceState(null, '', location.pathname);
  const res = await fetch('/api/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: match[1] }),
  });
  if (!res.ok) throw new ApiError(res.status, 'El código no es válido o ya caducó. Genera otro en la Mac.');
  const { token } = (await res.json()) as { token: string };
  localStorage.setItem(TOKEN_KEY, token);
  return true;
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const token = getToken();
  if (!token) throw new ApiError(401, 'Este teléfono no está emparejado');
  const res = await fetch(path, {
    ...init,
    headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 401) clearToken();
    throw new ApiError(res.status, String(data.error ?? `Error ${res.status}`), data);
  }
  return res;
}

export async function getJson<T>(path: string): Promise<T> {
  return (await request(path)).json() as Promise<T>;
}

export async function runAction(id: string, value?: number | string, confirm = false) {
  const body: Record<string, unknown> = {};
  if (value !== undefined) body.value = value;
  if (confirm) body.confirm = true;
  const res = await request(`/api/actions/${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (await res.json()) as { ok: boolean; message: string };
}

export async function getScreenshot(device: 'mac' | 'samsung'): Promise<Blob> {
  return (await request(`/api/screenshot/${device}`)).blob();
}

export async function getArtwork(): Promise<Blob> {
  return (await request('/api/music/artwork')).blob();
}

// ---------- Tipos de las respuestas ----------
export type Music = {
  state: 'playing' | 'paused' | 'stopped';
  track: string;
  artist: string;
  album: string;
  duration: number;
  position: number;
  shuffle: boolean;
  playlist: string;
  upNext: { index: number; name: string; artist: string }[];
  key: string;
};

export type ActionInfo = {
  id: string;
  device: 'mac' | 'samsung' | 'tv';
  tv?: string;
  group: string;
  label: string;
  icon: string;
  danger?: string;
  param?:
    | { kind: 'number'; min: number; max: number; step?: number }
    | { kind: 'text'; maxLength: number; placeholder: string };
};

export type MacStatus = {
  name: string;
  music: null | Music;
  battery: null | { percent: number | null; charging: boolean; source: string; remaining: string | null };
  volume: null | { volume: number; muted: boolean };
  memory: { usedGB: number; totalGB: number; percent: number };
  cpu: number;
  frontApp: string | null;
  idleSeconds: number;
  keepAwake: boolean;
};

export type PhoneStatus = {
  connection: 'usb' | 'wifi';
  model: string;
  battery: { percent: number; plugged: boolean; charging: boolean; temperatureC: number };
  screenOn: boolean;
};

export type TvStatus = { id: string; label: string; on: boolean; paired: boolean; app: string | null; volume: number | null; muted: boolean };

export type Status = { mac: MacStatus | null; samsung: PhoneStatus | { error: string }; tvs?: TvStatus[] };

export type Totals = { input: number; output: number; cacheWrite: number; cacheRead: number; total: number };
export type PlanWindow = { usedPercent: number; resetsAt: string } | null;
export type ClaudeUsage = {
  plan: null | { capturedAt: string; fiveHour: PlanWindow; sevenDay: PlanWindow };
  scanning: boolean;
  progress: { done: number; total: number };
  today: Totals;
  last5h: Totals;
  week: { day: string; totals: Totals }[];
  sessions: {
    sessionId: string;
    project: string;
    model: string;
    started: string;
    lastActivity: string;
    active: boolean;
    messages: number;
    totals: Totals;
  }[];
};

export type Habits = {
  days: number;
  samples: number;
  top: { app: string; minutes: number; appId: string | null }[];
  suggest: { id: string; label: string }[];
};

export type KokoroVoice = 'bella' | 'heart' | 'nicole' | 'emma' | 'dora';
/** Voz neuronal generada en la Mac (WAV). */
export async function getSpeech(text: string, voice: KokoroVoice, lang: 'en' | 'es'): Promise<Blob> {
  const res = await request('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text.slice(0, 400), voice, lang }),
  });
  return res.blob();
}

/** POST con JSON; devuelve la respuesta en JSON. */
export async function postJson<T = Record<string, unknown>>(path: string, body: unknown = {}, method = 'POST'): Promise<T> {
  const res = await request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return res.json() as Promise<T>;
}

// ---------- Notificaciones ----------
const b64uToBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export async function pushState(): Promise<'unsupported' | 'denied' | 'on' | 'off'> {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.ready;
  return (await reg.pushManager.getSubscription()) ? 'on' : 'off';
}

export async function enablePush(): Promise<void> {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Sin permiso para notificaciones');
  const { key } = await getJson<{ key: string }>('/api/push/key');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    // Si la Mac cambió de clave, hay que volver a suscribirse.
    const cur = sub.options.applicationServerKey;
    const same = cur && btoa(String.fromCharCode(...new Uint8Array(cur))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') === key;
    if (!same) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(key) });
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await postJson('/api/push/subscribe', { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
}

// ---------- Temporizadores y agenda ----------
export type Reminder = { id: string; kind: 'timer' | 'note'; text: string; at: number; remind: number; done: boolean; createdAt: string };
export const getReminders = () => getJson<{ items: Reminder[]; now: number }>('/api/reminders');
export const addTimer = (seconds: number, text = '') => postJson<{ item: Reminder }>('/api/reminders', { kind: 'timer', seconds, text });
export const addNote = (text: string, at: number, remind = 0) => postJson<{ item: Reminder }>('/api/reminders', { kind: 'note', text, at, remind });
export const deleteReminder = (id: string) => postJson(`/api/reminders/${encodeURIComponent(id)}`, {}, 'DELETE');
