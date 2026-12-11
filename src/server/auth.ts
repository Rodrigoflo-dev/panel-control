// Emparejado (código de un solo uso -> token por aparato) y verificación del token.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  clearPairing,
  loadDevices,
  loadPairing,
  saveDevices,
  sha256Hex,
  type Device,
} from './store.ts';

const MAX_FAILED_ATTEMPTS = 5;
let failedAttempts = 0;

function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Canjea un código de emparejado. Devuelve el token en claro una única vez. */
export async function redeemPairingCode(
  code: string,
): Promise<{ token: string; device: Device } | null> {
  const pending = await loadPairing();
  if (!pending || Date.now() > pending.expiresAt) {
    await clearPairing();
    return null;
  }
  if (!safeEqualHex(sha256Hex(code), pending.codeHash)) {
    // Tras varios fallos el código se anula: hay que generar otro en la Mac.
    if (++failedAttempts >= MAX_FAILED_ATTEMPTS) {
      failedAttempts = 0;
      await clearPairing();
    }
    return null;
  }
  failedAttempts = 0;
  await clearPairing();

  const token = randomBytes(32).toString('base64url');
  const device: Device = {
    id: randomUUID(),
    name: pending.name,
    tokenHash: sha256Hex(token),
    createdAt: new Date().toISOString(),
  };
  const devices = await loadDevices();
  await saveDevices([...devices.filter((d) => d.name !== device.name), device]);
  return { token, device };
}

/** Devuelve el aparato dueño del token, o null. */
export async function deviceForToken(token: string | undefined): Promise<Device | null> {
  if (!token || token.length > 128) return null;
  const hash = sha256Hex(token);
  const devices = await loadDevices();
  return devices.find((d) => safeEqualHex(hash, d.tokenHash)) ?? null;
}

export function bearerToken(header: string | undefined): string | undefined {
  const match = /^Bearer ([A-Za-z0-9_-]+)$/.exec(header ?? '');
  return match?.[1];
}
