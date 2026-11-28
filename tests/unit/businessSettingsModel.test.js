import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  BUSINESS_SETTINGS_ID,
  BUSINESS_SETTINGS_LIMITS,
  BusinessSettingsModel
} from '../../src/models/businessSettings.model.js';

const valid = {
  name: 'MiniMarket Central',
  address: 'Av. Siempre Viva 123',
  phone: '11 5555 5555'
};

describe('I2.1: modelo BusinessSettings', () => {
  test('el documento único usa el _id fijo y no expone campos técnicos en JSON', () => {
    const settings = new BusinessSettingsModel({ ...valid, footer: 'Gracias por su compra' });
    const validation = settings.validateSync();
    assert.equal(validation, undefined);

    assert.equal(settings._id.toString(), BUSINESS_SETTINGS_ID);
    const json = settings.toJSON();
    for (const field of ['name', 'address', 'phone', 'footer']) {
      assert.ok(field in json, `debe exponer ${field}`);
    }
    assert.equal(json._id, undefined);
    assert.equal(json.__v, undefined);
    assert.equal(json.key, undefined);
  });

  test('exige name, address y phone; footer es opcional y se omite', () => {
    const errors = new BusinessSettingsModel({}).validateSync().errors;
    for (const field of ['name', 'address', 'phone']) {
      assert.ok(errors[field], `debe exigir ${field}`);
    }

    const json = new BusinessSettingsModel(valid).toJSON();
    assert.equal(json.footer, undefined);
  });

  test('recorta espacios extremos y aplica los límites exactos en puntos de código', () => {
    const settings = new BusinessSettingsModel({
      name: `  ${valid.name}  `,
      address: valid.address,
      phone: valid.phone
    });
    assert.equal(settings.validateSync(), undefined);
    assert.equal(settings.name, valid.name);

    const { name, address, phone, footer } = BUSINESS_SETTINGS_LIMITS;
    const atLimit = new BusinessSettingsModel({
      name: '🙂'.repeat(name.max),
      address: 'a'.repeat(address.max),
      phone: '9'.repeat(phone.max),
      footer: 'f'.repeat(footer.max)
    });
    assert.equal(atLimit.validateSync(), undefined);

    const overLimit = new BusinessSettingsModel({
      ...valid,
      name: '🙂'.repeat(name.max + 1)
    });
    assert.ok(overLimit.validateSync().errors.name);

    const overFooter = new BusinessSettingsModel({
      ...valid,
      footer: 'f'.repeat(footer.max + 1)
    });
    assert.ok(overFooter.validateSync().errors.footer);
  });

  test('rechaza cadenas vacías después de recortar', () => {
    const errors = new BusinessSettingsModel({ ...valid, phone: '   ' }).validateSync().errors;
    assert.ok(errors.phone);
  });
});
