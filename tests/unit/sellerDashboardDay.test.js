import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BUSINESS_TIME_ZONE,
  resolveArgentinaDay
} from '../../src/services/sellerDashboardService.js';

test('ADR-038: el día del negocio se resuelve en America/Argentina/Buenos_Aires', () => {
  const window = resolveArgentinaDay(new Date('2026-11-28T15:30:00.000Z'));

  assert.equal(BUSINESS_TIME_ZONE, 'America/Argentina/Buenos_Aires');
  assert.equal(window.timezone, BUSINESS_TIME_ZONE);
  assert.equal(window.from.toISOString(), '2026-11-28T03:00:00.000Z');
  assert.equal(window.to.toISOString(), '2026-11-29T03:00:00.000Z');
});

test('ADR-038: el instante exacto inicial pertenece al día y el anterior no', () => {
  const previous = resolveArgentinaDay(new Date('2026-11-28T02:59:59.999Z'));
  const exact = resolveArgentinaDay(new Date('2026-11-28T03:00:00.000Z'));

  assert.equal(previous.from.toISOString(), '2026-11-27T03:00:00.000Z');
  assert.equal(previous.to.toISOString(), '2026-11-28T03:00:00.000Z');
  assert.equal(exact.from.toISOString(), '2026-11-28T03:00:00.000Z');
  assert.equal(exact.to.toISOString(), '2026-11-29T03:00:00.000Z');
});

test('ADR-038: la zona se aplica también en invierno y con offset explícito', () => {
  const winter = resolveArgentinaDay(new Date('2026-07-15T18:00:00.000Z'));
  assert.equal(winter.from.toISOString(), '2026-07-15T03:00:00.000Z');

  const withOffset = resolveArgentinaDay(new Date('2026-11-28T03:00:00.000-03:00'));
  assert.equal(withOffset.from.toISOString(), '2026-11-28T03:00:00.000Z');
});

test('ADR-038: una fecha inválida no produce límites silenciosos', () => {
  assert.throws(
    () => resolveArgentinaDay(new Date('no-es-fecha')),
    (error) => error.status === 500 && error.code === 'INTERNAL_ERROR'
  );
});
