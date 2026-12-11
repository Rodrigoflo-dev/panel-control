// Página para escuchar las voces disponibles y elegir una.
// Teléfono: Web Speech (gratis, funciona aunque la Mac esté apagada).
// Mac: muestras pregrabadas con `say` (web/public/voces/*.m4a).
import "./style.css";
import { h } from "./dom.ts";

const FRASE_EN =
  "Hey there! I checked your Mac and everything looks good. Now get back to work, okay? I'm watching you.";
const FRASE =
  "¡Hola! Ya revisé tu Mac y todo está en orden. Ahora sí, ponte a trabajar, ¿eh? Yo te vigilo.";

const MAC_VOCES: { file: string; name: string; desc: string }[] = [
  { file: "paulina", name: "Paulina", desc: "Mujer · México · la más natural" },
  { file: "monica", name: "Mónica", desc: "Mujer · España" },
  { file: "flo-mx", name: "Flo", desc: "Mujer · México · joven" },
  { file: "flo-es", name: "Flo (España)", desc: "Mujer · España · joven" },
  { file: "sandy-mx", name: "Sandy", desc: "Mujer · México" },
  { file: "shelley-mx", name: "Shelley", desc: "Mujer · México" },
  { file: "grandma-mx", name: "Grandma", desc: "Mujer mayor · México" },
  { file: "eddy-mx", name: "Eddy", desc: "Hombre · México" },
  { file: "reed-mx", name: "Reed", desc: "Hombre · México" },
  { file: "rocko-mx", name: "Rocko", desc: "Hombre · México" },
  { file: "grandpa-mx", name: "Grandpa", desc: "Hombre mayor · México" },
];

const KOKORO: { file: string; name: string; desc: string }[] = [
  { file: 'k-af_heart-en', name: 'Heart', desc: 'Inglés EE. UU. · cálida, la mejor valorada' },
  { file: 'k-af_bella-en', name: 'Bella', desc: 'Inglés EE. UU. · expresiva' },
  { file: 'k-af_nicole-en', name: 'Nicole', desc: 'Inglés EE. UU. · susurrada, ASMR' },
  { file: 'k-af_sky-en', name: 'Sky', desc: 'Inglés EE. UU. · joven' },
  { file: 'k-af_nova-en', name: 'Nova', desc: 'Inglés EE. UU. · clara' },
  { file: 'k-af_jessica-en', name: 'Jessica', desc: 'Inglés EE. UU. · animada' },
  { file: 'k-af_river-en', name: 'River', desc: 'Inglés EE. UU. · tranquila' },
  { file: 'k-bf_emma-en', name: 'Emma', desc: 'Inglés británico' },
  { file: 'k-bf_isabella-en', name: 'Isabella', desc: 'Inglés británico' },
  { file: 'k-bf_alice-en', name: 'Alice', desc: 'Inglés británico' },
  { file: 'k-ef_dora-es', name: 'Dora', desc: 'Español nativo' },
  { file: 'k-af_heart-es', name: 'Heart en español', desc: 'Español con acento gringo' },
  { file: 'k-af_bella-es', name: 'Bella en español', desc: 'Español con acento gringo' },
  { file: 'k-af_nicole-es', name: 'Nicole en español', desc: 'Español susurrado' },
];

const TONOS = [
  { label: "Grave", pitch: 0.8 },
  { label: "Normal", pitch: 0.95 },
  { label: "Aguda", pitch: 1.15 },
];

let audio: HTMLAudioElement | null = null;

function stopAll() {
  audio?.pause();
  if ("speechSynthesis" in window) speechSynthesis.cancel();
}

function phoneSection(voices: SpeechSynthesisVoice[]) {
  const es = voices.filter((v) => v.lang.replace("_", "-").startsWith("es"));
  const rows = es.length
    ? es.map((v) =>
        h(
          "div",
          { class: "voz" },
          h(
            "div",
            {},
            h("strong", {}, v.name),
            h("small", {}, `${v.lang} · del teléfono`),
          ),
          h(
            "div",
            { class: "voz-btns" },
            ...TONOS.map((t) =>
              h(
                "button",
                {
                  class: "action small",
                  attrs: { type: "button" },
                  on: {
                    click: () => {
                      stopAll();
                      const u = new SpeechSynthesisUtterance(FRASE);
                      u.voice = v;
                      u.lang = v.lang;
                      u.pitch = t.pitch;
                      speechSynthesis.speak(u);
                    },
                  },
                },
                `▶ ${t.label}`,
              ),
            ),
          ),
        ),
      )
    : [h("p", {}, "Este navegador no tiene voces en español.")];
  return h(
    "section",
    { class: "card" },
    h("h2", {}, "Voces del teléfono"),
    h(
      "p",
      { class: "note" },
      "Gratis y funcionan aunque la Mac esté apagada. Cada una en 3 tonos.",
    ),
    ...rows,
  );
}

function audioSection(
  title: string,
  note: string,
  list: { file: string; name: string; desc: string }[],
) {
  return h(
    'section',
    { class: 'card' },
    h('h2', {}, title),
    h('p', { class: 'note' }, note),
    ...list.map((v) =>
      h(
        "div",
        { class: "voz" },
        h("div", {}, h("strong", {}, v.name), h("small", {}, v.desc)),
        h(
          "div",
          { class: "voz-btns" },
          h(
            "button",
            {
              class: "action small",
              attrs: { type: "button" },
              on: {
                click: () => {
                  stopAll();
                  audio = new Audio(`/voces/${v.file}.m4a`);
                  void audio.play();
                },
              },
            },
            "▶ Escuchar",
          ),
        ),
      ),
    ),
  );
}

function render() {
  const root = document.getElementById("voces");
  if (!root) return;
  const voices = "speechSynthesis" in window ? speechSynthesis.getVoices() : [];
  root.replaceChildren(
    h("h1", { class: "voces-title" }, "Probar voces"),
    h("p", { class: "note" }, `Frase: “${FRASE}” / “${FRASE_EN}”`),
    audioSection(
      'Kokoro (IA en tu Mac)',
      'Voces neuronales, locales y gratis. La Mac genera el audio en ~1 s.',
      KOKORO,
    ),
    phoneSection(voices),
    audioSection('Voces clásicas de la Mac', 'Las de macOS (say).', MAC_VOCES),
    h("p", { class: "note" }, "Dile a Claude cuál te gusta (y con qué tono)."),
  );
}

render();
if ("speechSynthesis" in window)
  speechSynthesis.addEventListener("voiceschanged", render);
