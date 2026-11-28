import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

import { AdminIntegrityModel } from '../src/models/adminIntegrity.model.js';
import { BusinessSettingsModel } from '../src/models/businessSettings.model.js';
import { CategoryModel } from '../src/models/category.model.js';
import { CounterModel } from '../src/models/counter.model.js';
import { IdempotencyRecordModel } from '../src/models/idempotencyRecord.model.js';
import { ProductModel } from '../src/models/product.model.js';
import { PurchaseOrderModel } from '../src/models/purchaseOrder.model.js';
import { SaleModel } from '../src/models/sale.model.js';
import { SessionModel } from '../src/models/session.model.js';
import { StockMovementModel } from '../src/models/stockMovement.model.js';
import { SupplierModel } from '../src/models/supplier.model.js';
import { UserModel } from '../src/models/user.model.js';

export const TARGET_DB = 'minimarket_entrega_test';
export const URI_ENV = 'ENTREGA_MONGODB_URI';
export const CONFIRM_ENV = 'ENTREGA_DB_CONFIRM';
export const CONFIRM_VALUE = 'prepare';

/** Los doce modelos existentes: nombres e índices se derivan de los esquemas reales. */
export const ENTREGA_MODELS = Object.freeze([
  AdminIntegrityModel,
  BusinessSettingsModel,
  CategoryModel,
  CounterModel,
  IdempotencyRecordModel,
  ProductModel,
  PurchaseOrderModel,
  SaleModel,
  SessionModel,
  StockMovementModel,
  SupplierModel,
  UserModel
]);

const ALLOWED_ROLES = Object.freeze(['read', 'readWrite']);

/** Error seguro: sus mensajes nunca contienen URI, usuario ni contraseña. */
export class PreparationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PreparationError';
  }
}

/**
 * Exige una URI provisionada explícitamente con una única base de destino.
 * No se acepta un nombre de base implícito ni un parámetro que lo sobrescriba.
 */
export function parseTargetUri(rawUri) {
  if (typeof rawUri !== 'string' || rawUri.trim() === '') {
    throw new PreparationError(`Falta ${URI_ENV}: el operador debe proporcionar la URI de pruebas.`);
  }

  const uri = rawUri.trim();
  if (!/^mongodb(\+srv)?:\/\//i.test(uri)) {
    throw new PreparationError('La URI debe comenzar con mongodb:// o mongodb+srv://.');
  }

  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new PreparationError('La URI de pruebas no es válida.');
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length === 0) {
    throw new PreparationError('La URI debe indicar explícitamente la base de destino en la ruta.');
  }
  if (segments.length > 1) {
    throw new PreparationError('La URI debe indicar una sola base de destino.');
  }
  if (parsed.searchParams.has('dbName')) {
    throw new PreparationError('No se admite el parámetro dbName: la base debe figurar en la ruta de la URI.');
  }

  let dbName;
  try {
    dbName = decodeURIComponent(segments[0]);
  } catch {
    throw new PreparationError('El nombre de la base en la URI no es válido.');
  }
  if (dbName !== TARGET_DB) {
    throw new PreparationError(`Destino rechazado: solo se permite la base ${TARGET_DB}.`);
  }

  return uri;
}

/**
 * El nombre de la base en la URI no garantiza el aislamiento: exige roles
 * leídos del servidor, limitados a la base de pruebas y sin ámbito cluster.
 */
export function assertScopedRoles(authInfo) {
  const roles = authInfo?.authenticatedUserRoles;
  if (!Array.isArray(roles) || roles.length === 0) {
    throw new PreparationError('No se pudieron verificar los roles del usuario de MongoDB.');
  }

  for (const role of roles) {
    if (role?.db !== TARGET_DB || !ALLOWED_ROLES.includes(role?.role)) {
      throw new PreparationError(
        'El usuario no tiene permisos limitados a la base de pruebas; no se realizarán escrituras.'
      );
    }
  }

  return roles.length;
}

/** Ninguna colección extra y ningún documento previo: no se sobrescribe nada. */
export function assertEmptyTarget({ collections, counts, allowedNames }) {
  const allowed = new Set(allowedNames);

  for (const name of collections) {
    if (!allowed.has(name)) {
      throw new PreparationError(
        `Colección inesperada "${name}" en la base de destino; no se sobrescribirán datos.`
      );
    }
    if ((counts[name] ?? 0) > 0) {
      throw new PreparationError(
        `La colección "${name}" ya contiene documentos; no se sobrescribirán datos.`
      );
    }
  }
}

async function connectWithMongoose(uri) {
  // Sin autoIndex: Mongoose no debe escribir índices antes de la verificación.
  mongoose.set('autoIndex', false);
  await mongoose.connect(uri, {
    dbName: TARGET_DB,
    autoIndex: false,
    serverSelectionTimeoutMS: 10000
  });

  return {
    db: mongoose.connection.db,
    close: async () => {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
    }
  };
}

/**
 * Prepara colecciones e índices declarados sin insertar documentos.
 * Todas las comprobaciones de destino, permisos y contenido ocurren antes
 * de la primera escritura; la conexión siempre se cierra.
 */
export async function prepareEntregaDb({
  uri,
  confirm,
  env,
  models = ENTREGA_MODELS,
  connect = connectWithMongoose,
  now = () => new Date().toISOString()
} = {}) {
  const source = env ?? process.env;
  const rawUri = uri ?? source[URI_ENV];
  const rawConfirm = confirm ?? source[CONFIRM_ENV];

  if (rawConfirm !== CONFIRM_VALUE) {
    throw new PreparationError(
      `Falta ${CONFIRM_ENV}=${CONFIRM_VALUE}: se requiere confirmación explícita del operador.`
    );
  }
  const safeUri = parseTargetUri(rawUri);
  const handle = await connect(safeUri);

  try {
    await handle.db.command({ ping: 1 });
    const status = await handle.db.admin().command({ connectionStatus: 1 });
    const rolesVerified = assertScopedRoles(status?.authInfo);

    const before = (await handle.db.listCollections({}, { nameOnly: true }).toArray())
      .map((info) => info.name)
      .sort();
    const counts = {};
    for (const name of before) {
      counts[name] = await handle.db.collection(name).estimatedDocumentCount();
    }

    const expectedNames = models.map((model) => model.collection.collectionName);
    assertEmptyTarget({ collections: before, counts, allowedNames: expectedNames });

    for (const model of models) {
      if (!before.includes(model.collection.collectionName)) {
        await model.createCollection();
      }
    }
    for (const model of models) {
      await model.createIndexes();
    }

    const collections = (await handle.db.listCollections({}, { nameOnly: true }).toArray())
      .map((info) => info.name)
      .sort();
    for (const name of expectedNames) {
      if (!collections.includes(name)) {
        throw new PreparationError(`No se pudo verificar la colección "${name}".`);
      }
    }

    const indexes = {};
    for (const model of models) {
      const declared = await model.collection.indexes();
      indexes[model.collection.collectionName] = declared.map((index) => index.name).sort();
    }

    return Object.freeze({
      database: TARGET_DB,
      checkedAt: now(),
      ping: 'ok',
      rolesVerified,
      collectionsBefore: before,
      collections,
      indexes
    });
  } finally {
    await handle.close();
  }
}

/** CLI: imprime solo nombres y resultados; jamás la URI ni credenciales. */
export async function runPrepareEntregaCli({
  env = process.env,
  print = console.log,
  connect,
  models = ENTREGA_MODELS
} = {}) {
  try {
    const report = await prepareEntregaDb({ env, connect, models });
    print(JSON.stringify({ event: 'entrega_db_prepared', ...report }, null, 2));
    return 0;
  } catch (error) {
    const message = error instanceof PreparationError
      ? error.message
      : 'No se pudo preparar la base de pruebas.';
    print(JSON.stringify({
      event: 'entrega_db_prepare_failed',
      errorName: error?.name ?? 'Error',
      message
    }, null, 2));
    return 1;
  }
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  process.exitCode = await runPrepareEntregaCli({});
}
