import dotenv from 'dotenv';
import { pathToFileURL } from 'node:url';

import { loadEnv, ConfigError } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { createLogger } from '../src/config/logger.js';
import { UserModel } from '../src/models/user.model.js';
import {
  AdminIntegrityModel,
  ensureAdminIntegrity
} from '../src/models/adminIntegrity.model.js';
import { hashPassword } from '../src/services/password.service.js';
import { validateCreateUser } from '../src/validators/user.validator.js';

function seedInput(config) {
  const missing = [];

  if (!config.seedAdminEmail) missing.push('SEED_ADMIN_EMAIL');
  if (!config.seedAdminPassword) missing.push('SEED_ADMIN_PASSWORD');
  if (!config.seedAdminFirstName) missing.push('SEED_ADMIN_FIRST_NAME');
  if (!config.seedAdminLastName) missing.push('SEED_ADMIN_LAST_NAME');

  if (missing.length > 0) {
    throw new Error(`Faltan variables de seed: ${missing.join(', ')}`);
  }

  return validateCreateUser({
    firstName: config.seedAdminFirstName,
    lastName: config.seedAdminLastName,
    email: config.seedAdminEmail,
    password: config.seedAdminPassword,
    role: 'admin',
    isActive: true
  });
}

function isDuplicateKey(error) {
  return error?.code === 11000;
}

/**
 * Crea el primer administrador. Idempotente por email: si ya existe, no
 * modifica el hash ni los datos. Devuelve solo identificadores públicos.
 */
export async function seedAdmin({
  env = process.env,
  logger,
  models = {}
} = {}) {
  const config = loadEnv(env);
  const data = seedInput(config);
  const User = models.UserModel ?? UserModel;
  const AdminIntegrity = models.AdminIntegrityModel ?? AdminIntegrityModel;

  await ensureAdminIntegrity(AdminIntegrity);

  const existing = await User.findOne({ email: data.email });
  if (existing) {
    logger?.info({ event: 'seed_admin_skipped' }, 'El administrador inicial ya existía');
    return { created: false, id: existing.id ?? String(existing._id) };
  }

  const passwordHash = await hashPassword(data.password);

  try {
    const user = await User.create({ ...data, passwordHash });
    logger?.info({ event: 'seed_admin_created' }, 'Administrador inicial creado');
    return { created: true, id: user.id ?? String(user._id) };
  } catch (error) {
    if (!isDuplicateKey(error)) {
      throw error;
    }

    const user = await User.findOne({ email: data.email });
    logger?.info({ event: 'seed_admin_skipped' }, 'El administrador inicial ya existía');
    return { created: false, id: user?.id ?? String(user?._id) };
  }
}

export async function runSeedAdminCli() {
  dotenv.config({ quiet: true });

  let config;
  try {
    config = loadEnv(process.env);
    seedInput(config);
  } catch (error) {
    const messages = error instanceof ConfigError ? error.messages : [error.message];
    console.error(`[seed] ${messages.join(' ')}`);
    process.exitCode = 1;
    return;
  }

  const logger = createLogger({ level: config.logLevel });

  try {
    await connectDatabase(config.mongodbUri, logger);
    const result = await seedAdmin({ env: process.env, logger });
    logger.info(
      { event: 'seed_admin_finished', created: result.created },
      'Seed finalizado'
    );
  } catch (error) {
    logger.error(
      { event: 'seed_admin_failed', errorName: error?.name },
      'No se pudo ejecutar el seed'
    );
    process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  await runSeedAdminCli();
}
