// LA lista fija de acciones. El cliente solo puede pedir un id de esta lista;
// los parámetros se validan aquí (número en rango o texto acotado).
import * as mac from './mac.ts';
import * as phone from './samsung.ts';
import * as tvs from './tv.ts';

export type Param =
  | { kind: 'number'; min: number; max: number; step?: number }
  | { kind: 'text'; maxLength: number; placeholder: string };

export type Action = {
  id: string;
  device: 'mac' | 'samsung' | 'tv';
  /** Solo en las teles: cuál (uq75, nano80). */
  tv?: string;
  group: string;
  label: string;
  icon: string;
  /** Si existe, el panel pide confirmación y el servidor exige confirm: true. */
  danger?: string;
  param?: Param;
  run: (value?: number | string) => Promise<string | void>;
};

const A: Action[] = [];
const def = (a: Action) => A.push(a);

// ---------- Mac: apps ----------
for (const [id, app] of Object.entries(mac.MAC_APPS) as [mac.MacAppId, (typeof mac.MAC_APPS)[mac.MacAppId]][]) {
  def({ id: `mac.open.${id}`, device: 'mac', group: 'Apps', label: app.label, icon: id, run: () => mac.openApp(id) });
}
for (const id of ['discord', 'whatsapp', 'music', 'safari'] as const) {
  def({
    id: `mac.quit.${id}`,
    device: 'mac',
    group: 'Cerrar apps',
    label: `Cerrar ${mac.MAC_APPS[id].label}`,
    icon: 'close',
    run: () => mac.quitApp(id),
  });
}

// ---------- Mac: sonido ----------
def({
  id: 'mac.volume.set',
  device: 'mac',
  group: 'Sonido',
  label: 'Volumen',
  icon: 'volume',
  param: { kind: 'number', min: 0, max: 100, step: 5 },
  run: (v) => mac.setVolume(Number(v)),
});
def({
  id: 'mac.volume.up',
  device: 'mac',
  group: 'Sonido',
  label: 'Subir',
  icon: 'plus',
  run: async () => {
    const { volume } = await mac.getVolume();
    await mac.setVolume(volume + 10);
  },
});
def({
  id: 'mac.volume.down',
  device: 'mac',
  group: 'Sonido',
  label: 'Bajar',
  icon: 'minus',
  run: async () => {
    const { volume } = await mac.getVolume();
    await mac.setVolume(volume - 10);
  },
});
def({
  id: 'mac.volume.mute',
  device: 'mac',
  group: 'Sonido',
  label: 'Silenciar',
  icon: 'mute',
  run: async () => {
    const { muted } = await mac.getVolume();
    await mac.setMuted(!muted);
    return muted ? 'Sonido activado' : 'Silenciada';
  },
});
// ---------- Música (Apple Music) ----------
def({ id: 'mac.music.play', device: 'mac', group: 'Música', label: 'Poner música', icon: 'music', run: async () => { await mac.musicCommand('play'); return 'Música sonando'; } });
def({ id: 'mac.music.previous', device: 'mac', group: 'Música', label: 'Anterior', icon: 'prev', run: () => mac.musicCommand('previous track') });
def({ id: 'mac.music.playpause', device: 'mac', group: 'Música', label: 'Play/Pausa', icon: 'play', run: () => mac.musicCommand('playpause') });
def({ id: 'mac.music.next', device: 'mac', group: 'Música', label: 'Siguiente', icon: 'next', run: () => mac.musicCommand('next track') });
def({
  id: 'mac.music.shuffle',
  device: 'mac',
  group: 'Música',
  label: 'Aleatorio',
  icon: 'shuffle',
  run: async () => {
    const np = await mac.nowPlaying();
    const on = !np?.shuffle;
    await mac.setShuffle(on);
    return on ? 'Aleatorio activado' : 'Aleatorio desactivado';
  },
});
def({
  id: 'mac.music.playIndex',
  device: 'mac',
  group: 'Música',
  label: 'Poner canción de la playlist',
  icon: 'music',
  param: { kind: 'number', min: 1, max: 100000 },
  run: async (v) => {
    await mac.playPlaylistIndex(Number(v));
    return 'Canción puesta';
  },
});

// ---------- Mac: pantalla y energía ----------
def({ id: 'mac.display.sleep', device: 'mac', group: 'Pantalla', label: 'Bloquear / apagar pantalla', icon: 'lock', run: mac.sleepDisplay });
def({ id: 'mac.display.wake', device: 'mac', group: 'Pantalla', label: 'Despertar pantalla', icon: 'sun', run: mac.wakeDisplay });
def({
  id: 'mac.keepawake.toggle',
  device: 'mac',
  group: 'Pantalla',
  label: 'Mantener despierta',
  icon: 'coffee',
  run: async () => {
    mac.setKeepAwake(!mac.isKeepAwake());
    return mac.isKeepAwake() ? 'La Mac no se dormirá' : 'La Mac ya puede dormirse';
  },
});
def({
  id: 'mac.power.sleep',
  device: 'mac',
  group: 'Energía',
  label: 'Dormir la Mac',
  icon: 'moon',
  danger: 'La Mac se dormirá del todo y el panel dejará de responder hasta que la despiertes en persona.',
  run: async () => {
    setTimeout(() => void mac.sleepMac(), 1500);
    return 'Durmiendo en 1,5 s';
  },
});
def({
  id: 'mac.power.restart',
  device: 'mac',
  group: 'Energía',
  label: 'Reiniciar',
  icon: 'restart',
  danger: 'Se reiniciará la Mac. Las apps con cambios sin guardar pueden pedir confirmación.',
  run: async () => {
    setTimeout(() => void mac.restartMac(), 1500);
    return 'Reiniciando';
  },
});
def({
  id: 'mac.power.shutdown',
  device: 'mac',
  group: 'Energía',
  label: 'Apagar',
  icon: 'power',
  danger: 'Se apagará la Mac. No se puede volver a encender desde el teléfono.',
  run: async () => {
    setTimeout(() => void mac.shutdownMac(), 1500);
    return 'Apagando';
  },
});

// ---------- Mac: utilidades ----------
def({
  id: 'mac.clipboard.set',
  device: 'mac',
  group: 'Utilidades',
  label: 'Enviar al portapapeles',
  icon: 'clipboard',
  param: { kind: 'text', maxLength: 5000, placeholder: 'Texto o enlace para pegar en la Mac' },
  run: async (v) => {
    await mac.setClipboard(String(v));
    return 'Copiado en la Mac';
  },
});

// ---------- Proyectos ----------
for (const [id, p] of Object.entries(mac.PROJECTS) as [mac.ProjectId, (typeof mac.PROJECTS)[mac.ProjectId]][]) {
  def({ id: `project.code.${id}`, device: 'mac', group: 'Proyectos', label: `${p.label} en VS Code`, icon: 'vscode', run: () => mac.openInApp('vscode', p.path) });
  def({ id: `project.terminal.${id}`, device: 'mac', group: 'Proyectos', label: `${p.label} en Terminal`, icon: 'terminal', run: () => mac.openInApp('terminal', p.path) });
}

// ---------- Rutinas ----------
def({
  id: 'routine.work',
  device: 'mac',
  group: 'Rutinas',
  label: 'Modo trabajo',
  icon: 'work',
  run: async () => {
    await mac.openApp('vscode');
    await mac.openApp('terminal');
    await mac.openApp('discord');
    await mac.setVolume(30);
    return 'VS Code, Terminal y Discord abiertos; volumen al 30 %';
  },
});
def({
  id: 'routine.agenda',
  device: 'mac',
  group: 'Rutinas',
  label: 'Trabajar en Proyecto A',
  icon: 'work',
  run: async () => {
    await mac.openInApp('vscode', mac.PROJECTS['proyecto-a'].path);
    await mac.openInApp('terminal', mac.PROJECTS['proyecto-a'].path);
    return 'Proyecto A abierta en VS Code y Terminal';
  },
});
def({
  id: 'routine.miapp',
  device: 'mac',
  group: 'Rutinas',
  label: 'Trabajar en Proyecto B',
  icon: 'work',
  run: async () => {
    await mac.openInApp('vscode', mac.PROJECTS['proyecto-b'].path);
    await mac.openInApp('terminal', mac.PROJECTS['proyecto-b'].path);
    return 'Proyecto B abierta en VS Code y Terminal';
  },
});
def({
  id: 'routine.night',
  device: 'mac',
  group: 'Rutinas',
  label: 'Modo noche',
  icon: 'moon',
  run: async () => {
    mac.setKeepAwake(false);
    await mac.setVolume(10);
    return 'Volumen al 10 % y la Mac puede dormirse';
  },
});

// ---------- Samsung ----------
for (const [id, app] of Object.entries(phone.PHONE_APPS) as [phone.PhoneAppId, (typeof phone.PHONE_APPS)[phone.PhoneAppId]][]) {
  def({ id: `phone.open.${id}`, device: 'samsung', group: 'Apps', label: app.label, icon: id, run: () => phone.openPhoneApp(id) });
}
const KEY_LABELS: Record<phone.PhoneKey, [string, string, string]> = {
  home: ['Inicio', 'home', 'Control'],
  back: ['Atrás', 'back', 'Control'],
  wake: ['Encender pantalla', 'sun', 'Control'],
  sleep: ['Apagar pantalla', 'lock', 'Control'],
  volumeUp: ['Subir volumen', 'plus', 'Sonido'],
  volumeDown: ['Bajar volumen', 'minus', 'Sonido'],
  mute: ['Silenciar', 'mute', 'Sonido'],
  playPause: ['Play/Pausa', 'play', 'Sonido'],
  next: ['Siguiente', 'next', 'Sonido'],
  previous: ['Anterior', 'prev', 'Sonido'],
};
for (const [key, [label, icon, group]] of Object.entries(KEY_LABELS) as [phone.PhoneKey, [string, string, string]][]) {
  def({ id: `phone.key.${key}`, device: 'samsung', group, label, icon, run: () => phone.pressPhoneKey(key) });
}
def({
  id: 'phone.type',
  device: 'samsung',
  group: 'Utilidades',
  label: 'Escribir en el teléfono',
  icon: 'keyboard',
  param: { kind: 'text', maxLength: 500, placeholder: 'Se escribe en el campo activo del Samsung' },
  run: async (v) => {
    await phone.typeOnPhone(String(v));
    return 'Texto enviado';
  },
});
def({
  id: 'phone.wifi-adb',
  device: 'samsung',
  group: 'Utilidades',
  label: 'Activar control por Wi‑Fi',
  icon: 'wifi',
  run: () => phone.enablePhoneWifiAdb(),
});

// ---------- Teles LG ----------
for (const id of Object.keys(tvs.TVS) as tvs.TvId[]) {
  const t = (a: Omit<Action, 'device' | 'tv'>) => def({ ...a, device: 'tv', tv: id });
  t({ id: `tv.${id}.pair`, group: 'Vincular', label: 'Vincular', icon: 'link', run: () => tvs.tvPair(id) });
  t({ id: `tv.${id}.power.on`, group: 'Encendido', label: 'Encender', icon: 'power', run: () => tvs.tvPowerOn(id) });
  t({ id: `tv.${id}.power.off`, group: 'Encendido', label: 'Apagar', icon: 'power', run: () => tvs.tvPowerOff(id) });
  for (const [app, spec] of Object.entries(tvs.TV_APPS) as [tvs.TvAppId, (typeof tvs.TV_APPS)[tvs.TvAppId]][]) {
    t({ id: `tv.${id}.open.${app}`, group: 'Apps', label: spec.label, icon: app, run: () => tvs.tvOpenApp(id, app) });
  }
  t({ id: `tv.${id}.volume.up`, group: 'Sonido', label: 'Subir', icon: 'plus', run: () => tvs.tvVolumeUp(id) });
  t({ id: `tv.${id}.volume.down`, group: 'Sonido', label: 'Bajar', icon: 'minus', run: () => tvs.tvVolumeDown(id) });
  t({ id: `tv.${id}.mute`, group: 'Sonido', label: 'Silenciar', icon: 'mute', run: () => tvs.tvMute(id) });
  t({ id: `tv.${id}.channel.up`, group: 'Canales', label: 'Canal +', icon: 'up', run: () => tvs.tvChannelUp(id) });
  t({ id: `tv.${id}.channel.down`, group: 'Canales', label: 'Canal −', icon: 'down', run: () => tvs.tvChannelDown(id) });
  t({
    id: `tv.${id}.channel.set`,
    group: 'Canales',
    label: 'Ir al canal',
    icon: 'livetv',
    param: { kind: 'text', maxLength: 8, placeholder: 'Número, p. ej. 7 o 5-1' },
    run: (v) => tvs.tvOpenChannel(id, String(v)),
  });
  const keys: [tvs.TvButton, string, string][] = [
    ['UP', 'Arriba', 'up'],
    ['LEFT', 'Izquierda', 'left'],
    ['ENTER', 'OK', 'ok'],
    ['RIGHT', 'Derecha', 'right'],
    ['DOWN', 'Abajo', 'down'],
    ['BACK', 'Atrás', 'back'],
    ['HOME', 'Inicio', 'home'],
  ];
  for (const [b, label, icon] of keys) {
    t({ id: `tv.${id}.key.${b.toLowerCase()}`, group: 'Control', label, icon, run: () => tvs.tvButton(id, b) });
  }
  t({ id: `tv.${id}.play`, group: 'Control', label: 'Play', icon: 'play', run: () => tvs.tvPlay(id) });
  t({ id: `tv.${id}.pause`, group: 'Control', label: 'Pausa', icon: 'pause', run: () => tvs.tvPause(id) });
  for (const n of [1, 2, 3] as const) {
    t({ id: `tv.${id}.input.hdmi${n}`, group: 'Entradas', label: `HDMI ${n}`, icon: 'input', run: () => tvs.tvInput(id, n) });
  }
}

export const ACTIONS = new Map(A.map((a) => [a.id, a]));

/** Lo que ve el cliente (sin la función run). */
export const publicActions = () =>
  A.map(({ run: _run, ...rest }) => rest);

/** Valida el parámetro según la definición. Devuelve el valor limpio o un error. */
export function validateParam(a: Action, value: unknown): { ok: true; value?: number | string } | { ok: false; error: string } {
  if (!a.param) return { ok: true };
  if (a.param.kind === 'number') {
    const n = typeof value === 'number' ? value : Number.NaN;
    if (!Number.isFinite(n) || n < a.param.min || n > a.param.max) {
      return { ok: false, error: `Valor fuera de rango (${a.param.min}–${a.param.max})` };
    }
    return { ok: true, value: n };
  }
  if (typeof value !== 'string' || value.length === 0 || value.length > a.param.maxLength) {
    return { ok: false, error: `Texto vacío o de más de ${a.param.maxLength} caracteres` };
  }
  // Sin caracteres de control (salvo saltos de línea en el portapapeles).
  if (/[\u0000-\u0008\u000B-\u001F\u007F]/.test(value)) return { ok: false, error: 'Caracteres no permitidos' };
  return { ok: true, value };
}
