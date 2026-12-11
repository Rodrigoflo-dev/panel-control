// Almacenamiento local en data/ (fuera del repo). Solo se guardan hashes,
// nunca tokens ni códigos en claro.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const DATA_DIR = fileURLToPath(new URL('../../data/', import.meta.url));
const DEVICES_FILE = `${DATA_DIR}devices.json`;
const PAIRING_FILE = `${DATA_DIR}pairing.json`;

export type Device = {
  id: string;
  name: string;
  tokenHash: string; // sha256 en hex
  createdAt: string; // ISO 8601
};

export type PendingPairing = {
  codeHash: string; // sha256 en hex
  name: string;
  expiresAt: number; // ms desde epoch
};

export const sha256Hex = (value: string): string =>
  createHash('sha256').update(value).digest('hex');

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw err;
  }
}

// Escritura atómica con permisos solo para el usuario.
async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await rename(tmp, file);
}

export const loadDevices = () => readJson<Device[]>(DEVICES_FILE, []);
export const saveDevices = (devices: Device[]) => writeJson(DEVICES_FILE, devices);

export const loadPairing = () => readJson<PendingPairing | null>(PAIRING_FILE, null);
export const savePairing = (p: PendingPairing) => writeJson(PAIRING_FILE, p);
export const clearPairing = () => rm(PAIRING_FILE, { force: true });
