import test from 'node:test';
import assert from 'node:assert/strict';

import { dateTime } from '../../frontend/js/core/format.js';

test('ADR-038: dateTime usa reloj de 24 h en la zona del negocio', () => {
  // 03:21 UTC son las 00:21 en America/Argentina/Buenos_Aires. El formato
  // por defecto de es-AR mostraba 12:21:05 sin AM/PM.
  const value = dateTime('2026-11-29T03:21:05.813Z');
  assert.match(value, /29\/11\/2026/);
  assert.match(value, /00:21:05/);
  assert.doesNotMatch(value, /12:21:05|a\.?\s*m\.?/i);
});

test('ADR-038: dateTime conserva las horas del mediodía y valores inválidos', () => {
  assert.match(dateTime('2026-11-29T15:00:00.000Z'), /12:00:00/);
  assert.equal(dateTime(''), '—');
  assert.equal(dateTime('no-fecha'), 'no-fecha');
});
