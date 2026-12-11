// Comandos de voz: "hi Nyx, can you open WhatsApp please?" / "abre Discord".
// El texto reconocido solo se traduce a un id de la lista fija de acciones
// del servidor: nunca se envía como comando.
import type { ActionInfo, Music, TvStatus } from './api.ts';
import { avatarName } from './persona.ts';

export type Command =
  | { kind: 'action'; id: string; value?: number | string }
  | { kind: 'screenshot'; device: 'mac' | 'samsung' }
  | { kind: 'greet' }
  | { kind: 'go'; tab: 'mac' | 'tv' | 'samsung' | 'claude' | 'home' | 'agenda' }
  | { kind: 'timer'; seconds: number; label: string }
  | { kind: 'note'; text: string; at: number | null; remind: number }
  | { kind: 'unknown' };

/** minúsculas, sin acentos ni signos. */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Cómo puede sonar cada app (inglés y español).
const APP_ALIASES: Record<string, string[]> = {
  whatsapp: ['whatsapp', 'whats app', 'whatsap', 'wasap', 'guasap', 'whats'],
  discord: ['discord', 'discor'],
  vscode: ['vs code', 'vscode', 'visual studio', 'visual', 'code', 'editor', 'b s code', 'v s code'],
  terminal: ['terminal', 'the terminal', 'consola'],
  safari: ['safari'],
  chrome: ['chrome', 'google chrome', 'crome'],
  music: ['apple music', 'music', 'musica'],
  obs: ['obs', 'o b s'],
  youtube: ['youtube', 'you tube'],
  claude: ['claude', 'cloud', 'clod'],
  chatgpt: ['chatgpt', 'chat gpt', 'chat g p t'],
  instagram: ['instagram', 'insta'],
  tiktok: ['tiktok', 'tik tok'],
  netflix: ['netflix'],
  crunchyroll: ['crunchyroll', 'crunchy roll', 'crunchy'],
  camera: ['camera', 'camara'],
  maps: ['google maps', 'maps', 'mapas', 'mapa'],
  gmail: ['gmail', 'mail', 'correo', 'email'],
  miapp: ['miapp', 'miapp', 'miapp'],
};

const has = (t: string, re: RegExp) => re.test(t);

// ---------- Frases que le enseñas (guardadas en este teléfono) ----------
// Solo guardan "frase → id de la lista fija" (o una sección): no amplían lo que se puede hacer.
export type Learned = { phrase: string; id: string; label: string };
const LEARN_KEY = 'panel-learned';
export function learnedList(): Learned[] {
  try {
    const v = JSON.parse(localStorage.getItem(LEARN_KEY) ?? '[]') as Learned[];
    return Array.isArray(v) ? v.filter((x) => typeof x?.phrase === 'string' && typeof x?.id === 'string') : [];
  } catch {
    return [];
  }
}
/** La frase sin saludo, nombre de Nyx ni cortesías: "hi nyx can you X please" → "x". */
export function cleanPhrase(raw: string): string {
  const name = normalize(avatarName());
  return normalize(raw)
    .replace(new RegExp(`\\b(${name}|nyx|nix|nics)\\b`, 'g'), ' ')
    .replace(/^(hi|hey|hello|hola|oye|ey|okay|ok|bueno)\b/, ' ')
    .replace(/\b(please|por favor|porfa|porfavor|can you|could you|would you|puedes|podrias|me puedes|quiero que)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
export function learn(raw: string, id: string, label: string): string {
  const phrase = cleanPhrase(raw);
  if (!phrase) return phrase;
  const list = learnedList().filter((l) => l.phrase !== phrase);
  list.unshift({ phrase, id, label });
  localStorage.setItem(LEARN_KEY, JSON.stringify(list.slice(0, 100)));
  return phrase;
}
export function forget(phrase: string): void {
  localStorage.setItem(LEARN_KEY, JSON.stringify(learnedList().filter((l) => l.phrase !== phrase)));
}
function fromLearned(raw: string, ids: Set<string>): Command | null {
  const key = cleanPhrase(raw);
  if (!key) return null;
  const list = learnedList();
  // Exacta primero; si no, la frase aprendida más larga contenida en lo que dijo.
  const hit =
    list.find((l) => l.phrase === key) ??
    list.filter((l) => l.phrase.length >= 4 && new RegExp(`\\b${l.phrase}\\b`).test(key)).sort((a, b) => b.phrase.length - a.phrase.length)[0];
  if (!hit) return null;
  if (hit.id.startsWith('go:')) {
    const tab = hit.id.slice(3);
    return ['mac', 'tv', 'samsung', 'claude', 'home', 'agenda'].includes(tab) ? { kind: 'go', tab: tab as 'mac' } : null;
  }
  return ids.has(hit.id) ? { kind: 'action', id: hit.id } : null;
}

function findApp(t: string): string | null {
  // El alias más largo primero ("apple music" antes que "music").
  let best: { id: string; len: number } | null = null;
  for (const [id, aliases] of Object.entries(APP_ALIASES)) {
    for (const a of aliases) {
      if (new RegExp(`\\b${a}\\b`).test(t) && (!best || a.length > best.len)) best = { id, len: a.length };
    }
  }
  return best?.id ?? null;
}

export function parseCommand(raw: string, actions: ActionInfo[], music: Music | null, tvs: TvStatus[] = []): Command {
  const ids = new Set(actions.map((a) => a.id));
  const pick = (...cands: string[]): Command => {
    const id = cands.find((c) => ids.has(c));
    return id ? { kind: 'action', id } : { kind: 'unknown' };
  };
  const taught = fromLearned(raw, ids);
  if (taught) return taught;
  let t = normalize(raw);

  // Temporizadores y recordatorios (antes que las apps: "pon un temporizador").
  const timeCmd = parseTimeCommand(t);
  if (timeCmd) return timeCmd;
  const onPhone = has(t, /\b(phone|samsung|cell|mobile|telefono|celular|cel|movil)\b/);

  // Teles: solo si se nombra la tele o los canales.
  const tvCmd = parseTv(t, ids, tvs);
  if (tvCmd) return tvCmd;

  // Rutinas
  if (has(t, /\b(work mode|modo trabajo|modo de trabajo)\b/)) return pick('routine.work');
  if (has(t, /\b(night mode|modo noche|modo nocturno)\b/)) return pick('routine.night');
  if (has(t, /\b(work on|trabajar en|trabajemos en)\b/) && has(t, /\bmiapp\b/)) return pick('routine.miapp');
  if (has(t, /\b(work on|trabajar en|trabajemos en)\b/) && has(t, /\bagenda\b/)) return pick('routine.agenda');

  // Captura
  if (has(t, /\b(screenshot|screen shot|captura|capture)\b/)) return { kind: 'screenshot', device: onPhone ? 'samsung' : 'mac' };

  // Música
  const musicWords = /\b(song|track|music|musica|cancion|tema)\b/;
  if (has(t, /\b(skip|siguiente)\b/) || (has(t, /\b(next|salta|pasa)\b/) && has(t, musicWords))) return pick('mac.music.next');
  if (has(t, /\b(previous|last song|anterior)\b/) || (has(t, /\b(go back|regresa)\b/) && has(t, musicWords))) return pick('mac.music.previous');
  if (has(t, /\b(shuffle|aleatorio|random)\b/)) return pick('mac.music.shuffle');
  if (has(t, /\b(pause|stop the music|stop music|pausa|pausar|para la musica|deten la musica)\b/)) {
    return music?.state === 'playing' ? pick('mac.music.playpause') : { kind: 'unknown' };
  }
  if (has(t, /\b(play|resume|put on some music|pon musica|ponme musica|reproduce|dale play)\b/) && !has(t, /\b(open|abre)\b/)) {
    return music && music.state === 'paused' ? pick('mac.music.playpause') : pick('mac.music.play');
  }

  // Volumen
  const level = t.match(/\b(?:volume|volumen)\b.*?\b(\d{1,3})\b/);
  if (level) {
    const v = Math.max(0, Math.min(100, Number(level[1])));
    return ids.has('mac.volume.set') ? { kind: 'action', id: 'mac.volume.set', value: Math.round(v / 5) * 5 } : { kind: 'unknown' };
  }
  if (has(t, /\b(louder|turn it up|volume up|turn up|sube|subele|mas volumen|mas alto)\b/)) return pick('mac.volume.up');
  if (has(t, /\b(quieter|turn it down|volume down|turn down|baja|bajale|menos volumen|mas bajo)\b/)) return pick('mac.volume.down');
  if (has(t, /\b(mute|unmute|silence|silencia|silenciar)\b/)) return pick('mac.volume.mute');

  // Pantalla y energía (las peligrosas piden confirmación en el panel)
  if (has(t, /\b(lock|bloquea|bloquear|apaga la pantalla|turn off the screen)\b/)) return pick('mac.display.sleep');
  if (has(t, /\b(wake up the screen|wake the screen|despierta la pantalla|enciende la pantalla|turn on the screen)\b/)) return pick('mac.display.wake');
  if (has(t, /\b(keep awake|stay awake|mantener despierta|mantenla despierta)\b/)) return pick('mac.keepawake.toggle');
  if (has(t, /\b(restart|reboot|reinicia|reiniciar)\b/)) return pick('mac.power.restart');
  if (has(t, /\b(shut down|shutdown|power off|apaga la mac|apagar la mac)\b/)) return pick('mac.power.shutdown');
  if (has(t, /\b(go to sleep|duerme la mac|dormir la mac|put the mac to sleep)\b/)) return pick('mac.power.sleep');

  // Proyectos: "open MiApp" / "abre agenda en la terminal" → el proyecto en la Mac.
  // Solo "en el celular" abre la app MiApp del teléfono.
  const project = has(t, /\b(miapp|miapp|miapp|miapp)\b/) ? 'proyecto-b' : has(t, /\b(agenda|proyecto)\b/) ? 'proyecto-a' : null;
  if (project && !(onPhone && project === 'proyecto-b') && !has(t, /\b(close|quit|cierra|cerrar)\b/)) {
    if (has(t, /\b(terminal|consola)\b/)) return pick(`project.terminal.${project}`);
    if (has(t, /\b(both|everything|todo|ambos)\b/)) return pick(project === 'proyecto-b' ? 'routine.miapp' : 'routine.agenda');
    return pick(`project.code.${project}`);
  }

  // Abrir / cerrar apps
  const app = findApp(t);
  if (app) {
    if (has(t, /\b(close|quit|kill|cierra|cerrar|cierrame)\b/)) return pick(`mac.quit.${app}`);
    if (has(t, /\b(open|launch|start|run|show|abre|abrir|abreme|inicia|pon|ponme|lanza|bring up)\b/) || t.split(' ').length <= 4) {
      return onPhone ? pick(`phone.open.${app}`, `mac.open.${app}`) : pick(`mac.open.${app}`, `phone.open.${app}`);
    }
  }

  // Ir a una sección: "voy a trabajar en la Mac", "let's use the TVs", "how's my Samsung".
  if (has(t, /\b(mac|macbook|computadora|compu|laptop|work|trabajar|trabajare|trabajo)\b/)) return { kind: 'go', tab: 'mac' };
  if (has(t, /\b(tv|tvs|tele|teles|television|televisores|televisiones)\b/)) return { kind: 'go', tab: 'tv' };
  if (has(t, /\b(samsung|phone|telefono|celular)\b/)) return { kind: 'go', tab: 'samsung' };
  if (has(t, /\b(claude|tokens|limite|limit|sesiones|sessions)\b/)) return { kind: 'go', tab: 'claude' };
  if (has(t, /\b(calendario|calendar|recordatorios|reminders|pendientes|my schedule|mi agenda|temporizadores|timers)\b/)) return { kind: 'go', tab: 'agenda' };
  if (has(t, /\b(home|inicio|portada|start)\b/)) return { kind: 'go', tab: 'home' };

  // Solo un saludo ("hi Nyx")
  t = t.replace(/\b(please|por favor|porfa|can you|could you|puedes|podrias)\b/g, '').trim();
  if (has(t, /^(hi|hey|hello|hola|oye|ey|buenas)\b/) && t.split(' ').length <= 3) return { kind: 'greet' };
  return { kind: 'unknown' };
}

// ---------- Reconocimiento de voz del navegador ----------
type SR = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  processLocally?: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type SRCtor = (new () => SR) & {
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>;
  install?: (o: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
};

function ctor(): SRCtor | null {
  const w = window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const canListen = () => ctor() !== null;

let current: SR | null = null;

/**
 * Escucha una frase. onPartial recibe lo que va oyendo; la promesa da la frase
 * final ('' si no oyó nada). Si el teléfono puede reconocer sin internet, lo usa.
 */
export async function listenOnce(langTag: string, onPartial: (text: string) => void): Promise<string> {
  const C = ctor();
  if (!C) throw new Error('unsupported');
  current?.abort();
  const rec = new C();
  current = rec;
  rec.lang = langTag;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  rec.continuous = false;
  try {
    const opts = { langs: [langTag], processLocally: true };
    const state = await C.available?.(opts);
    if (state === 'available') rec.processLocally = true;
    else if (state === 'downloadable') void C.install?.(opts); // para la próxima vez
  } catch {
    /* sin reconocimiento local: usa el del sistema */
  }
  return new Promise((resolve, reject) => {
    let heard = '';
    rec.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i]![0]?.transcript ?? '';
      heard = text;
      onPartial(text);
    };
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      reject(new Error(e.error));
    };
    rec.onend = () => {
      if (current === rec) current = null;
      resolve(heard.trim());
    };
    rec.start();
  });
}

export function stopListening(): void {
  current?.stop();
}

const TV_APP_WORDS: [string, RegExp][] = [
  ['netflix', /\bnetflix\b/],
  ['youtube', /\b(youtube|you tube)\b/],
  ['crunchyroll', /\b(crunchyroll|crunchy roll|crunchy)\b/],
  ['disney', /\b(disney|disney plus)\b/],
  ['prime', /\b(prime|prime video|amazon)\b/],
  ['max', /\b(hbo|max)\b/],
  ['spotify', /\bspotify\b/],
  ['livetv', /\b(live tv|tv en vivo|television abierta|canales)\b/],
];

// Cómo se puede llamar a cada tele (luego: cuarto / sala).
const TV_NAMES: Record<string, string[]> = { uq75: ['uq', 'u q', 'sala', 'living', 'living room'], nano80: ['nano', 'cuarto', 'recamara', 'bedroom', 'my room', 'habitacion'] };

function parseTv(t: string, ids: Set<string>, tvs: TvStatus[]): Command | null {
  const tvWord = /\b(tv|tele|television|tevi|televisor|t v)\b/;
  const channelWord = /\b(channel|canal)\b/;
  if (!has(t, tvWord) && !has(t, channelWord)) return null;
  // ¿Cuál? Por nombre si lo dice; si no, la que esté prendida; si no, la primera vinculada.
  const named = tvs.find((x) => (TV_NAMES[x.id] ?? []).some((w) => new RegExp(`\\b${w}\\b`).test(t)));
  const target = named ?? tvs.find((x) => x.paired && x.on) ?? tvs.find((x) => x.paired) ?? tvs[0];
  if (!target) return null;
  const id = (s: string): Command => (ids.has(`tv.${target.id}.${s}`) ? { kind: 'action', id: `tv.${target.id}.${s}` } : { kind: 'unknown' });

  if (has(t, /\b(turn off|switch off|shut off|apaga|apagar|apagala)\b/)) return id('power.off');
  if (has(t, /\b(turn on|switch on|enciende|encender|prende|prender|prendela|enciendela)\b/)) return id('power.on');
  const num = t.match(/\b(?:channel|canal)\s*(?:number|numero)?\s*(\d{1,4})\b/);
  if (num) return ids.has(`tv.${target.id}.channel.set`) ? { kind: 'action', id: `tv.${target.id}.channel.set`, value: num[1]! } : { kind: 'unknown' };
  if (has(t, channelWord) && has(t, /\b(up|next|sube|subele|siguiente|arriba|adelante)\b/)) return id('channel.up');
  if (has(t, channelWord) && has(t, /\b(down|previous|baja|bajale|anterior|abajo|atras)\b/)) return id('channel.down');
  if (has(t, /\b(louder|volume up|turn it up|turn up|sube|subele|mas volumen|mas alto)\b/)) return id('volume.up');
  if (has(t, /\b(quieter|volume down|turn it down|turn down|baja|bajale|menos volumen|mas bajo)\b/)) return id('volume.down');
  if (has(t, /\b(mute|unmute|silence|silencia|silenciar)\b/)) return id('mute');
  if (has(t, /\b(pause|pausa|pausar)\b/)) return id('pause');
  const hdmi = t.match(/\b(?:hdmi|h d m i|entrada)\s*(\d)\b/);
  if (hdmi && ['1', '2', '3'].includes(hdmi[1]!)) return id(`input.hdmi${hdmi[1]}`);
  for (const [app, re] of TV_APP_WORDS) if (has(t, re)) return id(`open.${app}`);
  if (has(t, /\b(play|reproduce|dale play|continua)\b/)) return id('play');
  if (has(t, /\b(home|inicio|menu)\b/)) return id('key.home');
  return null;
}

// ---------- Tiempo: "pon un temporizador de 10 minutos", "recuérdame X mañana a las 5" ----------
const WORD_NUM: Record<string, number> = {
  un: 1, una: 1, uno: 1, one: 1, dos: 2, two: 2, tres: 3, three: 3, cuatro: 4, four: 4, cinco: 5, five: 5,
  seis: 6, six: 6, siete: 7, seven: 7, ocho: 8, eight: 8, nueve: 9, nine: 9, diez: 10, ten: 10, once: 11,
  eleven: 11, doce: 12, twelve: 12, quince: 15, fifteen: 15, veinte: 20, twenty: 20, veinticinco: 25,
  treinta: 30, thirty: 30, cuarenta: 40, forty: 40, cincuenta: 50, fifty: 50, sesenta: 60, sixty: 60, noventa: 90, ninety: 90,
};
const NUM = `(\\d+(?:[.,]\\d+)?|${Object.keys(WORD_NUM).join('|')})`;
const num = (x: string) => WORD_NUM[x] ?? Number(x.replace(',', '.'));
const UNIT_S: [RegExp, number][] = [
  [/^(segundos?|seconds?|secs?)$/, 1],
  [/^(minutos?|minutes?|mins?)$/, 60],
  [/^(horas?|hours?|hrs?)$/, 3600],
];

/** Duración en segundos dentro del texto (y el texto sin ella), o null. */
export function findDuration(t: string): { seconds: number; rest: string } | null {
  let seconds = 0;
  let rest = ` ${t} `;
  const half = /\b(media hora|half an hour|half hour)\b/;
  if (half.test(rest)) {
    seconds += 1800;
    rest = rest.replace(half, ' ');
  }
  const aUnit = /\b(an?|one) (hour|minute)\b/;
  const am = aUnit.exec(rest);
  if (am) {
    seconds += am[2] === 'hour' ? 3600 : 60;
    rest = rest.replace(aUnit, ' ');
  }
  const re = new RegExp(`\\b${NUM} (segundos?|seconds?|secs?|minutos?|minutes?|mins?|horas?|hours?|hrs?)( y media| and a half)?\\b`, 'g');
  rest = rest.replace(re, (_m, n: string, unit: string, plusHalf?: string) => {
    const mult = UNIT_S.find(([r]) => r.test(unit))![1];
    seconds += num(n) * mult + (plusHalf ? mult / 2 : 0);
    return ' ';
  });
  return seconds > 0 ? { seconds: Math.round(seconds), rest } : null;
}

const WEEKDAYS: [string, number][] = [
  ['domingo|sunday', 0], ['lunes|monday', 1], ['martes|tuesday', 2], ['miercoles|wednesday', 3],
  ['jueves|thursday', 4], ['viernes|friday', 5], ['sabado|saturday', 6],
];
const MONTHS = ['enero|january|jan', 'febrero|february|feb', 'marzo|march|mar', 'abril|april|apr', 'mayo|may', 'junio|june|jun', 'julio|july|jul', 'agosto|august|aug', 'septiembre|setiembre|september|sept|sep', 'octubre|october|oct', 'noviembre|november|nov', 'diciembre|december|dec'];

/** Fecha y hora absolutas ("mañana a las 5 de la tarde", "friday at 10am"), o null. */
export function findWhen(t0: string, now = new Date()): { at: number; rest: string } | null {
  let t = ` ${t0.replace(/(\d)(am|pm)\b/g, '$1 $2')} `;
  let period: 'am' | 'pm' | null = null;
  const take = (re: RegExp) => {
    const m = re.exec(t);
    if (m) t = t.replace(re, ' ');
    return m;
  };
  if (/\b(esta noche|tonight)\b/.test(t)) period = 'pm';
  if (take(/\b(de la manana|en la manana|por la manana|in the morning|a m|am)\b/)) period = 'am';
  if (take(/\b(de la tarde|en la tarde|por la tarde|de la noche|en la noche|por la noche|in the afternoon|in the evening|at night|p m|pm)\b/)) period = 'pm';

  // Día
  let dayOffset: number | null = null;
  let date: Date | null = null;
  if (take(/\b(pasado manana|day after tomorrow)\b/)) dayOffset = 2;
  else if (take(/\b(manana|tomorrow)\b/)) dayOffset = 1;
  else if (take(/\b(hoy|today|tonight|esta noche)\b/)) dayOffset = 0;
  for (const [names, wd] of WEEKDAYS) {
    if (dayOffset === null && take(new RegExp(`\\b(?:el proximo |el |este |on |this |next )?(?:${names})\\b`))) {
      dayOffset = (wd - now.getDay() + 7) % 7 || 7;
    }
  }
  for (let i = 0; i < 12 && !date; i++) {
    const m =
      take(new RegExp(`\\b(?:el )?(\\d{1,2}) de (?:${MONTHS[i]})\\b`)) ??
      take(new RegExp(`\\b(?:on )?(?:${MONTHS[i]}) (\\d{1,2})(?:st|nd|rd|th)?\\b`));
    if (m) {
      date = new Date(now.getFullYear(), i, Number(m[1]));
      if (date.getTime() < new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) date.setFullYear(now.getFullYear() + 1);
    }
  }

  // Hora
  let hour: number | null = null;
  let minute = 0;
  if (take(/\b(mediodia|medio dia|noon|midday)\b/)) hour = 12;
  else if (take(/\b(medianoche|midnight)\b/)) hour = 0;
  const HN = `(\\d{1,2}|${Object.keys(WORD_NUM).filter((k) => WORD_NUM[k]! <= 12).join('|')})`;
  const tm =
    hour !== null
      ? null
      : (take(new RegExp(`\\b(?:a las|a la|at|para las|by) ${HN}(?: (\\d{2}))?(?: (y media|y cuarto|menos cuarto|thirty|fifteen|forty five))?(?: (?:o clock|en punto|horas))?\\b`)) ??
        take(/\b(\d{1,2}) (\d{2})\b/) ??
        (period ? take(new RegExp(`\\b${HN}\\b`)) : null));
  if (tm) {
    hour = num(tm[1]!);
    if (tm[2]) minute = Number(tm[2]);
    const extra = tm[3];
    if (extra === 'y media' || extra === 'thirty') minute = 30;
    else if (extra === 'y cuarto' || extra === 'fifteen') minute = 15;
    else if (extra === 'forty five') minute = 45;
    else if (extra === 'menos cuarto') {
      hour -= 1;
      minute = 45;
    }
  }
  if (hour === null && dayOffset === null && !date) return null;
  if (hour !== null) {
    if (hour > 23 || minute > 59) return null;
    if (period === 'pm' && hour < 12) hour += 12;
    else if (period === 'am' && hour === 12) hour = 0;
    else if (!period && hour >= 1 && hour <= 7) hour += 12; // "a las 4" = de la tarde
  }
  const base = date ?? new Date(now.getFullYear(), now.getMonth(), now.getDate() + (dayOffset ?? 0));
  base.setHours(hour ?? 9, hour === null ? 0 : minute, 0, 0);
  // Solo la hora y ya pasó hoy: mañana.
  if (dayOffset === null && !date && base.getTime() <= now.getTime()) base.setDate(base.getDate() + 1);
  return { at: base.getTime(), rest: t };
}

const LEAD = /^\s*(?:(?:que|to|de|para|for|about|sobre|el|la|me|a|an|that|i have|i need|tengo|hay|necesito|y)\s+)+/;
const TAIL = /(?:\s+(?:please|por favor|porfa|que|to|para|for|de|el|la|a|at|in|en|on|y|and))+\s*$/;
function tidy(s: string): string {
  const out = ` ${s} `.replace(/\s+/g, ' ').replace(LEAD, '').replace(TAIL, '').trim();
  return out.charAt(0).toUpperCase() + out.slice(1);
}

const FILLER = /\b(hey|hi|oye|ey|nyx|nix|please|por favor|porfa|can you|could you|puedes|podrias)\b/g;

function parseTimeCommand(t: string): Command | null {
  const TIMER = /\b(temporizador|timer|cronometro|countdown|alarma|alarm)\b/;
  const REMIND = /\b(recuerdame|recordarme|recordatorio|remind me|reminder|apunta|apuntame|anota|anotame|agendame|schedule|note that|write down|add to my calendar|add to calendar|ponlo en el calendario|en el calendario|in my calendar)\b/;
  if (TIMER.test(t) && !REMIND.test(t)) {
    const d = findDuration(t);
    if (!d) return null;
    const label = d.rest
      .replace(TIMER, ' ')
      .replace(FILLER, ' ')
      .replace(/\b(pon|ponme|pone|set|start|inicia|crea|create|haz|make|un|una|a|an|de|of)\b/g, ' ');
    return { kind: 'timer', seconds: Math.min(d.seconds, 86_400), label: tidy(label) };
  }
  if (!REMIND.test(t)) {
    // "avísame en 10 minutos" sin más = temporizador.
    if (!/\b(avisame|despiertame|tell me|wake me|ping me|let me know) (en|in) /.test(t)) return null;
    const d = findDuration(t);
    if (!d) return null;
    const label = d.rest.replace(/\b(avisame|despiertame|tell me|wake me|ping me|let me know|en|in)\b/g, ' ').replace(FILLER, ' ');
    return { kind: 'timer', seconds: Math.min(d.seconds, 86_400), label: tidy(label) };
  }
  let rest = t.replace(REMIND, ' ').replace(FILLER, ' ').replace(/\b(set a|pon un|ponme un|crea un)\b/g, ' ');
  // Relativo: "en 20 minutos", "in 2 hours", "dentro de una hora".
  if (/\b(en|in|dentro de) /.test(rest)) {
    const rel = findDuration(rest);
    if (rel) {
      const text = tidy(rel.rest.replace(/\bdentro de\b/g, ' ').replace(/\b(en|in)\s*$/, ' '));
      return { kind: 'note', text: text || 'Recordatorio', at: Date.now() + rel.seconds * 1000, remind: 0 };
    }
  }
  const when = findWhen(rest);
  if (when) rest = when.rest;
  const text = tidy(rest);
  if (!text) return null;
  const at = when?.at ?? null;
  const remind = at && at - Date.now() > 2 * 3600_000 ? 15 : 0;
  return { kind: 'note', text, at, remind };
}
