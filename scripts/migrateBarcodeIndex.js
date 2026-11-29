import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

import { normalizeBarcode } from '../src/utils/productNormalize.js';

/**
 * ADR-037: migración explícita del índice único de `barcodeNormalized`.
 *
 * El esquema nuevo declara el índice parcial `barcodeNormalized_partial_unique`,
 * pero MongoDB NO reemplaza automáticamente el índice global viejo
 * `barcodeNormalized_1`. Mientras ambos existan, solo puede haber un producto
 * sin código. Este script es la única herramienta prevista para eliminar el
 * índice viejo: por omisión solo informa (dry-run) y nunca modifica documentos.
 */
export const URI_ENV = 'BARCODE_MIGRATION_MONGODB_URI';
export const CONFIRM_ENV = 'BARCODE_MIGRATION_DB_CONFIRM';
export const APPLY_ENV = 'BARCODE_MIGRATION_APPLY';
export const APPLY_VALUE = 'apply';

export const GLOBAL_INDEX_NAME = 'barcodeNormalized_1';
export const PARTIAL_INDEX_NAME = 'barcodeNormalized_partial_unique';
export const PARTIAL_FILTER = Object.freeze({ barcodeNormalized: { $type: 'string' } });

const FORBIDDEN_DB_PATTERN = /test|entrega|histor|backup|copia|copy/i;

/** Error seguro: sus mensajes nunca contienen URI, usuario ni contraseña. */
export class MigrationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MigrationError';
  }
}

/**
 * Exige una URI provisionada explícitamente con una única base en la ruta.
 * No se lee `.env` y no se admite `dbName` que sobrescriba el destino.
 */
export function parseTargetUri(rawUri) {
  if (typeof rawUri !== 'string' || rawUri.trim() === '') {
    throw new MigrationError(`Falta ${URI_ENV}: el operador debe proporcionar la URI de destino.`);
  }

  const uri = rawUri.trim();
  if (!/^mongodb(\+srv)?:\/\//i.test(uri)) {
    throw new MigrationError('La URI debe comenzar con mongodb:// o mongodb+srv://.');
  }

  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new MigrationError('La URI de destino no es válida.');
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length === 0) {
    throw new MigrationError('La URI debe indicar explícitamente la base de destino en la ruta.');
  }
  if (segments.length > 1) {
    throw new MigrationError('La URI debe indicar una sola base de destino.');
  }
  if (parsed.searchParams.has('dbName')) {
    throw new MigrationError('No se admite el parámetro dbName: la base debe figurar en la ruta de la URI.');
  }

  let dbName;
  try {
    dbName = decodeURIComponent(segments[0]);
  } catch {
    throw new MigrationError('El nombre de la base en la URI no es válido.');
  }
  if (!dbName) {
    throw new MigrationError('El nombre de la base en la URI está vacío.');
  }

  return { uri, dbName };
}

/** Rechaza bases de prueba, entrega, históricas y respaldo. */
export function assertAllowedDatabase(dbName, confirm) {
  if (FORBIDDEN_DB_PATTERN.test(dbName)) {
    throw new MigrationError(
      'Destino rechazado: la migración no se ejecuta sobre bases de prueba, entrega, históricas ni respaldo.'
    );
  }
  if (confirm !== dbName) {
    throw new MigrationError(
      `Falta ${CONFIRM_ENV}=<nombre exacto de la base>: se requiere confirmación explícita del operador.`
    );
  }
}

function isPartialDefinition(index) {
  const filter = index?.partialFilterExpression;
  return Boolean(
    index?.unique === true &&
    index?.key?.barcodeNormalized === 1 &&
    filter && typeof filter === 'object' &&
    filter.barcodeNormalized?.$type === 'string'
  );
}

function isGlobalDefinition(index) {
  return Boolean(
    index?.unique === true &&
    index?.key?.barcodeNormalized === 1 &&
    index?.partialFilterExpression === undefined
  );
}

/** Clasifica los índices existentes sin escribir; cualquier forma inesperada detiene. */
export function analyzeIndexes(indexes) {
  const list = Array.isArray(indexes) ? indexes : [];
  const global = list.find((index) => index?.name === GLOBAL_INDEX_NAME);
  const partial = list.find((index) => index?.name === PARTIAL_INDEX_NAME);

  if (global && !isGlobalDefinition(global)) {
    throw new MigrationError(
      `El índice "${GLOBAL_INDEX_NAME}" no tiene la forma global esperada; no se realizará la migración.`
    );
  }
  if (partial && !isPartialDefinition(partial)) {
    throw new MigrationError(
      `El índice "${PARTIAL_INDEX_NAME}" ya existe con otra definición; no se realizará la migración.`
    );
  }

  return {
    globalPresent: Boolean(global),
    partialPresent: Boolean(partial),
    indexNames: list.map((index) => index?.name).filter(Boolean).sort()
  };
}

/**
 * Comprobaciones de solo lectura. Los documentos sin código no se escriben:
 * se valida que la ausencia esté representada de forma coherente.
 */
export async function checkCollection(collection, { maxExamples = 5 } = {}) {
  const duplicates = await collection.aggregate([
    { $match: { barcodeNormalized: { $type: 'string' } } },
    { $group: { _id: '$barcodeNormalized', count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $sort: { _id: 1 } }
  ]).toArray();

  const emptyNormalized = await collection.countDocuments({ barcodeNormalized: '' });
  const emptyBarcode = await collection.countDocuments({ barcode: '' });

  let incoherentCount = 0;
  const anomalies = [];
  const cursor = collection.find({}, { projection: { barcode: 1, barcodeNormalized: 1 } });
  for await (const document of cursor) {
    const hasBarcode = typeof document.barcode === 'string';
    const hasNormalized = typeof document.barcodeNormalized === 'string';
    const coherent = hasBarcode === hasNormalized && (
      !hasBarcode || normalizeBarcode(document.barcode) === document.barcodeNormalized
    );
    if (!coherent) {
      incoherentCount += 1;
      if (anomalies.length < maxExamples) {
        anomalies.push(String(document._id));
      }
    }
  }

  return {
    duplicateCount: duplicates.length,
    duplicateExamples: duplicates.slice(0, maxExamples).map((row) => ({
      barcodeNormalized: row._id,
      count: row.count
    })),
    emptyNormalized,
    emptyBarcode,
    incoherentCount,
    incoherentExamples: anomalies
  };
}

export function assertHealthy(checks) {
  if (checks.duplicateCount > 0) {
    throw new MigrationError('Hay códigos normalizados duplicados; no se realizará la migración.');
  }
  if (checks.emptyNormalized > 0 || checks.emptyBarcode > 0) {
    throw new MigrationError('Hay códigos vacíos; no se realizará la migración.');
  }
  if (checks.incoherentCount > 0) {
    throw new MigrationError(
      'Hay documentos incoherentes entre barcode y barcodeNormalized; no se realizará la migración.'
    );
  }
}

async function connectWithMongoose(uri, dbName) {
  // autoIndex desactivado: Mongoose no escribe índices antes de las comprobaciones.
  mongoose.set('autoIndex', false);
  await mongoose.connect(uri, {
    dbName,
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
 * Migra el índice. `apply: true` es la única forma de escribir; sin él la
 * función devuelve el plan propuesto sin crear ni borrar índices.
 * Nunca usa `syncIndexes`, `dropDatabase` ni `dropIndex('*')`.
 */
export async function migrateBarcodeIndex({
  env = process.env,
  uri: rawUri,
  confirm: rawConfirm,
  apply: rawApply,
  connect,
  collectionName = 'products',
  now = () => new Date().toISOString()
} = {}) {
  const source = env ?? process.env;
  const parsed = parseTargetUri(rawUri ?? source[URI_ENV]);
  assertAllowedDatabase(parsed.dbName, rawConfirm ?? source[CONFIRM_ENV]);

  const apply = (rawApply ?? source[APPLY_ENV]) === APPLY_VALUE;
  const handle = connect
    ? await connect(parsed.uri, parsed.dbName)
    : await connectWithMongoose(parsed.uri, parsed.dbName);

  try {
    await handle.db.command({ ping: 1 });
    const collection = handle.db.collection(collectionName);
    const indexes = await collection.indexes();
    const indexState = analyzeIndexes(indexes);
    const checks = await checkCollection(collection);
    assertHealthy(checks);

    const actions = [];
    if (!apply) {
      if (!indexState.partialPresent) actions.push(`createIndex(${PARTIAL_INDEX_NAME})`);
      if (indexState.globalPresent) actions.push(`dropIndex(${GLOBAL_INDEX_NAME})`);
      return Object.freeze({
        database: parsed.dbName,
        checkedAt: now(),
        dryRun: true,
        collection: collectionName,
        indexState,
        checks,
        actions,
        applied: false
      });
    }

    if (!indexState.partialPresent) {
      await collection.createIndex({ barcodeNormalized: 1 }, {
        name: PARTIAL_INDEX_NAME,
        unique: true,
        partialFilterExpression: { ...PARTIAL_FILTER }
      });
      actions.push(`created:${PARTIAL_INDEX_NAME}`);
    }

    const afterCreate = await collection.indexes();
    const verified = analyzeIndexes(afterCreate);
    if (!verified.partialPresent) {
      throw new MigrationError('No se pudo verificar el índice parcial; no se eliminó el índice global.');
    }

    if (verified.globalPresent) {
      await collection.dropIndex(GLOBAL_INDEX_NAME);
      actions.push(`dropped:${GLOBAL_INDEX_NAME}`);
    }

    const finalIndexes = await collection.indexes();
    const finalState = analyzeIndexes(finalIndexes);
    if (!finalState.partialPresent || finalState.globalPresent) {
      throw new MigrationError('El estado final de índices no es el esperado; revisión manual requerida.');
    }
    actions.push('verified:final');

    return Object.freeze({
      database: parsed.dbName,
      checkedAt: now(),
      dryRun: false,
      collection: collectionName,
      indexState,
      finalState,
      checks,
      actions,
      applied: true
    });
  } finally {
    await handle.close();
  }
}

/** CLI: imprime solo nombres y resultados; jamás URI ni credenciales. */
export async function runMigrateBarcodeIndexCli({ env = process.env, print = console.log } = {}) {
  try {
    const report = await migrateBarcodeIndex({ env });
    print(JSON.stringify({ event: 'barcode_index_migration', ...report }, null, 2));
    return 0;
  } catch (error) {
    const message = error instanceof MigrationError
      ? error.message
      : 'No se pudo migrar el índice de barcode.';
    print(JSON.stringify({
      event: 'barcode_index_migration_failed',
      errorName: error?.name ?? 'Error',
      message
    }, null, 2));
    return 1;
  }
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  process.exitCode = await runMigrateBarcodeIndexCli({});
}
