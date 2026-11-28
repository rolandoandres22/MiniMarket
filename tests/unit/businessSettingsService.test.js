import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { BUSINESS_SETTINGS_ID } from '../../src/models/businessSettings.model.js';
import {
  BUSINESS_SETTINGS_UNAVAILABLE_MESSAGE,
  createBusinessSettingsService,
  isBusinessSettingsDuplicateError
} from '../../src/services/businessSettingsService.js';

function fakeModel({ found = null, byId = null, update } = {}) {
  const calls = { session: [], findOne: [], findById: [], findOneAndUpdate: [] };
  const query = {
    session(value) {
      calls.session.push(value);
      return this;
    },
    lean() {
      return this;
    },
    exec() {
      return Promise.resolve(found);
    }
  };
  return {
    calls,
    findById(id) {
      calls.findById.push(id);
      return Promise.resolve(byId);
    },
    findOne(filter) {
      calls.findOne.push(filter);
      return query;
    },
    findOneAndUpdate(...args) {
      calls.findOneAndUpdate.push(args);
      if (update) {
        return update(calls.findOneAndUpdate.length);
      }
      return Promise.resolve({
        toJSON: () => ({ name: 'Comercio', address: 'Dirección', phone: '1234' })
      });
    }
  };
}

async function expectConflict(promise) {
  let error;
  try {
    await promise;
  } catch (caught) {
    error = caught;
  }
  assert.ok(error, 'debía fallar en cerrado');
  assert.equal(error.status, 409);
  assert.equal(error.code, 'CONFLICT');
  assert.equal(error.message, BUSINESS_SETTINGS_UNAVAILABLE_MESSAGE);
}

describe('I2.3/I2.4: proveedor de snapshot comercial', () => {
  test('lee con la sesión externa y filtra por el documento único', async () => {
    const session = { id: 'sesion-externa' };
    const found = { name: 'Comercio', address: 'Dirección', phone: '1234', footer: 'Pie' };
    const model = fakeModel({ found });
    const service = createBusinessSettingsService({ BusinessSettingsModel: model });

    const snapshot = await service.getSnapshot({ session });

    assert.deepEqual(snapshot, found);
    assert.deepEqual(model.calls.session, [session]);
    assert.deepEqual(model.calls.findOne, [{ _id: BUSINESS_SETTINGS_ID }]);
  });

  test('sin sesión no intenta abrir ni confirmar transacción', async () => {
    const model = fakeModel({ found: { name: 'A', address: 'B', phone: 'C' } });
    const service = createBusinessSettingsService({ BusinessSettingsModel: model });

    assert.deepEqual(await service.getSnapshot(), { name: 'A', address: 'B', phone: 'C' });
    assert.deepEqual(model.calls.session, []);
  });

  test('el snapshot es una copia plana: cambios posteriores no lo alteran', async () => {
    const source = { name: 'Comercio', address: 'Dirección', phone: '1234', footer: 'Pie' };
    const service = createBusinessSettingsService({ BusinessSettingsModel: fakeModel({ found: source }) });

    const snapshot = await service.getSnapshot();
    source.name = 'Otro nombre';
    source.footer = 'Otro pie';

    assert.deepEqual(snapshot, {
      name: 'Comercio',
      address: 'Dirección',
      phone: '1234',
      footer: 'Pie'
    });
    assert.notEqual(snapshot, source);
  });

  test('omite footer vacío y no copia campos técnicos', async () => {
    const service = createBusinessSettingsService({
      BusinessSettingsModel: fakeModel({
        found: { name: 'A', address: 'B', phone: 'C', footer: '  ', _id: 'x', __v: 3 }
      })
    });

    assert.deepEqual(await service.getSnapshot(), { name: 'A', address: 'B', phone: 'C' });
  });

  test('configuración ausente o incompleta falla con 409 y sin sustituir datos', async () => {
    await expectConflict(
      createBusinessSettingsService({ BusinessSettingsModel: fakeModel() }).getSnapshot()
    );
    await expectConflict(
      createBusinessSettingsService({
        BusinessSettingsModel: fakeModel({ found: { name: 'A', address: 'B', phone: '  ' } })
      }).getSnapshot()
    );
  });

  test('GET sin documento responde 404 NOT_FOUND', async () => {
    const model = fakeModel();
    const service = createBusinessSettingsService({ BusinessSettingsModel: model });
    let error;
    try {
      await service.get();
    } catch (caught) {
      error = caught;
    }
    assert.equal(error.status, 404);
    assert.equal(error.code, 'NOT_FOUND');
    assert.deepEqual(model.calls.findById, [BUSINESS_SETTINGS_ID]);
  });
});

describe('I2.2: persistencia del documento único', () => {
  test('PATCH usa upsert sobre el _id fijo y limpia footer cuando se omite', async () => {
    const model = fakeModel();
    const service = createBusinessSettingsService({ BusinessSettingsModel: model });

    const result = await service.update({ name: 'A', address: 'B', phone: 'C' });
    assert.deepEqual(result, { name: 'Comercio', address: 'Dirección', phone: '1234' });

    const [filter, update, options] = model.calls.findOneAndUpdate[0];
    assert.deepEqual(filter, { _id: BUSINESS_SETTINGS_ID });
    assert.deepEqual(update, {
      $set: { name: 'A', address: 'B', phone: 'C' },
      $unset: { footer: '' }
    });
    assert.equal(options.upsert, true);
    assert.equal(options.new, true);
    assert.equal('session' in options, false);
  });

  test('conserva footer cuando se informa', async () => {
    const model = fakeModel();
    const service = createBusinessSettingsService({ BusinessSettingsModel: model });
    await service.update({ name: 'A', address: 'B', phone: 'C', footer: 'Pie' });
    assert.deepEqual(model.calls.findOneAndUpdate[0][1].$set.footer, 'Pie');
    assert.equal(model.calls.findOneAndUpdate[0][1].$unset, undefined);
  });

  test('E11000 del _id se resuelve releyendo y reintentando de forma acotada', async () => {
    const duplicate = { code: 11000, keyPattern: { _id: 1 }, message: 'dup key' };
    const model = fakeModel({
      byId: { _id: BUSINESS_SETTINGS_ID },
      update: (attempt) =>
        attempt === 1 ? Promise.reject(duplicate) : Promise.resolve({ toJSON: () => ({ ok: true }) })
    });
    const service = createBusinessSettingsService({ BusinessSettingsModel: model });

    assert.deepEqual(await service.update({ name: 'A', address: 'B', phone: 'C' }), { ok: true });
    assert.equal(model.calls.findOneAndUpdate.length, 2);
    assert.deepEqual(model.calls.findById, [BUSINESS_SETTINGS_ID]);
  });

  test('otros E11000 y fallos posteriores no se disfrazan de carrera', async () => {
    const other = new Error('otro índice');
    other.code = 11000;
    other.keyPattern = { email: 1 };
    assert.equal(isBusinessSettingsDuplicateError(other), false);

    const model = fakeModel({
      update: () => Promise.reject(other)
    });
    const service = createBusinessSettingsService({ BusinessSettingsModel: model });
    await assert.rejects(() => service.update({ name: 'A', address: 'B', phone: 'C' }), /otro índice/);
    assert.equal(model.calls.findOneAndUpdate.length, 1);
  });
});
