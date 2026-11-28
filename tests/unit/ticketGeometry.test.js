import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_TICKET_GEOMETRY,
  MM_TO_PT,
  createTicketGeometry,
  mmToPt
} from '../../src/utils/ticketGeometry.js';

test('mmToPt aplica 1 mm = 72/25.4 pt y valida entradas', () => {
  assert.equal(MM_TO_PT, 72 / 25.4);
  assert.ok(Math.abs(mmToPt(1) - 2.834645669) < 1e-8);
  assert.throws(() => mmToPt(-1));
  assert.throws(() => mmToPt(Number.NaN));
  assert.throws(() => mmToPt('58'));
});

test('la geometría inicial es de 58 mm con 52 mm útiles y 3 mm de margen', () => {
  const geometry = DEFAULT_TICKET_GEOMETRY;
  assert.equal(geometry.paperWidthMm, 58);
  assert.equal(geometry.contentWidthMm, 52);
  assert.equal(geometry.marginMm, 3);
  assert.equal(geometry.bodyFontSize, 7);
  assert.equal(geometry.bodyLineHeight, 9);
  assert.equal(geometry.footerFontSize, 6.5);

  assert.ok(Math.abs(geometry.paperWidthPt - 164.4094) < 1e-3);
  assert.ok(Math.abs(geometry.contentWidthPt - 147.4016) < 1e-3);
  assert.ok(Math.abs(geometry.marginPt - 8.5039) < 1e-3);
  assert.ok(geometry.contentWidthPt <= geometry.paperWidthPt);
  assert.ok(geometry.marginPt * 2 + geometry.contentWidthPt <= geometry.paperWidthPt + 1e-6);
});

test('se valida que el ancho útil y los márgenes quepan en el papel', () => {
  assert.throws(
    () => createTicketGeometry({ contentWidthMm: 59 }),
    (error) =>
      error.status === 400 &&
      error.details.some((detail) => detail.field === 'contentWidthMm')
  );
  assert.throws(
    () => createTicketGeometry({ marginMm: 4 }),
    (error) => error.details.some((detail) => detail.field === 'marginMm')
  );
});

test('los parámetros son provisionales y configurables sin variables de entorno', () => {
  const geometry = createTicketGeometry({
    marginMm: 2.5,
    bodyFontSize: 8,
    bodyLineHeight: 10,
    maxPageHeightMm: 120
  });

  assert.equal(geometry.marginMm, 2.5);
  assert.equal(geometry.bodyFontSize, 8);
  assert.equal(geometry.bodyLineHeight, 10);
  assert.ok(Math.abs(geometry.maxPageHeightPt - 120 * MM_TO_PT) < 1e-9);
  assert.throws(() => createTicketGeometry({ maxPageHeightMm: 0 }));
  assert.throws(() => createTicketGeometry({ desconocido: 1 }));
});
