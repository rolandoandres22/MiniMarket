import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildTicketContent } from '../../src/utils/ticketContent.js';
import { createTicketGeometry } from '../../src/utils/ticketGeometry.js';
import { buildTicketLayout } from '../../src/utils/ticketLayout.js';
import { renderPdf } from '../../src/utils/ticketPdf.js';
import { makeTicketItem, makeTicketSale } from '../helpers/ticketFixture.js';
import { measurePdfText, readGeneratedPdf } from '../helpers/ticketPdfText.js';

const geometry = createTicketGeometry();

async function renderTicket(saleOverrides = {}, options = {}) {
  const content = buildTicketContent(makeTicketSale(saleOverrides));
  const layout = buildTicketLayout(content, options.geometry ?? geometry);
  const bytes = await renderPdf(layout, options.metadataPolicy);
  return { content, layout, bytes, ...(await readGeneratedPdf(bytes)) };
}

test('1. el PDF generado comienza con la firma %PDF', async () => {
  const { bytes } = await renderTicket();
  assert.equal(Buffer.from(bytes.subarray(0, 5)).toString('latin1'), '%PDF-');
  assert.ok(bytes instanceof Uint8Array);
});

test('2. el PDF generado se abre sin errores', async () => {
  const { document, pages } = await renderTicket();
  assert.equal(document.getPageCount(), 1);
  assert.equal(pages.length, 1);
});

test('3. el ancho físico es 58 mm y nunca A4', async () => {
  const { pages } = await renderTicket();
  for (const page of pages) {
    assert.ok(Math.abs(page.width - 164.4094) < 1e-3);
    assert.notEqual(Math.round(page.width), 595);
    assert.notEqual(Math.round(page.width), 842);
  }
});

test('4. la altura es dinámica según el contenido', async () => {
  const short = await renderTicket();
  const long = await renderTicket({
    items: Array.from({ length: 8 }, (_, index) => makeTicketItem(`Producto ${index + 1}`, 1, 100))
  });
  assert.ok(long.pages[0].height > short.pages[0].height);
  assert.ok(long.pages[0].height > 0);
});

test('5. ningún texto se sale de los márgenes de 3 mm', async () => {
  const { pages } = await renderTicket();
  const page = pages[0];
  const left = geometry.marginPt;
  const right = geometry.paperWidthPt - geometry.marginPt;

  assert.ok(page.tokens.length > 0);
  for (const token of page.tokens) {
    const width = measurePdfText(token.text, token.size);
    assert.ok(token.x >= left - 0.6, `${token.text} empieza antes del margen`);
    assert.ok(token.x + width <= right + 0.6, `${token.text} supera el margen derecho`);
  }
});

test('6. los importes quedan alineados a la derecha sobre el ancho útil', async () => {
  const { pages } = await renderTicket();
  const page = pages[0];
  const right = geometry.paperWidthPt - geometry.marginPt;
  const amounts = page.tokens.filter((token) => token.text.startsWith('$ '));

  assert.ok(amounts.length >= 4);
  for (const amount of amounts) {
    const widths = [
      measurePdfText(amount.text, amount.size, 'regular'),
      measurePdfText(amount.text, amount.size, 'bold')
    ];
    assert.ok(
      widths.some((width) => Math.abs(amount.x + width - right) < 0.7),
      `${amount.text} no está alineado a la derecha`
    );
  }
});

test('7. los nombres largos se envuelven sin recorte en el PDF', async () => {
  const longName = 'Supercalifragilisticoespialidoso de Café Ñandú con semillas';
  const { allText, layout } = await renderTicket({
    items: [makeTicketItem(longName, 1, 100)]
  });
  const emitted = layout.pages
    .flatMap((page) => page.lines.filter((line) => line.kind === 'itemName').map((line) => line.text))
    .join('');
  assert.equal(emitted, longName);
  for (const part of layout.pages.flatMap((page) =>
    page.lines.filter((line) => line.kind === 'itemName').map((line) => line.text)
  )) {
    assert.ok(allText.includes(part));
  }
});

test('8. acentos, ñ y signos españoles se representan correctamente', async () => {
  const { allText } = await renderTicket({
    items: [makeTicketItem('Café Ñandú ¡Gracias! ¿Más?', 1, 100)]
  });
  assert.ok(allText.includes('Café Ñandú'));
  assert.ok(allText.includes('¡Gracias!'));
  assert.ok(allText.includes('¿Más?'));
  assert.ok(allText.includes('Débito') === false);
});

test('9. los importes usan formato ARS con dos decimales', async () => {
  const { allText } = await renderTicket({
    items: [makeTicketItem('Producto', 1, 123456)]
  });
  assert.ok(allText.includes('$ 1.234,56'));
  assert.ok(allText.includes('$ 12,50') === false);
});

test('10. el descuento fijo aparece con su valor persistido', async () => {
  const { allText } = await renderTicket();
  assert.ok(allText.includes('Descuento fijo:'));
  assert.ok(allText.includes('$ 2,50'));
  assert.ok(allText.includes('$ 22,50'));
});

test('11. el descuento porcentual aparece con su monto congelado', async () => {
  const { allText } = await renderTicket({
    discount: { type: 'percentage', value: 12.5, amountCents: 313 },
    totalCents: 2187
  });
  assert.ok(allText.includes('Descuento 12,5%:'));
  assert.ok(allText.includes('$ 3,13'));
  assert.ok(allText.includes('$ 21,87'));
});

test('12. los cuatro medios de pago producen etiquetas legibles', async () => {
  const expected = {
    cash: 'Efectivo',
    debit: 'Débito',
    credit: 'Crédito',
    transfer: 'Transferencia'
  };
  for (const [method, label] of Object.entries(expected)) {
    const { allText } = await renderTicket({ paymentMethod: method });
    assert.ok(allText.includes(`Medio de pago: ${label}`));
  }
});

test('13. un ticket cancelado muestra CANCELADA y conserva importes', async () => {
  const { allText } = await renderTicket({
    status: 'cancelled',
    cancellation: {
      userId: '507f1f77bcf86cd799439088',
      at: '2026-11-21T09:00:00.000Z',
      reason: 'Arrepentimiento del cliente',
      deltas: [],
      requestId: 'req-secreta'
    }
  });
  assert.ok(allText.includes('CANCELADA'));
  assert.ok(allText.includes('Motivo: Arrepentimiento del cliente'));
  assert.ok(allText.includes('21/11/2026 06:00:00'));
  assert.ok(allText.includes('$ 22,50'));
});

test('14. la leyenda no fiscal está presente en el pie', async () => {
  const { allText } = await renderTicket();
  assert.ok(allText.includes('Comprobante no fiscal'));
  assert.equal(allText.includes('Factura'), false);
});

test('15. no aparecen campos técnicos ni de auditoría en el PDF', async () => {
  const { allText } = await renderTicket({
    status: 'cancelled',
    cancellation: {
      userId: '507f1f77bcf86cd799439088',
      at: '2026-11-21T09:00:00.000Z',
      reason: 'Motivo',
      deltas: [{ productId: '507f1f77bcf86cd799439012', quantity: 2 }],
      requestId: 'req-secreta'
    }
  });
  for (const token of [
    'req-secreta',
    'userId',
    'deltas',
    'requestId',
    'sellerId',
    'confirmation',
    'previewFingerprint',
    'productId',
    'barcode',
    '_id',
    '__v'
  ]) {
    assert.equal(allText.includes(token), false, `no debe aparecer ${token}`);
  }
});

test('16. los tickets extensos se dividen en páginas del mismo ancho', async () => {
  const smallGeometry = createTicketGeometry({ maxPageHeightMm: 40 });
  const items = Array.from({ length: 20 }, (_, index) =>
    makeTicketItem(`Artículo ${index + 1} con nombre extenso`, index + 1, 125)
  );
  const { pages, allText } = await renderTicket({ items }, { geometry: smallGeometry });

  assert.ok(pages.length > 2);
  assert.ok(pages.every((page) => Math.abs(page.width - 164.4094) < 1e-3));
  assert.equal(allText.split('Continuación').length - 1, pages.length - 1);
  assert.equal(allText.includes('Comprobante no fiscal'), true);
  assert.equal(
    allText.includes('¡Gracias por su compra!'),
    true,
    'el pie debe estar en la última página'
  );
});

test('17. no se pierde texto del contenido en el PDF', async () => {
  const { allText, layout } = await renderTicket({
    items: [makeTicketItem('Ñandú con acentos y palabra larguísima', 3, 250)]
  });
  const emitted = layout.pages.flatMap((page) => page.lines).flatMap((line) => [
    line.text,
    line.rightText
  ]);
  for (const fragment of emitted) {
    if (typeof fragment === 'string' && fragment.length > 0) {
      assert.ok(allText.includes(fragment), `falta en el PDF: ${fragment}`);
    }
  }
});

test('18. la generación no realiza escrituras en disco, red ni base de datos', () => {
  const files = [
    new URL('../../src/utils/ticketGeometry.js', import.meta.url),
    new URL('../../src/utils/ticketLayout.js', import.meta.url),
    new URL('../../src/utils/ticketPdf.js', import.meta.url)
  ];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /from\s+['"](?:node:)?(?:fs|http|https|net)['"]/u);
    assert.doesNotMatch(source, /from\s+['"]mongoose['"]/u);
    assert.doesNotMatch(source, /(?:writeFile|appendFile|mkdir|unlink|fetch)\s*\(/u);
  }
});

test('19. la metadata es estable, mínima y sin datos del entorno', async () => {
  const { bytes } = await renderTicket();
  const document = await (await import('pdf-lib')).PDFDocument.load(bytes, {
    updateMetadata: false
  });
  assert.equal(document.getTitle(), 'Ticket S-000000000001');
  assert.equal(document.getProducer(), 'MiniMarket API');
  assert.equal(document.getCreator(), 'MiniMarket API');
  assert.equal(document.getCreationDate(), undefined);
  assert.equal(document.getModificationDate(), undefined);
  for (const forbidden of ['TZ', 'MONGODB_URI', 'C:\\', 'MaxPower']) {
    assert.equal(Buffer.from(bytes).toString('latin1').includes(forbidden), false);
  }
});
