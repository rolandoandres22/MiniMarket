import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { validateBusinessSettingsPatch } from '../../src/validators/businessSettings.validator.js';
import { BUSINESS_SETTINGS_LIMITS } from '../../src/models/businessSettings.model.js';

const valid = { name: 'Comercio', address: 'Dirección 1', phone: '1234' };

function expectField(body, field, message) {
  let error;
  try {
    validateBusinessSettingsPatch(body);
  } catch (caught) {
    error = caught;
  }
  assert.ok(error, 'debía rechazarse');
  assert.equal(error.status, 400);
  assert.equal(error.code, 'VALIDATION_ERROR');
  assert.equal(
    error.details.some((detail) => detail.field === field && (!message || detail.message.includes(message))),
    true,
    `detalle esperado para ${field}`
  );
}

describe('I2.2: validación estricta de BusinessSettings', () => {
  test('acepta los tres campos obligatorios y recorta espacios', () => {
    assert.deepEqual(
      validateBusinessSettingsPatch({ name: '  Comercio ', address: '  Dirección 1 ', phone: ' 1234 ' }),
      valid
    );
  });

  test('footer opcional: cadena vacía permitida, null rechazado', () => {
    assert.deepEqual(validateBusinessSettingsPatch({ ...valid, footer: '   ' }), { ...valid, footer: '' });
    expectField({ ...valid, footer: null }, 'footer', 'cadena');
  });

  test('rechaza campos ausentes, desconocidos y cuerpo no objeto', () => {
    expectField({ name: 'Comercio', address: 'Dirección 1' }, 'phone', 'obligatorio');
    expectField({ ...valid, logo: 'x' }, 'logo', 'desconocido');
    expectField([], 'body', 'objeto');
    expectField(null, 'body', 'objeto');
  });

  test('aplica límites por puntos de código, no por unidades UTF-16', () => {
    const { name, address, phone, footer } = BUSINESS_SETTINGS_LIMITS;
    const max = validateBusinessSettingsPatch({
      name: '🙂'.repeat(name.max),
      address: 'á'.repeat(address.max),
      phone: '9'.repeat(phone.max),
      footer: 'f'.repeat(footer.max)
    });
    assert.equal(max.name.length, name.max * 2);

    expectField({ ...valid, name: '🙂'.repeat(name.max + 1) }, 'name', 'puntos de código');
    expectField({ ...valid, address: 'a'.repeat(address.max + 1) }, 'address', 'puntos de código');
    expectField({ ...valid, phone: '9'.repeat(phone.max + 1) }, 'phone', 'puntos de código');
    expectField({ ...valid, footer: 'f'.repeat(footer.max + 1) }, 'footer', 'puntos de código');
  });

  test('rechaza tipos no cadena en todos los campos', () => {
    expectField({ ...valid, name: 123 }, 'name', 'cadena');
    expectField({ ...valid, address: {} }, 'address', 'cadena');
    expectField({ ...valid, phone: true }, 'phone', 'cadena');
  });
});
