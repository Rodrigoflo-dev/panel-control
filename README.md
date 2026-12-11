# Panel de control personal (con asistente animada)

Una página web que abres en tu **teléfono** (iPhone o Android) para controlar tu
**computadora** y tus aparatos: abrir y cerrar apps, volumen (también por app),
salida de audio, música, capturas, bloquear o dormir la PC, batería/CPU/RAM,
temporizadores y agenda con notificaciones, avisos si una app consume mucho,
teles LG, el propio teléfono Android por adb… y una asistente con nombre,
personalidad y voz que te contesta y entiende órdenes habladas.

Este repo es **la versión original para Mac** de alguien que la construyó con
un agente de IA. Está pensado para que **tú construyas la tuya** (en Windows,
Mac o Linux) con tu agente favorito, usando este código como guía.

> **Tu asistente es tuya.** La original se llama Nyx; la tuya debe tener otro
> nombre, otra personalidad y su propio estilo. El prompt te lo pregunta.

## Cómo empezar (5 pasos)

1. Instala lo básico (links abajo): **Git**, **Node.js 24**, **Tailscale** en la
   PC y en el teléfono, y un agente: **Claude Code**, **Codex** u **OpenCode**.
2. Clona este repo:
   ```
   git clone https://github.com/Rodrigoflo-dev/panel-control.git mi-panel
   cd mi-panel
   ```
3. Abre tu agente dentro de esa carpeta (`claude`, `codex` u `opencode`).
4. Copia **todo** el contenido de [`PROMPT.md`](PROMPT.md) y pégalo como primer
   mensaje. El agente te hará unas preguntas (tu nombre, cómo se llama tu
   asistente, qué teléfono usas, qué funciones quieres) y lo construirá por partes.
5. En cada parte, pruébalo en tu teléfono antes de seguir.

Los agentes leen solos [`AGENTS.md`](AGENTS.md) (Codex y OpenCode) o
`CLAUDE.md` (Claude Code), con las reglas de seguridad del proyecto.

## Qué hay en el repo

| Carpeta | Qué es |
| --- | --- |
| `src/server/` | Servidor (Node 24 + TypeScript + Fastify). `mac.ts` es lo único muy atado a macOS. |
| `web/` | La página/PWA (Vite + TypeScript, sin framework). Avatar 3D opcional con three.js + three-vrm. |
| `audio/` | Ayudante nativo de macOS (Swift) para volumen por app y salida de audio. |
| `tts/` | Voz local y gratis con Kokoro (Python). |
| `scripts/` | Emparejar teléfonos, servicio en segundo plano, hooks de Claude Code. |

No incluye: el modelo 3D (cada quien hace el suyo), las muestras de voz, ni
ningún dato, token o clave. Sin modelo 3D la asistente se ve como un orbe animado.

## Links de todo lo que puedes necesitar

**Imprescindible**
- Git: https://git-scm.com/downloads
- Node.js 24 (LTS): https://nodejs.org/
- Tailscale (red privada gratis entre tu PC y tu teléfono, sin abrir puertos):
  - Windows / Mac / Linux: https://tailscale.com/download
  - iPhone: https://tailscale.com/download/ios
  - Android: https://tailscale.com/download/android
  - HTTPS con `tailscale serve`: https://tailscale.com/kb/1312/serve
- Navegador en el teléfono: Chrome (Android) o Safari (iPhone).

**Tu agente (elige uno)**
- Claude Code: https://docs.anthropic.com/en/docs/claude-code/overview
- Codex (OpenAI): https://github.com/openai/codex
- OpenCode: https://opencode.ai

**Opcional**
- Avatar 3D: **VRoid Studio** (gratis) para hacer tu personaje y exportarlo en `.vrm`
  - Web oficial: https://vroid.com/en/studio
  - En Steam: https://store.steampowered.com/search/?term=VRoid+Studio
  - Steam (si no lo tienes): https://store.steampowered.com/about/
  - Librería que lo dibuja en la web: https://github.com/pixiv/three-vrm
- Voz local gratis (Kokoro):
  - Python 3.12: https://www.python.org/downloads/
  - kokoro-onnx: https://github.com/thewh1teagle/kokoro-onnx
- Controlar un teléfono **Android** desde el panel (adb):
  - Platform-tools: https://developer.android.com/tools/releases/platform-tools
  - Activar opciones de desarrollador: https://developer.android.com/studio/debug/dev-options
- Windows: volumen por app y salida de audio con un ayudante en C#:
  - .NET SDK: https://dotnet.microsoft.com/download
- Notificaciones en iPhone (iOS 16.4+, con la página añadida a la pantalla de inicio):
  https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
- Teles LG (webOS): activa "Encender con Wi‑Fi"/"LG Connect Apps" en la tele.

## Seguridad (no negociable)

- El servidor escucha solo en `127.0.0.1`; el teléfono entra por Tailscale. **Nunca**
  abras puertos del router ni uses Tailscale Funnel.
- Cada teléfono se empareja con un código y recibe su propio token.
- Solo hay acciones de una **lista fija**: nada de "ejecutar cualquier comando".
- Apagar, reiniciar o cerrar apps piden confirmación.
- Nada de secretos en el repo (la carpeta `data/` está en `.gitignore`).

## Créditos y licencias

- Código: licencia MIT (ver [`LICENSE`](LICENSE)).
- `src/server/lg-manifest.json`: manifiesto de permisos de LG tomado de
  [aiowebostv](https://github.com/home-assistant-libs/aiowebostv) (revisa su licencia).
- Iconos: [Lucide](https://lucide.dev) (ISC). 3D: [three.js](https://threejs.org) (MIT),
  [three-vrm](https://github.com/pixiv/three-vrm) (MIT).
- Si usas un modelo de muestra de VRoid, respeta sus condiciones de uso.
