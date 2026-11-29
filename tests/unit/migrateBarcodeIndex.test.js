import test from 'node:test';
import assert from 'node:assert/strict';

import {
  APPLY_ENV,
  APPLY_VALUE,
  CONFIRM_ENV,
  GLOBAL_INDEX_NAME,
  MigrationError,
  PARTIAL_FILTER,
  PARTIAL_INDEX_NAME,
  URI_ENV,
  analyzeIndexes,
  assertAllowedDatabase,
  migrateBarcodeIndex,
  parseTargetUri,
  runMigrateBarcodeIndexCli
} from '../../scripts/migrateBarcodeIndex.js';

const URI = 'mongodb://user:secret@cluster.example.mongodb.net/minimarket_prod?retryWrites=true';
const DB = 'minimarket_prod';
const envFor = (overrides = {}) => ({
  [URI_ENV]: URI,
  [CONFIRM_ENV]: DB,
  ...overrides
});

const GLOBAL_INDEX = {
  name: GLOBAL_INDEX_NAME,
  unique: true,
  key: { barcodeNormalized: 1 }
};
const PARTIAL_INDEX = {
  name: PARTIAL_INDEX_NAME,
  unique: true,
  key: { barcodeNormalized: 1 },
  partialFilterExpression: PARTIAL_FILTER
};

function fakeCollection({ indexes = [GLOBAL_INDEX], duplicates = [], documents = [] } = {}) {
  const calls = [];
  let currentIndexes = [...indexes];

  const collection = {
    calls,
    async indexes() {
      calls.push(['indexes']);
      return currentIndexes.map((index) => ({ ...index }));
    },
    aggregate() {
      calls.push(['aggregate']);
      return { toArray: async () => duplicates.map((row) => ({ ...row })) };
    },
    async countDocuments(filter) {
      calls.push(['countDocuments', JSON.stringify(filter)]);
      return 0;
    },
    find() {
      calls.push(['find']);
      return documents;
    },
    async createIndex(fields, options) {
      calls.push(['createIndex', JSON.stringify(fields), JSON.stringify(options)]);
      currentIndexes.push({
        name: options.name,
        unique: options.unique,
        key: fields,
        partialFilterExpression: options.partialFilterExpression
      });
    },
    async dropIndex(name) {
      calls.push(['dropIndex', name]);
      currentIndexes = currentIndexes.filter((index) => index.name !== name);
    }
  };
  return collection;
}

function fakeConnect(collection) {
  const calls = [];
  return {
    calls,
    async connect(uri, dbName) {
      calls.push(['connect', uri, dbName]);
      return {
        db: {
          async command(command) {
            calls.push(['command', JSON.stringify(command)]);
            return { ok: 1 };
          },
          collection() {
            return collection;
          }
        },
        close: async () => {
          calls.push(['close']);
        }
      };
    }
  };
}

function migrationOptions(collectionOverrides, envOverrides, extra = {}) {
  const collection = fakeCollection(collectionOverrides);
  const handle = fakeConnect(collection);
  return {
    collection,
    handle,
    options: {
      env: envFor(envOverrides),
      connect: handle.connect,
      now: () => '2026-11-28T00:00:00.000Z',
      ...extra
    }
  };
}

test('parseTargetUri exige URI explícita, una sola base y sin dbName', () => {
  assert.deepEqual(parseTargetUri(`  ${URI}  `), { uri: URI, dbName: DB });
  assert.throws(() => parseTargetUri(''), MigrationError);
  assert.throws(() => parseTargetUri('mongodb://user@cluster.example/db1/db2'), MigrationError);
  assert.throws(() => parseTargetUri('mongodb://user@cluster.example/?dbName=otra'), MigrationError);
  assert.throws(() => parseTargetUri('mongodb://user@cluster.example'), MigrationError);
  assert.throws(() => parseTargetUri('postgres://user@cluster.example/db'), MigrationError);
});

test('assertAllowedDatabase rechaza bases de prueba/históricas y exige confirmación exacta', () => {
  assert.doesNotThrow(() => assertAllowedDatabase(DB, DB));
  assert.throws(() => assertAllowedDatabase('minimarket_entrega_test', 'minimarket_entrega_test'), MigrationError);
  assert.throws(() => assertAllowedDatabase('minimarket_historico', 'minimarket_historico'), MigrationError);
  assert.throws(() => assertAllowedDatabase('backup_2026', 'backup_2026'), MigrationError);
  assert.throws(() => assertAllowedDatabase(DB, 'otra-base'), MigrationError);
  assert.throws(() => assertAllowedDatabase(DB, undefined), MigrationError);
});

test('analyzeIndexes distingue el índice global del parcial y rechaza formas inesperadas', () => {
  assert.deepEqual(analyzeIndexes([GLOBAL_INDEX]), {
    globalPresent: true,
    partialPresent: false,
    indexNames: [GLOBAL_INDEX_NAME]
  });
  assert.deepEqual(analyzeIndexes([PARTIAL_INDEX]), {
    globalPresent: false,
    partialPresent: true,
    indexNames: [PARTIAL_INDEX_NAME]
  });
  assert.throws(
    () => analyzeIndexes([{ ...PARTIAL_INDEX, partialFilterExpression: undefined }]),
    MigrationError
  );
  assert.throws(() => analyzeIndexes([{ ...GLOBAL_INDEX, unique: false }]), MigrationError);
});

test('el dry-run no escribe y propone crear el parcial y eliminar el global', async () => {
  const { collection, handle, options } = migrationOptions();
  const report = await migrateBarcodeIndex(options);

  assert.equal(report.dryRun, true);
  assert.equal(report.applied, false);
  assert.deepEqual(report.actions, [
    `createIndex(${PARTIAL_INDEX_NAME})`,
    `dropIndex(${GLOBAL_INDEX_NAME})`
  ]);
  assert.equal(collection.calls.some(([name]) => name === 'createIndex'), false);
  assert.equal(collection.calls.some(([name]) => name === 'dropIndex'), false);
  assert.deepEqual(handle.calls[handle.calls.length - 1], ['close']);
});

test('apply crea el parcial, lo verifica y luego elimina el global por nombre exacto', async () => {
  const { collection, handle, options } = migrationOptions({}, {}, { apply: 'apply' });
  const report = await migrateBarcodeIndex(options);

  assert.equal(report.applied, true);
  assert.equal(report.dryRun, false);
  assert.equal(report.indexState.globalPresent, true);
  assert.equal(report.finalState.globalPresent, false);
  assert.equal(report.finalState.partialPresent, true);
  assert.deepEqual(report.actions, [
    `created:${PARTIAL_INDEX_NAME}`,
    `dropped:${GLOBAL_INDEX_NAME}`,
    'verified:final'
  ]);
  assert.deepEqual(collection.calls.filter(([name]) => name === 'createIndex')[0], [
    'createIndex',
    '{"barcodeNormalized":1}',
    JSON.stringify({
      name: PARTIAL_INDEX_NAME,
      unique: true,
      partialFilterExpression: PARTIAL_FILTER
    })
  ]);
  assert.deepEqual(collection.calls.filter(([name]) => name === 'dropIndex')[0], [
    'dropIndex', GLOBAL_INDEX_NAME
  ]);
  assert.deepEqual(handle.calls[handle.calls.length - 1], ['close']);
});

test('apply no escribe si el parcial ya existe y el global ya fue eliminado', async () => {
  const { collection, options } = migrationOptions(
    { indexes: [PARTIAL_INDEX] },
    { [APPLY_ENV]: APPLY_VALUE },
    {}
  );
  const report = await migrateBarcodeIndex(options);

  assert.equal(report.applied, true);
  assert.deepEqual(report.actions, ['verified:final']);
  assert.equal(collection.calls.some(([name]) => name === 'createIndex'), false);
  assert.equal(collection.calls.some(([name]) => name === 'dropIndex'), false);
});

test('duplicados o incoherencias detienen la migración antes de escribir', async () => {
  const duplicates = migrationOptions(
    { duplicates: [{ _id: 'ABC-1', count: 2 }] },
    {},
    { apply: 'apply' }
  );
  await assert.rejects(() => migrateBarcodeIndex(duplicates.options), (error) => {
    assert.equal(error.name, 'MigrationError');
    assert.match(error.message, /duplicados/);
    return true;
  });

  const incoherent = migrationOptions(
    { documents: [{ _id: 'x', barcode: 'abc-1', barcodeNormalized: 'OTRO' }] },
    {},
    { apply: 'apply' }
  );
  await assert.rejects(() => migrateBarcodeIndex(incoherent.options), (error) => {
    assert.match(error.message, /incoherentes/);
    return true;
  });

  for (const scenario of [duplicates, incoherent]) {
    const calls = scenario.collection.calls;
    assert.equal(calls.some(([name]) => name === 'createIndex'), false);
    assert.equal(calls.some(([name]) => name === 'dropIndex'), false);
  }
});

test('la CLI falla sin exponer URI ni credenciales', async () => {
  const printed = [];
  const code = await runMigrateBarcodeIndexCli({
    env: envFor({ [URI_ENV]: 'mongodb://user:super-secreto@cluster.example/otra' }),
    print: (line) => printed.push(line)
  });
  assert.equal(code, 1);
  const output = printed.join('\n');
  assert.match(output, /barcode_index_migration_failed/);
  assert.doesNotMatch(output, /super-secreto|mongodb:\/\//);
});
