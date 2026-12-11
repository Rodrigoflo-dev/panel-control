import './style.css';
import { ApiError, addNote, addTimer, enablePush, postJson, pushState, getJson, getScreenshot, getToken, pairFromHash, type ActionInfo, type ClaudeUsage, type Status } from './api.ts';
import { Avatar, KOKORO_VOICES, phoneVoices, setVoiceConfig, setVoiceEnabled, voiceConfig, voiceEnabled } from './avatar.ts';
import { h, icon, showImage, toast } from './dom.ts';
import * as persona from './persona.ts';
import { canListen, cleanPhrase, forget, learn, learnedList, listenOnce, parseCommand, stopListening } from './commands.ts';
import { agendaView, dayLabel, loadReminders, claudeView, doAction, flash, landingView, replayIntro, macView, phoneView, tvView, type Ctx } from './views.ts';

type Tab = 'home' | 'mac' | 'samsung' | 'tv' | 'claude' | 'agenda';
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'home', label: 'Inicio', icon: 'home' },
  { id: 'mac', label: 'Mac', icon: 'laptop' },
  { id: 'tv', label: 'Teles', icon: 'tv' },
  { id: 'samsung', label: 'Samsung', icon: 'phone' },
  { id: 'agenda', label: 'Agenda', icon: 'agenda' },
  { id: 'claude', label: 'Claude', icon: 'claude' },
];

// Una vez: deshace el cambio a español (el dueño la quiere en inglés con Bella).
if (localStorage.getItem('panel-es-default') && !localStorage.getItem('panel-en-restored')) {
  persona.setLang('en');
  setVoiceConfig({ ...voiceConfig(), voice: 'k:bella' });
  localStorage.setItem('panel-en-restored', '1');
}

const view = document.getElementById('view')!;
const nav = document.getElementById('tabs')!;
const avatar = new Avatar(document.getElementById('avatar')!, document.getElementById('bubble')!);
const nameEl = document.getElementById('avatar-name')!;
nameEl.textContent = persona.avatarName();
// Abierto desde una notificación (/#claude…): empezar en esa sección.
{
  const fromHash = location.hash.slice(1);
  if (/^(home|mac|tv|samsung|claude|agenda)$/.test(fromHash)) {
    sessionStorage.setItem('panel-tab', fromHash);
    history.replaceState(null, '', location.pathname);
  }
}
document.body.dataset.tab = (sessionStorage.getItem('panel-tab') as string) || 'home';

const ctx: Ctx = { avatar, actions: [], status: null, claude: null };
let tab: Tab = (sessionStorage.getItem('panel-tab') as Tab) || 'home';
let remarked = false;

// ---------- Navegación ----------
let enterTimer = 0;
const TAB_NAMES: Record<Tab, [string, string]> = {
  home: ['el inicio', 'home'],
  mac: ['la Mac', 'the Mac'],
  tv: ['las teles', 'the TVs'],
  samsung: ['tu Samsung', 'your Samsung'],
  claude: ['Claude', 'Claude'],
  agenda: ['tu agenda', 'your schedule'],
};
type DocWithVT = Document & { startViewTransition?: (cb: () => Promise<void> | void) => { finished: Promise<void> } };

/**
 * Cambia de sección con una transición de una sola vez (nada queda animándose):
 * desde la portada, la sección se abre en círculo desde la burbuja tocada y
 * Nyx se encoge hasta la cabecera; entre secciones, viñeta de cómic en diagonal.
 */
async function goTo(next: Tab, origin?: Element | null, speak = false): Promise<void> {
  if (next === tab) return;
  const from = tab;
  const root = document.documentElement;
  const r = origin?.getBoundingClientRect();
  root.style.setProperty('--vx', r ? `${Math.round(r.left + r.width / 2)}px` : '50%');
  root.style.setProperty('--vy', r ? `${Math.round(r.top + r.height / 2)}px` : '45%');
  const order = TABS.map((t) => t.id);
  root.dataset.vt = from === 'home' ? 'portal' : next === 'home' ? 'back' : order.indexOf(next) > order.indexOf(from) ? 'next' : 'prev';
  if (next === 'home') replayIntro();
  const apply = async () => {
    tab = next;
    sessionStorage.setItem('panel-tab', tab);
    document.body.dataset.tab = tab;
    window.scrollTo({ top: 0 });
    // El texto cambia dentro de la transición (la burbuja hace un fundido).
    if (next === 'home') {
      const l = persona.lines.askDay();
      avatar.react(l.text, l.mood);
    }
    await render(true);
  };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const doc = document as DocWithVT;
  if (doc.startViewTransition && !reduce) {
    await doc.startViewTransition(apply).finished.catch(() => undefined);
  } else {
    await apply();
    view.classList.remove('enter');
    void view.offsetWidth;
    view.classList.add('enter');
    clearTimeout(enterTimer);
    enterTimer = window.setTimeout(() => view.classList.remove('enter'), 900);
  }
  delete root.dataset.vt;
  if (next !== 'home') {
    const l = persona.lines.goTo(TAB_NAMES[next][persona.lang() === 'es' ? 0 : 1]);
    if (speak) avatar.say(l.text, l.mood);
    else avatar.react(l.text, l.mood);
  }
  void refresh(true);
}
ctx.goTo = (t, el) => void goTo(t as Tab, el);

for (const t of TABS) {
  const b = h('button', { class: 'tab', attrs: { type: 'button', 'data-tab': t.id } }, icon(t.icon), h('span', { text: t.label }));
  b.addEventListener('click', () => {
    flash(b, 'tap');
    void goTo(t.id, b);
  });
  nav.append(b);
}

// ---------- Voz ----------
const voiceBtn = document.getElementById('voice')!;
const paintVoice = () => {
  voiceBtn.replaceChildren(icon(voiceEnabled() ? 'volume' : 'mute', 18));
  voiceBtn.setAttribute('aria-label', voiceEnabled() ? 'Silenciar voz' : 'Activar voz');
};
voiceBtn.addEventListener('click', () => {
  setVoiceEnabled(!voiceEnabled());
  paintVoice();
  if (voiceEnabled()) {
    const l = persona.lines.voiceOn();
    avatar.say(l.text, l.mood);
  }
  else speechSynthesis?.cancel();
});
paintVoice();

// ---------- Comandos de voz ----------
const listenBtn = document.getElementById('listen')!;
listenBtn.replaceChildren(icon('mic', 18));
if (!canListen()) listenBtn.hidden = true;
let listening = false;
listenBtn.addEventListener('click', async () => {
  if (listening) {
    stopListening();
    return;
  }
  listening = true;
  listenBtn.classList.add('listening');
  document.body.classList.add('listening');
  listenBtn.setAttribute('aria-label', 'Dejar de escuchar');
  avatar.show(persona.lines.listening().text);
  try {
    const heard = await listenOnce(persona.lang() === 'es' ? 'es-MX' : 'en-US', (t) => avatar.show(`“${t}”`));
    await runCommand(heard);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const l = msg === 'not-allowed' || msg === 'service-not-allowed' || msg === 'audio-capture' ? persona.lines.noMic() : persona.lines.notHeard();
    avatar.say(l.text, l.mood);
  } finally {
    listening = false;
    listenBtn.classList.remove('listening');
    document.body.classList.remove('listening');
    listenBtn.setAttribute('aria-label', 'Darle una orden por voz');
  }
});

async function runCommand(heard: string): Promise<void> {
  if (!heard) {
    const l = persona.lines.notHeard();
    return avatar.say(l.text, l.mood);
  }
  const cmd = parseCommand(heard, ctx.actions, ctx.status?.mac?.music ?? null, ctx.status?.tvs ?? []);
  if (cmd.kind === 'go') {
    await goTo(cmd.tab, document.querySelector(`[data-go="${cmd.tab}"]`), true);
    return;
  }
  if (cmd.kind === 'greet') {
    const l = persona.lines.greetBack();
    return avatar.say(l.text, l.mood);
  }
  if (cmd.kind === 'unknown') {
    const l = persona.lines.teachAsk(cleanPhrase(heard) || heard);
    avatar.say(l.text, l.mood);
    openTeach(heard);
    return;
  }
  if (cmd.kind === 'timer') {
    const m = Math.round(cmd.seconds / 60);
    const en = persona.lang() !== 'es';
    const dur = cmd.seconds < 60 ? `${cmd.seconds} ${en ? 'seconds' : 'segundos'}` : m >= 60 && m % 60 === 0 ? `${m / 60} ${en ? (m === 60 ? 'hour' : 'hours') : m === 60 ? 'hora' : 'horas'}` : `${m} ${en ? 'minute' : 'minuto'}${m === 1 ? '' : 's'}`;
    try {
      await addTimer(cmd.seconds, cmd.label);
      const l = persona.lines.timerSet(dur, cmd.label.charAt(0).toLowerCase() + cmd.label.slice(1));
      avatar.say(l.text, l.mood);
      loadReminders(ctx, true);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
    return;
  }
  if (cmd.kind === 'note') {
    if (cmd.at === null) {
      const l = persona.lines.noteWhen(cmd.text);
      avatar.say(l.text, l.mood);
      await goTo('agenda', null);
      const inp = view.querySelector<HTMLInputElement>('[name=ntext]');
      if (inp) inp.value = cmd.text;
      return;
    }
    try {
      await addNote(cmd.text, cmd.at, cmd.remind);
      const en = persona.lang() !== 'es';
      const time = new Date(cmd.at).toLocaleTimeString(en ? 'en-US' : 'es', { hour: 'numeric', minute: '2-digit', hour12: true });
      const day = dayLabel(cmd.at);
      const dayEn = day === 'Hoy' ? 'today' : day === 'Mañana' ? 'tomorrow' : new Date(cmd.at).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
      const when = cmd.at - Date.now() < 3 * 3600_000 && day === 'Hoy' ? (en ? `at ${time}` : `a las ${time}`) : en ? `${dayEn} at ${time}` : `${day.toLowerCase()} a las ${time}`;
      const l = persona.lines.noteSet(cmd.text, when);
      avatar.say(l.text, l.mood);
      loadReminders(ctx, true);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
    return;
  }
  if (cmd.kind === 'screenshot') {
    try {
      const blob = await getScreenshot(cmd.device);
      showImage(blob, `captura-${cmd.device}.jpg`);
      avatar.say(persona.lang() === 'es' ? 'Captura lista. De nada.' : 'Screenshot ready. You’re welcome.', 'happy');
    } catch {
      toast('No se pudo capturar', 'error');
      const l = persona.actionFailed('Captura');
      avatar.say(l.text, l.mood);
    }
    return;
  }
  const a = ctx.actions.find((x) => x.id === cmd.id);
  if (!a) return;
  // Si el botón está en pantalla, que se anime también.
  const btn = view.querySelector<HTMLElement>(`[data-id="${CSS.escape(a.id)}"]`) ?? undefined;
  await doAction(ctx, a, cmd.value, btn, true);
  ctx.refreshSoon?.();
}

// ---------- Enseñarle frases nuevas ----------
// Lo que se puede elegir es solo la lista fija (más ir a una sección).
const teach = document.getElementById('teach') as HTMLDialogElement;
function openTeach(heard: string): void {
  teach.querySelector('[data-phrase]')!.textContent = `Dijiste: “${cleanPhrase(heard) || heard}”. Elige qué querías y lo recordaré.`;
  const search = teach.querySelector<HTMLInputElement>('[data-search]')!;
  const list = teach.querySelector<HTMLElement>('[data-list]')!;
  const SECTIONS: { id: string; label: string; icon: string }[] = [
    { id: 'go:mac', label: 'Ir a la Mac', icon: 'laptop' },
    { id: 'go:tv', label: 'Ir a las teles', icon: 'tv' },
    { id: 'go:samsung', label: 'Ir al Samsung', icon: 'phone' },
    { id: 'go:claude', label: 'Ir a Claude', icon: 'claude' },
    { id: 'go:home', label: 'Ir al inicio', icon: 'home' },
  ];
  const deviceName = (a: ActionInfo) =>
    a.device === 'tv' ? (ctx.status?.tvs?.find((t) => t.id === a.tv)?.label ?? 'Tele') : a.device === 'samsung' ? 'Samsung' : 'Mac';
  const options = [
    ...SECTIONS.map((x) => ({ ...x, group: 'Secciones' })),
    ...ctx.actions
      .filter((a) => !a.param && !a.id.endsWith('.pair'))
      .map((a) => ({ id: a.id, label: `${a.label}`, icon: a.icon, group: `${deviceName(a)} · ${a.group}` })),
  ];
  const paint = () => {
    const q = search.value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const norm = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const shown = options.filter((o) => !q || norm(`${o.label} ${o.group}`).includes(q)).slice(0, 80);
    const nodes: HTMLElement[] = [];
    let last = '';
    for (const o of shown) {
      if (o.group !== last) nodes.push(h('h3', { text: (last = o.group) }));
      const b = h('button', { class: 'teach-opt', attrs: { type: 'button' } }, icon(o.icon, 18), h('span', { text: o.label }));
      b.addEventListener('click', () => void choose(o.id, o.label));
      nodes.push(b);
    }
    if (!shown.length) nodes.push(h('p', { class: 'muted', text: 'Nada con ese nombre.' }));
    list.replaceChildren(...nodes);
  };
  const choose = async (id: string, label: string) => {
    const phrase = learn(heard, id, label);
    teach.close();
    const l = persona.lines.teachDone(phrase, label);
    // Y lo hace de una vez (al ir a una sección, confirma al llegar).
    if (id.startsWith('go:')) {
      await goTo(id.slice(3) as Tab, null);
      avatar.say(l.text, l.mood);
      return;
    }
    avatar.say(l.text, l.mood);
    const a = ctx.actions.find((x) => x.id === id);
    if (a) {
      await doAction(ctx, a, undefined, view.querySelector<HTMLElement>(`[data-id="${CSS.escape(a.id)}"]`) ?? undefined);
      ctx.refreshSoon?.();
    }
  };
  search.value = '';
  search.oninput = paint;
  teach.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () => teach.close();
  paint();
  teach.showModal();
}

async function paintPush(): Promise<void> {
  const stateEl = settings.querySelector<HTMLElement>('[data-push-state]')!;
  const on = settings.querySelector<HTMLButtonElement>('[data-push-on]')!;
  const test = settings.querySelector<HTMLButtonElement>('[data-push-test]')!;
  const st = await pushState().catch(() => 'unsupported' as const);
  const text = {
    unsupported: 'Este navegador no admite notificaciones. Abre el panel desde la app instalada.',
    denied: 'Bloqueadas. Actívalas en Ajustes de Android → Apps → Panel de control → Notificaciones.',
    on: 'Activadas en este teléfono.',
    off: 'Para que la Mac te avise: temporizadores, agenda, apps que gastan mucho y Claude.',
  }[st];
  stateEl.textContent = text;
  on.textContent = st === 'on' ? 'Reactivar' : 'Activar';
  on.disabled = st === 'unsupported' || st === 'denied';
  test.disabled = st !== 'on';
  on.onclick = async () => {
    on.disabled = true;
    try {
      await enablePush();
      toast('Notificaciones activadas');
    } catch (err) {
      toast((err as Error).message || 'No se pudo activar');
    }
    void paintPush();
  };
  test.onclick = async () => {
    const r = await postJson<{ ok: boolean }>('/api/push/test').catch(() => ({ ok: false }));
    toast(r.ok ? 'Enviada: mira la barra de notificaciones' : 'No se pudo enviar');
  };
}

function paintLearned(): void {
  const box = settings.querySelector<HTMLElement>('[data-learned]')!;
  const list = learnedList();
  if (!list.length) {
    box.replaceChildren(h('small', { class: 'muted', text: 'Aún ninguna. Cuando no entienda algo que digas, te preguntará y lo recordará.' }));
    return;
  }
  box.replaceChildren(
    ...list.map((l) => {
      const del = h('button', { class: 'learned-del', attrs: { type: 'button', 'aria-label': `Olvidar “${l.phrase}”` } }, icon('close', 16));
      del.addEventListener('click', () => {
        forget(l.phrase);
        paintLearned();
      });
      return h('div', { class: 'learned-item' }, h('span', {}, h('strong', { text: `“${l.phrase}”` }), h('small', { text: ` → ${l.label}` })), del);
    }),
  );
}

// ---------- Ajustes: nombre y voz ----------
const settings = document.getElementById('settings') as HTMLDialogElement;
document.getElementById('open-settings')!.addEventListener('click', () => {
  const cfg = voiceConfig();
  const nameIn = settings.querySelector<HTMLInputElement>('[name=name]')!;
  const voiceSel = settings.querySelector<HTMLSelectElement>('[name=voice]')!;
  const langSel = settings.querySelector<HTMLSelectElement>('[name=lang]')!;
  const pitchIn = settings.querySelector<HTMLInputElement>('[name=pitch]')!;
  const rateIn = settings.querySelector<HTMLInputElement>('[name=rate]')!;
  nameIn.value = persona.avatarName();
  langSel.value = persona.lang();
  const fillVoices = () => {
    voiceSel.replaceChildren(
      ...KOKORO_VOICES.map((v) => h('option', { text: v.label, attrs: { value: `k:${v.id}` } })),
      h('option', { text: 'Del teléfono (automática)', attrs: { value: '' } }),
      ...phoneVoices().map((v) => h('option', { text: `Del teléfono: ${v.name}`, attrs: { value: v.voiceURI } })),
    );
  };
  fillVoices();
  voiceSel.value = cfg.voice;
  if (voiceSel.selectedIndex < 0) voiceSel.value = '';
  langSel.onchange = () => {
    const keep = voiceSel.value;
    persona.setLang(langSel.value === 'es' ? 'es' : 'en');
    fillVoices();
    voiceSel.value = keep;
    if (voiceSel.selectedIndex < 0) voiceSel.value = '';
  };
  pitchIn.value = String(cfg.pitch);
  rateIn.value = String(cfg.rate);
  const read = () => ({ voice: voiceSel.value, pitch: Number(pitchIn.value), rate: Number(rateIn.value) });
  settings.querySelector<HTMLButtonElement>('[data-test]')!.onclick = () => {
    setVoiceConfig(read());
    const prev = voiceEnabled();
    setVoiceEnabled(true);
    const l = persona.lines.voiceTest();
    avatar.say(l.text, l.mood);
    setVoiceEnabled(prev);
  };
  settings.querySelector<HTMLButtonElement>('[data-save]')!.onclick = () => {
    setVoiceConfig(read());
    persona.setLang(langSel.value === 'es' ? 'es' : 'en');
    if (nameIn.value.trim()) persona.setAvatarName(nameIn.value);
    nameEl.textContent = persona.avatarName();
    settings.close();
    const l = persona.lines.saved();
    avatar.say(l.text, l.mood);
  };
  settings.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () => settings.close();
  paintLearned();
  void paintPush();
  settings.showModal();
});

document.getElementById('avatar')!.addEventListener('click', () => {
  const l = persona.poke();
  avatar.say(l.text, l.mood);
});

// ---------- Datos ----------
// Al refrescar solo se cambian las tarjetas que cambiaron: el resto se queda
// igual en pantalla (antes se redibujaba todo y parpadeaba cada 8 s).
// Los botones, campos y SVG se sustituyen enteros si cambian (así llevan su
// manejador nuevo); el resto se actualiza en el sitio (texto, estilos).
const REPLACE_WHOLE = new Set(['BUTTON', 'INPUT', 'TEXTAREA', 'LABEL', 'svg', 'IMG']);
function patch(oldNode: Node, newNode: Node): void {
  if (oldNode.isEqualNode(newNode)) return;
  if (oldNode.nodeType !== newNode.nodeType || oldNode.nodeName !== newNode.nodeName) {
    (oldNode as ChildNode).replaceWith(newNode);
    return;
  }
  if (oldNode.nodeType === Node.TEXT_NODE) {
    oldNode.nodeValue = newNode.nodeValue;
    return;
  }
  const o = oldNode as Element;
  const n = newNode as Element;
  // data-keep: botones con manejador fijo; se actualizan en el sitio (sin repetir su entrada).
  if (REPLACE_WHOLE.has(o.nodeName) && !o.hasAttribute('data-keep')) {
    o.replaceWith(n);
    return;
  }
  for (const { name } of [...o.attributes]) if (!n.hasAttribute(name)) o.removeAttribute(name);
  for (const { name, value } of [...n.attributes]) {
    if (o.getAttribute(name) === value) continue;
    // La CSP no deja escribir el atributo style: se copia por CSSOM (así además transiciona).
    if (name === 'style') (o as HTMLElement).style.cssText = (n as HTMLElement).style.cssText;
    else o.setAttribute(name, value);
  }
  const olds = [...o.childNodes];
  const news = [...n.childNodes];
  news.forEach((c, i) => (olds[i] ? patch(olds[i]!, c) : o.append(c)));
  for (const extra of olds.slice(news.length)) extra.remove();
}

let rendering = false;
let renderedTab: Tab | null = null;
async function render(fresh = false): Promise<void> {
  if (rendering) return;
  rendering = true;
  try {
    for (const b of nav.querySelectorAll<HTMLElement>('.tab')) b.classList.toggle('on', b.dataset.tab === tab);
    // Si el usuario está escribiendo o arrastrando, no redibujar encima.
    const active = document.activeElement;
    if (!fresh && view.contains(active) && (active?.tagName === 'TEXTAREA' || active?.tagName === 'INPUT')) return;
    if (!fresh && (view.querySelector('.busy, .tilting') || document.querySelector('dialog[open]'))) return;
    const scroll = window.scrollY;
    const el =
      tab === 'home' ? landingView(ctx) : tab === 'mac' ? macView(ctx) : tab === 'samsung' ? phoneView(ctx) : tab === 'tv' ? tvView(ctx) : tab === 'agenda' ? agendaView(ctx) : claudeView(ctx);
    const cur = view.firstElementChild;
    if (fresh || !cur || renderedTab !== tab) view.replaceChildren(el);
    else patch(cur, el);
    renderedTab = tab;
    window.scrollTo(0, scroll);
  } finally {
    rendering = false;
  }
}
ctx.rerender = () => void render();
ctx.rerenderNow = () => render();
let soonTimer = 0;
ctx.refreshSoon = () => {
  clearTimeout(soonTimer);
  soonTimer = window.setTimeout(() => void refresh(), 900);
};

// Consultas espaciadas: estado cada 8 s y Claude cada 20 s, y nada si la
// app está en segundo plano (ahorra batería y temperatura).
let lastClaude = 0;
async function refresh(force = false): Promise<void> {
  if (document.hidden) return;
  const wantsClaude = (tab === 'home' || tab === 'claude' || tab === 'mac') && (force || Date.now() - lastClaude > 20_000);
  if (wantsClaude) lastClaude = Date.now();
  const [status, claude] = await Promise.allSettled([
    getJson<Status>('/api/status'),
    wantsClaude ? getJson<ClaudeUsage>('/api/claude') : Promise.resolve(ctx.claude),
  ]);
  if (status.status === 'fulfilled') ctx.status = status.value;
  if (claude.status === 'fulfilled') ctx.claude = claude.value;
  setOnline(status.status === 'fulfilled');
  if (status.status === 'rejected' && status.reason instanceof ApiError && status.reason.status === 401) {
    showUnpaired();
    return;
  }
  if (!remarked && ctx.status) {
    remarked = true;
    const s = ctx.status;
    const phone = s.samsung && !('error' in s.samsung) ? s.samsung.battery.percent : null;
    const line = persona.statusRemarks({
      macBattery: s.mac?.battery?.percent,
      macCharging: s.mac?.battery?.charging || s.mac?.battery?.source === 'corriente',
      phoneBattery: phone,
      tokensToday: ctx.claude?.today.total,
      planFiveHour: ctx.claude?.plan?.fiveHour?.usedPercent ?? null,
    });
    if (line) setTimeout(() => avatar.say(line.text, line.mood), tab === 'home' ? 9000 : 5000);
  }
  await render();
}

function setOnline(ok: boolean): void {
  document.getElementById('status-dot')!.dataset.state = ok ? 'ok' : 'error';
}

function showUnpaired(): void {
  const l = persona.lines.unpaired();
  avatar.say(l.text, l.mood);
  view.replaceChildren(
    h('section', { class: 'card' }, h('h2', { text: 'Teléfono sin emparejar' }), h('p', { class: 'muted', text: 'En la Mac ejecuta: npm run pair -- <nombre>' })),
  );
}

async function start(): Promise<void> {
  try {
    await pairFromHash();
  } catch (err) {
    avatar.say(err instanceof Error ? err.message : 'No pude emparejar', 'angry');
    return;
  }
  if (!getToken()) return showUnpaired();
  const g = persona.greeting();
  // En la portada, el saludo termina con la pregunta del día.
  avatar.say(tab === 'home' ? `${g.text} ${persona.lines.askDay().text}` : g.text, g.mood);
  try {
    ctx.actions = (await getJson<{ actions: ActionInfo[] }>('/api/actions')).actions;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return showUnpaired();
    setOnline(false);
  }
  await refresh(true);
  setInterval(() => void refresh(), 8000);
  document.addEventListener('visibilitychange', () => void refresh(true));
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  // Al tocar una notificación con el panel abierto: ir a su sección.
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent<{ type?: string; url?: string }>) => {
    if (e.data?.type !== 'open' || !e.data.url) return;
    const tab = new URL(e.data.url).hash.slice(1) as Tab;
    if (TABS.some((t) => t.id === tab)) void goTo(tab, null);
  });
}

void start();
