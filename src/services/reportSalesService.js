import { HttpError } from '../utils/httpError.js';

const DAY_FORMAT = { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'UTC' } };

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
  const { from, to, fromLabel, toLabel, page, limit } = query ?? {};
  if (
    !(from instanceof Date) ||
    !(to instanceof Date) ||
    Number.isNaN(from.getTime()) ||
    Number.isNaN(to.getTime()) ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    throw internal('Parámetros internos del reporte inválidos');
  }
  return { from, to, fromLabel, toLabel, page, limit };
}

function buildPipeline({ from, to, page, limit }) {
  // Las cuatro facetas comparten exactamente el mismo `$match` inicial.
  return [
    {
      $match: {
        status: 'confirmed',
        createdAt: { $gte: from, $lt: to }
      }
    },
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              salesCount: { $sum: 1 },
              revenueCents: { $sum: '$totalCents' }
            }
          }
        ],
        dailyTotals: [
          {
            $group: {
              _id: DAY_FORMAT,
              salesCount: { $sum: 1 },
              revenueCents: { $sum: '$totalCents' }
            }
          },
          {
            $group: {
              _id: null,
              salesCount: { $sum: '$salesCount' },
              revenueCents: { $sum: '$revenueCents' }
            }
          }
        ],
        total: [{ $group: { _id: DAY_FORMAT } }, { $count: 'total' }],
        days: [
          {
            $group: {
              _id: DAY_FORMAT,
              salesCount: { $sum: 1 },
              revenueCents: { $sum: '$totalCents' }
            }
          },
          { $sort: { _id: 1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit }
        ]
      }
    }
  ];
}

/**
 * Reporte de ventas de solo lectura. La paginación afecta solo a `items`:
 * `summary` y `total` se calculan sobre todas las ventas confirmadas del rango.
 */
export function createReportSalesService({ SaleModel } = {}) {
  if (!SaleModel || typeof SaleModel.aggregate !== 'function') {
    throw new TypeError('createReportSalesService requiere SaleModel con aggregate');
  }

  async function getSalesReport(query) {
    const parsed = parseQuery(query);
    const pipeline = buildPipeline(parsed);
    const result = (await SaleModel.aggregate(pipeline))?.[0];

    if (!result || !Array.isArray(result.summary) || !Array.isArray(result.dailyTotals) ||
        !Array.isArray(result.total) || !Array.isArray(result.days)) {
      throw internal('Resultado del reporte inválido');
    }

    const summaryRow = result.summary[0] ?? { salesCount: 0, revenueCents: 0 };
    const dailyRow = result.dailyTotals[0] ?? { salesCount: 0, revenueCents: 0 };
    const salesCount = safeInteger(summaryRow.salesCount, 'summary.salesCount');
    const revenueCents = safeInteger(summaryRow.revenueCents, 'summary.revenueCents');

    // Coherencia entre el resumen global y la suma de las agrupaciones diarias.
    if (
      safeInteger(dailyRow.salesCount, 'daily.salesCount') !== salesCount ||
      safeInteger(dailyRow.revenueCents, 'daily.revenueCents') !== revenueCents
    ) {
      throw internal('El resumen no coincide con las agrupaciones diarias');
    }

    const total = safeInteger(result.total[0]?.total ?? 0, 'total');
    const totalPages = safeInteger(Math.ceil(total / parsed.limit), 'totalPages');

    const items = result.days.map((row) => {
      if (typeof row?._id !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row._id)) {
        throw internal('Día del reporte inválido');
      }
      return {
        date: row._id,
        salesCount: safeInteger(row.salesCount, 'day.salesCount'),
        revenueCents: safeInteger(row.revenueCents, 'day.revenueCents')
      };
    });

    return {
      summary: {
        from: parsed.fromLabel ?? parsed.from.toISOString(),
        to: parsed.toLabel ?? parsed.to.toISOString(),
        salesCount,
        revenueCents
      },
      items,
      page: parsed.page,
      limit: parsed.limit,
      total,
      totalPages
    };
  }

  return { getSalesReport };
}
