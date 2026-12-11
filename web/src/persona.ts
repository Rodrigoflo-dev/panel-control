// La personalidad del avatar: alegre y mandona a la vez, en español o inglés.
// Nombre e idioma se cambian desde Ajustes (se guardan en este teléfono).
const NAME_KEY = 'panel-name';
const LANG_KEY = 'panel-lang';
export const DEFAULT_NAME = 'Nyx';
export const avatarName = () => localStorage.getItem(NAME_KEY)?.trim() || DEFAULT_NAME;
export const setAvatarName = (name: string) => localStorage.setItem(NAME_KEY, name.trim().slice(0, 20));
export const USER_NAME = 'TuNombre'; // ← pon tu nombre

export type Lang = 'en' | 'es';
export const lang = (): Lang => (localStorage.getItem(LANG_KEY) === 'es' ? 'es' : 'en');
export const setLang = (l: Lang) => localStorage.setItem(LANG_KEY, l);

export type Mood = 'neutral' | 'happy' | 'angry' | 'surprised' | 'relaxed';
export type Line = { text: string; mood: Mood };

const pick = <T>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)]!;
/** Elige el texto según el idioma actual. */
const t = (es: string, en: string) => (lang() === 'es' ? es : en);
const L = (es: string, en: string, mood: Mood): Line => ({ text: t(es, en), mood });

export function greeting(): Line {
  const h = new Date().getHours();
  const n = USER_NAME;
  if (h < 6)
    return pick([
      L(`¿${n}, sigues despierto? Son las ${h}. Termina eso y a dormir, ¿eh?`, `${n}, you're still up? It's ${h} a.m. Finish that and go to bed, okay?`, 'angry'),
      L('Madrugada otra vez… Está bien, te ayudo. Pero solo un rato.', 'Another late night… Fine, I’ll help. But only for a little while.', 'relaxed'),
    ]);
  if (h < 12)
    return pick([
      L(`¡Buenos días, ${n}! Soy ${avatarName()}. ¿Qué abrimos hoy?`, `Good morning, ${n}! It’s ${avatarName()}. What are we opening today?`, 'happy'),
      L('¡Buenos días! Café primero, código después. Esas son las reglas.', 'Good morning! Coffee first, code second. Those are the rules.', 'happy'),
    ]);
  if (h < 20)
    return pick([
      L(`¡Buenas tardes, ${n}! Todo listo por aquí. Tú mandas… bueno, casi.`, `Good afternoon, ${n}! Everything’s ready. You’re the boss… well, almost.`, 'happy'),
      L('¡Hola de nuevo! ¿Seguimos con el proyecto o te distraes otra vez?', 'Hey, you’re back! Are we working on the project, or getting distracted again?', 'relaxed'),
    ]);
  return pick([
    L(`¡Buenas noches, ${n}! No te desveles demasiado, que te conozco.`, `Good evening, ${n}! Don’t stay up too late. I know you.`, 'relaxed'),
    L('Buenas noches. Un ratito más y luego a descansar. Es una orden.', 'Good evening. A little longer, then rest. That’s an order.', 'angry'),
  ]);
}

export function statusRemarks(s: {
  macBattery?: number | null;
  macCharging?: boolean;
  phoneBattery?: number | null;
  tokensToday?: number;
  planFiveHour?: number | null;
}): Line | null {
  if (s.macBattery != null && s.macBattery <= 15 && !s.macCharging)
    return L(`La Mac va al ${s.macBattery} %. Conéctala ya, no me hagas repetirlo.`, `Your Mac is at ${s.macBattery} percent. Plug it in now, don’t make me say it twice.`, 'angry');
  if (s.phoneBattery != null && s.phoneBattery <= 15)
    return L(`Tu Samsung está al ${s.phoneBattery} %. ¡Al cargador!`, `Your Samsung is at ${s.phoneBattery} percent. Charger, now!`, 'angry');
  if (s.planFiveHour != null && s.planFiveHour >= 85)
    return L(`Ya gastaste el ${s.planFiveHour} % de tu límite de 5 horas de Claude. Tómatelo con calma, ¿sí?`, `You’ve used ${s.planFiveHour} percent of your five-hour Claude limit. Take it easy, okay?`, 'surprised');
  if (s.tokensToday != null && s.tokensToday > 50e6)
    return L('Llevas más de 50 millones de tokens hoy. ¿Seguro que no quieres un descanso?', 'Over fifty million tokens today. Are you sure you don’t want a break?', 'surprised');
  return null;
}

export function actionDone(label: string, message?: string): Line {
  const what = message && message !== 'Hecho' ? message : label;
  return pick([
    L(`${what}: listo. De nada.`, `${what}: done. You’re welcome.`, 'happy'),
    L(`¡Hecho! ${what}. ¿Algo más, jefe?`, `Done! ${what}. Anything else, boss?`, 'happy'),
    L(`${label}, listo. Ves que soy eficiente.`, `${label}, done. See how efficient I am?`, 'relaxed'),
  ]);
}

export function actionFailed(label: string): Line {
  return pick([
    L(`Uy, "${label}" no salió. No fue mi culpa… creo.`, `Oops, “${label}” didn’t work. Not my fault… I think.`, 'surprised'),
    L(`"${label}" falló. Revisa que la Mac o el teléfono estén conectados.`, `“${label}” failed. Check that the Mac or the phone is connected.`, 'angry'),
  ]);
}

export function confirmLine(): Line {
  return pick([
    L('¿Seguro? Luego no te quejes.', 'Are you sure? Don’t complain later.', 'angry'),
    L('Eso es serio. Piénsalo dos veces.', 'That’s serious. Think twice.', 'surprised'),
  ]);
}

export function poke(): Line {
  return pick([
    L('¡Oye! No me toques tanto, que estoy trabajando.', 'Hey! Stop poking me, I’m working.', 'angry'),
    L('¿Me necesitas? Dime qué abro.', 'Need me? Tell me what to open.', 'happy'),
    L('Estoy vigilando tu batería, tus tokens y a ti.', 'I’m keeping an eye on your battery, your tokens… and you.', 'relaxed'),
    L('¡Je! Vale, vale, aquí estoy.', 'Hehe, okay, okay, I’m here.', 'happy'),
  ]);
}

// Frases sueltas de la interfaz.
export const lines = {
  voiceOn: () => L('¡Ya puedo hablar! Más te vale escucharme.', 'I can talk now! You’d better listen.', 'happy'),
  voiceTest: () => L(`Hola ${USER_NAME}, así sueno ahora. ¿Mejor?`, `Hi ${USER_NAME}, this is how I sound now. Better?`, 'happy'),
  saved: () => L(`¡Listo! Desde ahora soy ${avatarName()}. Que no se te olvide.`, `Done! From now on I’m ${avatarName()}. Don’t forget it.`, 'happy'),
  listening: () => L('Te escucho…', 'I’m listening…', 'happy'),
  notUnderstood: (heard: string) =>
    pick([
      L(`Entendí "${heard}", pero no sé hacer eso. Prueba con "abre WhatsApp".`, `I heard “${heard}”, but I can’t do that. Try “open WhatsApp”.`, 'surprised'),
      L(`¿"${heard}"? Eso no está en mi lista. Pídemelo de otra forma.`, `“${heard}”? That’s not on my list. Ask me another way.`, 'angry'),
    ]),
  notHeard: () => L('No te oí nada. ¿Me lo repites?', 'I didn’t catch anything. Say it again?', 'surprised'),
  greetBack: () =>
    pick([
      L(`¿Sí, ${USER_NAME}? Dime qué hago.`, `Yes, ${USER_NAME}? Tell me what to do.`, 'happy'),
      L('Aquí estoy. ¿Qué quieres ahora?', 'I’m here. What do you want now?', 'relaxed'),
    ]),
  noMic: () => L('No puedo usar el micrófono. Revisa el permiso de Chrome.', 'I can’t use the microphone. Check Chrome’s permission.', 'surprised'),
  askDay: () =>
    pick([
      L(`¿Qué hacemos hoy, ${USER_NAME}? Elige una nube… o dímelo.`, `So, what are we doing today, ${USER_NAME}? Pick a bubble… or just tell me.`, 'happy'),
      L('¿Y bien? ¿Trabajo, teles o vienes a ver cuántos tokens gastaste?', 'Well? Work, TV, or are you here to check how many tokens you burned?', 'relaxed'),
    ]),
  timerSet: (dur: string, label: string) =>
    pick([
      L(`Temporizador de ${dur}${label ? ` para ${label}` : ''}. Te aviso, no te distraigas.`, `${dur} timer${label ? ` for ${label}` : ''}, started. I’ll ping you, so don’t wander off.`, 'happy'),
      L(`Listo, ${dur}. Cuando suene, me haces caso.`, `Done, ${dur} on the clock. When it rings, you listen to me.`, 'relaxed'),
    ]),
  noteSet: (text: string, when: string) =>
    pick([
      L(`Apuntado: ${text}, ${when}. Te lo recuerdo, aunque no me lo agradezcas.`, `Noted: ${text}, ${when}. I’ll remind you, even if you never thank me.`, 'happy'),
      L(`${text}, ${when}. Guardado. Sin excusas después.`, `${text}, ${when}. Saved. No excuses later.`, 'relaxed'),
    ]),
  noteWhen: (text: string) =>
    L(`Apunto "${text}", pero ¿cuándo? Ponle día y hora aquí.`, `I’ll note “${text}”, but when? Set the day and time here.`, 'surprised'),
  teachAsk: (heard: string) =>
    L(`Todavía no sé qué es "${heard}". Enséñame: ¿qué querías que hiciera?`, `I don’t know “${heard}” yet. Teach me: what did you want me to do?`, 'surprised'),
  teachDone: (phrase: string, label: string) =>
    pick([
      L(`¡Aprendido! Cuando digas "${phrase}", haré: ${label}.`, `Got it! From now on, “${phrase}” means ${label}.`, 'happy'),
      L(`Anotado: "${phrase}" es ${label}. Ves que aprendo rápido.`, `Noted: “${phrase}” means ${label}. See how fast I learn?`, 'happy'),
    ]),
  goTo: (where: string) => {
    const W = where.charAt(0).toUpperCase() + where.slice(1);
    return pick([
      L(`Vamos a ${where}. Sígueme.`, `To ${where} we go. Follow me.`, 'happy'),
      L(`${W}, abriendo. No te pierdas.`, `${W}, coming up. Don’t get lost.`, 'relaxed'),
    ]);
  },
  unpaired: () => L('No te conozco… Empareja este teléfono desde la Mac con npm run pair.', 'I don’t know you… Pair this phone from the Mac with npm run pair.', 'surprised'),
};
