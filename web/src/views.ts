// Vistas del panel. Cada vista se dibuja con h() (textContent) y se refresca sola.
import {
  ApiError,
  getArtwork,
  getJson,
  getScreenshot,
  getReminders,
  postJson,
  addTimer,
  addNote,
  deleteReminder,
  runAction,
  type Reminder,
  type ActionInfo,
  type ClaudeUsage,
  type Habits,
  type MacStatus,
  type Music,
  type PhoneStatus,
  type PlanWindow,
  type Status,
  type TvStatus,
} from './api.ts';
import type { Avatar } from './avatar.ts';
import { compact, confirmDanger, h, icon, showImage, timeAgo, toast } from './dom.ts';
import * as persona from './persona.ts';

export type Ctx = {
  avatar: Avatar;
  actions: ActionInfo[];
  status: Status | null;
  claude: ClaudeUsage | null;
  /** Redibuja ya (p. ej. llegó la portada). */
  rerender?: () => void;
  /** Pide el estado de nuevo en un momento (tras tocar play, etc.). */
  refreshSoon?: () => void;
  /** Ir a otra sección con transición (desde la portada). */
  goTo?: (tab: string, from?: Element | null) => void;
  /** Redibuja ya y espera (para envolverlo en una transición). */
  rerenderNow?: () => Promise<void>;
};

// ---------- Acciones ----------
/** speak: solo las órdenes de voz se contestan en voz alta; los botones, en la burbuja. */
export async function doAction(ctx: Ctx, a: ActionInfo, value?: number | string, btn?: HTMLElement, speak = false): Promise<boolean> {
  const reply = (text: string, mood: Parameters<Avatar['say']>[1]) => (speak ? ctx.avatar.say(text, mood) : ctx.avatar.react(text, mood));
  if (a.danger) {
    const line = persona.confirmLine();
    reply(line.text, line.mood);
    if (!(await confirmDanger(a.label, a.danger))) return false;
  }
  btn?.classList.add('busy');
  try {
    const res = await runAction(a.id, value, Boolean(a.danger));
    const line = persona.actionDone(a.label, res.message);
    reply(line.text, line.mood);
    toast(res.message === 'Hecho' ? `${a.label}: hecho` : res.message);
    flash(btn, 'done');
    return true;
  } catch (err) {
    const line = persona.actionFailed(a.label);
    reply(line.text, line.mood);
    toast(err instanceof ApiError ? err.message : 'Sin conexión con la Mac', 'error');
    flash(btn, 'failed');
    return false;
  } finally {
    btn?.classList.remove('busy');
  }
}

/** Reproduce una animación corta una sola vez (sin bucles en reposo). */
export function flash(el: Element | null | undefined, cls: string): void {
  if (!el) return;
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

/** Icono dentro de una ficha de color (colores de marca para las apps). */
export function tile(name: string, size = 22): HTMLElement {
  return h('span', { class: 'ico', attrs: { 'data-i': name } }, icon(name, size));
}

function actionButton(ctx: Ctx, a: ActionInfo, compactStyle = false): HTMLElement {
  const btn = h(
    'button',
    { class: `action${a.danger ? ' danger' : ''}${compactStyle ? ' small' : ''}`, attrs: { type: 'button', 'data-id': a.id } },
    tile(a.icon, compactStyle ? 18 : 22),
    h('span', { text: a.label }),
  );
  btn.addEventListener('click', () => {
    flash(btn, 'tap');
    void doAction(ctx, a, undefined, btn).then(() => {
      if (a.device === 'tv') ctx.refreshSoon?.();
    });
  });
  return btn;
}

function slider(ctx: Ctx, a: ActionInfo & { param: { kind: 'number'; min: number; max: number; step?: number } }, current: number | null): HTMLElement {
  const out = h('output', { text: current == null ? '—' : `${current}` });
  const input = h('input', {
    attrs: {
      type: 'range',
      min: String(a.param.min),
      max: String(a.param.max),
      step: String(a.param.step ?? 1),
      value: String(current ?? 50),
      'aria-label': a.label,
    },
  });
  input.addEventListener('input', () => (out.textContent = input.value));
  input.addEventListener('change', () => void doAction(ctx, a, Number(input.value)));
  return h('label', { class: 'slider' }, icon(a.icon), h('span', { text: a.label }), input, out);
}

function textSender(ctx: Ctx, a: ActionInfo & { param: { kind: 'text'; maxLength: number; placeholder: string } }): HTMLElement {
  const ta = h('textarea', { attrs: { maxlength: String(a.param.maxLength), placeholder: a.param.placeholder, rows: '2' } });
  const send = h('button', { class: 'action small', attrs: { type: 'button' } }, icon(a.icon), h('span', { text: 'Enviar' }));
  send.addEventListener('click', async () => {
    const v = ta.value;
    if (!v.trim()) return;
    await doAction(ctx, a, v, send);
    ta.value = '';
  });
  return h('div', { class: 'sender' }, h('span', { class: 'sender-label', text: a.label }), ta, send);
}

function groups(ctx: Ctx, device: 'mac' | 'samsung' | 'tv', order: string[], extra?: (group: string) => HTMLElement | null): HTMLElement {
  const wrap = h('div', { class: 'groups' });
  const byGroup = new Map<string, ActionInfo[]>();
  for (const a of ctx.actions.filter((x) => x.device === device && x.id !== 'mac.music.playIndex')) {
    if (!byGroup.has(a.group)) byGroup.set(a.group, []);
    byGroup.get(a.group)!.push(a);
  }
  const names = [...order.filter((g) => byGroup.has(g)), ...[...byGroup.keys()].filter((g) => !order.includes(g))];
  for (const g of names) {
    const items = byGroup.get(g)!;
    const grid = h('div', { class: 'grid' });
    const tail: HTMLElement[] = [];
    for (const a of items) {
      if (a.param?.kind === 'number') {
        const vol = ctx.status?.mac?.volume?.volume ?? null;
        tail.unshift(slider(ctx, a as never, vol));
      } else if (a.param?.kind === 'text') tail.push(textSender(ctx, a as never));
      else grid.append(actionButton(ctx, a));
    }
    const section = h('section', { class: 'card' }, h('h2', { text: g }));
    for (const t of tail.filter((x) => x.classList.contains('slider'))) section.append(t);
    if (grid.childElementCount) section.append(grid);
    for (const t of tail.filter((x) => !x.classList.contains('slider'))) section.append(t);
    const ex = extra?.(g);
    if (ex) section.append(ex);
    wrap.append(section);
  }
  return wrap;
}

export function screenshotButton(ctx: Ctx, device: 'mac' | 'samsung'): HTMLElement {
  const btn = h('button', { class: 'action wide', attrs: { type: 'button', 'data-shot': device } }, tile('screenshot', 18), h('span', { text: 'Tomar captura' }));
  btn.addEventListener('click', async () => {
    flash(btn, 'tap');
    btn.classList.add('busy');
    try {
      const blob = await getScreenshot(device);
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      showImage(blob, `captura-${device}-${stamp}.jpg`);
      ctx.avatar.react(persona.lang() === 'es' ? 'Captura lista. De nada.' : 'Screenshot ready. You’re welcome.', 'happy');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'No se pudo capturar', 'error');
      const line = persona.actionFailed('Captura');
      ctx.avatar.react(line.text, line.mood);
    } finally {
      btn.classList.remove('busy');
    }
  });
  return btn;
}

// ---------- Tarjetas de estado ----------
function meter(label: string, value: number | null, iconName: string, suffix = '%', detail = ''): HTMLElement {
  const pct = value == null ? 0 : Math.max(0, Math.min(100, value));
  const bar = h('div', { class: 'bar' }, h('div', { class: 'fill' }));
  (bar.firstElementChild as HTMLElement).style.width = `${pct}%`;
  if (iconName === 'battery' && value != null && value <= 20) bar.classList.add('low');
  return h(
    'div',
    { class: 'meter' },
    h('div', { class: 'meter-head' }, icon(iconName, 18), h('span', { text: label }), h('strong', { text: value == null ? '—' : `${value}${suffix}` })),
    bar,
    detail ? h('small', { text: detail }) : null,
  );
}

// ---------- Música ----------
// Portada: se pide una vez por canción y se reutiliza (misma URL = sin parpadeo).
let art: { key: string; url: string | null } | null = null;
let artLoading = '';
function artwork(m: Music, onReady: () => void): HTMLElement {
  const box = h('div', { class: 'art' });
  if (art?.key === m.key && art.url) {
    box.append(h('img', { attrs: { src: art.url, alt: '' } }));
  } else {
    box.append(icon('music', 30));
    if (artLoading !== m.key && art?.key !== m.key) {
      artLoading = m.key;
      getArtwork()
        .then((b) => ({ key: m.key, url: URL.createObjectURL(b) }))
        .catch(() => ({ key: m.key, url: null }))
        .then((next) => {
          if (art?.url) URL.revokeObjectURL(art.url);
          art = next;
          artLoading = '';
          if (next.url) onReady();
        });
    }
  }
  return box;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function musicCard(ctx: Ctx): HTMLElement {
  const byId = new Map(ctx.actions.map((a) => [a.id, a]));
  const m = ctx.status?.mac?.music ?? null;
  const playing = m?.state === 'playing';
  const active = m && m.state !== 'stopped' && m.track;
  const card = h('section', { class: `card music${playing ? ' playing' : ''}` });
  card.append(
    h(
      'h2',
      {},
      icon('music', 18),
      ' Música',
      playing ? h('span', { class: 'eq', attrs: { 'aria-hidden': 'true' } }, h('i'), h('i'), h('i'), h('i')) : null,
    ),
  );
  if (active) {
    const pct = m.duration ? Math.min(100, (m.position / m.duration) * 100) : 0;
    const fill = h('div', { class: 'fill' });
    fill.style.width = `${pct}%`;
    card.append(
      h(
        'div',
        { class: 'np' },
        artwork(m, () => ctx.rerender?.()),
        h(
          'div',
          { class: 'np-text' },
          h('strong', { text: m.track }),
          h('small', { text: m.artist }),
          h('small', { class: 'muted', text: playing ? m.album : `${m.album} · en pausa` }),
        ),
      ),
      h('div', { class: 'progress' }, h('div', { class: 'bar' }, fill), h('small', { text: mmss(m.position) }), h('small', { text: mmss(m.duration) })),
    );
  } else {
    card.append(h('p', { class: 'muted', text: m ? 'Apple Music abierta, sin nada sonando' : 'Apple Music está cerrada' }));
  }
  const controls = h('div', { class: 'media' });
  for (const [id, iconName, kind] of [
    ['mac.music.shuffle', 'shuffle', 'mini'],
    ['mac.music.previous', 'prev', ''],
    [m && m.state !== 'stopped' ? 'mac.music.playpause' : 'mac.music.play', playing ? 'pause' : 'play', 'big'],
    ['mac.music.next', 'next', ''],
  ] as const) {
    const a = byId.get(id);
    if (!a || (kind === 'mini' && !active)) continue;
    const on = kind === 'mini' && m?.shuffle;
    const b = h(
      'button',
      { class: `media-btn ${kind}${on ? ' on' : ''}`, attrs: { type: 'button', 'aria-label': a.label, 'aria-pressed': kind === 'mini' ? String(Boolean(on)) : 'false' } },
      icon(iconName, kind === 'big' ? 28 : kind === 'mini' ? 18 : 22),
    );
    b.addEventListener('click', () => {
      flash(b, 'tap');
      void doAction(ctx, a, undefined, b).then(() => ctx.refreshSoon?.());
    });
    controls.append(b);
  }
  if (active) {
    // Espaciador para que play quede centrado (el aleatorio va a la izquierda).
    controls.append(h('span', { class: 'media-btn mini ghost', attrs: { 'aria-hidden': 'true' } }));
  }
  card.append(controls);

  // Lo que sigue en la playlist
  const playIdx = byId.get('mac.music.playIndex');
  if (active && m.upNext.length) {
    const list = h('ol', { class: 'queue' });
    for (const q of m.upNext) {
      const li = h('button', { class: 'q-item', attrs: { type: 'button' } }, h('span', { class: 'q-n', text: String(q.index) }), h('span', { class: 'q-t' }, h('strong', { text: q.name }), h('small', { text: q.artist })), icon('play', 16));
      if (playIdx) {
        li.addEventListener('click', () => {
          flash(li, 'tap');
          void doAction(ctx, playIdx, q.index, li).then(() => ctx.refreshSoon?.());
        });
      }
      list.append(h('li', {}, li));
    }
    card.append(
      h(
        'div',
        { class: 'queue-head' },
        h('span', { text: m.shuffle ? 'En la playlist' : 'A continuación' }),
        m.playlist ? h('strong', { text: m.playlist }) : null,
      ),
      list,
    );
    if (m.shuffle) card.append(h('small', { class: 'muted', text: 'Aleatorio activado: Apple Music puede elegir otra. Toca una para ponerla.' }));
  }

  const vol = byId.get('mac.volume.set');
  if (vol?.param?.kind === 'number') card.append(slider(ctx, vol as never, ctx.status?.mac?.volume?.volume ?? null));
  const open = byId.get('mac.open.music');
  if (open && !m) card.append(actionButtonWide(ctx, open));
  return card;
}

function actionButtonWide(ctx: Ctx, a: ActionInfo): HTMLElement {
  const b = actionButton(ctx, a);
  b.classList.add('wide');
  return b;
}

// ---------- Límite del plan de Claude ----------
function until(iso: string): string {
  const min = Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 60000));
  if (min < 60) return `${min} min`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs} h ${min % 60} min`;
  const d = Math.floor(hrs / 24);
  return `${d} d ${hrs % 24} h`;
}

function planRow(label: string, w: PlanWindow): HTMLElement {
  if (!w) return h('div', { class: 'plan-row' }, h('div', { class: 'meter-head' }, h('span', { text: label }), h('strong', { text: '—' })), h('small', { class: 'muted', text: 'Sin datos de esta ventana todavía' }));
  const left = Math.max(0, 100 - w.usedPercent);
  const fill = h('div', { class: 'fill' });
  fill.style.width = `${w.usedPercent}%`;
  const bar = h('div', { class: `bar${w.usedPercent >= 85 ? ' low' : ''}` }, fill);
  return h(
    'div',
    { class: 'plan-row' },
    h('div', { class: 'meter-head' }, h('span', { text: label }), h('strong', { text: `${left} % libre` })),
    bar,
    h('small', { class: 'muted', text: `${w.usedPercent} % usado · se reinicia en ${until(w.resetsAt)}` }),
  );
}

// ---------- Piezas del diseño ----------
/** Cabecera de sección: viñeta de cómic (trama de puntos, sombra dura). */
function hero(kicker: string, title: string, sub: string, iconName: string, tone: string): HTMLElement {
  return h(
    'header',
    { class: 'hero', attrs: { 'data-tone': tone } },
    h('span', { class: 'hero-ico' }, icon(iconName, 26)),
    h('div', { class: 'hero-text' }, h('span', { class: 'kicker', text: kicker }), h('h1', { text: title }), h('p', { text: sub })),
  );
}

/** Anillo de progreso: conic-gradient; el valor transiciona con @property --p. */
function ring(label: string, value: number | null, text: string, tone = 'accent', detail = ''): HTMLElement {
  const el = h(
    'div',
    { class: 'ring', attrs: { 'data-tone': tone, role: 'img', 'aria-label': `${label}: ${text}` } },
    h('div', { class: 'ring-in' }, h('strong', { text }), h('small', { text: label })),
  );
  el.style.setProperty('--p', String(value == null ? 0 : Math.max(0, Math.min(100, value))));
  return h('div', { class: 'ring-wrap' }, el, h('span', { class: 'ring-detail', text: detail }));
}

const chip = (text: string, on = false) => h('span', { class: `chip${on ? ' on' : ''}`, text });

/** Inclina un objeto 3D siguiendo el dedo; vuelve a su sitio al soltar. */
function tilt(el: HTMLElement): void {
  let raf = 0;
  const move = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      el.style.setProperty('--ry', `${(x * 34).toFixed(1)}deg`);
      el.style.setProperty('--rx', `${(-y * 22).toFixed(1)}deg`);
    });
  };
  el.addEventListener('pointerdown', (e) => {
    el.classList.add('tilting');
    move(e);
  });
  el.addEventListener('pointermove', (e) => {
    if (el.classList.contains('tilting')) move(e);
  });
  const end = () => {
    el.classList.remove('tilting');
    el.style.removeProperty('--rx');
    el.style.removeProperty('--ry');
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('pointerleave', end);
}

// ---------- Portada: solo Nyx y sus nubes de pensamiento ----------
let introDone = false;
/** Al volver a la portada, las nubes vuelven a aparecer una por una. */
export function replayIntro(): void {
  introDone = false;
}
function agendaHint(ctx: Ctx): string {
  loadReminders(ctx);
  const items = upcoming();
  const t = items.find((r) => r.kind === 'timer');
  if (t) return 'temporizador corriendo';
  const n = items.find((r) => r.kind === 'note');
  return n ? `${dayLabel(n.at).toLowerCase()} ${new Date(n.at).toLocaleTimeString('es', { hour: 'numeric', minute: '2-digit', hour12: true })}` : 'nada pendiente';
}
export function landingView(ctx: Ctx): HTMLElement {
  const s = ctx.status;
  const m = s?.mac ?? null;
  const tvsOn = (s?.tvs ?? []).filter((t) => t.on && t.paired).length;
  const ph = s?.samsung && !('error' in s.samsung) ? (s.samsung as PhoneStatus) : null;
  const c = ctx.claude;
  const opts = [
    { tab: 'mac', icon: 'laptop', title: 'Trabajar en la Mac', hint: m ? `${m.battery?.percent ?? '—'} % · ${m.frontApp ?? 'lista'}` : 'conectando…' },
    { tab: 'tv', icon: 'tv', title: 'Ver las teles', hint: tvsOn ? `${tvsOn} prendida${tvsOn > 1 ? 's' : ''}` : 'en espera' },
    { tab: 'samsung', icon: 'phone', title: 'Mi Samsung', hint: ph ? `${ph.battery.percent} %${ph.battery.charging ? ' · cargando' : ''}` : 'sin conexión' },
    { tab: 'claude', icon: 'claude', title: 'Claude', hint: c ? `${compact(c.today.total)} tokens hoy` : 'leyendo…' },
    { tab: 'agenda', icon: 'agenda', title: 'Mi agenda', hint: agendaHint(ctx) },
  ];
  const wrap = h('div', { class: `landing${introDone ? '' : ' intro'}` });
  if (!introDone) setTimeout(() => (introDone = true), 1600);
  opts.forEach((o, i) => {
    const b = h(
      'button',
      { class: 'thought', attrs: { type: 'button', 'data-go': o.tab, 'data-slot': String(i), 'data-keep': '' } },
      h('span', { class: 'thought-ico' }, icon(o.icon, 22)),
      h('strong', { text: o.title }),
      h('small', { text: o.hint }),
      h('i', { class: 'puff p1', attrs: { 'aria-hidden': 'true' } }),
      h('i', { class: 'puff p2', attrs: { 'aria-hidden': 'true' } }),
    );
    b.addEventListener('click', () => {
      flash(b, 'tap');
      ctx.goTo?.(o.tab, b);
    });
    wrap.append(b);
  });
  const mic = h('button', { class: 'big-mic', attrs: { type: 'button', 'aria-label': 'Decirle qué quieres por voz', 'data-keep': '' } }, icon('mic', 26), h('span', { text: 'O dímelo' }));
  mic.addEventListener('click', () => document.getElementById('listen')?.click());
  wrap.append(mic);
  return wrap;
}

// ---------- Mac ----------
let habitsCache: { at: number; value: Habits | null } | null = null;
let habitsLoading = false;
function loadHabits(ctx: Ctx): void {
  if (habitsLoading || (habitsCache && Date.now() - habitsCache.at < 5 * 60_000)) return;
  habitsLoading = true;
  void getJson<Habits>('/api/habits')
    .catch(() => null)
    .then((value) => {
      habitsCache = { at: Date.now(), value };
      habitsLoading = false;
      ctx.rerender?.();
    });
}

function habitsCard(hb: Habits | null): HTMLElement | null {
  if (!hb) return null;
  if (!hb.top.length) {
    return h('section', { class: 'card glass' }, h('h2', { text: 'Tus hábitos' }), h('p', { class: 'muted', text: 'Aún aprendiendo: anoto cada minuto qué app usas (solo en tu Mac). En unas horas verás aquí tus favoritas.' }));
  }
  const max = hb.top[0]!.minutes;
  const list = h('div', { class: 'bars' });
  for (const t of hb.top) {
    const fill = h('div', { class: 'fill' });
    fill.style.width = `${(t.minutes / max) * 100}%`;
    const hours = t.minutes >= 60 ? `${(t.minutes / 60).toFixed(1).replace('.', ',')} h` : `${t.minutes} min`;
    list.append(h('div', { class: 'bar-row' }, h('span', { text: t.app }), h('div', { class: 'bar' }, fill), h('small', { text: hours })));
  }
  return h('section', { class: 'card glass' }, h('h2', { text: `Tus apps (últimos ${hb.days} días)` }), list);
}

export function macView(ctx: Ctx): HTMLElement {
  const m = ctx.status?.mac ?? null;
  loadHabits(ctx);
  const hb = habitsCache?.value ?? null;
  const batt = m?.battery ?? null;
  const low = batt?.percent != null && batt.percent <= 20 && !batt.charging;
  const sys = h(
    'section',
    { class: 'card glass sys' },
    h(
      'div',
      { class: 'rings' },
      ring('Batería', batt?.percent ?? null, batt?.percent != null ? `${batt.percent}%` : '—', low ? 'danger' : 'ok', batt?.charging ? 'cargando' : batt?.remaining ? `quedan ${batt.remaining}` : (batt?.source ?? '')),
      ring('CPU', m?.cpu ?? null, m ? `${m.cpu}%` : '—', 'accent', 'procesador'),
      ring('RAM', m?.memory.percent ?? null, m ? `${m.memory.percent}%` : '—', 'violet', m ? `${m.memory.usedGB} de ${m.memory.totalGB} GB` : ''),
    ),
    h(
      'div',
      { class: 'chips' },
      chip(`Al frente: ${m?.frontApp ?? '—'}`),
      chip(m?.volume ? (m.volume.muted ? 'Silenciada' : `Volumen ${m.volume.volume}`) : 'Volumen —'),
      m ? chip(m.idleSeconds > 120 ? `Inactiva ${Math.round(m.idleSeconds / 60)} min` : 'En uso', m.idleSeconds <= 120) : null,
      m?.keepAwake ? chip('Se mantiene despierta', true) : null,
    ),
  );
  const byId = new Map(ctx.actions.map((a) => [a.id, a]));
  const suggested = hb?.suggest.map((s) => `mac.open.${s.id}`) ?? [];
  const ids = [...new Set([...suggested, 'routine.work', 'mac.open.vscode', 'mac.open.discord', 'mac.open.whatsapp'])].slice(0, 4);
  const quick = h('div', { class: 'grid quick' });
  for (const id of ids) {
    const a = byId.get(id);
    if (a) quick.append(actionButton(ctx, a));
  }
  return h(
    'div',
    { class: 'stack section', attrs: { 'data-section': 'mac' } },
    hero('Centro de mando', 'Mac', m ? m.name : 'Conectando…', 'laptop', 'mac'),
    sys,
    h('section', { class: 'card glass' }, h('h2', { text: suggested.length ? 'A esta hora sueles usar' : 'Accesos rápidos' }), quick),
    hogsCard(ctx),
    audioCard(ctx),
    musicCard(ctx),
    groups(ctx, 'mac', ['Rutinas', 'Apps', 'Proyectos', 'Sonido', 'Música', 'Pantalla', 'Utilidades', 'Cerrar apps', 'Energía'], (g) =>
      g === 'Pantalla' ? screenshotButton(ctx, 'mac') : null,
    ),
    habitsCard(hb),
  );
}

// ---------- Sonido por app y salida ----------
type AudioDev = { uid: string; name: string; kind: string; default: boolean };
type AudioApp = { key: string; name: string; playing: boolean; gain: number; active: boolean; level: number };
type AudioInfo = { available: boolean; devices: AudioDev[]; apps: AudioApp[]; permission: boolean; error?: string };
let audioCache: { at: number; v: AudioInfo } | null = null;
let audioLoading = false;
let audioDragging = false;
let audioAll = false;
function loadAudio(ctx: Ctx, force = false): void {
  if (audioLoading || audioDragging || (!force && audioCache && Date.now() - audioCache.at < 8_000)) return;
  audioLoading = true;
  void getJson<AudioInfo>('/api/audio')
    .then((v) => (audioCache = { at: Date.now(), v }))
    .catch(() => undefined)
    .finally(() => {
      audioLoading = false;
      ctx.rerender?.();
    });
}

const DEV_ICON: Record<string, string> = { builtin: 'laptop', bluetooth: 'bluetooth', display: 'monitor', usb: 'headphones', airplay: 'airplay', virtual: 'speaker', other: 'speaker' };

async function audioPost(ctx: Ctx, path: string, body: unknown, btn?: HTMLElement): Promise<void> {
  btn?.classList.add('busy');
  try {
    const v = await postJson<AudioInfo>(path, body);
    audioCache = { at: Date.now(), v };
    if (v.error) toast(v.error, 'error');
  } catch (err) {
    toast(err instanceof ApiError ? err.message : 'Sin conexión con la Mac', 'error');
  } finally {
    btn?.classList.remove('busy');
    ctx.rerender?.();
  }
}

function audioCard(ctx: Ctx): HTMLElement {
  loadAudio(ctx);
  const card = h('section', { class: 'card glass audio-card' }, h('h2', { text: 'Sonido' }));
  const v = audioCache?.v;
  if (!v) {
    card.append(h('div', { class: 'skeleton' }), h('div', { class: 'skeleton short' }));
    return card;
  }
  if (!v.available) {
    card.append(h('small', { class: 'muted', text: 'Falta compilar el ayudante de audio: npm run audio:build (y reiniciar el servicio).' }));
    return card;
  }
  // Salida
  const outs = h('div', { class: 'out-pick', attrs: { role: 'radiogroup', 'aria-label': 'Salida de audio' } });
  for (const d of v.devices) {
    const b = h('button', { class: `out-opt${d.default ? ' on' : ''}`, attrs: { type: 'button', role: 'radio', 'aria-checked': String(d.default) } }, icon(DEV_ICON[d.kind] ?? 'speaker', 18), h('span', { text: d.name }));
    b.addEventListener('click', () => {
      if (d.default) return;
      flash(b, 'tap');
      void audioPost(ctx, '/api/audio/output', { uid: d.uid }, b).then(() => ctx.avatar.react(`Sound goes to ${d.name} now.`, 'happy'));
    });
    outs.append(b);
  }
  card.append(h('div', { class: 'audio-sub', text: 'Salida' }), outs);

  // Volumen por app
  if (!v.permission) {
    card.append(
      h('p', { class: 'audio-warn', text: 'Para el volumen por app, dale permiso en la Mac: Ajustes del Sistema → Privacidad y seguridad → Grabación de pantalla y audio del sistema → "Solo audio del sistema" → activa panel-audio. Luego mueve una barra otra vez.' }),
    );
  }
  const apps = v.apps.filter((a) => audioAll || a.playing || a.gain !== 1);
  card.append(h('div', { class: 'audio-sub', text: 'Volumen por app' }));
  if (!apps.length) card.append(h('small', { class: 'muted', text: 'Ninguna app está sonando ahora.' }));
  const list = h('ul', { class: 'mix-list' });
  for (const a of apps) {
    const pct = Math.round(a.gain * 100);
    const out = h('output', { text: `${pct} %` });
    const input = h('input', { attrs: { type: 'range', min: '0', max: '200', step: '5', value: String(pct), 'aria-label': `Volumen de ${a.name}` } });
    input.addEventListener('pointerdown', () => (audioDragging = true));
    input.addEventListener('input', () => {
      let n = Number(input.value);
      if (Math.abs(n - 100) <= 5) n = 100; // se "pega" al 100 %
      out.textContent = `${n} %`;
    });
    input.addEventListener('change', () => {
      audioDragging = false;
      let n = Number(input.value);
      if (Math.abs(n - 100) <= 5) n = 100;
      void audioPost(ctx, '/api/audio/app', { key: a.key, percent: n });
    });
    const reset = h('button', { class: 'icon-btn small', attrs: { type: 'button', 'aria-label': `Dejar ${a.name} al 100 %`, title: 'Volver al 100 %' } }, icon('restart', 16));
    reset.addEventListener('click', () => void audioPost(ctx, '/api/audio/app', { key: a.key, percent: 100 }, reset));
    list.append(
      h('li', { class: `mix${a.playing ? ' playing' : ''}`, attrs: { 'data-gain': pct > 100 ? 'boost' : pct < 100 ? 'cut' : 'flat' } },
        h('div', { class: 'mix-top' }, h('span', { class: 'mix-dot', attrs: { 'aria-hidden': 'true' } }), h('strong', { text: a.name }), out),
        h('div', { class: 'mix-row' }, input, pct !== 100 ? reset : h('span', { class: 'icon-btn small ghost', attrs: { 'aria-hidden': 'true' } })),
      ),
    );
  }
  card.append(list);
  const more = h('button', { class: 'link-btn', attrs: { type: 'button' }, text: audioAll ? 'Solo las que suenan' : 'Ver todas las apps' });
  more.addEventListener('click', () => {
    audioAll = !audioAll;
    ctx.rerender?.();
  });
  card.append(h('div', { class: 'mix-foot' }, h('small', { class: 'muted', text: 'Más de 100 % sube por encima de lo normal (puede saturar).' }), more));
  return card;
}

// ---------- Consumo ahora ----------
type Hog = { key: string; name: string; kind: 'app' | 'proc'; cpu: number; memMB: number; low: boolean };
let hogsCache: { at: number; items: Hog[] } | null = null;
let hogsLoading = false;
function loadHogs(ctx: Ctx, force = false): void {
  if (hogsLoading || (!force && hogsCache && Date.now() - hogsCache.at < 15_000)) return;
  hogsLoading = true;
  void getJson<{ at: number; items: Hog[] }>('/api/processes')
    .then((r) => (hogsCache = { at: Date.now(), items: r.items }))
    .catch(() => undefined)
    .finally(() => {
      hogsLoading = false;
      ctx.rerender?.();
    });
}

function hogsCard(ctx: Ctx): HTMLElement {
  loadHogs(ctx);
  const card = h('section', { class: 'card glass' }, h('h2', { text: 'Consumo ahora' }));
  const items = (hogsCache?.items ?? []).slice(0, 5);
  if (!items.length) {
    card.append(h('div', { class: 'skeleton' }), h('div', { class: 'skeleton short' }));
    return card;
  }
  const maxCpu = Math.max(100, ...items.map((i) => i.cpu));
  const list = h('ul', { class: 'hog-list' });
  for (const it of items) {
    const tone = it.cpu >= 90 || it.memMB >= 3072 ? 'danger' : it.cpu >= 40 || it.memMB >= 1536 ? 'warn' : 'ok';
    const fill = h('div', { class: 'fill' });
    fill.style.width = `${Math.max(2, (it.cpu / maxCpu) * 100)}%`;
    const mem = it.memMB >= 1024 ? `${(it.memMB / 1024).toFixed(1).replace('.', ',')} GB` : `${it.memMB} MB`;
    const nice = h('button', { class: 'icon-btn small', attrs: { type: 'button', 'aria-label': `Bajar prioridad de ${it.name}`, title: 'Bajar prioridad' } }, icon('down', 16));
    const quit = h('button', { class: 'icon-btn small danger', attrs: { type: 'button', 'aria-label': `Cerrar ${it.name}`, title: 'Cerrar' } }, icon('close', 16));
    const act = async (btn: HTMLElement, action: 'quit' | 'nice') => {
      if (action === 'nice' && !(await confirmDanger(`¿Bajar la prioridad de ${it.name}?`, 'Irá más lento cuando la Mac esté ocupada. Para devolverla al 100 % habrá que cerrarla y abrirla de nuevo.'))) return;
      if (action === 'quit' && !(await confirmDanger(`¿Cerrar ${it.name}?`, it.kind === 'app' ? 'Se cierra como si usaras ⌘Q; si tiene algo sin guardar, te lo preguntará en la Mac.' : 'Es un proceso sin ventana: se le pide que termine.'))) return;
      btn.classList.add('busy');
      try {
        const r = await postJson<{ message: string }>('/api/processes/act', { key: it.key, action, ...(action === 'quit' ? { confirm: true } : {}) });
        toast(r.message);
        ctx.avatar.react(r.message, 'happy');
      } catch (err) {
        toast(err instanceof ApiError ? err.message : 'No se pudo', 'error');
      } finally {
        btn.classList.remove('busy');
        setTimeout(() => loadHogs(ctx, true), 1500);
      }
    };
    nice.addEventListener('click', () => void act(nice, 'nice'));
    quit.addEventListener('click', () => void act(quit, 'quit'));
    list.append(
      h('li', { class: 'hog', attrs: { 'data-tone': tone } },
        h('div', { class: 'hog-main' },
          h('div', { class: 'hog-top' }, h('strong', { text: it.name }), h('small', { text: `${it.low ? '🐢 ' : ''}${Math.round(it.cpu)} % CPU · ${mem}` })),
          h('div', { class: 'bar' }, fill),
        ),
        it.low ? h('span', { class: 'icon-btn small', attrs: { title: 'Prioridad baja: reábrela para volver al 100 %', 'aria-label': 'Prioridad baja' } }, h('span', { text: '🐢' })) : nice,
        quit,
      ),
    );
  }
  card.append(list, h('small', { class: 'muted', text: 'Te aviso al teléfono si una app pasa 2 min por encima del 90 % de CPU o de 3 GB de RAM.' }));
  return card;
}

// ---------- Samsung ----------
export function phoneView(ctx: Ctx): HTMLElement {
  const p = ctx.status?.samsung;
  const ok = p && !('error' in p) ? (p as PhoneStatus) : null;
  const pct = ok?.battery.percent ?? null;
  const device = h(
    'div',
    { class: 'device3d phone3d', attrs: { 'data-on': String(Boolean(ok?.screenOn)) } },
    h(
      'div',
      { class: 'phone-body' },
      h('span', { class: 'phone-cam', attrs: { 'aria-hidden': 'true' } }),
      h(
        'div',
        { class: 'phone-screen' },
        h('span', { class: 'phone-time', text: new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) }),
        ring('Batería', pct, pct != null ? `${pct}%` : '—', pct != null && pct <= 15 ? 'danger' : 'ok'),
        h('small', { text: ok ? `${ok.battery.charging ? 'Cargando · ' : ''}${ok.battery.temperatureC} °C` : p && 'error' in p ? 'Sin conexión' : '…' }),
      ),
    ),
    h('div', { class: 'floor-glow', attrs: { 'aria-hidden': 'true' } }),
  );
  tilt(device);
  const info = h(
    'div',
    { class: 'chips' },
    chip(ok ? (ok.connection === 'usb' ? 'Por USB' : 'Por Wi‑Fi') : 'Desconectado', Boolean(ok)),
    ok ? chip(ok.screenOn ? 'Pantalla encendida' : 'Pantalla apagada', ok.screenOn) : null,
    ok ? chip(ok.battery.plugged ? 'Enchufado' : 'Con batería') : null,
  );
  return h(
    'div',
    { class: 'stack section', attrs: { 'data-section': 'samsung' } },
    hero('Tu teléfono', 'Samsung', ok ? ok.model : p && 'error' in p ? p.error : 'Conectando…', 'phone', 'samsung'),
    h('section', { class: 'card glass device-card' }, device, info, h('p', { class: 'muted hint', text: 'Arrastra el dedo sobre el teléfono para girarlo.' })),
    groups(ctx, 'samsung', ['Apps', 'Control', 'Sonido', 'Utilidades'], (g) => (g === 'Control' ? screenshotButton(ctx, 'samsung') : null)),
  );
}

// ---------- Claude ----------
// ---------- Claude ↔ teléfono: permisos y "terminé" ----------
type BridgeMode = 'off' | 'away' | 'always';
type Bridge = { permissions: BridgeMode; done: BridgeMode; pending: { id: string; tool: string; summary: string; project: string; createdAt: number }[] };
let bridgeCache: { at: number; value: Bridge } | null = null;
let bridgeLoading = false;
function loadBridge(ctx: Ctx, force = false): void {
  if (bridgeLoading || (!force && bridgeCache && Date.now() - bridgeCache.at < 4000)) return;
  bridgeLoading = true;
  void getJson<Bridge>('/api/claude/bridge')
    .then((value) => (bridgeCache = { at: Date.now(), value }))
    .catch(() => undefined)
    .finally(() => {
      bridgeLoading = false;
      ctx.rerender?.();
    });
}
const MODE_LABEL: Record<BridgeMode, string> = { off: 'No', away: 'Si no estoy', always: 'Siempre' };

function modePicker(ctx: Ctx, field: 'permissions' | 'done', current: BridgeMode): HTMLElement {
  const row = h('div', { class: 'mode-pick', attrs: { role: 'radiogroup' } });
  for (const m of ['off', 'away', 'always'] as BridgeMode[]) {
    const b = h('button', { class: `mode-btn${m === current ? ' on' : ''}`, attrs: { type: 'button', role: 'radio', 'aria-checked': String(m === current) }, text: MODE_LABEL[m] });
    b.addEventListener('click', async () => {
      try {
        const value = await postJson<Bridge>('/api/claude/bridge', { [field]: m });
        bridgeCache = { at: Date.now(), value };
        ctx.rerender?.();
      } catch {
        toast('No se pudo guardar', 'error');
      }
    });
    row.append(b);
  }
  return row;
}

function bridgeCard(ctx: Ctx): HTMLElement {
  loadBridge(ctx);
  const b = bridgeCache?.value;
  const card = h('section', { class: 'card glass bridge' }, h('h2', { text: 'Claude te avisa' }));
  if (!b) {
    card.append(h('div', { class: 'skeleton short' }));
    return card;
  }
  for (const p of b.pending) {
    const allow = h('button', { class: 'action small primary', attrs: { type: 'button' } }, icon('ok', 18), h('span', { text: 'Permitir' }));
    const deny = h('button', { class: 'action small', attrs: { type: 'button' } }, icon('close', 18), h('span', { text: 'Denegar' }));
    const send = async (decision: 'allow' | 'deny', btn: HTMLElement) => {
      btn.classList.add('busy');
      try {
        await postJson(`/api/claude/permission/${p.id}`, { decision });
        ctx.avatar.react(decision === 'allow' ? 'Allowed. Claude keeps going.' : 'Denied. Claude will find another way.', decision === 'allow' ? 'happy' : 'relaxed');
      } catch (err) {
        toast(err instanceof ApiError ? err.message : 'No se pudo', 'error');
      } finally {
        btn.classList.remove('busy');
        loadBridge(ctx, true);
      }
    };
    allow.addEventListener('click', () => void send('allow', allow));
    deny.addEventListener('click', () => void send('deny', deny));
    card.append(
      h('div', { class: 'perm' },
        h('div', { class: 'perm-head' }, icon('shield', 18), h('strong', { text: `Pide permiso · ${p.project}` }), h('small', { text: p.tool })),
        h('code', { class: 'perm-what', text: p.summary }),
        h('div', { class: 'perm-actions' }, deny, allow),
      ),
    );
  }
  card.append(
    h('div', { class: 'mode-row' }, h('span', { text: 'Pedirme permisos aquí' }), modePicker(ctx, 'permissions', b.permissions)),
    h('div', { class: 'mode-row' }, h('span', { text: 'Avisar cuando termine' }), modePicker(ctx, 'done', b.done)),
    h('small', { class: 'muted', text: '“Si no estoy” = llevas 2 min sin tocar la Mac. Si vuelves a la Mac mientras espera, decides allí como siempre.' }),
  );
  if (b.pending.length) setTimeout(() => loadBridge(ctx, true), 3000);
  return card;
}

export function claudeView(ctx: Ctx): HTMLElement {
  const c = ctx.claude;
  const open = c?.sessions.filter((s) => s.active).length ?? 0;
  const head = hero('Uso y límites', 'Claude', c ? `${open} ${open === 1 ? 'sesión abierta' : 'sesiones abiertas'} · ${compact(c.today.total)} tokens hoy` : 'Leyendo tus registros…', 'claude', 'claude');
  if (!c) return h('div', { class: 'stack section', attrs: { 'data-section': 'claude' } }, head, bridgeCard(ctx), h('section', { class: 'card glass' }, h('div', { class: 'skeleton' }), h('div', { class: 'skeleton short' })));

  // Límite del plan
  const limit = h('section', { class: 'card glass' }, h('h2', { text: 'Tu límite' }));
  if (c.plan) {
    const r = (label: string, w: PlanWindow) =>
      w
        ? ring(label, w.usedPercent, `${Math.max(0, 100 - w.usedPercent)}%`, w.usedPercent >= 85 ? 'danger' : w.usedPercent >= 60 ? 'warn' : 'ok', `libre · reinicia en ${until(w.resetsAt)}`)
        : ring(label, null, '—', 'accent', 'sin datos aún');
    limit.append(h('div', { class: 'rings two' }, r('Sesión de 5 h', c.plan.fiveHour), r('Semana', c.plan.sevenDay)), h('small', { class: 'muted', text: `Actualizado ${timeAgo(c.plan.capturedAt)}` }));
  } else {
    limit.append(h('p', { class: 'muted', text: 'Todavía no veo tu límite: falta activar la barra de estado de Claude Code en la Mac. En cuanto esté, aquí verás cuánto te queda de las 5 horas y de la semana.' }));
  }

  // Hoy
  const t = c.today;
  const today = h(
    'section',
    { class: 'card glass today' },
    h('h2', { text: 'Hoy' }),
    h('div', { class: 'big' }, h('span', { text: compact(t.total) }), h('small', { text: ' tokens' })),
    h('div', { class: 'chips' }, chip(`Entrada ${compact(t.input)}`), chip(`Salida ${compact(t.output)}`), chip(`Caché ${compact(t.cacheRead + t.cacheWrite)}`), chip(`Últimas 5 h ${compact(c.last5h.total)}`, true)),
    c.scanning ? h('p', { class: 'muted', text: `Indexando registros… ${c.progress.done}/${c.progress.total}` }) : null,
  );

  // Sesiones: la que más gasta arriba
  const sorted = [...c.sessions].sort((a, b) => b.totals.total - a.totals.total).slice(0, 8);
  const max = Math.max(1, ...sorted.map((s) => s.totals.total));
  const list = h('ol', { class: 'sess-list' });
  sorted.forEach((s, i) => {
    const fill = h('div', { class: 'fill' });
    fill.style.width = `${Math.max(3, (s.totals.total / max) * 100)}%`;
    list.append(
      h(
        'li',
        { class: `sess${s.active ? ' active' : ''}${i === 0 ? ' top' : ''}` },
        h('span', { class: 'rank', text: String(i + 1) }),
        h(
          'div',
          { class: 'sess-main' },
          h('div', { class: 'sess-title' }, s.active ? h('span', { class: 'live' }) : null, h('strong', { text: s.project }), i === 0 ? h('span', { class: 'badge', text: 'la que más gasta' }) : null),
          h('div', { class: 'bar' }, fill),
          h('small', { class: 'muted', text: `${compact(s.totals.total)} tokens · ${s.messages} respuestas · ${s.model.replace('claude-', '')} · ${s.active ? 'abierta' : timeAgo(s.lastActivity)}` }),
        ),
      ),
    );
  });
  const sessions = h('section', { class: 'card glass' }, h('h2', { text: 'Sesiones' }), h('div', { class: 'chips' }, chip(`${open} abiertas`, open > 0), chip(`${c.sessions.length} recientes`)), list);

  // Semana
  const wmax = Math.max(1, ...c.week.map((d) => d.totals.total));
  const chart = h('div', { class: 'week', attrs: { role: 'img', 'aria-label': 'Tokens por día, últimos 7 días' } });
  for (const d of c.week) {
    const bar = h('div', { class: 'col-bar' });
    bar.style.height = `${Math.max(2, (d.totals.total / wmax) * 100)}%`;
    const label = new Date(`${d.day}T12:00:00`).toLocaleDateString('es', { weekday: 'short' });
    chart.append(h('div', { class: 'col' }, h('small', { text: compact(d.totals.total) }), h('div', { class: 'col-track' }, bar), h('span', { text: label })));
  }
  return h(
    'div',
    { class: 'stack section', attrs: { 'data-section': 'claude' } },
    head,
    bridgeCard(ctx),
    limit,
    today,
    sessions,
    h('section', { class: 'card glass' }, h('h2', { text: 'Últimos 7 días' }), chart),
    h('p', { class: 'muted note', text: 'La mayoría de los tokens son lecturas de caché, que cuestan mucho menos que la entrada normal.' }),
  );
}

// ---------- Teles (3D) ----------
let tvSel = sessionStorage.getItem('panel-tv') ?? '';
type DocVT = Document & { startViewTransition?: (cb: () => Promise<void> | void) => { finished: Promise<void> } };

function appKey(app: string | null): string {
  const a = (app ?? '').toLowerCase();
  for (const k of ['netflix', 'youtube', 'crunchyroll', 'disney', 'prime', 'spotify', 'max']) if (a.includes(k)) return k;
  if (a.includes('tv en vivo')) return 'livetv';
  if (a.startsWith('hdmi')) return 'hdmi';
  return 'home';
}

function remoteBtn(ctx: Ctx, a: ActionInfo | undefined, cls: string, iconName?: string): HTMLElement | null {
  if (!a) return null;
  const b = h('button', { class: `rbtn ${cls}`, attrs: { type: 'button', 'data-id': a.id, 'aria-label': a.label } }, icon(iconName ?? a.icon, 20));
  b.addEventListener('click', () => {
    flash(b, 'tap');
    navigator.vibrate?.(12);
    void doAction(ctx, a, undefined, b).then(() => ctx.refreshSoon?.());
  });
  return b;
}

function tvScreen(t: TvStatus): HTMLElement {
  const on = t.on && t.paired;
  const tv = h(
    'div',
    { class: 'device3d tv3d', attrs: { 'data-on': String(on) } },
    h(
      'div',
      { class: 'tv-body' },
      h(
        'div',
        { class: 'tv-bezel' },
        h(
          'div',
          { class: 'tv-glass' },
          h('div', { class: 'tv-show', attrs: { 'data-app': appKey(t.app) } }, h('strong', { text: on ? (t.app ?? 'Encendida') : '' }), h('small', { text: on && t.volume != null ? (t.muted ? 'Silenciada' : `Vol. ${t.volume}`) : '' })),
          h('div', { class: 'tv-off' }, h('small', { text: t.paired ? 'En espera' : 'Sin vincular' })),
          h('span', { class: 'tv-glare', attrs: { 'aria-hidden': 'true' } }),
        ),
        h('span', { class: 'tv-led', attrs: { 'aria-hidden': 'true' } }),
      ),
      h('div', { class: 'tv-stand', attrs: { 'aria-hidden': 'true' } }),
    ),
    h('div', { class: 'floor-glow', attrs: { 'aria-hidden': 'true' } }),
  );
  tilt(tv);
  return tv;
}

export function tvView(ctx: Ctx): HTMLElement {
  const list = ctx.status?.tvs ?? [];
  const onCount = list.filter((t) => t.on && t.paired).length;
  const head = hero('Sala y cuarto', 'Teles', list.length ? `${onCount ? `${onCount} prendida${onCount > 1 ? 's' : ''}` : 'Todas en espera'} · ${list.length} LG` : 'Buscando…', 'tv', 'tv');
  if (!list.length) return h('div', { class: 'stack section', attrs: { 'data-section': 'tv' } }, head, h('section', { class: 'card glass' }, h('div', { class: 'skeleton' })));
  const cur = list.find((t) => t.id === tvSel) ?? list.find((t) => t.on && t.paired) ?? list[0]!;
  const idx = list.indexOf(cur);

  const seg = h('div', { class: 'seg', attrs: { role: 'tablist', 'aria-label': 'Elegir tele' } }, h('span', { class: 'seg-pill', attrs: { 'aria-hidden': 'true' } }));
  seg.style.setProperty('--n', String(list.length));
  seg.style.setProperty('--i', String(idx));
  list.forEach((t, i) => {
    const b = h(
      'button',
      { class: `seg-btn${i === idx ? ' on' : ''}`, attrs: { type: 'button', role: 'tab', 'aria-selected': String(i === idx), 'data-keep': '' } },
      h('span', { class: `led${t.on && t.paired ? ' on' : ''}` }),
      h('span', { text: t.label }),
    );
    b.addEventListener('click', () => {
      const id = (ctx.status?.tvs ?? [])[i]?.id;
      if (!id || id === tvSel) return;
      tvSel = id;
      sessionStorage.setItem('panel-tv', id);
      const doc = document as DocVT;
      document.documentElement.dataset.vt = i > idx ? 'tvnext' : 'tvprev';
      const run = () => ctx.rerenderNow?.() ?? Promise.resolve();
      if (doc.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        void doc.startViewTransition(run).finished.finally(() => delete document.documentElement.dataset.vt);
      } else void run();
    });
    seg.append(b);
  });

  const acts = ctx.actions.filter((a) => a.device === 'tv' && a.tv === cur.id);
  const get = (suffix: string) => acts.find((a) => a.id === `tv.${cur.id}.${suffix}`);
  const stage = h('section', { class: 'card glass tv-stage' }, list.length > 1 ? seg : null, tvScreen(cur));

  if (!cur.paired) {
    const pair = get('pair');
    return h(
      'div',
      { class: 'stack section', attrs: { 'data-section': 'tv' } },
      head,
      stage,
      h(
        'section',
        { class: 'card glass' },
        h('h2', { text: 'Vincular' }),
        h('p', { class: 'muted', text: 'Prende la tele, toca Vincular y acepta el aviso que sale en la pantalla con el control (tienes 1 minuto). Solo se hace una vez.' }),
        pair ? h('div', { class: 'grid' }, actionButton(ctx, pair)) : null,
      ),
    );
  }

  const power = remoteBtn(ctx, cur.on ? get('power.off') : get('power.on'), `power${cur.on ? ' on' : ''}`, 'power');
  const apps = h('div', { class: 'shelf' }, ...acts.filter((a) => a.group === 'Apps').map((a) => actionButton(ctx, a)));
  const dpad = h(
    'div',
    { class: 'dpad' },
    remoteBtn(ctx, get('key.up'), 'up'),
    remoteBtn(ctx, get('key.left'), 'left'),
    remoteBtn(ctx, get('key.enter'), 'ok'),
    remoteBtn(ctx, get('key.right'), 'right'),
    remoteBtn(ctx, get('key.down'), 'down'),
  );
  const rocker = (label: string, ...btns: (HTMLElement | null)[]) => h('div', { class: 'rocker' }, ...btns, h('small', { text: label }));
  const remote = h(
    'div',
    { class: 'remote3d' },
    h('div', { class: 'remote-top' }, power, remoteBtn(ctx, get('key.back'), 'small'), remoteBtn(ctx, get('key.home'), 'small')),
    dpad,
    h(
      'div',
      { class: 'remote-rockers' },
      rocker('VOL', remoteBtn(ctx, get('volume.up'), 'pill'), remoteBtn(ctx, get('mute'), 'pill mid'), remoteBtn(ctx, get('volume.down'), 'pill')),
      h('div', { class: 'remote-media' }, remoteBtn(ctx, get('play'), 'small'), remoteBtn(ctx, get('pause'), 'small')),
      rocker('CH', remoteBtn(ctx, get('channel.up'), 'pill'), remoteBtn(ctx, get('channel.down'), 'pill')),
    ),
  );
  const channel = get('channel.set');
  return h(
    'div',
    { class: 'stack section', attrs: { 'data-section': 'tv' } },
    head,
    stage,
    h('section', { class: 'card glass' }, h('h2', { text: 'Apps' }), apps),
    h('section', { class: 'card glass remote-card' }, h('h2', { text: 'Control' }), remote, channel ? textSender(ctx, channel as never) : null),
    h('section', { class: 'card glass' }, h('h2', { text: 'Entradas' }), h('div', { class: 'grid' }, ...['1', '2', '3'].map((n) => { const a = get(`input.hdmi${n}`); return a ? actionButton(ctx, a, true) : null; }))),
  );
}

// ---------- Agenda: temporizadores y apuntes ----------
let remCache: { at: number; items: Reminder[]; skew: number } | null = null;
let remLoading = false;
export function loadReminders(ctx: Ctx, force = false): void {
  if (remLoading || (!force && remCache && Date.now() - remCache.at < 5000)) return;
  remLoading = true;
  void getReminders()
    .then((r) => (remCache = { at: Date.now(), items: r.items, skew: r.now - Date.now() }))
    .catch(() => undefined)
    .finally(() => {
      remLoading = false;
      ctx.rerender?.();
    });
}
export const upcoming = () => (remCache?.items ?? []).filter((r) => !r.done);

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
};
const timeOf = (ms: number) => new Date(ms).toLocaleTimeString('es', { hour: 'numeric', minute: '2-digit', hour12: true });
export function dayLabel(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(d) - start(today)) / 86_400_000);
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Mañana';
  const txt = d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'short' });
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}
const REMIND_LABEL: Record<number, string> = { 0: 'A la hora', 5: '5 min antes', 10: '10 min antes', 15: '15 min antes', 30: '30 min antes', 60: '1 h antes', 120: '2 h antes', 1440: '1 día antes' };

// Cuenta regresiva: solo toca el texto y el anillo de cada temporizador (sin redibujar).
let ticker = 0;
function startTicker(): void {
  if (ticker) return;
  ticker = window.setInterval(() => {
    const els = document.querySelectorAll<HTMLElement>('[data-ends]');
    if (!els.length) {
      clearInterval(ticker);
      ticker = 0;
      return;
    }
    const skew = remCache?.skew ?? 0;
    for (const el of els) {
      const ends = Number(el.dataset.ends);
      const total = Number(el.dataset.total);
      const left = ends - (Date.now() + skew);
      el.querySelector('strong')!.textContent = left > 0 ? clock(left) : '¡Ya!';
      el.style.setProperty('--p', String(Math.max(0, Math.min(100, (left / total) * 100))));
    }
  }, 1000);
}

async function withBusy(btn: HTMLElement, fn: () => Promise<unknown>, ok: string): Promise<void> {
  btn.classList.add('busy');
  try {
    await fn();
    toast(ok);
  } catch (err) {
    toast(err instanceof ApiError ? err.message : 'No se pudo');
  } finally {
    btn.classList.remove('busy');
  }
}

export function agendaView(ctx: Ctx): HTMLElement {
  loadReminders(ctx);
  const items = upcoming();
  const timers = items.filter((r) => r.kind === 'timer');
  const notes = items.filter((r) => r.kind === 'note');
  const next = notes[0];
  const head = hero(
    'Tiempo y apuntes',
    'Agenda',
    next ? `Lo próximo: ${next.text} · ${dayLabel(next.at).toLowerCase()} ${timeOf(next.at)}` : timers.length ? `${timers.length} temporizador${timers.length > 1 ? 'es' : ''} corriendo` : 'Nada pendiente. Dime "remind me…" o apúntalo aquí.',
    'agenda',
    'agenda',
  );

  // ----- Temporizador -----
  const timerCard = h('section', { class: 'card glass' }, h('h2', { text: 'Temporizador' }));
  if (timers.length) {
    const runningEl = h('div', { class: 'timers' });
    const skew = remCache?.skew ?? 0;
    for (const t of timers) {
      const total = Math.max(1000, t.at - new Date(t.createdAt).getTime());
      const left = t.at - (Date.now() + skew);
      const ringEl = h('div', { class: 'ring', attrs: { 'data-tone': 'accent', 'data-ends': String(t.at), 'data-total': String(total) } }, h('div', { class: 'ring-in' }, h('strong', { text: clock(left) }), h('small', { text: t.text || 'Temporizador' })));
      ringEl.style.setProperty('--p', String(Math.max(0, Math.min(100, (left / total) * 100))));
      const cancel = h('button', { class: 'action small ghost', attrs: { type: 'button' } }, icon('close', 16), h('span', { text: 'Cancelar' }));
      cancel.addEventListener('click', () => void withBusy(cancel, () => deleteReminder(t.id), 'Temporizador cancelado').then(() => loadReminders(ctx, true)));
      runningEl.append(h('div', { class: 'timer-item' }, ringEl, cancel));
    }
    timerCard.append(runningEl);
    startTicker();
  }
  const quick = h('div', { class: 'quick-times' });
  for (const m of [1, 3, 5, 10, 15, 25, 30, 60]) {
    const b = h('button', { class: 'chip-btn', attrs: { type: 'button' }, text: m === 60 ? '1 h' : `${m} min` });
    b.addEventListener('click', () => {
      const label = (b.closest('.card')?.querySelector<HTMLInputElement>('[name=tlabel]')?.value ?? '').trim();
      void withBusy(b, () => addTimer(m * 60, label), `Temporizador de ${m === 60 ? '1 h' : `${m} min`}`).then(() => {
        const inp = b.closest('.card')?.querySelector<HTMLInputElement>('[name=tlabel]');
        if (inp) inp.value = '';
        loadReminders(ctx, true);
      });
    });
    quick.append(b);
  }
  const custom = h('div', { class: 'form-row' },
    h('input', { attrs: { name: 'tmin', type: 'number', inputmode: 'numeric', min: '1', max: '1440', placeholder: 'Min', 'aria-label': 'Minutos' } }),
    h('input', { attrs: { name: 'tlabel', type: 'text', maxlength: '60', placeholder: '¿Para qué? (opcional)', 'aria-label': 'Etiqueta' } }),
  );
  const go = h('button', { class: 'action small', attrs: { type: 'button' } }, icon('timer', 18), h('span', { text: 'Iniciar' }));
  go.addEventListener('click', () => {
    const card = go.closest('.card')!;
    const min = Number(card.querySelector<HTMLInputElement>('[name=tmin]')!.value);
    const label = card.querySelector<HTMLInputElement>('[name=tlabel]')!.value.trim();
    if (!(min >= 1 && min <= 1440)) return toast('Pon de 1 a 1440 minutos');
    void withBusy(go, () => addTimer(Math.round(min * 60), label), `Temporizador de ${min} min`).then(() => {
      card.querySelectorAll<HTMLInputElement>('input').forEach((i) => (i.value = ''));
      (document.activeElement as HTMLElement | null)?.blur();
      loadReminders(ctx, true);
    });
  });
  timerCard.append(quick, custom, go);

  // ----- Apuntar -----
  const now = new Date();
  const nextHour = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateVal = `${nextHour.getFullYear()}-${pad(nextHour.getMonth() + 1)}-${pad(nextHour.getDate())}`;
  const remindSel = h('select', { attrs: { name: 'nremind', 'aria-label': 'Aviso' } }, ...Object.entries(REMIND_LABEL).map(([v, l]) => h('option', { text: l, attrs: { value: v } })));
  (remindSel as HTMLSelectElement).value = '15';
  const noteCard = h('section', { class: 'card glass' },
    h('h2', { text: 'Apuntar' }),
    h('input', { attrs: { name: 'ntext', type: 'text', maxlength: '200', placeholder: 'Ej.: Dentista, pagar la luz…', 'aria-label': 'Qué apuntar' } }),
    h('div', { class: 'form-row' },
      h('input', { attrs: { name: 'ndate', type: 'date', value: dateVal, 'aria-label': 'Día' } }),
      h('input', { attrs: { name: 'ntime', type: 'time', value: `${pad(nextHour.getHours())}:00`, 'aria-label': 'Hora' } }),
    ),
    h('label', { class: 'form-label' }, h('span', { text: 'Avisarme' }), remindSel),
  );
  const save = h('button', { class: 'action small', attrs: { type: 'button' } }, icon('bell', 18), h('span', { text: 'Guardar y avisarme' }));
  save.addEventListener('click', () => {
    const card = save.closest('.card')!;
    const text = card.querySelector<HTMLInputElement>('[name=ntext]')!.value.trim();
    const d = card.querySelector<HTMLInputElement>('[name=ndate]')!.value;
    const t = card.querySelector<HTMLInputElement>('[name=ntime]')!.value;
    const remind = Number(card.querySelector<HTMLSelectElement>('[name=nremind]')!.value);
    if (!text) return toast('Escribe qué apuntar');
    const at = new Date(`${d}T${t || '09:00'}`).getTime();
    if (!Number.isFinite(at)) return toast('Revisa el día y la hora');
    if (at < Date.now()) return toast('Esa hora ya pasó');
    void withBusy(save, () => addNote(text, at, remind), `Apuntado: ${dayLabel(at).toLowerCase()} ${timeOf(at)}`).then(() => {
      card.querySelector<HTMLInputElement>('[name=ntext]')!.value = '';
      (document.activeElement as HTMLElement | null)?.blur();
      loadReminders(ctx, true);
    });
  });
  noteCard.append(save);

  // ----- Próximos -----
  const listCard = h('section', { class: 'card glass' }, h('h2', { text: 'Próximos' }));
  if (!notes.length) {
    listCard.append(h('p', { class: 'muted', text: remCache ? 'Nada apuntado. Escríbelo arriba o díselo a Nyx: “remind me to call mom tomorrow at 5”.' : 'Cargando…' }));
  } else {
    let last = '';
    const ul = h('ul', { class: 'agenda-list' });
    for (const n of notes) {
      const day = dayLabel(n.at);
      if (day !== last) ul.append(h('li', { class: 'agenda-day', text: (last = day) }));
      const del = h('button', { class: 'icon-btn small', attrs: { type: 'button', 'aria-label': `Borrar ${n.text}` } }, icon('trash', 16));
      del.addEventListener('click', () => void withBusy(del, () => deleteReminder(n.id), 'Borrado').then(() => loadReminders(ctx, true)));
      ul.append(
        h('li', { class: 'agenda-item' },
          h('span', { class: 'agenda-time', text: timeOf(n.at) }),
          h('span', { class: 'agenda-text' }, h('strong', { text: n.text }), h('small', { text: n.remind ? `🔔 ${REMIND_LABEL[n.remind] ?? ''}` : '🔔 A la hora' })),
          del,
        ),
      );
    }
    listCard.append(ul);
  }

  return h('div', { class: 'stack section', attrs: { 'data-section': 'agenda' } }, head, timerCard, noteCard, listCard);
}
