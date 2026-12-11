// Instala o quita el servicio de launchd que arranca el panel con la Mac.
//   npm run service -- install | uninstall | restart | status
import { execFile } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { tailscaleHostname } from '../src/server/tailscale.ts';

const run = promisify(execFile);
const LABEL = 'com.panel-control.server';
const PLIST = join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const LOG = join(homedir(), 'Library', 'Logs', 'panel-control.log');
const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const domain = `gui/${process.getuid?.() ?? 501}`;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const tsHost = await tailscaleHostname();
if (process.argv[2] === 'install' && !tsHost) {
  console.error('Tailscale no responde: ábrelo e inicia sesión antes de instalar el servicio.');
  process.exit(1);
}

const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${esc(process.execPath)}</string>
    <string>src/server/index.ts</string>
  </array>
  <key>WorkingDirectory</key><string>${esc(ROOT)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>NODE_ENV</key><string>production</string>
    <key>PANEL_TS_HOST</key><string>${esc(tsHost ?? '')}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>20</integer>
  <key>ProcessType</key><string>Background</string>
  <key>Nice</key><integer>5</integer>
  <key>StandardOutPath</key><string>${esc(LOG)}</string>
  <key>StandardErrorPath</key><string>${esc(LOG)}</string>
</dict>
</plist>
`;

const cmd = process.argv[2];
if (cmd === 'install') {
  await mkdir(join(homedir(), 'Library', 'LaunchAgents'), { recursive: true });
  await run('launchctl', ['bootout', `${domain}/${LABEL}`]).catch(() => undefined);
  await writeFile(PLIST, plist, { mode: 0o644 });
  // bootout termina en segundo plano: reintentar unos segundos.
  for (let i = 0; ; i++) {
    try {
      await run('launchctl', ['bootstrap', domain, PLIST]);
      break;
    } catch (err) {
      if (i >= 10) throw err;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  console.log(`Servicio instalado: ${PLIST}\nRegistro: ${LOG}`);
} else if (cmd === 'uninstall') {
  await run('launchctl', ['bootout', `${domain}/${LABEL}`]).catch(() => undefined);
  await rm(PLIST, { force: true });
  console.log('Servicio quitado.');
} else if (cmd === 'restart') {
  await run('launchctl', ['kickstart', '-k', `${domain}/${LABEL}`]);
  console.log('Servicio reiniciado.');
} else if (cmd === 'status') {
  const { stdout } = await run('launchctl', ['print', `${domain}/${LABEL}`]).catch(() => ({ stdout: 'no instalado' }));
  console.log(stdout.split('\n').filter((l) => /state =|pid =|last exit/.test(l)).join('\n') || stdout);
} else {
  console.error('Uso: npm run service -- install | uninstall | restart | status');
  process.exit(1);
}
