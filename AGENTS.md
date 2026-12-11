# Guía para agentes (Claude Code, Codex, OpenCode)

Este repo es un **panel de control personal**: un servidor local en la
computadora y una PWA en el teléfono, unidos por Tailscale. Es la versión de
**macOS** de su autor original y sirve de **referencia** para que cada persona
construya la suya. Si el usuario te pide hacer su panel (sobre todo en Windows),
sigue `PROMPT.md`.

## Arquitectura

- `src/server/index.ts`: Fastify en `127.0.0.1:4317`, autenticación por token de
  dispositivo (`auth.ts`, `store.ts`), cabeceras (`headers.ts`), rutas `/api/*`.
- `src/server/actions.ts`: **la lista fija de acciones**; el cliente solo manda un id
  y parámetros validados.
- `src/server/mac.ts`: todo lo específico de macOS (apps, volumen, batería, música…).
  Es lo que se reemplaza en otra plataforma.
- `src/server/samsung.ts` (adb), `tv.ts` (LG webOS por WebSocket), `push.ts`
  (Web Push sin dependencias), `reminders.ts` (temporizador y agenda),
  `watchdog.ts` (consumo), `audio.ts` + `audio/` (volumen por app en macOS),
  `tts.ts` + `tts/` (voz Kokoro), `claude-bridge.ts` (hooks de Claude Code).
- `web/src/`: `main.ts` (pestañas, refresco), `views.ts` (todas las vistas),
  `commands.ts` (órdenes de voz → ids), `persona.ts` (frases y personalidad),
  `avatar.ts`/`avatar3d.ts` (orbe o VRM), `api.ts`, `dom.ts` (`h()` + iconos Lucide).
- `scripts/`: `pair.ts` (emparejar), `service.ts` (servicio launchd),
  `claude-hook.ts`.

## Reglas

- Responder en español.
- Nunca escuchar fuera de `127.0.0.1`; acceso solo por Tailscale (sin Funnel ni puertos).
- Solo acciones de lista fija; comandos con `execFile` y argumentos fijos, sin shell.
- Acciones peligrosas con confirmación (diálogo en el panel + `confirm: true`).
- Nada de secretos en el repo; `data/` está ignorada.
- Texto siempre con `textContent`; nunca `innerHTML` con datos.
- Preguntar antes de cualquier cosa de pago, descarga o instalación.
- No pedir ni escribir contraseñas.
- Probar cada fase en el teléfono antes de seguir.

## Comandos

- `npm install` · `npm run build` (cliente) · `npm start` (servidor)
- `npx tsc --noEmit` (tipos) · `npm run pair -- <nombre>` (emparejar)
- `npm run service -- install|restart|status|uninstall` (solo macOS)
