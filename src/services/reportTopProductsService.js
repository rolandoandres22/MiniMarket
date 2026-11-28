import { HttpError } from '../utils/httpError.js';
import { MAX_RANGE_MS } from '../validators/report.validator.js';

function internal(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

function safeInteger(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw internal(`Dato agregado inválido: ${field}`);
  }
  return value;
}

function parseQuery(query) {
  const { from, to, page, limit } = query ?? {};
  const noRange = from === null && to === null;
  const hasRange =
    from instanceof Date && to instanceof Date &&
    !Number.isNaN(from.getTime()) && !Number.isNaN(to.getTime()) &&
    to.getTime() > from.getTime() &&
    to.getTime() - from.getTime() <= MAX_RANGE_MS;

  if (noRange === hasRange || !Number.isSafeInteger(page) || page < 1 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw internal('Parámetros internos del reporte inválidos');
  }
  if (!Number.isSafeInteger((page - 1) * limit)) {
    throw internal('Desplazamiento interno del reporte inválido');
  }
  return { from: noRange ? null : from, to: noRange ? null : to, page, limit };
}

/**
 * Construye la agregación de solo lectura del ranking.
 *
 * El `$sort` previo al `$group` hace determinista el snapshot representativo:
 * con `$last` se conserva el renglón de la venta más reciente dentro del
 * conjunto consultado; si dos ventas comparten `createdAt`, gana el mayor
 * `_id` de venta y, si una misma venta repite el producto, la mayor posición
 * de línea. Esa precisión de P09-06 no altera las métricas: `unitsSold` y
 * `grossLineAmountCents` suman **todas** las líneas del grupo.
 */
export function buildTopProductsPipeline({ from, to, page, limit }) {
  const match = { status: 'confirmed' };
  if (from && to) {
    match.createdAt = { $gte: from, $lt: to };
  }

  return [
    { $match: match },
    { $unwind: { path: '$items', includeArrayIndex: 'lineIndex' } },
    { $sort: { createdAt: 1, _id: 1, lineIndex: 1 } },
    {
      $group: {
        _id: '$items.productId',
        unitsSold: { $sum: '$items.quantity' },
        grossLineAmountCents: { $sum: '$items.subtotalCents' },
        name: { $last: '$items.name' },
        barcode: { $last: '$items.barcode' }
      }
    },
    {
      $facet: {
        ranking: [
          { $sort: { unitsSold: -1, _id: 1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit }
        ],
        total: [{ $count: 'total' }]
      }
    }
  ];
}

/**
 * Ranking histórico de productos vendidos. Solo lectura sobre `Sale`; la
 * paginación afecta a `items`, mientras `total` se calcula sobre el mismo
 * conjunto filtrado y agrupado, sin depender de la página solicitada.
 */
export function createReportTopProductsService({ SaleModel } = {}) {
  if (!SaleModel || typeof SaleModel.aggregate !== 'function') {
    throw new TypeError('createReportTopProductsService requiere SaleModel con aggregate');
  }

  async function getTopProductsReport(query) {
    const parsed = parseQuery(query);
    const pipeline = buildTopProductsPipeline(parsed);
    const result = (await SaleModel.aggregate(pipeline))?.[0];

    if (!result || !Array.isArray(result.ranking) || !Array.isArray(result.total)) {
      throw internal('Resultado del reporte inválido');
    }

    const total = safeInteger(result.total[0]?.total ?? 0, 'total');
    const totalPages = safeInteger(Math.ceil(total / parsed.limit), 'totalPages');
    const seen = new Set();

    const items = result.ranking.map((row) => {
      if (row?._id === undefined || row._id === null ||
          typeof row.name !== 'string' || row.name.length === 0 ||
          typeof row.barcode !== 'string' || row.barcode.length === 0) {
        throw internal('Producto del ranking inválido');
      }
      const productId = String(row._id);
      if (seen.has(productId)) {
        throw internal('Producto duplicado en el ranking');
      }
      seen.add(productId);
      return {
        productId,
        name: row.name,
        barcode: row.barcode,
        unitsSold: safeInteger(row.unitsSold, 'item.unitsSold'),
        grossLineAmountCents: safeInteger(row.grossLineAmountCents, 'item.grossLineAmountCents')
      };
    });

    if (items.length > parsed.limit || items.length > total) {
      throw internal('Paginación del ranking inválida');
    }

    return {
      items,
      page: parsed.page,
      limit: parsed.limit,
      total,
      totalPages
    };
  }

  return { getTopProductsReport };
}
