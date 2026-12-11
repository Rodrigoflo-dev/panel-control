// Servidor del panel. Escucha SOLO en 127.0.0.1; `tailscale serve` le pone HTTPS
// y lo hace accesible a los aparatos de tu tailnet.
import Fastify, { type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import { ACTIONS, publicActions, validateParam } from './actions.ts';
import { bearerToken, deviceForToken, redeemPairingCode } from './auth.ts';
import { claudeUsage, refreshUsage } from './claude-usage.ts';
import { habitsSummary, startHabits } from './habits.ts';
import { securityHeaders } from './headers.ts';
import { macStatus, musicArtwork, screenshotMac } from './mac.ts';
import { phoneStatus, screenshotPhone } from './samsung.ts';
import { tvStatus } from './tv.ts';
import { decide, getConfig, hookAuthorized, listPending, onPermission, onStop, setConfig, startBridge } from './claude-bridge.ts';
import { actOn, startWatchdog, topProcesses } from './watchdog.ts';
import { audioState, setAppVolume, setOutput, startAudio } from './audio.ts';
import { addReminder, listReminders, removeReminder, startReminders } from './reminders.ts';
import { addSub, notify, removeSubsFor, runAct, validEndpoint, vapidPublicKey } from './push.ts';
import { tailscaleHostname } from './tailscale.ts';
import { speak, TTS_LANGS, TTS_VOICES, ttsAvailable, type TtsLang, type TtsVoice } from './tts.ts';
import type { Device } from './store.ts';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PANEL_PORT ?? 4317);
const WEB_ROOT = fileURLToPath(new URL('../../dist/web/', import.meta.url));

declare module 'fastify' {
  interface FastifyRequest {
    device?: Device;
  }
}

// ---------- Hosts permitidos (anti DNS rebinding) ----------
const localHosts = [`127.0.0.1:${PORT}`, `localhost:${PORT}`];
let tsHost: string | null = await tailscaleHostname();
let lastTsLookup = Date.now();

async function isAllowedHost(host: string): Promise<boolean> {
  if (localHosts.includes(host) || host === tsHost) return true;
  // Si Tailscale arrancó después que el panel (o cambió el nombre), reintentar
  // como mucho una vez por minuto.
  if (host.endsWith('.ts.net') && Date.now() - lastTsLookup > 60_000) {
    lastTsLookup = Date.now();
    tsHost = (await tailscaleHostname()) ?? tsHost;
    return host === tsHost;
  }
  return false;
}
const originFor = (host: string) => (localHosts.includes(host) ? `http://${host}` : `https://${host}`);

const app = Fastify({
  logger: { level: 'info' },
  bodyLimit: 16 * 1024,
  // Campos desconocidos = petición rechazada (por defecto Fastify los quita y sigue).
  ajv: { customOptions: { removeAdditional: false, coerceTypes: false, allowUnionTypes: true } },
});

app.addHook('onRequest', async (req, reply) => {
  const host = req.headers['x-forwarded-host'] ?? req.headers.host;
  if (typeof host !== 'string' || !(await isAllowedHost(host))) {
    return reply.code(421).send({ error: 'host no permitido' });
  }
  const origin = req.headers.origin;
  if (origin && origin !== originFor(host)) {
    return reply.code(403).send({ error: 'origen no permitido' });
  }
});
app.addHook('onSend', securityHeaders);

// Todo /api/* exige token, salvo el emparejado.
// /api/push/act: botones de las notificaciones (el service worker no tiene el token;
// lleva un nonce de un solo uso que valida push.ts).
// /api/claude/hook/*: solo el hook local de Claude Code, con su secreto (claude-bridge.ts).
const PUBLIC_API = new Set(['/api/pair', '/api/push/act', '/api/claude/hook/stop', '/api/claude/hook/permission']);
app.addHook('preHandler', async (req: FastifyRequest, reply) => {
  const path = req.url.split('?')[0];
  if (!path.startsWith('/api/') || PUBLIC_API.has(path)) return;
  const device = await deviceForToken(bearerToken(req.headers.authorization));
  if (!device) return reply.code(401).send({ error: 'no autorizado' });
  req.device = device;
});

// ---------- Emparejado ----------
app.post<{ Body: { code: string } }>(
  '/api/pair',
  {
    schema: {
      body: {
        type: 'object',
        required: ['code'],
        additionalProperties: false,
        properties: { code: { type: 'string', pattern: '^[A-Z2-9]{8}$' } },
      },
    },
  },
  async (req, reply) => {
    const result = await redeemPairingCode(req.body.code);
    if (!result) return reply.code(400).send({ error: 'código inválido o caducado' });
    req.log.info({ device: result.device.name }, 'aparato emparejado');
    return { token: result.token, device: result.device.name };
  },
);

app.get('/api/hello', async (req) => ({
  mac: hostname(),
  device: req.device!.name,
  time: new Date().toISOString(),
}));

// ---------- Estado ----------
app.get('/api/status', async () => {
  const [m, p, t] = await Promise.allSettled([macStatus(), phoneStatus(), tvStatus()]);
  return {
    mac: m.status === 'fulfilled' ? m.value : null,
    samsung: p.status === 'fulfilled' ? p.value : { error: (p.reason as Error).message },
    tvs: t.status === 'fulfilled' ? t.value : [],
    time: new Date().toISOString(),
  };
});

app.get('/api/claude', async () => claudeUsage());
app.get('/api/habits', async () => habitsSummary());

// ---------- Notificaciones (Web Push) ----------
app.get('/api/push/key', async () => ({ key: await vapidPublicKey() }));

app.post<{ Body: { endpoint: string; p256dh: string; auth: string } }>(
  '/api/push/subscribe',
  {
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['endpoint', 'p256dh', 'auth'],
        properties: {
          endpoint: { type: 'string', maxLength: 1024 },
          p256dh: { type: 'string', pattern: '^[A-Za-z0-9_-]{80,100}$' },
          auth: { type: 'string', pattern: '^[A-Za-z0-9_-]{16,32}$' },
        },
      },
    },
  },
  async (req, reply) => {
    if (!validEndpoint(req.body.endpoint)) return reply.code(400).send({ error: 'servicio de push desconocido' });
    await addSub({ deviceId: req.device!.id, ...req.body, createdAt: new Date().toISOString() });
    req.log.info({ by: req.device!.name }, 'notificaciones activadas');
    return { ok: true };
  },
);
app.post('/api/push/unsubscribe', async (req) => {
  await removeSubsFor(req.device!.id);
  return { ok: true };
});
app.post('/api/push/test', async () => {
  const sent = await notify({ title: 'Nyx', body: 'Las notificaciones funcionan. Te aviso cuando importe.', tag: 'test', url: '/' });
  return { ok: sent > 0, sent };
});
app.post<{ Body: { nonce: string; action: string } }>(
  '/api/push/act',
  {
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['nonce', 'action'],
        properties: {
          nonce: { type: 'string', pattern: '^[A-Za-z0-9_-]{32}$' },
          action: { type: 'string', pattern: '^[a-z]{1,16}$' },
        },
      },
    },
  },
  async (req, reply) => {
    const r = await runAct(req.body.nonce, req.body.action);
    if (!r.ok) return reply.code(410).send({ error: 'caducado' });
    req.log.info({ action: req.body.action }, 'botón de notificación');
    return r;
  },
);

// ---------- Temporizadores y agenda ----------
app.get('/api/reminders', async () => ({ items: await listReminders(), now: Date.now() }));
app.post<{ Body: { kind: 'timer' | 'note'; text?: string; seconds?: number; at?: number; remind?: number } }>(
  '/api/reminders',
  {
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['kind'],
        properties: {
          kind: { type: 'string', enum: ['timer', 'note'] },
          text: { type: 'string', maxLength: 200 },
          seconds: { type: 'integer', minimum: 1, maximum: 86_400 },
          at: { type: 'integer', minimum: 0 },
          remind: { type: 'integer', enum: [0, 5, 10, 15, 30, 60, 120, 1440] },
        },
      },
    },
  },
  async (req, reply) => {
    const { kind, text = '', seconds, at, remind } = req.body;
    if (/[\u0000-\u001f\u007f]/.test(text)) return reply.code(400).send({ error: 'texto no válido' });
    let when: number;
    if (kind === 'timer') {
      if (!seconds) return reply.code(400).send({ error: 'falta la duración' });
      when = Date.now() + seconds * 1000;
    } else {
      if (!text.trim()) return reply.code(400).send({ error: 'falta el texto' });
      when = at ?? 0;
      if (when < Date.now() - 60_000 || when > Date.now() + 400 * 86_400_000) return reply.code(400).send({ error: 'fecha fuera de rango' });
    }
    try {
      const item = await addReminder({ kind, text, at: when, remind });
      req.log.info({ by: req.device!.name, kind }, 'recordatorio creado');
      return { ok: true, item };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  },
);
app.delete<{ Params: { id: string } }>(
  '/api/reminders/:id',
  { schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } } },
  async (req, reply) => ((await removeReminder(req.params.id)) ? { ok: true } : reply.code(404).send({ error: 'no existe' })),
);

// ---------- Claude Code ↔ teléfono ----------
const hookSchema = {
  body: {
    type: 'object',
    properties: {
      cwd: { type: 'string', maxLength: 1024 },
      tool_name: { type: 'string', maxLength: 200 },
      tool_input: { type: 'object' },
      last_assistant_message: { type: 'string', maxLength: 4000 },
    },
  },
};
// Solo desde la propia Mac: sin X-Forwarded-Host (lo pone tailscale serve) y con el secreto.
const fromLocalHook = (req: FastifyRequest) =>
  !req.headers['x-forwarded-host'] && req.headers.host === `127.0.0.1:${PORT}` && hookAuthorized(req.headers['x-panel-hook']);
app.post<{ Body: Record<string, unknown> }>('/api/claude/hook/stop', { bodyLimit: 64 * 1024, schema: hookSchema }, async (req, reply) => {
  if (!fromLocalHook(req)) return reply.code(401).send({ error: 'no autorizado' });
  void onStop(req.body ?? {});
  return { ok: true };
});
app.post<{ Body: Record<string, unknown> }>('/api/claude/hook/permission', { bodyLimit: 64 * 1024, schema: hookSchema }, async (req, reply) => {
  if (!fromLocalHook(req)) return reply.code(401).send({ error: 'no autorizado' });
  req.raw.setTimeout(10 * 60_000);
  const decision = await onPermission(req.body ?? {});
  if (decision) req.log.info({ decision }, 'permiso de Claude decidido en el teléfono');
  return { decision };
});
app.get('/api/claude/bridge', async () => ({ ...getConfig(), pending: listPending() }));
app.post<{ Body: { permissions?: 'off' | 'away' | 'always'; done?: 'off' | 'away' | 'always' } }>(
  '/api/claude/bridge',
  {
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        properties: { permissions: { type: 'string', enum: ['off', 'away', 'always'] }, done: { type: 'string', enum: ['off', 'away', 'always'] } },
      },
    },
  },
  async (req) => ({ ...(await setConfig(req.body)), pending: listPending() }),
);
app.post<{ Params: { id: string }; Body: { decision: 'allow' | 'deny' } }>(
  '/api/claude/permission/:id',
  {
    schema: {
      params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } },
      body: { type: 'object', additionalProperties: false, required: ['decision'], properties: { decision: { type: 'string', enum: ['allow', 'deny'] } } },
    },
  },
  async (req, reply) => {
    if (!decide(req.params.id, req.body.decision)) return reply.code(410).send({ error: 'Ya se resolvió' });
    req.log.info({ by: req.device!.name, decision: req.body.decision }, 'permiso de Claude');
    return { ok: true };
  },
);

// ---------- Sonido por app y salida ----------
app.get('/api/audio', async () => audioState());
app.post<{ Body: { uid: string } }>(
  '/api/audio/output',
  { schema: { body: { type: 'object', additionalProperties: false, required: ['uid'], properties: { uid: { type: 'string', minLength: 1, maxLength: 300 } } } } },
  async (req, reply) => {
    try {
      return await setOutput(req.body.uid);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  },
);
app.post<{ Body: { key: string; percent: number } }>(
  '/api/audio/app',
  {
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'percent'],
        properties: { key: { type: 'string', minLength: 5, maxLength: 600, pattern: '^(app|bundle):' }, percent: { type: 'integer', minimum: 0, maximum: 200 } },
      },
    },
  },
  async (req, reply) => {
    try {
      return await setAppVolume(req.body.key, req.body.percent);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  },
);

// ---------- Consumo de apps ----------
app.get('/api/processes', async () => topProcesses());
app.post<{ Body: { key: string; action: 'quit' | 'nice'; confirm?: boolean } }>(
  '/api/processes/act',
  {
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'action'],
        properties: {
          key: { type: 'string', maxLength: 300, pattern: '^(app:/.+\\.app|proc:\\d{1,7})$' },
          action: { type: 'string', enum: ['quit', 'nice'] },
          confirm: { type: 'boolean' },
        },
      },
    },
  },
  async (req, reply) => {
    if (req.body.action === 'quit' && req.body.confirm !== true) return reply.code(409).send({ error: 'requiere confirmación' });
    try {
      const message = await actOn(req.body.key, req.body.action);
      req.log.info({ by: req.device!.name, key: req.body.key, action: req.body.action }, 'consumo');
      return { ok: true, message };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  },
);

// ---------- Portada de la canción actual ----------
app.get('/api/music/artwork', async (_req, reply) => {
  const img = await musicArtwork().catch(() => null);
  if (!img) return reply.code(404).send({ error: 'sin portada' });
  return reply.type('image/jpeg').header('Cache-Control', 'private, max-age=3600').send(img);
});

// ---------- Capturas ----------
app.get<{ Params: { device: string } }>('/api/screenshot/:device', async (req, reply) => {
  const { device } = req.params;
  if (device !== 'mac' && device !== 'samsung') return reply.code(404).send({ error: 'aparato desconocido' });
  try {
    const img = device === 'mac' ? await screenshotMac() : await screenshotPhone();
    req.log.info({ by: req.device!.name, device }, 'captura');
    return reply.type('image/jpeg').send(img);
  } catch (err) {
    req.log.warn({ err }, 'captura fallida');
    return reply.code(500).send({
      error:
        device === 'mac'
          ? 'No se pudo capturar. ¿Tiene el panel permiso de Grabación de pantalla?'
          : 'No se pudo capturar el Samsung. ¿Está conectado?',
    });
  }
});

// ---------- Voz (Kokoro en la Mac) ----------
app.post<{ Body: { text: string; voice: TtsVoice; lang: TtsLang } }>(
  '/api/tts',
  {
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'voice', 'lang'],
        properties: {
          text: { type: 'string', minLength: 1, maxLength: 400 },
          voice: { type: 'string', enum: Object.keys(TTS_VOICES) },
          lang: { type: 'string', enum: Object.keys(TTS_LANGS) },
        },
      },
    },
  },
  async (req, reply) => {
    const { text, voice, lang } = req.body;
    if (/[\u0000-\u001f\u007f]/.test(text)) return reply.code(400).send({ error: 'texto no válido' });
    if (!ttsAvailable()) return reply.code(503).send({ error: 'Kokoro no está instalado en la Mac' });
    try {
      const wav = await speak(text, voice, lang);
      return reply.type('audio/wav').header('Cache-Control', 'private, max-age=86400').send(wav);
    } catch (err) {
      req.log.warn({ err }, 'voz fallida');
      return reply.code(500).send({ error: 'No pude generar la voz' });
    }
  },
);

// ---------- Acciones (lista fija) ----------
type LogEntry = { t: string; by: string; id: string; ok: boolean; message?: string };
const actionLog: LogEntry[] = [];

app.get('/api/actions', async () => ({ actions: publicActions(), log: actionLog.slice(-20).reverse() }));

app.post<{ Params: { id: string }; Body: { value?: unknown; confirm?: boolean } }>(
  '/api/actions/:id',
  {
    schema: {
      params: { type: 'object', properties: { id: { type: 'string', pattern: '^[a-zA-Z0-9.-]{1,64}$' } } },
      body: {
        type: 'object',
        additionalProperties: false,
        properties: { value: { type: ['number', 'string'] }, confirm: { type: 'boolean' } },
      },
    },
  },
  async (req, reply) => {
    const action = ACTIONS.get(req.params.id);
    if (!action) return reply.code(404).send({ error: 'acción desconocida' });
    if (action.danger && req.body?.confirm !== true) {
      return reply.code(409).send({ error: 'requiere confirmación', danger: action.danger });
    }
    const param = validateParam(action, req.body?.value);
    if (!param.ok) return reply.code(400).send({ error: param.error });

    const entry: LogEntry = { t: new Date().toISOString(), by: req.device!.name, id: action.id, ok: true };
    try {
      const message = (await action.run(param.value)) ?? 'Hecho';
      entry.message = message;
      return { ok: true, message };
    } catch (err) {
      entry.ok = false;
      entry.message = 'Falló';
      req.log.warn({ err, action: action.id }, 'acción fallida');
      return reply.code(500).send({ error: `No se pudo: ${action.label}` });
    } finally {
      actionLog.push(entry);
      if (actionLog.length > 200) actionLog.shift();
      req.log.info({ by: entry.by, action: entry.id, ok: entry.ok }, 'acción');
    }
  },
);

await app.register(fastifyStatic, { root: WEB_ROOT });

await app.listen({ host: HOST, port: PORT });
app.log.info(`Panel en http://${HOST}:${PORT}${tsHost ? ` · https://${tsHost}` : ''}`);

// Tareas de fondo ligeras.
await startHabits();
await startReminders();
await startBridge();
startWatchdog();
void startAudio();
void refreshUsage();
