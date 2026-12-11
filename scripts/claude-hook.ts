// Hook de Claude Code → panel (registrado en ~/.claude/settings.json).
//   node scripts/claude-hook.ts stop        (Stop: "Claude terminó")
//   node scripts/claude-hook.ts permission  (PermissionRequest: decides en el teléfono)
// Si el panel no responde o algo falla, no imprime nada y sale con 0: Claude Code
// sigue como siempre (aviso normal en la terminal). Nunca decide por su cuenta.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const event = process.argv[2];
const SECRET_FILE = fileURLToPath(new URL('../data/hook-secret', import.meta.url));
const PORT = Number(process.env.PANEL_PORT ?? 4317);

async function stdinJson(): Promise<Record<string, unknown>> {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  return JSON.parse(raw || '{}') as Record<string, unknown>;
}

async function main(): Promise<void> {
  if (event !== 'stop' && event !== 'permission') return;
  const input = await stdinJson();
  if (event === 'stop' && input.stop_hook_active === true) return;
  const secret = (await readFile(SECRET_FILE, 'utf8')).trim();
  const body = {
    cwd: input.cwd,
    tool_name: input.tool_name,
    tool_input: input.tool_input,
    last_assistant_message: typeof input.last_assistant_message === 'string' ? input.last_assistant_message.slice(0, 4000) : undefined,
  };
  const res = await fetch(`http://127.0.0.1:${PORT}/api/claude/hook/${event}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Panel-Hook': secret },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(event === 'permission' ? 9.5 * 60_000 : 5000),
  });
  if (event !== 'permission' || !res.ok) return;
  const { decision } = (await res.json()) as { decision: 'allow' | 'deny' | null };
  if (decision === 'allow') {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } }));
  } else if (decision === 'deny') {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'Denegado desde el teléfono.' } },
      }),
    );
  }
}

main().catch(() => undefined).finally(() => process.exit(0));
