import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

import {
  DEFAULT_TICKET_LINE_CHARS,
  formatArsMoney,
  formatTicketDate,
  formatTicketPercentage,
  parseTicketDate,
  splitTicketTextIntoLines,
  validateTicketText,
  TICKET_TIME_ZONE
} from '../../src/utils/ticketText.js';
import { MAX_SALE_MONEY_CENTS } from '../../src/utils/salesMoney.js';

test('formatArsMoney usa separadores es-AR y aritmética entera', () => {
  const details = [];
  assert.equal(formatArsMoney(0, 'importe', details), '$ 0,00');
  assert.equal(formatArsMoney(5, 'importe', details), '$ 0,05');
  assert.equal(formatArsMoney(123456, 'importe', details), '$ 1.234,56');
  assert.equal(
    formatArsMoney(MAX_SALE_MONEY_CENTS, 'importe', details),
    '$ 9.999.999,99'
  );
  assert.deepEqual(details, []);
});

test('formatArsMoney rechaza importes fuera del rango de 06', () => {
  const details = [];
  assert.equal(formatArsMoney(-1, 'importe', details), undefined);
  assert.equal(formatArsMoney(MAX_SALE_MONEY_CENTS + 1, 'importe', details), undefined);
  assert.equal(formatArsMoney(10.5, 'importe', details), undefined);
  assert.equal(details.length, 3);
  assert.ok(details.every((detail) => detail.field === 'importe'));
});

test('formatTicketPercentage conserva el valor persistido con coma decimal', () => {
  const details = [];
  assert.equal(formatTicketPercentage(50, 'discount.value', details), '50%');
  assert.equal(formatTicketPercentage(12.5, 'discount.value', details), '12,5%');
  assert.equal(formatTicketPercentage(0.01, 'discount.value', details), '0,01%');
  assert.equal(formatTicketPercentage(100, 'discount.value', details), '100%');
  assert.deepEqual(details, []);
});

test('formatTicketPercentage rechaza porcentajes inválidos', () => {
  const details = [];
  assert.equal(formatTicketPercentage(100.01, 'discount.value', details), undefined);
  assert.equal(formatTicketPercentage(12.345, 'discount.value', details), undefined);
  assert.equal(formatTicketPercentage('12.5', 'discount.value', details), undefined);
  assert.equal(details.length, 3);
});

test('parseTicketDate y formatTicketDate son históricos y usan hora de Argentina', () => {
  const details = [];
  const date = parseTicketDate('2026-11-20T10:15:30.000Z', 'createdAt', details);
  assert.deepEqual(details, []);
  assert.equal(date.toISOString(), '2026-11-20T10:15:30.000Z');
  assert.equal(TICKET_TIME_ZONE, 'America/Argentina/Buenos_Aires');
  assert.equal(formatTicketDate(date), '20/11/2026 07:15:30');

  const invalid = [];
  assert.equal(parseTicketDate('no-es-fecha', 'createdAt', invalid), undefined);
  assert.equal(parseTicketDate(undefined, 'createdAt', invalid), undefined);
  assert.equal(invalid.length, 2);
});

test('formatTicketDate convierte UTC a Argentina y respeta el cruce de día', () => {
  const details = [];
  const cases = [
    ['2026-11-20T10:15:30.000Z', '20/11/2026 07:15:30'],
    ['2026-11-20T02:30:00.000Z', '19/11/2026 23:30:00'],
    ['2026-01-01T03:00:00.000Z', '01/01/2026 00:00:00']
  ];

  for (const [iso, expected] of cases) {
    const date = parseTicketDate(iso, 'createdAt', details);
    assert.equal(formatTicketDate(date), expected);
    assert.equal(date.toISOString(), iso);
  }
  assert.deepEqual(details, []);
});

test('formatTicketDate no depende de la zona horaria del entorno', () => {
  const moduleUrl = new URL('../../src/utils/ticketText.js', import.meta.url).href;
  const script = [
    `import { formatTicketDate } from ${JSON.stringify(moduleUrl)};`,
    "process.stdout.write(formatTicketDate(new Date('2026-11-20T10:15:30.000Z')));"
  ].join('\n');

  const run = (timeZone) =>
    execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, TZ: timeZone },
      encoding: 'utf8'
    });

  assert.equal(run('UTC'), '20/11/2026 07:15:30');
  assert.equal(run('Pacific/Auckland'), '20/11/2026 07:15:30');
  assert.equal(run('America/Los_Angeles'), '20/11/2026 07:15:30');
});

test('splitTicketTextIntoLines conserva todos los caracteres y divide palabras largas', () => {
  const shortText = 'Pan integral con semillas';
  const shortLines = splitTicketTextIntoLines(shortText, DEFAULT_TICKET_LINE_CHARS);
  assert.equal(shortLines.join(''), shortText);

  const longWord = 'Supercalifragilisticoespialidoso';
  const longLines = splitTicketTextIntoLines(longWord, 10);
  assert.ok(longLines.length > 1);
  assert.equal(longLines.join(''), longWord);
  assert.ok(longLines.every((textLine) => Array.from(textLine).length <= 10));

  const emptyLines = splitTicketTextIntoLines('');
  assert.deepEqual(emptyLines, ['']);
});

test('splitTicketTextIntoLines preserva acentos, ñ y símbolos', () => {
  const text = 'Café Ñandú $ 12,50 ¡Gracias!';
  const textLines = splitTicketTextIntoLines(text, 8);
  assert.equal(textLines.join(''), text);
  assert.ok(textLines.join('').includes('Café'));
  assert.ok(textLines.join('').includes('Ñandú'));
  assert.ok(textLines.join('').includes('$'));
});

test('validateTicketText no reemplaza caracteres: rechaza control y reemplazo', () => {
  const details = [];
  assert.equal(validateTicketText('Café Ñandú $', 'name', details), 'Café Ñandú $');
  assert.deepEqual(details, []);

  const invalid = [];
  assert.equal(validateTicketText('Pan\u0007', 'name', invalid), undefined);
  assert.equal(validateTicketText('Pan\uFFFD', 'name', invalid), undefined);
  assert.equal(validateTicketText('   ', 'name', invalid), undefined);
  assert.equal(validateTicketText('', 'footer', invalid, { allowEmpty: true }), '');
  assert.equal(invalid.length, 3);
});
