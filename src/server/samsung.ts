// Control del Samsung por adb (USB o por Wi‑Fi a través de Tailscale).
import { ADB, run, runBinary, toSmallJpeg } from './exec.ts';

// Lista fija de apps del teléfono (paquetes comprobados con `pm list packages`).
export const PHONE_APPS = {
  whatsapp: { label: 'WhatsApp', pkg: 'com.whatsapp' },
  discord: { label: 'Discord', pkg: 'com.discord' },
  youtube: { label: 'YouTube', pkg: 'com.google.android.youtube' },
  claude: { label: 'Claude', pkg: 'com.anthropic.claude' },
  chatgpt: { label: 'ChatGPT', pkg: 'com.openai.chatgpt' },
  instagram: { label: 'Instagram', pkg: 'com.instagram.android' },
  tiktok: { label: 'TikTok', pkg: 'com.zhiliaoapp.musically' },
  netflix: { label: 'Netflix', pkg: 'com.netflix.mediaclient' },
  crunchyroll: { label: 'Crunchyroll', pkg: 'com.crunchyroll.crunchyroid' },
  camera: { label: 'Cámara', pkg: 'com.sec.android.app.camera' },
  maps: { label: 'Maps', pkg: 'com.google.android.apps.maps' },
  gmail: { label: 'Gmail', pkg: 'com.google.android.gm' },
  miapp: { label: 'MiApp', pkg: 'com.ejemplo.app' },
} as const;
export type PhoneAppId = keyof typeof PHONE_APPS;

export const PHONE_KEYS = {
  home: 'KEYCODE_HOME',
  back: 'KEYCODE_BACK',
  wake: 'KEYCODE_WAKEUP',
  sleep: 'KEYCODE_SLEEP',
  volumeUp: 'KEYCODE_VOLUME_UP',
  volumeDown: 'KEYCODE_VOLUME_DOWN',
  mute: 'KEYCODE_VOLUME_MUTE',
  playPause: 'KEYCODE_MEDIA_PLAY_PAUSE',
  next: 'KEYCODE_MEDIA_NEXT',
  previous: 'KEYCODE_MEDIA_PREVIOUS',
} as const;
export type PhoneKey = keyof typeof PHONE_KEYS;

// IP de Tailscale del teléfono: permite adb por Wi‑Fi en casa y fuera.
const PHONE_TAILSCALE_ADDR = process.env.PANEL_PHONE_ADB ?? '100.x.y.z:5555' /* IP de Tailscale del teléfono */;

/** Serial del aparato a usar: USB si está, si no el de red. */
async function serial(): Promise<string> {
  const { stdout } = await run(ADB, ['devices'], { timeout: 5000 });
  const devices = stdout
    .split('\n')
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter(([id, state]) => id && state === 'device')
    .map(([id]) => id!);
  const usb = devices.find((d) => !d.includes(':'));
  if (usb) return usb;
  if (devices.includes(PHONE_TAILSCALE_ADDR)) return PHONE_TAILSCALE_ADDR;
  // Intento de reconexión por Wi‑Fi (requiere haber hecho `adb tcpip 5555` antes).
  await run(ADB, ['connect', PHONE_TAILSCALE_ADDR], { timeout: 6000 }).catch(() => undefined);
  const again = await run(ADB, ['devices'], { timeout: 5000 });
  if (again.stdout.includes(`${PHONE_TAILSCALE_ADDR}\tdevice`)) return PHONE_TAILSCALE_ADDR;
  throw new Error('El Samsung no está conectado (ni por USB ni por Wi‑Fi)');
}

const shell = async (args: string[], timeout = 10_000) =>
  run(ADB, ['-s', await serial(), 'shell', ...args], { timeout });

/**
 * adb shell une los argumentos y los pasa a sh en el teléfono: hay que citar
 * todo lo que venga del usuario. Comillas simples + escape de comillas simples.
 */
function shQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

// Cada lectura ejecuta dumpsys EN el teléfono: se cachea 30 s para no
// gastarle batería ni calentarlo.
let phoneCache: { at: number; value: Promise<Awaited<ReturnType<typeof readPhoneStatus>>> } | null = null;
export function phoneStatus() {
  if (!phoneCache || Date.now() - phoneCache.at > 30_000) {
    const value = readPhoneStatus();
    phoneCache = { at: Date.now(), value };
    // Si falla, no guardar el error 30 s: reintentar en la siguiente petición.
    value.catch(() => {
      if (phoneCache?.value === value) phoneCache = null;
    });
  }
  return phoneCache.value;
}

async function readPhoneStatus() {
  const s = await serial();
  const [battery, screen, model] = await Promise.all([
    run(ADB, ['-s', s, 'shell', 'dumpsys', 'battery'], { timeout: 8000 }),
    run(ADB, ['-s', s, 'shell', 'dumpsys', 'power'], { timeout: 8000 }).catch(() => ({ stdout: '' })),
    run(ADB, ['-s', s, 'shell', 'getprop', 'ro.product.model'], { timeout: 5000 }),
  ]);
  const b = battery.stdout;
  const num = (re: RegExp) => Number(re.exec(b)?.[1] ?? NaN);
  const plugged = /AC powered: true|USB powered: true|Wireless powered: true/.test(b);
  const status = num(/^\s*status: (\d+)/m); // 2 = cargando, 5 = llena
  return {
    connection: s.includes(':') ? 'wifi' : 'usb',
    model: model.stdout.trim(),
    battery: {
      percent: num(/^\s*level: (\d+)/m),
      plugged,
      charging: status === 2,
      temperatureC: num(/^\s*temperature: (\d+)/m) / 10,
    },
    screenOn: /mWakefulness=Awake/.test(screen.stdout),
  };
}

export async function openPhoneApp(id: PhoneAppId): Promise<void> {
  await shell(['monkey', '-p', PHONE_APPS[id].pkg, '-c', 'android.intent.category.LAUNCHER', '1']);
}

export async function pressPhoneKey(key: PhoneKey): Promise<void> {
  await shell(['input', 'keyevent', PHONE_KEYS[key]]);
}

/** Escribe texto en el campo enfocado del teléfono. */
export async function typeOnPhone(text: string): Promise<void> {
  // `input text` usa %s para espacios; el resto se cita para sh.
  const encoded = text.replace(/%/g, '\\%').replace(/ /g, '%s');
  await shell(['input', 'text', shQuote(encoded)]);
}

export async function screenshotPhone(): Promise<Buffer> {
  const png = await runBinary(ADB, ['-s', await serial(), 'exec-out', 'screencap', '-p'], 20_000);
  return toSmallJpeg(png, 1400);
}

/** Activa adb por Wi‑Fi (hace falta USB la primera vez y tras reiniciar el teléfono). */
export async function enablePhoneWifiAdb(): Promise<string> {
  const s = await serial();
  if (s.includes(':')) return 'Ya está conectado por Wi‑Fi';
  await run(ADB, ['-s', s, 'tcpip', '5555'], { timeout: 10_000 });
  await new Promise((r) => setTimeout(r, 2000));
  const { stdout } = await run(ADB, ['connect', PHONE_TAILSCALE_ADDR], { timeout: 10_000 });
  return stdout.trim();
}
