import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  TARGET_DB,
  URI_ENV,
  CONFIRM_ENV,
  ENTREGA_MODELS,
  PreparationError,
  parseTargetUri,
  assertScopedRoles,
  prepareEntregaDb,
  runPrepareEntregaCli
} from '../../scripts/prepareEntregaDb.js';

const SAFE_URI =
  'mongodb+srv://usuario:SECRETO_MARKER_9f3c@cluster0.example.mongodb.net/' +
  'minimarket_entrega_test?retryWrites=true&w=majority&authSource=admin';
const STANDARD_URI = 'mongodb://127.0.0.1:27017/minimarket_entrega_test';
const CONFIRM = 'prepare';
const MODEL_NAMES = ['users', 'sessions', 'products', 'sales'];

function expectPreparationError(fn, matcher) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof PreparationError, 'debe ser PreparationError');
    assert.match(error.message, matcher);
    assert.doesNotMatch(error.message, /SECRETO_MARKER|usuario:/);
    return true;
  });
}

function createFixture({
  roles = [{ role: 'readWrite', db: TARGET_DB }],
  existing = [],
  counts = {},
  failPing = false,
  failStatus = false
} = {}) {
  const names = new Set(existing);
  const calls = [];
  const handle = {
    db: {
      command: async (command) => {
        calls.push(['command', command]);
        if (failPing) throw new Error('ping failed');
        return { ok: 1 };
      },
      admin: () => ({
        command: async (command) => {
          calls.push(['adminCommand', command]);
          if (failStatus) throw new Error('status failed');
          if (command.connectionStatus === 1) {
            return { authInfo: { authenticatedUserRoles: roles } };
          }
          return { ok: 1 };
        }
      }),
      listCollections: () => {
        calls.push(['listCollections']);
        return { toArray: async () => [...names].map((name) => ({ name })) };
      },
      collection: (name) => ({
        estimatedDocumentCount: async () => {
          calls.push(['estimatedDocumentCount', name]);
          return counts[name] ?? 0;
        }
      })
    },
    close: async () => {
      calls.push(['close']);
    }
  };

  const models = MODEL_NAMES.map((name) => {
    const state = { createCollection: 0, createIndexes: 0 };
    return {
      collection: {
        collectionName: name,
        indexes: async () => [{ name: '_id_' }, { name: `${name}_declared` }]
      },
      createCollection: async () => {
        state.createCollection += 1;
        names.add(name);
      },
      createIndexes: async () => {
        state.createIndexes += 1;
      },
      state
    };
  });

  return { handle, calls, models, names };
}

function options(fixture) {
  return {
    uri: SAFE_URI,
    confirm: CONFIRM,
    connect: async () => fixture.handle,
    models: fixture.models,
    now: () => '2026-11-27T00:00:00.000Z'
  };
}

test('usa exactamente los doce modelos existentes', () => {
  assert.equal(ENTREGA_MODELS.length, 12);
});

test('parseTargetUri acepta URI estándar y SRV con la base exacta', () => {
  assert.equal(parseTargetUri(STANDARD_URI), STANDARD_URI);
  assert.equal(parseTargetUri(`  ${SAFE_URI}  `), SAFE_URI);
});

test('parseTargetUri rechaza URI ausente, inválida o ambigua', () => {
  expectPreparationError(() => parseTargetUri(undefined), /ENTREGA_MONGODB_URI/);
  expectPreparationError(() => parseTargetUri('   '), /ENTREGA_MONGODB_URI/);
  expectPreparationError(() => parseTargetUri('https://ejemplo.test/minimarket_entrega_test'), /mongodb/);
  expectPreparationError(() => parseTargetUri('mongodb://127.0.0.1:27017'), /base de destino/);
  expectPreparationError(() => parseTargetUri('mongodb://127.0.0.1:27017/otra_base'), /Destino rechazado/);
  expectPreparationError(
    () => parseTargetUri('mongodb://127.0.0.1:27017/minimarket_entrega_test/extra'),
    /una sola base/
  );
  expectPreparationError(
    () => parseTargetUri('mongodb://127.0.0.1:27017/minimarket_entrega_test?dbName=otra'),
    /dbName/
  );
});

test('assertScopedRoles exige roles read/readWrite limitados a la base de pruebas', () => {
  assert.equal(assertScopedRoles({
    authenticatedUserRoles: [
      { role: 'read', db: TARGET_DB },
      { role: 'readWrite', db: TARGET_DB }
    ]
  }), 2);

  expectPreparationError(() => assertScopedRoles(undefined), /No se pudieron verificar los roles/);
  expectPreparationError(() => assertScopedRoles({ authenticatedUserRoles: [] }), /No se pudieron verificar/);
  expectPreparationError(
    () => assertScopedRoles({ authenticatedUserRoles: [{ role: 'readWrite', db: 'minimarket' }] }),
    /permisos limitados/
  );
  expectPreparationError(
    () => assertScopedRoles({ authenticatedUserRoles: [{ role: 'readWriteAnyDatabase', db: 'admin' }] }),
    /permisos limitados/
  );
  expectPreparationError(
    () => assertScopedRoles({ authenticatedUserRoles: [{ role: 'dbOwner', db: TARGET_DB }] }),
    /permisos limitados/
  );
});

test('prepara solo las colecciones declaradas y sus índices, sin documentos', async () => {
  const fixture = createFixture({ existing: ['users'] });
  const report = await prepareEntregaDb(options(fixture));

  assert.equal(report.database, TARGET_DB);
  assert.equal(report.ping, 'ok');
  assert.equal(report.rolesVerified, 1);
  assert.equal(report.checkedAt, '2026-11-27T00:00:00.000Z');
  assert.deepEqual(report.collectionsBefore, ['users']);
  assert.deepEqual(report.collections, [...MODEL_NAMES].sort());
  assert.deepEqual(Object.keys(report.indexes).sort(), [...MODEL_NAMES].sort());
  assert.deepEqual(report.indexes.users, ['_id_', 'users_declared']);

  for (const model of fixture.models) {
    assert.equal(model.state.createIndexes, 1);
    assert.equal(
      model.state.createCollection,
      model.collection.collectionName === 'users' ? 0 : 1
    );
  }
  assert.ok(fixture.calls.some(([name]) => name === 'close'));
  assert.ok(!fixture.calls.some(([name]) => /drop|delete|insert|update/i.test(name)));
  assert.doesNotMatch(JSON.stringify(report), /SECRETO_MARKER|usuario:/);
});

test('es idempotente: no vuelve a crear colecciones existentes', async () => {
  const fixture = createFixture({ existing: MODEL_NAMES });
  const first = await prepareEntregaDb(options(fixture));
  const second = await prepareEntregaDb(options(fixture));

  assert.deepEqual(first.collections, second.collections);
  assert.deepEqual(first.indexes, second.indexes);
  for (const model of fixture.models) {
    assert.equal(model.state.createCollection, 0);
    assert.equal(model.state.createIndexes, 2);
  }
});

test('exige confirmación explícita antes de conectar', async () => {
  const fixture = createFixture();
  let connects = 0;
  await assert.rejects(
    () => prepareEntregaDb({
      ...options(fixture),
      confirm: 'yes',
      connect: async () => {
        connects += 1;
        return fixture.handle;
      }
    }),
    /ENTREGA_DB_CONFIRM/
  );
  assert.equal(connects, 0);
});

test('se detiene ante colección inesperada', async () => {
  const fixture = createFixture({ existing: ['users', 'ventas_antiguas'] });
  await assert.rejects(() => prepareEntregaDb(options(fixture)), /inesperada/);
  for (const model of fixture.models) {
    assert.equal(model.state.createCollection, 0);
    assert.equal(model.state.createIndexes, 0);
  }
  assert.ok(fixture.calls.some(([name]) => name === 'close'));
});

test('se detiene si la base de destino ya contiene documentos', async () => {
  const fixture = createFixture({ existing: ['users'], counts: { users: 3 } });
  await assert.rejects(() => prepareEntregaDb(options(fixture)), /documentos/);
  for (const model of fixture.models) {
    assert.equal(model.state.createCollection, 0);
    assert.equal(model.state.createIndexes, 0);
  }
  assert.ok(fixture.calls.some(([name]) => name === 'close'));
});

test('se detiene si los roles no están limitados a la base de pruebas', async () => {
  const fixture = createFixture({
    roles: [{ role: 'readWriteAnyDatabase', db: 'admin' }]
  });
  await assert.rejects(() => prepareEntregaDb(options(fixture)), /permisos limitados/);
  for (const model of fixture.models) {
    assert.equal(model.state.createCollection, 0);
    assert.equal(model.state.createIndexes, 0);
  }
  assert.ok(fixture.calls.some(([name]) => name === 'close'));
});

test('se detiene si falla ping o connectionStatus', async () => {
  const ping = createFixture({ failPing: true });
  await assert.rejects(() => prepareEntregaDb(options(ping)), /ping failed/);
  const status = createFixture({ failStatus: true });
  await assert.rejects(() => prepareEntregaDb(options(status)), /status failed/);
  for (const fixture of [ping, status]) {
    for (const model of fixture.models) {
      assert.equal(model.state.createCollection, 0);
      assert.equal(model.state.createIndexes, 0);
    }
    assert.ok(fixture.calls.some(([name]) => name === 'close'));
  }
});

test('la CLI no imprime la URI ni credenciales en éxito ni en fallo', async () => {
  const env = { [URI_ENV]: SAFE_URI, [CONFIRM_ENV]: CONFIRM };

  const okFixture = createFixture();
  const okOutput = [];
  const okCode = await runPrepareEntregaCli({
    env,
    print: (line) => okOutput.push(line),
    connect: async () => okFixture.handle,
    models: okFixture.models
  });
  assert.equal(okCode, 0);
  assert.match(okOutput.join('\n'), /entrega_db_prepared/);
  assert.match(okOutput.join('\n'), /minimarket_entrega_test/);
  assert.doesNotMatch(okOutput.join('\n'), /SECRETO_MARKER|usuario:/);

  const badFixture = createFixture({
    roles: [{ role: 'readWriteAnyDatabase', db: 'admin' }]
  });
  const badOutput = [];
  const badCode = await runPrepareEntregaCli({
    env,
    print: (line) => badOutput.push(line),
    connect: async () => badFixture.handle,
    models: badFixture.models
  });
  assert.equal(badCode, 1);
  assert.match(badOutput.join('\n'), /entrega_db_prepare_failed/);
  assert.doesNotMatch(badOutput.join('\n'), /SECRETO_MARKER|usuario:/);
});

test('el script no contiene operaciones destructivas ni carga dotenv', () => {
  const source = readFileSync(
    new URL('../../scripts/prepareEntregaDb.js', import.meta.url),
    'utf8'
  );
  for (const forbidden of [
    'dotenv',
    'dropDatabase',
    'dropCollection',
    'deleteMany',
    'syncIndexes',
    'seedAdmin',
    'SEED_ADMIN'
  ]) {
    assert.ok(!source.includes(forbidden), `el script no debe contener ${forbidden}`);
  }
});
