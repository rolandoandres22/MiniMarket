import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';

const serverPath = fileURLToPath(new URL('../../src/server.js', import.meta.url));

async function runServerWithEnv(overrides) {
  const workingDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'minimarket-startup-'));

  const env = { ...process.env, ...overrides };
  delete env.DOTENV_CONFIG_PATH;
  delete env.MONGODB_URI;
  delete env.JWT_SECRET;

  for (const [key, value] of Object.entries(overrides)) {
    env[key] = value;
  }

  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [serverPath], {
        cwd: workingDirectory,
        env,
        stdio: ['ignore', 'pipe', 'pipe']
      });

      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });

      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('El proceso de arranque no terminó a tiempo'));
      }, 15000);

      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });
  } finally {
    await fs.rm(workingDirectory, { recursive: true, force: true });
  }
}

test('falla de forma controlada si faltan las variables obligatorias', async () => {
  const result = await runServerWithEnv({ NODE_ENV: 'development' });

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /MONGODB_URI/);
  assert.match(result.stderr, /JWT_SECRET/);
});

test('no filtra credenciales al fallar la configuración', async () => {
  const result = await runServerWithEnv({
    NODE_ENV: 'development',
    MONGODB_URI: 'mongodb+srv://usuario:SuperSecreta123@cluster.example/minimarket'
  });

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /JWT_SECRET/);
  assert.ok(!result.stderr.includes('SuperSecreta123'));
  assert.ok(!result.stdout.includes('SuperSecreta123'));
});
