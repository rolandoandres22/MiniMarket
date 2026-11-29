import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Inicia backend y frontend en desarrollo con un solo comando. */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_PORT = Number(process.env.API_PORT ?? process.env.PORT ?? 3000);
const FRONTEND_PORT = Number(process.env.FRONTEND_PORT ?? 5173);

const children = [
  spawn(process.execPath, ['src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(API_PORT) },
    stdio: ['ignore', 'pipe', 'pipe']
  }),
  spawn(process.execPath, ['scripts/serveFrontend.js'], {
    cwd: ROOT,
    env: { ...process.env, API_PORT: String(API_PORT), FRONTEND_PORT: String(FRONTEND_PORT) },
    stdio: ['ignore', 'pipe', 'pipe']
  })
];

const labels = ['api', 'web'];
let stopping = false;

children.forEach((child, index) => {
  const prefix = `[${labels[index]}]`;
  child.stdout.on('data', (chunk) => process.stdout.write(`${prefix} ${chunk}`));
  child.stderr.on('data', (chunk) => process.stderr.write(`${prefix} ${chunk}`));
  child.on('exit', (code) => {
    if (stopping) return;
    stopping = true;
    console.error(`${prefix} terminó con código ${code}; deteniendo la aplicación.`);
    for (const other of children) {
      if (other !== child && !other.killed) other.kill();
    }
    process.exit(code ?? 1);
  });
});

function stop(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`\nDeteniendo MiniMarket (${signal})...`);
  for (const child of children) {
    if (!child.killed) child.kill();
  }
}

process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));

console.log(`MiniMarket: web http://localhost:${FRONTEND_PORT} · API http://localhost:${API_PORT}/api`);
