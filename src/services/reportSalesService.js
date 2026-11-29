import { HttpError } from '../utils/httpError.js';

const DAY_FORMAT = { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'UTC' } };

/**
 * Construye el error interno (500) para resultados de agregación inconsistentes.
 *
 * @param {string} message - Descripción del resultado inválido.
 * @returns {HttpError} Error `INTERNAL_ERROR` listo para lanzarse.
 */
function internal(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

/**
 * Valida que un valor proveniente de una agregación sea un entero no negativo.
 *
 * @param {*} value - Valor agregado por MongoDB.
 * @param {string} field - Campo de origen, usado en el mensaje de error.
 * @returns {number} El valor validado.
 * @throws {HttpError} 500 si el valor no es entero seguro o es negativo.
 */
function safeInteger(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw internal(`Dato agregado inválido: ${field}`);
  }
  return value;
}

/**
 * Verifica que el rango de fechas y la paginación internos sean utilizables.
 *
 * @param {object} [query] - Parámetros ya normalizados por el validador HTTP.
 * @returns {{from: Date, to: Date, fromLabel: *, toLabel: *, page: number, limit: number}} Rango y paginación validados, con sus etiquetas originales.
 * @throws {HttpError} 500 si fechas, página o límite son inválidos.
 */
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

/**
 * Construye la agregación de ventas confirmadas del rango con cuatro facetas:
 * resumen global, totales diarios, cantidad de días y días paginados.
 * Todas comparten el mismo `$match` inicial.
 *
 * @param {object} options - Parámetros internos validados.
 * @param {Date} options.from - Límite inferior inclusivo del rango.
 * @param {Date} options.to - Límite superior exclusivo del rango.
 * @param {number} options.page - Página solicitada.
 * @param {number} options.limit - Cantidad de días por página.
 * @returns {Array<object>} Etapas de la agregación de MongoDB.
 */
function buildPipeline({ from, to, page, limit }) {
  // Las cuatro facetas comparten exactamente el mismo `$match` inicial.
  // IMPORTANTE: los importes se suman desde `totalCents`, guardado en cada
  // venta confirmada. No se recalculan con precios actuales: un cambio en el
  // catálogo o en la configuración no debe alterar las ventas históricas.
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
 *
 * @param {object} options - Dependencias del servicio.
 * @param {*} options.SaleModel - Modelo de ventas con soporte de `aggregate`.
 * @returns {{getSalesReport: Function}} Servicio de consulta del reporte.
 * @throws {TypeError} si `SaleModel` no puede agregar.
 */
export function createReportSalesService({ SaleModel } = {}) {
  if (!SaleModel || typeof SaleModel.aggregate !== 'function') {
    throw new TypeError('createReportSalesService requiere SaleModel con aggregate');
  }

  /**
   * Ejecuta la agregación, comprueba que el resumen global coincida con la suma
   * de los totales diarios y pagina solo las filas de días.
   *
   * @param {object} query - Parámetros internos ya validados.
   * @returns {Promise<{summary: object, items: Array, page: number, limit: number, total: number, totalPages: number}>} Reporte de ventas del rango.
   * @throws {HttpError} 500 si la agregación devuelve datos inválidos o incoherentes.
   */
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
