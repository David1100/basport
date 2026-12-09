/**
 * Basport dev launcher (Windows-friendly, no extra dependencies).
 *
 * Why this exists: `astro dev` dies when the process that spawned it goes
 * away, and a stale listener on port 4321 makes the next start fail with a
 * confusing "port in use" (Astro then silently moves to 4322+). This script
 * kills the stale listener first, starts the dev server, prints a clear banner
 * and opens the browser.
 *
 * Usage: npm run shop
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT ?? 4321);
const HOST = '127.0.0.1';

const isAlive = (port) =>
  new Promise((resolve) => {
    const socket = net.connect({ port, host: HOST });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(700);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });

/** Ask Windows who owns the port, then kill it. Best effort. */
async function freePort(port) {
  try {
    const { execSync } = await import('node:child_process');
    const out = execSync(
      `netstat -ano | findstr :${port}`,
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const pids = new Set();
    for (const line of out.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      const pid = parts[parts.length - 1];
      if (pid && /^\d+$/.test(pid) && pid !== String(process.pid)) {
        pids.add(pid);
      }
    }
    for (const pid of pids) {
      try {
        execSync(`taskkill /PID ${pid} /F`, { stdio: 'ignore' });
        console.log(`  · liberado el puerto ${port} (pid ${pid} en uso)`);
      } catch {
        /* the process may already be gone */
      }
    }
  } catch {
    /* netstat unavailable: the connect check below is the fallback */
  }
}

async function main() {
  if (await isAlive(PORT)) {
    console.log(`Liberando el puerto ${PORT}…`);
    await freePort(PORT);
    await new Promise((r) => setTimeout(r, 400));
  }

  // Spawn Astro's CLI directly: `npm.cmd` is a batch file, which Node's
  // spawn() refuses on Windows (EINVAL) unless a shell is involved.
  // fileURLToPath (not URL.pathname) — on Windows the pathname keeps a
  // leading slash and produces an invalid "C:\C:\..." path.
  const astroBin = fileURLToPath(new URL('../node_modules/astro/astro.js', import.meta.url));
  const child = spawn(process.execPath, [astroBin, 'dev'], {
    stdio: 'inherit',
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT) },
  });

  const url = `http://localhost:${PORT}/`;
  console.log('');
  console.log('  ██ BASPORT ██  — tienda de tenis originales');
  console.log(`  ${url}`);
  console.log('  Ctrl+C para detener el servidor.');
  console.log('');

  child.on('exit', (code) => process.exit(code ?? 0));
}

main();
