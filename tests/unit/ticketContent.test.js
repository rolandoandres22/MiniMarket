import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildTicketContent } from '../../src/utils/ticketContent.js';
import { MAX_SALE_MONEY_CENTS } from '../../src/utils/salesMoney.js';
import { TicketDataIntegrityError } from '../../src/utils/ticketIntegrity.js';
import {
  TICKET_LEGEND,
  CANCELLED_LABEL,
  TICKET_TIME_ZONE
} from '../../src/utils/ticketText.js';

const SELLER_ID = '507f1f77bcf86cd799439011';
const PRODUCT_ID = '507f1f77bcf86cd799439012';
const CREATED_AT = '2026-11-20T10:15:30.000Z';

function makeSale(overrides = {}) {
  const base = {
    id: '507f1f77bcf86cd799439099',
    saleNumber: 'S-000000000001',
    sellerId: SELLER_ID,
    items: [
      {
        productId: PRODUCT_ID,
        name: 'Pan integral',
        barcode: 'PAN1',
        quantity: 2,
        unitPriceCents: 1250,
        subtotalCents: 2500
      }
    ],
    discount: { type: 'fixed', value: 250, amountCents: 250 },
    totalCents: 2250,
    paymentMethod: 'cash',
    status: 'confirmed',
    createdAt: CREATED_AT,
    businessSnapshot: {
      name: 'MiniMarket Ñandú',
      address: 'Av. Libertador 1234',
      phone: '381-4567890',
      footer: '¡Gracias por su compra!'
    },
    confirmation: {
      previewFingerprint: 'a'.repeat(64),
      priceRevisions: {},
      stockRevisions: {},
      acceptedNegativeStock: false,
      deficitFinalAtPreview: 0,
      incrementoDeficitAtPreview: 0
    },
    __v: 0
  };
  return { ...base, ...overrides };
}

function findLine(content, kind) {
  return content.lines.find((entry) => entry.kind === kind);
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze(value[key]);
    }
  }
  return value;
}

function readOnlyProxy(value) {
  return new Proxy(value, {
    get(target, property, receiver) {
      const result = Reflect.get(target, property, receiver);
      if (typeof result === 'function') {
        throw new Error('No se deben invocar métodos del objeto recibido');
      }
      return result;
    },
    set() {
      throw new Error('El contenido no debe escribir la proyección recibida');
    },
    defineProperty() {
      throw new Error('El contenido no debe redefinir la proyección recibida');
    },
    deleteProperty() {
      throw new Error('El contenido no debe borrar propiedades de la proyección recibida');
    }
  });
}

test('ticket con un producto contiene encabezado, renglón, totales y leyenda', () => {
  const content = buildTicketContent(makeSale());

  assert.equal(findLine(content, 'commerceName').text, 'MiniMarket Ñandú');
  assert.equal(findLine(content, 'saleNumber').text, `Número de venta: S-000000000001`);
  assert.equal(content.items.length, 1);
  assert.equal(content.items[0].name, 'Pan integral');
  assert.equal(content.totals.subtotalText, '$ 25,00');
  assert.equal(content.totals.totalText, '$ 22,50');
  assert.equal(findLine(content, 'legend').text, TICKET_LEGEND);
});

test('ticket con múltiples productos conserva el orden y suma subtotales históricos', () => {
  const content = buildTicketContent(
    makeSale({
      items: [
        {
          productId: PRODUCT_ID,
          name: 'Pan',
          barcode: 'PAN1',
          quantity: 2,
          unitPriceCents: 1250,
          subtotalCents: 2500
        },
        {
          productId: PRODUCT_ID,
          name: 'Leche',
          barcode: 'LEC1',
          quantity: 3,
          unitPriceCents: 800,
          subtotalCents: 2400
        }
      ],
      discount: { type: 'fixed', value: 400, amountCents: 400 },
      totalCents: 4500
    })
  );

  assert.deepEqual(content.items.map((item) => item.name), ['Pan', 'Leche']);
  assert.equal(content.totals.subtotalCents, 4900);
  assert.equal(content.totals.subtotalText, '$ 49,00');
  assert.equal(content.totals.totalCents, 4500);
});

test('datos del comercio son los históricos del snapshot', () => {
  const snapshot = {
    name: 'Comercio Histórico',
    address: 'Dirección de ayer 123',
    phone: '381-1111111',
    footer: 'Pie congelado'
  };
  const content = buildTicketContent(makeSale({ businessSnapshot: snapshot }));

  assert.deepEqual(content.commerce, snapshot);
  assert.equal(findLine(content, 'commerceAddress').text, snapshot.address);
  assert.equal(findLine(content, 'footer').text, snapshot.footer);
});

test('cantidad × precio unitario coincide con el subtotal histórico persistido', () => {
  const content = buildTicketContent(
    makeSale({
      items: [
        {
          productId: PRODUCT_ID,
          name: 'Producto histórico',
          barcode: 'H1',
          quantity: 2,
          unitPriceCents: 1000,
          subtotalCents: 2000
        }
      ],
      discount: { type: 'fixed', value: 0, amountCents: 0 },
      totalCents: 2000
    })
  );

  assert.equal(content.items[0].quantity, 2);
  assert.equal(content.items[0].unitPriceText, '$ 10,00');
  assert.equal(content.items[0].subtotalCents, 2000);
  assert.equal(content.totals.subtotalCents, 2000);
  assert.equal(content.totals.totalCents, 2000);
});

test('descuento fijo usa el importe persistido', () => {
  const content = buildTicketContent(makeSale());
  assert.equal(content.totals.discount.type, 'fixed');
  assert.equal(content.totals.discount.label, 'Descuento fijo');
  assert.equal(content.totals.discount.valueText, '$ 2,50');
  assert.equal(content.totals.discount.amountCents, 250);
  assert.equal(content.totals.discount.amountText, '$ 2,50');
});

test('descuento porcentual conserva valor y monto congelados', () => {
  const content = buildTicketContent(
    makeSale({
      // 12,5% de 2500 = 312,5 -> 313 con el half-up aprobado en 06.
      discount: { type: 'percentage', value: 12.5, amountCents: 313 },
      totalCents: 2187
    })
  );

  assert.equal(content.totals.discount.type, 'percentage');
  assert.equal(content.totals.discount.valueText, '12,5%');
  assert.equal(content.totals.discount.label, 'Descuento 12,5%');
  assert.equal(content.totals.discount.amountCents, 313);
  assert.equal(content.totals.discount.amountText, '$ 3,13');
  assert.equal(content.totals.totalCents, 2187);
});

test('los cuatro medios de pago producen etiquetas legibles', () => {
  const expected = {
    cash: 'Efectivo',
    debit: 'Débito',
    credit: 'Crédito',
    transfer: 'Transferencia'
  };

  for (const [value, label] of Object.entries(expected)) {
    const content = buildTicketContent(makeSale({ paymentMethod: value }));
    assert.equal(content.sale.paymentMethod.value, value);
    assert.equal(content.sale.paymentMethod.label, label);
    assert.equal(findLine(content, 'payment').text, `Medio de pago: ${label}`);
  }
});

test('el formato ARS en el contenido respeta dos decimales y separadores', () => {
  const content = buildTicketContent(
    makeSale({
      items: [
        {
          productId: PRODUCT_ID,
          name: 'Producto',
          barcode: 'P1',
          quantity: 1,
          unitPriceCents: 123456,
          subtotalCents: 123456
        }
      ],
      discount: { type: 'fixed', value: 0, amountCents: 0 },
      totalCents: 123456
    })
  );

  assert.equal(content.items[0].subtotalText, '$ 1.234,56');
  assert.equal(content.totals.totalText, '$ 1.234,56');
});

test('acepta importes grandes dentro del límite de 06', () => {
  const content = buildTicketContent(
    makeSale({
      items: [
        {
          productId: PRODUCT_ID,
          name: 'Producto caro',
          barcode: 'C1',
          quantity: 1,
          unitPriceCents: MAX_SALE_MONEY_CENTS,
          subtotalCents: MAX_SALE_MONEY_CENTS
        }
      ],
      discount: { type: 'fixed', value: 0, amountCents: 0 },
      totalCents: MAX_SALE_MONEY_CENTS
    })
  );

  assert.equal(content.totals.totalCents, MAX_SALE_MONEY_CENTS);
  assert.equal(content.totals.totalText, '$ 9.999.999,99');
});

test('fecha y hora provienen de createdAt y se muestran en hora de Argentina', () => {
  const content = buildTicketContent(makeSale());

  assert.equal(content.sale.createdAt, CREATED_AT);
  assert.equal(content.sale.dateTimeText, '20/11/2026 07:15:30');
  assert.equal(content.sale.timeZone, TICKET_TIME_ZONE);
  assert.equal(findLine(content, 'saleDate').text, 'Fecha: 20/11/2026 07:15:30');
});

test('la presentación argentina conserva el instante y puede cruzar de día', () => {
  const content = buildTicketContent(
    makeSale({ createdAt: '2026-11-20T02:30:00.000Z' })
  );

  assert.equal(content.sale.createdAt, '2026-11-20T02:30:00.000Z');
  assert.equal(content.sale.dateTimeText, '19/11/2026 23:30:00');
  assert.equal(findLine(content, 'saleDate').text, 'Fecha: 19/11/2026 23:30:00');
});

test('venta cancelada conserva productos e importes originales', () => {
  const content = buildTicketContent(
    makeSale({
      status: 'cancelled',
      cancellation: {
        userId: '507f1f77bcf86cd799439088',
        at: '2026-11-21T09:00:00.000Z',
        reason: 'Arrepentimiento del cliente',
        deltas: [{ productId: PRODUCT_ID, quantity: 2 }],
        requestId: 'req-secreta'
      }
    })
  );

  assert.equal(content.sale.status, 'cancelled');
  assert.equal(findLine(content, 'cancelled').text, CANCELLED_LABEL);
  assert.equal(content.items.length, 1);
  assert.equal(content.items[0].subtotalCents, 2500);
  assert.equal(content.totals.totalCents, 2250);
  assert.equal(findLine(content, 'total').text, 'Total: $ 22,50');
});

test('cancelación muestra motivo y fecha históricos sin auditoría técnica', () => {
  const content = buildTicketContent(
    makeSale({
      status: 'cancelled',
      cancellation: {
        userId: '507f1f77bcf86cd799439088',
        at: '2026-11-21T09:00:00.000Z',
        reason: 'Producto defectuoso',
        deltas: [],
        requestId: 'req-secreta'
      }
    })
  );

  assert.equal(content.cancellation.reason, 'Producto defectuoso');
  assert.equal(content.cancellation.at, '2026-11-21T09:00:00.000Z');
  assert.equal(content.cancellation.atText, '21/11/2026 06:00:00');
  assert.equal(content.cancellation.timeZone, TICKET_TIME_ZONE);
  assert.equal(findLine(content, 'cancellationReason').text, 'Motivo: Producto defectuoso');
  assert.equal(
    findLine(content, 'cancellationDate').text,
    'Fecha de cancelación: 21/11/2026 06:00:00'
  );
});

test('nombres largos se segmentan sin truncamiento', () => {
  const longName = 'Supercalifragilisticoespialidoso de Café Ñandú y más palabras';
  const content = buildTicketContent(
    makeSale({
      items: [
        {
          productId: PRODUCT_ID,
          name: longName,
          barcode: 'L1',
          quantity: 1,
          unitPriceCents: 100,
          subtotalCents: 100
        }
      ],
      discount: { type: 'fixed', value: 0, amountCents: 0 },
      totalCents: 100
    })
  );

  const itemLine = findLine(content, 'itemName');
  assert.ok(itemLine.lines.length > 1);
  assert.equal(itemLine.lines.join(''), longName);
  assert.equal(content.items[0].nameLines.join(''), longName);
  assert.ok(content.items[0].nameLines.every((textLine) => Array.from(textLine).length <= 32));
});

test('se preservan acentos, ñ y símbolos monetarios', () => {
  const sale = makeSale({
    businessSnapshot: {
      name: 'Café Ñandú',
      address: 'Av. Libertador 1234',
      phone: '381-4567890',
      footer: '¡Gracias por su compra!'
    }
  });
  const text = JSON.stringify(buildTicketContent(sale));
  assert.ok(text.includes('Café'));
  assert.ok(text.includes('Ñandú'));
  assert.ok(text.includes('$ 22,50'));
  assert.ok(text.includes('¡Gracias por su compra!'));
});

test('footer opcional ausente no se inventa', () => {
  const snapshot = {
    name: 'MiniMarket',
    address: 'Calle 1',
    phone: '123'
  };
  const withoutFooter = buildTicketContent(makeSale({ businessSnapshot: snapshot }));
  assert.equal(withoutFooter.commerce.footer, undefined);
  assert.equal(findLine(withoutFooter, 'footer'), undefined);

  const withEmptyFooter = buildTicketContent(
    makeSale({ businessSnapshot: { ...snapshot, footer: '' } })
  );
  assert.equal(withEmptyFooter.commerce.footer, '');
  assert.equal(findLine(withEmptyFooter, 'footer').text, '');
});

test('no se exponen campos técnicos ni de auditoría', () => {
  const content = buildTicketContent(
    makeSale({
      status: 'cancelled',
      cancellation: {
        userId: '507f1f77bcf86cd799439088',
        at: '2026-11-21T09:00:00.000Z',
        reason: 'Motivo',
        deltas: [{ productId: PRODUCT_ID, quantity: 2 }],
        requestId: 'req-secreta'
      }
    })
  );
  const text = JSON.stringify(content);
  const forbidden = [
    'sellerId',
    'confirmation',
    'previewFingerprint',
    'priceRevisions',
    'stockRevisions',
    'requestId',
    'deltas',
    'userId',
    'productId',
    'barcode',
    '_id',
    '__v'
  ];

  for (const token of forbidden) {
    assert.equal(text.includes(token), false, `no debe aparecer ${token}`);
  }
});

test('no se inventan datos fiscales ni de ARCA', () => {
  const text = JSON.stringify(buildTicketContent(makeSale()));
  assert.ok(text.includes(TICKET_LEGEND));
  for (const token of ['CUIT', 'CAE', 'ARCA', 'Factura']) {
    assert.equal(text.includes(token), false, `no debe aparecer ${token}`);
  }
});

test('invariantes monetarias de 06 se validan sobre datos históricos', () => {
  const makeItem = (name, quantity, unitPriceCents, subtotalCents) => ({
    productId: PRODUCT_ID,
    name,
    barcode: name,
    quantity,
    unitPriceCents,
    subtotalCents
  });

  const cases = [
    [
      {
        items: [makeItem('P', 2, 1000, 1999)],
        discount: { type: 'fixed', value: 0, amountCents: 0 },
        totalCents: 1999
      },
      'items[0].subtotalCents'
    ],
    [
      {
        items: [makeItem('P', 0, 1000, 0)],
        discount: { type: 'fixed', value: 0, amountCents: 0 },
        totalCents: 0
      },
      'items[0].quantity'
    ],
    [
      {
        items: [
          makeItem('A', 1, 600000000, 600000000),
          makeItem('B', 1, 600000000, 600000000)
        ],
        discount: { type: 'fixed', value: 0, amountCents: 0 },
        totalCents: 0
      },
      'subtotalCents'
    ],
    [
      { discount: { type: 'fixed', value: -1, amountCents: 0 }, totalCents: 2500 },
      'discount.value'
    ],
    [
      { discount: { type: 'fixed', value: 250, amountCents: 300 }, totalCents: 2200 },
      'discount.amountCents'
    ],
    [
      { discount: { type: 'percentage', value: 12.5, amountCents: 300 }, totalCents: 2200 },
      'discount.amountCents'
    ],
    [
      { discount: { type: 'fixed', value: 0, amountCents: 0 }, totalCents: 9999 },
      'totalCents'
    ]
  ];

  for (const [patch, field] of cases) {
    assert.throws(
      () => buildTicketContent(makeSale(patch)),
      (error) =>
        error instanceof TicketDataIntegrityError &&
        error.status === 500 &&
        error.code === 'TICKET_DATA_INTEGRITY_ERROR' &&
        error.details.some((detail) => detail.field === field),
      `se esperaba error de integridad para ${field}`
    );
  }
});

test('un error de forma sigue siendo 400 y no se atribuye a integridad', () => {
  assert.throws(
    () =>
      buildTicketContent(
        makeSale({
          items: [
            {
              productId: PRODUCT_ID,
              name: 'P',
              barcode: 'P',
              quantity: '2',
              unitPriceCents: 1000,
              subtotalCents: 2000
            }
          ],
          discount: { type: 'fixed', value: 0, amountCents: 0 },
          totalCents: 2000
        })
      ),
    (error) =>
      error.status === 400 &&
      error.code === 'VALIDATION_ERROR' &&
      !(error instanceof TicketDataIntegrityError)
  );
});

test('campos históricos obligatorios ausentes producen error 400 con detalle', () => {
  const cases = [
    [{ saleNumber: undefined }, 'saleNumber'],
    [{ businessSnapshot: undefined }, 'businessSnapshot'],
    [{ items: [] }, 'items'],
    [{ discount: { type: 'fixed', value: 'no-numero', amountCents: 0 } }, 'discount.value'],
    [{ createdAt: 'no-es-fecha' }, 'createdAt'],
    [{ status: 'cancelled', cancellation: undefined }, 'cancellation']
  ];

  for (const [patch, field] of cases) {
    assert.throws(
      () => buildTicketContent(makeSale(patch)),
      (error) =>
        error.status === 400 &&
        error.code === 'VALIDATION_ERROR' &&
        error.details.some((detail) => detail.field === field),
      `se esperaba error para ${field}`
    );
  }
});

test('la proyección recibida no se modifica ni se invocan sus métodos', () => {
  const sale = makeSale({
    status: 'cancelled',
    cancellation: {
      at: '2026-11-21T09:00:00.000Z',
      reason: 'Motivo',
      deltas: []
    }
  });
  const snapshot = JSON.parse(JSON.stringify(sale));
  deepFreeze(sale);

  const contentA = buildTicketContent(readOnlyProxy(sale));
  const contentB = buildTicketContent(readOnlyProxy(sale));

  assert.deepEqual(sale, snapshot);
  assert.deepEqual(contentA, contentB);
});

test('el módulo no importa repositorios, PDF ni reloj actual', () => {
  const files = [
    new URL('../../src/utils/ticketContent.js', import.meta.url),
    new URL('../../src/utils/ticketText.js', import.meta.url),
    new URL('../../src/utils/ticketIntegrity.js', import.meta.url)
  ];

  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /from\s+['"](?:mongoose|express|fs|node:fs|pdf-lib)['"]/u);
    assert.doesNotMatch(source, /from\s+['"][^'"]*services\//u);
    assert.doesNotMatch(source, /Date\.now\s*\(/u);
    assert.doesNotMatch(
      source,
      /\.(?:findOne|findOneAndUpdate|updateOne|insertOne|deleteOne|save)\s*\(/u
    );
    assert.doesNotMatch(source, /\bwriteFile(?:Sync)?\s*\(/u);
  }
});
