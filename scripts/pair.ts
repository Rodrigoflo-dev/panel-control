// Emparejar, listar o revocar aparatos. Se ejecuta en la Mac:
//   npm run pair -- samsung          crea un código y lo abre en el Samsung por adb
//   npm run pair -- samsung --no-adb solo muestra el enlace
//   npm run pair -- --list
//   npm run pair -- --revoke samsung
import { execFile } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { loadDevices, saveDevices, savePairing, sha256Hex } from '../src/server/store.ts';
import { tailscaleHostname } from '../src/server/tailscale.ts';

const run = promisify(execFile);
const ADB = `${homedir()}/Library/Android/sdk/platform-tools/adb`;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I
const TTL_MS = 10 * 60 * 1000;

const args = process.argv.slice(2);

if (args[0] === '--list') {
  const devices = await loadDevices();
  if (!devices.length) console.log('No hay aparatos emparejados.');
  for (const d of devices) console.log(`- ${d.name} (desde ${d.createdAt})`);
  process.exit(0);
}

if (args[0] === '--revoke') {
  const name = args[1];
  const devices = await loadDevices();
  const rest = devices.filter((d) => d.name !== name);
  await saveDevices(rest);
  console.log(rest.length < devices.length ? `Revocado: ${name}` : `No existe: ${name}`);
  process.exit(0);
}

const name = args[0];
if (!name || !/^[a-z0-9-]{1,30}$/.test(name)) {
  console.error('Uso: npm run pair -- <nombre-aparato> [--no-adb]   (minúsculas, números y guiones)');
  process.exit(1);
}

const code = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
await savePairing({ codeHash: sha256Hex(code), name, expiresAt: Date.now() + TTL_MS });

const host = await tailscaleHostname();
if (!host) {
  console.error('Tailscale no responde. ¿Está abierto y con sesión iniciada?');
  process.exit(1);
}
const url = `https://${host}/#pair=${code}`;
console.log(`Código para "${name}" (caduca en 10 min, un solo uso): ${code}`);
console.log(`Enlace: ${url}`);

if (!args.includes('--no-adb')) {
  try {
    // adb shell pasa la orden a sh en el teléfono: comillas para que '#' no sea comentario.
    await run(ADB, ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${url}'`], {
      timeout: 15_000,
    });
    console.log('Abierto en el Samsung por adb.');
  } catch {
    console.log('No se pudo abrir por adb; abre el enlace a mano en el teléfono.');
  }
}
