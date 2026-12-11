// Ejecuta programas del sistema SIN shell: archivo + lista de argumentos fija.
// Ninguna acción del panel construye una línea de comandos a partir de texto.
import { execFile, type ExecFileOptions } from 'node:child_process';
import { homedir } from 'node:os';

export const ADB = `${homedir()}/Library/Android/sdk/platform-tools/adb`;

export type RunResult = { stdout: string; stderr: string };

export function run(
  file: string,
  args: readonly string[],
  opts: Omit<ExecFileOptions, 'encoding'> & { input?: string | Buffer } = {},
): Promise<RunResult> {
  const { input, ...rest } = opts;
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      { timeout: 15_000, maxBuffer: 4 * 1024 * 1024, ...rest, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err) reject(Object.assign(err, { stderr: String(stderr) }));
        else resolve({ stdout: String(stdout), stderr: String(stderr) });
      },
    );
    if (input !== undefined) child.stdin?.end(input);
  });
}

/** Igual que run pero devuelve stdout como Buffer (capturas PNG). */
export function runBinary(file: string, args: readonly string[], timeout = 20_000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { timeout, maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });
}

export const osascript = (script: string) => run('/usr/bin/osascript', ['-e', script]);

/** Convierte una imagen a JPEG reducido (lado mayor <= maxSide) con sips de macOS. */
export async function toSmallJpeg(input: Buffer, maxSide = 1600): Promise<Buffer> {
  const { mkdtemp, writeFile, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'panel-'));
  try {
    const src = join(dir, 'in');
    const out = join(dir, 'out.jpg');
    await writeFile(src, input, { mode: 0o600 });
    await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '75', '-Z', String(maxSide), src, '--out', out]);
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
