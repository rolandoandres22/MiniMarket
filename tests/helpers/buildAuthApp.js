import 'dotenv/config';
import mongoose from 'mongoose';

import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/config/logger.js';
import { UserModel } from '../../src/models/user.model.js';
import { SessionModel } from '../../src/models/session.model.js';
import { AdminIntegrityModel } from '../../src/models/adminIntegrity.model.js';
import { hashPassword } from '../../src/services/password.service.js';

export const TEST_JWT_SECRET = 'test-secret-for-02-auth-con-32-caracteres';
export const TEST_PASSWORD = 'abc12345';

/**
 * Deriva el nombre de la base de prueba desde la URI configurada, sin tocar
 * nunca la base de desarrollo. Nunca imprime la URI ni sus credenciales.
 */
export function testMongoUri(dbName) {
  const raw = process.env.MONGODB_URI;
  if (typeof raw !== 'string' || raw.trim() === '') {
    return null;
  }

  const url = new URL(raw.trim());
  url.pathname = `/${dbName}`;
  return url.toString();
}

export function testEnvFor(dbName, overrides = {}) {
  const uri = testMongoUri(dbName);
  if (!uri) {
    return null;
  }

  return {
    NODE_ENV: 'test',
    MONGODB_URI: uri,
    JWT_SECRET: TEST_JWT_SECRET,
    CORS_ORIGINS: 'http://localhost:5173',
    SEED_ADMIN_EMAIL: 'admin@test.local',
    SEED_ADMIN_PASSWORD: 'semilla123',
    SEED_ADMIN_FIRST_NAME: 'Semi',
    SEED_ADMIN_LAST_NAME: 'Admin',
    ...overrides
  };
}

export async function connectTestDb(dbName) {
  const uri = testMongoUri(dbName);
  if (!uri) {
    return false;
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  await Promise.all([UserModel.init(), SessionModel.init(), AdminIntegrityModel.init()]);
  return true;
}

export async function resetAuthData() {
  await Promise.all([
    UserModel.deleteMany({}),
    SessionModel.deleteMany({}),
    AdminIntegrityModel.deleteMany({})
  ]);
}

export async function disconnectTestDb() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export function buildAuthApp(overrides = {}) {
  return createApp({
    corsOrigins: ['http://localhost:5173'],
    rateLimitWindowMs: 60000,
    rateLimitMax: 1000,
    loginRateLimitWindowMs: 60000,
    loginRateLimitMax: 5,
    jwtSecret: TEST_JWT_SECRET,
    nodeEnv: 'test',
    logger: createLogger({ level: 'silent' }),
    ...overrides
  });
}

export async function createTestUser({
  email,
  password = TEST_PASSWORD,
  role = 'seller',
  isActive = true,
  firstName = 'Usuario',
  lastName = 'Prueba'
} = {}) {
  const passwordHash = await hashPassword(password);
  return UserModel.create({ firstName, lastName, email, passwordHash, role, isActive });
}

export function cookiesFrom(response) {
  const values = response.headers['set-cookie'] ?? [];
  return Object.fromEntries(
    values.map((header) => {
      const [pair] = header.split(';');
      const separator = pair.indexOf('=');
      return [pair.slice(0, separator).trim(), pair.slice(separator + 1).trim()];
    })
  );
}

export function cookieHeaders(cookies) {
  return Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
}

export function publicFields() {
  return ['createdAt', 'email', 'firstName', 'id', 'isActive', 'lastName', 'role', 'updatedAt'];
}
