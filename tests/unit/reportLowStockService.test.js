import test from 'node:test';
import assert from 'node:assert/strict';

import { createReportLowStockService } from '../../src/services/reportLowStockService.js';
import { validateLowStockReportQuery } from '../../src/validators/report.validator.js';

const IDS = {
  a: 'a'.repeat(24),
  b: 'b'.repeat(24),
  c: 'c'.repeat(24),
  d: 'd'.repeat(24),
  e: 'e'.repeat(24)
};
const MAX = Number.MAX_SAFE_INTEGER;

const query = (overrides = {}) => validateLowStockReportQuery(overrides);

function product(id, overrides = {}) {
  return {
    _id: id,
    name: overrides.name ?? `Producto ${id.slice(0, 4)}`,
    barcode: overrides.barcode ?? `BC-${id}`,
    stock: overrides.stock ?? 5,
    minStock: overrides.minStock ?? 10,
    isActive: overrides.isActive ?? true,
    primarySupplier: '507f1f77bcf86cd799439099',
    pendingOrderGuardRevision: 7,
    version: 3
  };
}

function line(productId, ordered, received) {
  return { productId, ordered, received };
}

function order(id, status, items) {
  return { _id: id, status, items };
}

/** Cinco productos elegibles y dos con stock superior al mínimo (excluidos). */
function mixedProducts() {
  return [
    product(IDS.a, { stock: 5, minStock: 10 }),
    product(IDS.b, { stock: 3, minStock: 8 }),
    product(IDS.c, { stock: 3, minStock: 8 }),
    product(IDS.d, { stock: 1, minStock: 2 }),
    product(IDS.e, { stock: 2, minStock: 2 }),
    product('f'.repeat(24), { stock: 9, minStock: 3 }),
    product('0'.repeat(24), { stock: 6, minStock: 2 })
  ];
}

/**
 * Doble de solo lectura: exige los filtros y proyecciones del contrato,
 * simula el filtro Mongo y registra cualquier intento de escritura.
 */
function models({ products = [], orders = [], productError, orderError } = {}) {
  const calls = { productFinds: [], orderFinds: [], selects: [], writes: [] };

  function writeGuard(name) {
    return () => {
      calls.writes.push(name);
      throw new Error('ESCRITURA_NO_PERMITIDA');
    };
  }

  function makeModel({ docs, filter, fields, error, failAt, label, finds }) {
    return {
      find(actualFilter) {
        finds.push(actualFilter);
        assert.deepEqual(actualFilter, filter, `Filtro incorrecto en ${label}`);
        if (error && failAt === 'find') throw error;

        // Un query de Mongoose es encadenable: select() y lean() viven en el
        // mismo objeto. El doble debe respetar esa forma para no enmascarar
        // errores de proyección como fallos de lectura.
        const query = {
          select(actualFields) {
            calls.selects.push([label, actualFields]);
            assert.equal(actualFields, fields, `Proyección incorrecta en ${label}`);
            return query;
          },
          lean() {
            if (error && failAt === 'lean') return Promise.reject(error);
            return Promise.resolve(
              docs.filter((doc) => label === 'Product'
                ? doc.isActive === filter.isActive
                : doc.status === filter.status)
            );
          }
        };
        return query;
      },
      create: writeGuard(`${label}.create`),
      updateOne: writeGuard(`${label}.updateOne`),
      bulkWrite: writeGuard(`${label}.bulkWrite`),
      deleteMany: writeGuard(`${label}.deleteMany`)
    };
  }

  const ProductModel = makeModel({
    docs: products,
    filter: { isActive: true },
    fields: 'name barcode stock minStock',
    error: productError,
    failAt: 'find',
    label: 'Product',
    finds: calls.productFinds
  });
  const PurchaseOrderModel = makeModel({
    docs: orders,
    filter: { status: 'pending' },
    fields: 'items',
    error: orderError,
    failAt: 'lean',
    label: 'PurchaseOrder',
    finds: calls.orderFinds
  });

  return { ProductModel, PurchaseOrderModel, calls };
}

async function run(options = {}, overrides = {}) {
  const deps = models(options);
  const service = createReportLowStockService({
    ProductModel: deps.ProductModel,
    PurchaseOrderModel: deps.PurchaseOrderModel,
    collectPendingByProduct: options.collectPendingByProduct
  });
  const report = await service.getLowStockReport(query(overrides));
  return { report, calls: deps.calls };
}

async function expectInternal(options = {}, overrides = {}, collectPendingByProduct) {
  const deps = models(options);
  const service = createReportLowStockService({
    ProductModel: deps.ProductModel,
    PurchaseOrderModel: deps.PurchaseOrderModel,
    ...(collectPendingByProduct ? { collectPendingByProduct } : {})
  });
  await assert.rejects(
    () => service.getLowStockReport(query(overrides)),
    (error) => {
      assert.equal(error.status, 500);
      assert.equal(error.code, 'INTERNAL_ERROR');
      return true;
    }
  );
  return deps.calls;
}

test('I3-U01: stock menor al mínimo produce faltante positivo', async () => {
  const { report } = await run({ products: [product(IDS.a, { stock: 5, minStock: 10 })] });
  assert.equal(report.items[0].shortage, 5);
  assert.equal(report.items[0].pendingInOrder, 0);
});

test('I3-U02: stock igual al mínimo se incluye con shortage cero', async () => {
  const { report } = await run({ products: [product(IDS.a, { stock: 10, minStock: 10 })] });
  assert.equal(report.total, 1);
  assert.equal(report.items[0].stock, 10);
  assert.equal(report.items[0].shortage, 0);
});

test('I3-U03: stock mayor al mínimo queda excluido del reporte', async () => {
  const { report } = await run({ products: [product(IDS.a, { stock: 14, minStock: 10 })] });
  assert.deepEqual(report.items, []);
  assert.equal(report.total, 0);
  assert.equal(report.totalPages, 0);
});

test('I3-U04: stock negativo se admite y aumenta el faltante', async () => {
  const { report } = await run({ products: [product(IDS.a, { stock: -5, minStock: 10 })] });
  assert.equal(report.items[0].stock, -5);
  assert.equal(report.items[0].shortage, 15);
});

test('I3-U05: stock cero se incluye cuando no supera el mínimo', async () => {
  const { report } = await run({
    products: [
      product(IDS.a, { stock: 0, minStock: 0 }),
      product(IDS.b, { stock: 4, minStock: 0 }),
      product(IDS.c, { stock: 0, minStock: 3 })
    ]
  });
  assert.deepEqual(report.items.map((row) => row.productId), [IDS.c, IDS.a]);
  assert.deepEqual(report.items.map((row) => row.shortage), [3, 0]);
  assert.equal(report.total, 2);
});

test('I3-U06: expone el faltante positivo sin modificar existencias', async () => {
  const source = product(IDS.a, { stock: 2, minStock: 7 });
  const { report, calls } = await run({ products: [source] });
  assert.equal(report.items[0].shortage, 5);
  assert.equal(source.stock, 2);
  assert.equal(source.minStock, 7);
  assert.deepEqual(calls.writes, []);
});

test('I3-U07: el producto activo se include con solo campos públicos', async () => {
  const { report } = await run({ products: [product(IDS.a)] });
  assert.deepEqual(Object.keys(report.items[0]), [
    'productId', 'name', 'barcode', 'stock', 'minStock', 'shortage', 'pendingInOrder'
  ]);
  assert.equal(report.items[0].productId, IDS.a);
});

test('I3-U08: el producto inactivo queda excluido del total', async () => {
  const { report } = await run({
    products: [product(IDS.a), product(IDS.b, { isActive: false, stock: 0, minStock: 99 })]
  });
  assert.equal(report.total, 1);
  assert.deepEqual(report.items.map((row) => row.productId), [IDS.a]);
});

test('I3-U08b: solo activos superiores al mínimo o inactivos produce resultado vacío', async () => {
  const { report } = await run({
    products: [
      product(IDS.a, { stock: 9, minStock: 3 }),
      product(IDS.b, { isActive: false, stock: 0, minStock: 99 })
    ]
  });
  assert.deepEqual(report.items, []);
  assert.equal(report.total, 0);
  assert.equal(report.totalPages, 0);
});

test('I3-U09: producto sin pedidos pendientes informa cero', async () => {
  const { report } = await run({
    products: [product(IDS.a)],
    orders: [order('o'.repeat(24), 'draft', [line(IDS.a, 8, 0)])]
  });
  assert.equal(report.items[0].pendingInOrder, 0);
});

test('I3-U10: un pedido pending aporta su saldo', async () => {
  const { report } = await run({
    products: [product(IDS.a)],
    orders: [order('o'.repeat(24), 'pending', [line(IDS.a, 9, 2)])]
  });
  assert.equal(report.items[0].pendingInOrder, 7);
});

test('I3-U10b: faltante y pendientes se calculan sobre el producto filtrado', async () => {
  const { report } = await run({
    products: [product(IDS.a, { stock: 2, minStock: 5 })],
    orders: [order('o'.repeat(24), 'pending', [line(IDS.a, 4, 1)])]
  });
  assert.equal(report.total, 1);
  assert.equal(report.items[0].stock, 2);
  assert.equal(report.items[0].minStock, 5);
  assert.equal(report.items[0].shortage, 3);
  assert.equal(report.items[0].pendingInOrder, 3);
});

test('I3-U11: dos pedidos pending del mismo producto se suman', async () => {
  const { report } = await run({
    products: [product(IDS.a)],
    orders: [
      order('1'.repeat(24), 'pending', [line(IDS.a, 10, 4)]),
      order('2'.repeat(24), 'pending', [line(IDS.a, 5, 1)])
    ]
  });
  assert.equal(report.items[0].pendingInOrder, 10);
});

test('I3-U12: una recepción parcial deja solo el saldo no recibido', async () => {
  const { report } = await run({
    products: [product(IDS.a)],
    orders: [order('o'.repeat(24), 'pending', [line(IDS.a, 10, 3)])]
  });
  assert.equal(report.items[0].pendingInOrder, 7);
});

test('I3-U13: un excedente recibido no genera pendiente negativo', async () => {
  const { report } = await run({
    products: [product(IDS.a)],
    orders: [order('o'.repeat(24), 'pending', [line(IDS.a, 5, 9)])]
  });
  assert.equal(report.items[0].pendingInOrder, 0);
});

test('I3-U14: un pedido draft no aporta pendiente', async () => {
  const { report } = await run({
    products: [product(IDS.a)],
    orders: [order('o'.repeat(24), 'draft', [line(IDS.a, 10, 0)])]
  });
  assert.equal(report.items[0].pendingInOrder, 0);
});

test('I3-U15: un pedido received no aporta pendiente', async () => {
  const { report } = await run({
    products: [product(IDS.a)],
    orders: [order('o'.repeat(24), 'received', [line(IDS.a, 10, 2)])]
  });
  assert.equal(report.items[0].pendingInOrder, 0);
});

test('I3-U16: un pedido cancelled no aporta pendiente', async () => {
  const { report } = await run({
    products: [product(IDS.a)],
    orders: [order('o'.repeat(24), 'cancelled', [line(IDS.a, 10, 1)])]
  });
  assert.equal(report.items[0].pendingInOrder, 0);
});

test('I3-U17: un pedido pending sin saldo restante aporta cero', async () => {
  const { report } = await run({
    products: [product(IDS.a)],
    orders: [order('o'.repeat(24), 'pending', [line(IDS.a, 7, 7)])]
  });
  assert.equal(report.items[0].pendingInOrder, 0);
});

test('I3-U18: pendientes de productos ausentes del catálogo se ignoran', async () => {
  const { report } = await run({
    products: [product(IDS.a)],
    orders: [order('o'.repeat(24), 'pending', [line(IDS.b, 9, 2)])]
  });
  assert.equal(report.total, 1);
  assert.deepEqual(report.items.map((row) => row.productId), [IDS.a]);
  assert.equal(report.items[0].pendingInOrder, 0);
});

test('I3-U19: cantidades dentro del modelo se mantienen como enteros seguros', async () => {
  const { report } = await run({
    products: [product(IDS.a, { stock: 999999998, minStock: 999999999 })],
    orders: [order('o'.repeat(24), 'pending', [line(IDS.a, 999999999, 999999998)])]
  });
  const item = report.items[0];
  for (const value of [item.stock, item.minStock, item.shortage, item.pendingInOrder]) {
    assert.ok(Number.isSafeInteger(value));
  }
  assert.equal(item.shortage, 1);
  assert.equal(item.pendingInOrder, 1);
});

test('I3-U20: faltante no representable responde 500 controlado', async () => {
  await expectInternal({
    products: [product(IDS.a, { stock: -MAX, minStock: MAX })]
  });
});

test('I3-U21: pendiente agregado no seguro responde 500 controlado', async () => {
  await expectInternal(
    { products: [product(IDS.a)] },
    {},
    () => [{ productId: IDS.a, quantity: MAX + 1 }]
  );
});

test('I3-U22: un error de lectura de Product nunca se trata como catálogo vacío', async () => {
  const calls = await expectInternal({
    products: [],
    productError: new Error('MONGODB_URI=secreto')
  });
  const deps = models({ productError: new Error('x') });
  const service = createReportLowStockService({
    ProductModel: deps.ProductModel,
    PurchaseOrderModel: deps.PurchaseOrderModel
  });
  await assert.rejects(
    () => service.getLowStockReport(query()),
    (error) => {
      assert.equal(error.status, 500);
      assert.equal(error.code, 'INTERNAL_ERROR');
      assert.ok(!error.message.includes('MONGODB_URI'));
      return true;
    }
  );
  assert.equal(calls.writes.length, 0);
});

test('I3-U23: un error de lectura de PurchaseOrder nunca se trata como sin pendientes', async () => {
  const deps = models({
    products: [product(IDS.a)],
    orderError: new Error('MONGODB_URI=secreto')
  });
  const service = createReportLowStockService({
    ProductModel: deps.ProductModel,
    PurchaseOrderModel: deps.PurchaseOrderModel
  });
  await assert.rejects(
    () => service.getLowStockReport(query()),
    (error) => {
      assert.equal(error.status, 500);
      assert.equal(error.code, 'INTERNAL_ERROR');
      assert.ok(!error.message.includes('MONGODB_URI'));
      return true;
    }
  );
});

test('I3-U24: la paginación corta después del filtro y respeta total', async () => {
  const { report } = await run({ products: mixedProducts() }, { page: '2', limit: '2' });
  assert.equal(report.page, 2);
  assert.equal(report.limit, 2);
  assert.deepEqual(report.items.map((row) => row.productId), [IDS.a, IDS.d]);
  assert.equal(report.total, 5);
  assert.equal(report.totalPages, 3);
});

test('I3-U25: el orden es shortage DESC, stock ASC y productId ASC', async () => {
  const { report } = await run({
    products: [
      product(IDS.a, { stock: 5, minStock: 10 }),
      product(IDS.b, { stock: 3, minStock: 8 }),
      product(IDS.c, { stock: 3, minStock: 8 }),
      product(IDS.d, { stock: 1, minStock: 2 })
    ]
  });
  assert.deepEqual(report.items.map((row) => row.productId), [IDS.b, IDS.c, IDS.a, IDS.d]);
});

test('I3-U26: total y totalPages no dependen de la página solicitada', async () => {
  const products = mixedProducts();
  const first = (await run({ products }, { page: '1', limit: '1' })).report;
  const third = (await run({ products }, { page: '3', limit: '1' })).report;
  assert.equal(first.total, 5);
  assert.equal(third.total, 5);
  assert.equal(first.totalPages, 5);
  assert.equal(third.totalPages, 5);
  assert.deepEqual(first.items.map((row) => row.productId), [IDS.b]);
  assert.deepEqual(third.items.map((row) => row.productId), [IDS.a]);
});

test('I3-U27: una página fuera de rango devuelve items vacío sin contar excluidos', async () => {
  const { report } = await run({ products: mixedProducts() }, { page: '7', limit: '2' });
  assert.deepEqual(report.items, []);
  assert.equal(report.total, 5);
  assert.equal(report.totalPages, 3);
});

test('I3-U28: el servicio no intenta ninguna escritura', async () => {
  const { report, calls } = await run({
    products: [product(IDS.a)],
    orders: [order('o'.repeat(24), 'pending', [line(IDS.a, 4, 1)])]
  });
  assert.equal(report.items[0].pendingInOrder, 3);
  assert.deepEqual(calls.writes, []);
  assert.deepEqual(calls.selects, [
    ['Product', 'name barcode stock minStock'],
    ['PurchaseOrder', 'items']
  ]);
});

test('ADR-037: el reporte de stock bajo informa barcode null sin cambiar orden ni fórmula', async () => {
  const withoutCode = { ...product(IDS.a), barcode: null };
  const absent = (({ barcode, ...rest }) => rest)(product(IDS.b));
  const { report, calls } = await run({ products: [withoutCode, absent] });

  assert.equal(report.total, 2);
  assert.deepEqual(report.items.map((item) => item.barcode), [null, null]);
  assert.deepEqual(report.items.map((item) => item.shortage), [5, 5]);
  assert.deepEqual(calls.writes, []);
});
