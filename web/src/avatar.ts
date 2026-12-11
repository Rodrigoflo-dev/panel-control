// Avatar: voz + cara. Usa el modelo anime 3D (VRM) si existe /avatar/model.vrm;
// si no, un orbe abstracto que respira y late al hablar.
import { getSpeech, type KokoroVoice } from './api.ts';
import { lang, type Mood } from './persona.ts';

export interface Face {
  setMood(mood: Mood): void;
  setTalking(on: boolean): void;
}

const VOICE_KEY = 'panel-voice';
export const voiceEnabled = () => localStorage.getItem(VOICE_KEY) !== 'off';
export const setVoiceEnabled = (on: boolean) => localStorage.setItem(VOICE_KEY, on ? 'on' : 'off');

// ---------- Orbe (mientras no exista el modelo anime 3D) ----------
// Indicador abstracto: respira, late al hablar y cambia de color con el ánimo.
function buildOrb(container: HTMLElement): Face {
  const root = document.createElement('div');
  root.className = 'orb';
  root.setAttribute('role', 'img');
  root.setAttribute('aria-label', 'Nyx');
  for (const cls of ['orb-ring', 'orb-ring r2', 'orb-core']) {
    const el = document.createElement('div');
    el.className = cls;
    root.append(el);
  }
  container.replaceChildren(root);
  return {
    setMood(mood) {
      root.dataset.mood = mood;
    },
    setTalking(on) {
      root.classList.toggle('talking', on);
    },
  };
}

// ---------- Voz ----------
// Configurable desde Ajustes (guardado en el teléfono). `voice`:
//  - 'k:<nombre>': voz neuronal Kokoro generada en la Mac (p. ej. 'k:bella').
//  - voiceURI de una voz del teléfono, o '' para elegir una automáticamente.
// El tono solo se aplica a las voces del teléfono.
export type VoiceConfig = { voice: string; pitch: number; rate: number };
const VOICE_CFG_KEY = 'panel-voice-cfg';
const DEFAULT_VOICE: VoiceConfig = { voice: 'k:bella', pitch: 0.95, rate: 1 };

export const KOKORO_VOICES: { id: KokoroVoice; label: string }[] = [
  { id: 'bella', label: 'Bella · IA en la Mac (inglés)' },
  { id: 'heart', label: 'Heart · IA en la Mac (inglés)' },
  { id: 'nicole', label: 'Nicole · IA en la Mac (susurrada)' },
  { id: 'emma', label: 'Emma · IA en la Mac (británica)' },
  { id: 'dora', label: 'Dora · IA en la Mac (español)' },
];

export function voiceConfig(): VoiceConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(VOICE_CFG_KEY) ?? '{}') as Partial<VoiceConfig> & { voiceURI?: unknown };
    const { voiceURI: _old, ...rest } = raw;
    return { ...DEFAULT_VOICE, ...rest };
  } catch {
    return DEFAULT_VOICE;
  }
}
export const setVoiceConfig = (cfg: VoiceConfig) => localStorage.setItem(VOICE_CFG_KEY, JSON.stringify(cfg));

/** Voces del teléfono en el idioma actual. */
export function phoneVoices(): SpeechSynthesisVoice[] {
  if (!('speechSynthesis' in window)) return [];
  const l = lang();
  return speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith(l));
}

function autoVoice(): SpeechSynthesisVoice | null {
  const voices = phoneVoices();
  const order = lang() === 'es' ? [/es-mx/i, /es-us/i, /es-419/i, /es/i] : [/en-us/i, /en-gb/i, /en/i];
  for (const re of order) {
    const any = voices.find((v) => re.test(v.lang.replace('_', '-')));
    if (any) return any;
  }
  return null;
}

function phoneVoice(): SpeechSynthesisVoice | null {
  const { voice } = voiceConfig();
  return (voice && !voice.startsWith('k:') && phoneVoices().find((v) => v.voiceURI === voice)) || autoVoice();
}

// ---------- API pública ----------
export class Avatar {
  private face: Face;
  private bubble: HTMLElement;
  private talkTimer = 0;
  private sayId = 0;
  private audio: HTMLAudioElement | null = null;
  private moodTimer = 0;

  constructor(container: HTMLElement, bubble: HTMLElement) {
    this.bubble = bubble;
    this.face = buildOrb(container);
    void this.try3d(container);
  }

  private async try3d(container: HTMLElement): Promise<void> {
    try {
      const head = await fetch('/avatar/model.vrm', { method: 'HEAD' });
      if (!head.ok) return;
      const { mountVrm } = await import('./avatar3d.ts');
      const face3d = await mountVrm(container, '/avatar/model.vrm');
      this.face = face3d;
    } catch (err) {
      console.warn('[avatar] sin modelo 3D, uso el orbe', err);
    }
  }

  /** Solo muestra el texto en la burbuja (sin voz), p. ej. lo que va oyendo. */
  show(text: string): void {
    this.bubble.textContent = text;
  }

  /** Texto en la burbuja y gesto, sin hablar: para los botones que toca él. */
  react(text: string, mood: Mood = 'neutral'): void {
    this.bubble.textContent = text;
    this.bubble.classList.remove('pop');
    void this.bubble.offsetWidth;
    this.bubble.classList.add('pop');
    this.face.setMood(mood);
    clearTimeout(this.moodTimer);
    this.moodTimer = window.setTimeout(() => this.face.setMood('neutral'), 6000);
  }

  say(text: string, mood: Mood = 'neutral'): void {
    this.bubble.textContent = text;
    this.bubble.classList.remove('pop');
    void this.bubble.offsetWidth; // reinicia la animación
    this.bubble.classList.add('pop');
    this.face.setMood(mood);
    clearTimeout(this.moodTimer);
    this.moodTimer = window.setTimeout(() => this.face.setMood('neutral'), 6000);

    this.stopVoice();
    const id = ++this.sayId;
    const cfg = voiceConfig();
    if (!voiceEnabled()) {
      // Sin voz: la boca se mueve un rato proporcional al texto.
      this.face.setTalking(true);
      this.talkTimer = window.setTimeout(() => this.face.setTalking(false), Math.min(4000, 60 * text.length));
      return;
    }
    if (cfg.voice.startsWith('k:')) {
      void this.sayKokoro(text, cfg.voice.slice(2) as KokoroVoice, cfg.rate, id);
    } else {
      this.sayPhone(text);
    }
  }

  private stopVoice(): void {
    clearTimeout(this.talkTimer);
    if (this.audio) {
      this.audio.pause();
      URL.revokeObjectURL(this.audio.src);
      this.audio = null;
    }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    this.face.setTalking(false);
  }

  private async sayKokoro(text: string, voice: KokoroVoice, rate: number, id: number): Promise<void> {
    try {
      const blob = await getSpeech(text, voice, lang());
      if (id !== this.sayId) return; // ya se pidió otra frase
      const audio = new Audio(URL.createObjectURL(blob));
      audio.playbackRate = rate;
      this.audio = audio;
      audio.onplaying = () => this.face.setTalking(true);
      audio.onended = audio.onerror = audio.onpause = () => this.face.setTalking(false);
      await audio.play();
    } catch (err) {
      // El navegador puede bloquear el audio sin un toque previo: no es un fallo de la Mac.
      if (err instanceof DOMException && err.name === 'NotAllowedError') return;
      if (id === this.sayId) this.sayPhone(text); // la Mac no respondió: voz del teléfono
    }
  }

  private sayPhone(text: string): void {
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    const voice = phoneVoice();
    const cfg = voiceConfig();
    u.lang = voice?.lang ?? (lang() === 'es' ? 'es-MX' : 'en-US');
    if (voice) u.voice = voice;
    u.pitch = cfg.pitch;
    u.rate = cfg.rate;
    u.onstart = () => this.face.setTalking(true);
    u.onend = u.onerror = () => this.face.setTalking(false);
    speechSynthesis.speak(u);
  }
}
