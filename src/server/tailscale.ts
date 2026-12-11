// Lee el nombre DNS de la Mac en Tailscale (p. ej. tu-mac.tailXXXX.ts.net).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const TAILSCALE_BIN = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';

export async function tailscaleHostname(): Promise<string | null> {
  // Bajo launchd el CLI de la app de Tailscale no arranca: el instalador del
  // servicio deja el nombre fijado en PANEL_TS_HOST.
  if (process.env.PANEL_TS_HOST) return process.env.PANEL_TS_HOST;
  try {
    const { stdout } = await run(TAILSCALE_BIN, ['status', '--json'], { timeout: 10_000 });
    const dns: unknown = JSON.parse(stdout)?.Self?.DNSName;
    return typeof dns === 'string' && dns ? dns.replace(/\.$/, '') : null;
  } catch (err) {
    const e = err as Error & { stderr?: string; code?: unknown };
    console.warn(`[tailscale] no se pudo leer el nombre: ${e.message} ${e.stderr ?? ''}`.trim());
    return null;
  }
}
