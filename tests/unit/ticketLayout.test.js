import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildTicketContent } from '../../src/utils/ticketContent.js';
import { createTicketGeometry } from '../../src/utils/ticketGeometry.js';
import {
  TicketLayoutError,
  buildTicketLayout,
  wrapTextByWidth
} from '../../src/utils/ticketLayout.js';
import { makeTicketItem, makeTicketSale } from '../helpers/ticketFixture.js';

const geometry = createTicketGeometry();

function layoutFor(overrides = {}, layoutOptions = {}) {
  return buildTicketLayout(buildTicketContent(makeTicketSale(overrides)), layoutOptions.geometry ?? geometry);
}

test('buildTicketLayout mide con la fuente real y calcula altura dinámica', () => {
  const small = layoutFor();
  const big = layoutFor({
    items: [
      makeTicketItem('Pan', 1, 100),
      makeTicketItem('Leche', 2, 200),
      makeTicketItem('Café', 3, 300)
    ],
    discount: { type: 'fixed', value: 0, amountCents: 0 }
  });

  assert.ok(big.pages[0].heightPt > small.pages[0].heightPt);
  assert.equal(big.pages[0].widthPt, small.pages[0].widthPt);
  assert.ok(Math.abs(small.pages[0].widthPt - 164.4094) < 1e-3);
  assert.ok(small.pages[0].heightPt > 0);
  assert.ok(small.pages[0].lines.every((line) => line.top >= geometry.paddingTopPt));
});

test('el envolvente usa ancho real y conserva palabras más anchas que el área útil', () => {
  const word = 'W'.repeat(40);
  const lines = wrapTextByWidth(word, geometry.contentWidthPt, geometry.bodyFontSize);

  assert.ok(lines.length > 1);
  assert.equal(lines.join(''), word);

  const content = buildTicketContent(
    makeTicketSale({ items: [makeTicketItem(word, 1, 100)] })
  );
  const layout = buildTicketLayout(content, geometry);
  const nameLines = layout.pages.flatMap((page) =>
    page.lines.filter((line) => line.kind === 'itemName').map((line) => line.text)
  );
  assert.ok(nameLines.length > 1);
  assert.equal(nameLines.join(''), word);
});

test('importes van en columna derecha y descripciones a la izquierda', () => {
  const layout = layoutFor();
  const detail = layout.pages[0].lines.find((line) => line.kind === 'itemDetail');
  const total = layout.pages[0].lines.find((line) => line.kind === 'total');

  assert.equal(detail.align, 'split');
  assert.equal(detail.text, '2 x $ 12,50');
  assert.equal(detail.rightText, '$ 25,00');
  assert.equal(total.rightText, '$ 22,50');
  assert.equal(total.weight, 'bold');
  assert.ok(detail.rightX <= geometry.paperWidthPt - geometry.marginPt + 1e-6);
});

test('el pie se reserva y aparece completo solo en la última página', () => {
  const smallGeometry = createTicketGeometry({ maxPageHeightMm: 40 });
  const items = Array.from({ length: 12 }, (_, index) =>
    makeTicketItem(`Producto ${index + 1} con nombre extenso`, index + 1, 100)
  );
  const content = buildTicketContent(makeTicketSale({ items }));
  const layout = buildTicketLayout(content, smallGeometry);

  assert.ok(layout.pageCount > 1);
  const last = layout.pages.at(-1);
  const legends = layout.pages.flatMap((page) =>
    page.lines.filter((line) => line.kind === 'legend').map((line) => line.text)
  );
  assert.equal(legends.length, 1);
  assert.ok(last.lines.some((line) => line.kind === 'legend'));
  assert.ok(last.lines.some((line) => line.kind === 'footer'));
  assert.ok(last.lines.some((line) => line.kind === 'separator'));
});

test('la paginación mantiene el ancho, agrega continuación y no pierde renglones', () => {
  const smallGeometry = createTicketGeometry({ maxPageHeightMm: 40 });
  const items = Array.from({ length: 20 }, (_, index) =>
    makeTicketItem(`Artículo ${index + 1} con ñ y acentos`, index + 1, 125)
  );
  const content = buildTicketContent(makeTicketSale({ items, paymentMethod: 'transfer' }));
  const layout = buildTicketLayout(content, smallGeometry);

  assert.ok(layout.pageCount > 2);
  assert.ok(layout.pages.every((page) => Math.abs(page.widthPt - geometry.paperWidthPt) < 1e-9));
  assert.equal(layout.pages.filter((page) => page.isContinuation).length, layout.pageCount - 1);
  assert.equal(
    layout.pages.flatMap((page) => page.lines.filter((line) => line.kind === 'continuation')).length,
    layout.pageCount - 1
  );
  assert.equal(
    layout.pages.flatMap((page) => page.lines.filter((line) => line.kind === 'itemDetail')).length,
    items.length
  );

  const emittedNames = layout.pages
    .flatMap((page) => page.lines.filter((line) => line.kind === 'itemName').map((line) => line.text))
    .join('');
  assert.equal(emittedNames, items.map((item) => item.name).join(''));

  const emittedLines = layout.pages.reduce((sum, page) => sum + page.lines.length, 0);
  assert.equal(
    emittedLines,
    layout.bodyLineCount + (layout.pageCount - 1) * 2 + layout.footerLineCount
  );
});

test('un pie extenso y un motivo de cancelación extenso se envuelven sin pérdida', () => {
  const footer = 'Gracias por su compra '.repeat(12);
  const reason = 'Motivo de cancelación extenso '.repeat(15);
  const content = buildTicketContent(
    makeTicketSale({
      status: 'cancelled',
      cancellation: { at: '2026-11-21T09:00:00.000Z', reason },
      businessSnapshot: {
        name: 'MiniMarket Ñandú',
        address: 'Av. Libertador 1234',
        phone: '381-4567890',
        footer
      }
    })
  );
  const layout = buildTicketLayout(content, createTicketGeometry({ maxPageHeightMm: 60 }));
  const lastPage = layout.pages.at(-1);

  assert.equal(
    lastPage.lines.filter((line) => line.kind === 'footer').map((line) => line.text).join(''),
    footer
  );
  assert.ok(lastPage.lines.some((line) => line.kind === 'legend'));

  const reasonPieces = layout.pages.flatMap((page) =>
    page.lines.filter((line) => line.kind === 'cancellationReason').map((line) => line.text)
  );
  assert.ok(reasonPieces.length > 1);
  assert.equal(reasonPieces.join(''), `Motivo: ${reason}`);
});

test('un glifo no cubierto por WinAnsi se rechaza sin reemplazo silencioso', () => {
  const content = buildTicketContent(
    makeTicketSale({ items: [makeTicketItem('Producto ✓', 1, 100)] })
  );
  assert.throws(
    () => buildTicketLayout(content, geometry),
    (error) =>
      error instanceof TicketLayoutError &&
      error.status === 500 &&
      error.code === 'INTERNAL_ERROR'
  );
});

test('regresión: pie y continuación solo ocupan las páginas donde se emiten', () => {
  const items = Array.from({ length: 20 }, (_, index) =>
    makeTicketItem(`Artículo ${index + 1} con ñ y acentos`, index + 1, 125)
  );
  const content = buildTicketContent(
    makeTicketSale({
      items,
      businessSnapshot: {
        name: 'MiniMarket Ñandú',
        address: 'Av. Libertador 1234',
        phone: '381-4567890',
        footer: 'Gracias por su compra '.repeat(12)
      }
    })
  );

  // Conteos anteriores al arreglo: 60 mm -> 6 páginas y 40 mm -> 17 páginas.
  // La sobre-reserva de pie + continuación en cada página era innecesaria.
  for (const [maxPageHeightMm, previousCount, expectedCount] of [
    [60, 6, 4],
    [40, 17, 6]
  ]) {
    const small = createTicketGeometry({ maxPageHeightMm });
    const layout = buildTicketLayout(content, small);
    const label = `${maxPageHeightMm} mm`;

    assert.ok(layout.pageCount < previousCount, `${label}: todavía hay sobre-reserva`);
    assert.equal(layout.pageCount, expectedCount, `${label}: paginación corregida`);

    assert.ok(
      layout.pages.every((page) => page.heightPt <= small.maxPageHeightPt + 1e-6),
      `${label}: ninguna página supera la altura de seguridad`
    );
    assert.equal(layout.pages[0].isContinuation, false, `${label}: la primera página no es continuación`);
    assert.equal(
      layout.pages.slice(1).every((page) => page.isContinuation),
      true,
      `${label}: las demás páginas son continuación`
    );
    assert.equal(
      layout.pages.filter((page) => page.lines.some((line) => line.kind === 'footer')).length,
      1,
      `${label}: el pie aparece solo en la última página`
    );
    assert.equal(
      layout.pages.at(-1).lines.some((line) => line.kind === 'footer'),
      true,
      `${label}: la última página lleva el pie`
    );
    assert.equal(
      layout.pages
        .flatMap((page) => page.lines)
        .filter((line) => line.kind === 'itemName')
        .map((line) => line.text)
        .join(''),
      items.map((item) => item.name).join(''),
      `${label}: no se pierde ningún renglón`
    );
  }
});

test('maquetación y render no importan FS, red, base de datos ni USB', () => {
  const files = [
    new URL('../../src/utils/ticketGeometry.js', import.meta.url),
    new URL('../../src/utils/ticketLayout.js', import.meta.url),
    new URL('../../src/utils/ticketPdf.js', import.meta.url)
  ];

  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /from\s+['"](?:node:)?(?:fs|http|https|net|child_process)['"]/u);
    assert.doesNotMatch(source, /from\s+['"]mongoose['"]/u);
    assert.doesNotMatch(source, /from\s+['"][^'"]*services\//u);
    assert.doesNotMatch(source, /(?:writeFile|appendFile|mkdir|unlink|fetch)\s*\(/u);
    assert.doesNotMatch(source, /Date\.now\s*\(/u);
  }
});
