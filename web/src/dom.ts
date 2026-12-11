// Ayudantes de DOM. Todo el texto entra con textContent: nunca innerHTML.
import {
  createElement,
  ArrowLeft,
  Battery,
  BatteryCharging,
  Bot,
  Briefcase,
  Camera,
  Cat,
  Clapperboard,
  Clipboard,
  Code,
  Coffee,
  Compass,
  Cpu,
  Globe,
  House,
  Image,
  Keyboard,
  Laptop,
  Lock,
  Mail,
  Map,
  MemoryStick,
  MessageCircle,
  MessagesSquare,
  Minus,
  Moon,
  Music,
  Music2,
  Play,
  Plus,
  Power,
  RotateCcw,
  SkipBack,
  SkipForward,
  Smartphone,
  Sparkles,
  SquareTerminal,
  Sun,
  Tv,
  TvMinimalPlay,
  Video,
  Volume2,
  VolumeX,
  Wifi,
  X,
  Mic,
  MicOff,
  Pause,
  Settings,
  Shuffle,
  AudioLines,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Cable,
  Link,
  Popcorn,
  Castle,
  CalendarClock,
  Timer,
  BellRing,
  Trash2,
  Gauge,
  ShieldCheck,
  Activity,
  Headphones,
  Speaker,
  Bluetooth,
  Monitor,
  Usb,
  Cast,
  type IconNode,
} from 'lucide';

const ICONS: Record<string, IconNode> = {
  // apps
  discord: MessagesSquare,
  vscode: Code,
  terminal: SquareTerminal,
  safari: Compass,
  whatsapp: MessageCircle,
  chrome: Globe,
  music: Music,
  obs: Video,
  youtube: TvMinimalPlay,
  claude: Sparkles,
  chatgpt: Bot,
  instagram: Image,
  tiktok: Music2,
  netflix: Clapperboard,
  crunchyroll: Tv,
  camera: Camera,
  maps: Map,
  gmail: Mail,
  miapp: Cat,
  // controles
  close: X,
  volume: Volume2,
  mute: VolumeX,
  plus: Plus,
  minus: Minus,
  play: Play,
  next: SkipForward,
  prev: SkipBack,
  lock: Lock,
  sun: Sun,
  moon: Moon,
  coffee: Coffee,
  restart: RotateCcw,
  power: Power,
  clipboard: Clipboard,
  work: Briefcase,
  home: House,
  back: ArrowLeft,
  keyboard: Keyboard,
  wifi: Wifi,
  battery: Battery,
  charging: BatteryCharging,
  cpu: Cpu,
  memory: MemoryStick,
  laptop: Laptop,
  phone: Smartphone,
  screenshot: Image,
  mic: Mic,
  micOff: MicOff,
  pause: Pause,
  settings: Settings,
  shuffle: Shuffle,
  listen: AudioLines,
  // teles
  tv: Tv,
  livetv: TvMinimalPlay,
  up: ChevronUp,
  down: ChevronDown,
  left: ChevronLeft,
  right: ChevronRight,
  ok: CircleDot,
  input: Cable,
  link: Link,
  disney: Castle,
  prime: Popcorn,
  max: Clapperboard,
  spotify: Music2,
  agenda: CalendarClock,
  timer: Timer,
  bell: BellRing,
  trash: Trash2,
  gauge: Gauge,
  shield: ShieldCheck,
  activity: Activity,
  headphones: Headphones,
  speaker: Speaker,
  bluetooth: Bluetooth,
  monitor: Monitor,
  usb: Usb,
  airplay: Cast,
};

export function icon(name: string, size = 22): SVGElement {
  const el = createElement(ICONS[name] ?? Sparkles);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

type Child = Node | string | number | null | undefined | false;
type Props = {
  class?: string;
  text?: string;
  attrs?: Record<string, string>;
  on?: Partial<Record<keyof HTMLElementEventMap, (e: Event) => void>>;
};

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.text !== undefined) el.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs ?? {})) el.setAttribute(k, v);
  for (const [ev, fn] of Object.entries(props.on ?? {})) if (fn) el.addEventListener(ev, fn);
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'number' ? String(c) : c);
  }
  return el;
}

/** 12 948 381 -> "12,9 M" */
export function compact(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2).replace('.', ',')} B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace('.', ',')} M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace('.', ',')} k`;
  return String(n);
}

export function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'ahora';
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  return `hace ${Math.floor(s / 86400)} d`;
}

// ---------- Avisos ----------
let toastTimer = 0;
export function toast(message: string, kind: 'ok' | 'error' = 'ok'): void {
  const el = document.getElementById('toast')!;
  el.textContent = message;
  el.dataset.kind = kind;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 2600);
}

// ---------- Confirmación (diálogo propio, no window.confirm) ----------
export function confirmDanger(title: string, message: string): Promise<boolean> {
  const dlg = document.getElementById('confirm') as HTMLDialogElement;
  dlg.querySelector('[data-title]')!.textContent = title;
  dlg.querySelector('[data-message]')!.textContent = message;
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      dlg.close();
      resolve(ok);
    };
    (dlg.querySelector('[data-ok]') as HTMLButtonElement).onclick = () => done(true);
    (dlg.querySelector('[data-cancel]') as HTMLButtonElement).onclick = () => done(false);
    dlg.oncancel = () => resolve(false);
    dlg.showModal();
  });
}

// ---------- Visor de imágenes ----------
export function showImage(blob: Blob, filename: string): void {
  const dlg = document.getElementById('viewer') as HTMLDialogElement;
  const url = URL.createObjectURL(blob);
  const img = dlg.querySelector('img')!;
  const link = dlg.querySelector('a')!;
  img.src = url;
  link.href = url;
  link.download = filename;
  (dlg.querySelector('[data-close]') as HTMLButtonElement).onclick = () => dlg.close();
  dlg.onclose = () => URL.revokeObjectURL(url);
  dlg.showModal();
}
