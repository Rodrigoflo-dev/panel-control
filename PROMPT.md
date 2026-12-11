# Prompt para construir TU panel de control

Copia todo lo que está debajo de la línea y pégalo como primer mensaje en tu
agente (Claude Code, Codex u OpenCode), abierto dentro de la carpeta del repo.

---

Quiero construir **mi propio panel de control personal**, usando este repositorio
como referencia. El repo es la versión para **macOS** de un amigo; yo uso
**Windows** (si detectas otra cosa, adáptate y dímelo). Lee primero `AGENTS.md`,
`README.md` y el código de `src/server/` y `web/src/` para entender cómo está
hecho antes de proponer nada.

## Antes de escribir código, hazme estas preguntas (todas juntas)

1. ¿Cómo me llamo (cómo quiero que la asistente me diga)?
2. ¿Cómo se va a llamar mi asistente? **No puede llamarse Nyx** (esa es la de mi
   amigo). Propón 5 nombres originales si no tengo uno.
3. Su personalidad (p. ej. tierna, sarcástica, seria, mandona…), su idioma
   (español, inglés o ambos) y su paleta de colores.
4. ¿Qué teléfono uso: iPhone, Android (¿qué marca?) o ambos?
5. ¿Qué funciones quiero? Dame esta lista para elegir:
   - Abrir/cerrar mis apps (pregúntame cuáles) y mis proyectos (rutas)
   - Volumen general, **volumen por app** y **elegir la salida de audio**
   - Música (Spotify u otra) con play/pausa/siguiente
   - Batería, CPU, RAM y "qué consume más" con avisos al teléfono
   - Captura de pantalla, bloquear, dormir pantalla, suspender, reiniciar, apagar
   - Temporizador y agenda con notificaciones al teléfono
   - Órdenes de voz ("abre Discord", "pon un temporizador de 10 minutos")
   - Controlar mi teléfono Android por adb (solo Android)
   - Teles LG / otras teles de casa
   - Avatar 3D (si tengo un `.vrm` de VRoid Studio) o el orbe animado
   - Voz local con Kokoro o la voz del teléfono
   - Avisos de mi agente de IA (solo si uso Claude Code)
6. ¿Uso la PC fuera de casa? (Tailscale ya lo resuelve; solo confirmar.)

Después **propón un plan por fases** y espera mi visto bueno.

## Cómo quiero que lo construyas

- **Stack:** el mismo del repo. Servidor Node.js 24 + TypeScript + Fastify; cliente
  Vite + TypeScript sin framework (con `h()` y `textContent`, nunca `innerHTML`).
  PWA instalable con service worker.
- **Trabaja en una copia limpia:** crea `src/server/windows.ts` como equivalente
  de `src/server/mac.ts` y cambia los imports; borra o aparta lo que sea solo de
  Mac (`audio/` en Swift, `lsappinfo`, `osascript`, `pmset`, Apple Music).
- **Por fases**, y en cada una: compila (`npx tsc --noEmit`, `npm run build`),
  arranca el servidor y dime exactamente qué probar en mi teléfono. No sigas a la
  siguiente fase hasta que te diga que funcionó.
  1. Servidor mínimo + emparejar el teléfono + Tailscale + PWA instalada.
  2. Estado de la PC (batería, CPU, RAM) y abrir/cerrar apps.
  3. Sonido (volumen, por app, salida) y música.
  4. La asistente (nombre, personalidad, burbuja, voz, órdenes de voz).
  5. Notificaciones, temporizador, agenda y vigilante de consumo.
  6. Extras que elegí (Android por adb, teles, avatar 3D, Kokoro…).
  7. Que arranque solo al iniciar sesión.

## Equivalencias de macOS → Windows (guía)

Ejecuta siempre con `execFile` y **argumentos fijos** (nunca una línea de shell
armada con texto del usuario). Para PowerShell usa
`powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <script fijo del repo>`
y pasa los valores ya validados como argumentos.

| Función | macOS (este repo) | Windows |
| --- | --- | --- |
| Abrir app | `open -a` | `Start-Process` con la ruta del .exe o el AppUserModelID (lista fija) |
| Cerrar app | AppleScript `quit` | `CloseMainWindow()` del proceso (cierre amable); si no, `Stop-Process` con confirmación |
| Volumen / silencio | `osascript` | Core Audio `IAudioEndpointVolume` (ayudante C# o `Add-Type`) |
| Volumen por app | process taps (Swift) | `IAudioSessionManager2` + `ISimpleAudioVolume` por sesión (0–100 %; Windows no sube de 100 %) |
| Salida de audio | Core Audio | Listar con `IMMDeviceEnumerator`; cambiar la predeterminada con `IPolicyConfig` (interfaz no documentada pero estable) |
| Batería | `pmset` | `Get-CimInstance Win32_Battery` (o `SystemInformation.PowerStatus`) |
| CPU / RAM | `os` de Node | igual (`os.cpus()`, `os.totalmem()`/`freemem()`) |
| Qué consume | `ps` | `Get-Process` (CPU, `WorkingSet64`) agrupado por app |
| Bajar prioridad | `renice` | `$p.PriorityClass = 'BelowNormal'` (y para volver: `Normal`, sin admin) |
| App al frente / inactividad | `lsappinfo`, `ioreg` | `GetForegroundWindow` y `GetLastInputInfo` (user32 vía `Add-Type`) |
| Captura | `screencapture` | `System.Drawing` `CopyFromScreen` → PNG/JPEG |
| Bloquear | — | `rundll32.exe user32.dll,LockWorkStation` |
| Dormir pantalla | `pmset displaysleepnow` | `SendMessage(HWND_BROADCAST, WM_SYSCOMMAND, SC_MONITORPOWER, 2)` |
| Suspender / reiniciar / apagar | `pmset`, `osascript` | `rundll32 powrprof.dll,SetSuspendState 0,1,0`, `shutdown /r /t 0`, `shutdown /s /t 0` (con confirmación) |
| Música | Apple Music | Teclas multimedia o los controles multimedia de Windows (SMTC) |
| Servicio en segundo plano | launchd | Tarea programada al iniciar sesión (`schtasks /create /sc onlogon`), sin admin |
| HTTPS para el teléfono | `tailscale serve` | igual: `tailscale serve --bg --https=443 http://127.0.0.1:4317` |
| Android por adb | platform-tools | igual (`adb.exe`) |

Si un ayudante nativo hace falta (C#), que sea un solo programa pequeño dentro del
repo, compilado con `dotnet`, que hable JSON por stdin/stdout como
`audio/panel-audio.swift` y que solo acepte ids que él mismo listó.

## Mi teléfono

- **Android (Samsung u otro):** Tailscale + Chrome → abrir la URL `https://<mi-pc>.<tailnet>.ts.net`
  → menú ⋮ → "Instalar app". Notificaciones y micrófono funcionan en Chrome.
- **iPhone:** Tailscale + **Safari** → abrir la URL → Compartir → "Añadir a pantalla de
  inicio". Las notificaciones solo funcionan abriendo el panel **desde ese icono**
  (iOS 16.4 o más nuevo). Del iPhone no se puede controlar nada por dentro (no hay
  adb): solo sirve como mando.
- Empareja cada teléfono con un código de un solo uso (`npm run pair -- <nombre>`).

## Reglas que no se rompen

- Responde siempre en **español** (la asistente puede hablar en el idioma que elegí).
- **$0:** pregúntame antes de cualquier cosa de pago.
- El servidor escucha **solo en 127.0.0.1**; el acceso es por Tailscale. Nunca abras
  puertos del router, ni Funnel, ni escuches en `0.0.0.0`.
- Token por teléfono, guardado en el teléfono; **ningún secreto en el repo** (`data/`
  en `.gitignore`).
- **Solo acciones de una lista fija.** Nunca un endpoint que ejecute comandos libres.
- Acciones peligrosas (apagar, reiniciar, cerrar apps, borrar) con confirmación en
  el panel y `confirm: true` en el servidor.
- Nunca me pidas ni escribas contraseñas; si hace falta admin, dime el comando y lo
  ejecuto yo.
- Pide permiso antes de descargar o instalar algo y dime de dónde viene.
- Rendimiento en el teléfono: nada de animaciones infinitas en reposo ni
  `backdrop-filter`; el 3D a pocos fps y en pausa cuando no se ve.
- Cabeceras de seguridad (CSP estricta, etc.) como en `src/server/headers.ts`.
- Antes de cerrar o deshacer algo, revisa qué es; no cierres apps que yo abrí.

Al terminar cada fase, actualiza un `NOTAS.md` con lo que hiciste, cómo probarlo y
lo pendiente, para poder retomar otro día.
