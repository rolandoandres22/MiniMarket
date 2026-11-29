import { HttpError } from '../utils/httpError.js';
import { MAX_RANGE_MS } from '../validators/report.validator.js';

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
 * ADR-037: los snapshots sin código llegan como null y se devuelven así.
 * Una cadena vacía, en cambio, indica un dato inválido en el ranking.
 *
 * @param {*} value - Código de barras guardado en el snapshot de venta.
 * @returns {string|null} El código original, o `null` cuando no está definido.
 * @throws {HttpError} 500 si el valor no es cadena o es una cadena vacía.
 */
function safeBarcode(value) {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string' || value.length === 0) {
    throw internal('Producto del ranking inválido');
  }
  return value;
}

/**
 * Interpreta los parámetros internos del ranking: exige un rango de fechas
 * completo y acotado o su ausencia total, además de una paginación válida.
 *
 * @param {object} [query] - Parámetros ya normalizados por el validador HTTP.
 * @returns {{from: Date|null, to: Date|null, page: number, limit: number}} Rango (o `null`) y paginación validados.
 * @throws {HttpError} 500 si el rango es parcial, demasiado amplio o la paginación es inválida.
 */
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
 *
 * @param {object} options - Parámetros internos validados.
 * @param {Date|null} options.from - Límite inferior inclusivo, o `null` para todo el histórico.
 * @param {Date|null} options.to - Límite superior exclusivo, o `null` para todo el histórico.
 * @param {number} options.page - Página solicitada.
 * @param {number} options.limit - Cantidad de filas por página.
 * @returns {Array<object>} Etapas de la agregación de MongoDB.
 */
export function buildTopProductsPipeline({ from, to, page, limit }) {
  // IMPORTANTE: el ranking se calcula con los renglones guardados en cada venta,
  // no con el catálogo actual. Así un cambio de precio o nombre no reescribe el
  // histórico; `$last` solo elige la etiqueta del snapshot representativo.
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
 *
 * @param {object} options - Dependencias del servicio.
 * @param {*} options.SaleModel - Modelo de ventas con soporte de `aggregate`.
 * @returns {{getTopProductsReport: Function}} Servicio de consulta del ranking.
 * @throws {TypeError} si `SaleModel` no puede agregar.
 */
export function createReportTopProductsService({ SaleModel } = {}) {
  if (!SaleModel || typeof SaleModel.aggregate !== 'function') {
    throw new TypeError('createReportTopProductsService requiere SaleModel con aggregate');
  }

  /**
   * Ejecuta la agregación, valida cada fila del ranking (incluido su código de
   * barras) y devuelve la página pedida junto al total de productos agrupados.
   *
   * @param {object} query - Parámetros internos ya validados.
   * @returns {Promise<{items: Array, page: number, limit: number, total: number, totalPages: number}>} Ranking paginado.
   * @throws {HttpError} 500 si la agregación o sus filas son inválidas.
   */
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
          typeof row.name !== 'string' || row.name.length === 0) {
        throw internal('Producto del ranking inválido');
      }
      const barcode = safeBarcode(row.barcode);
      const productId = String(row._id);
      if (seen.has(productId)) {
        throw internal('Producto duplicado en el ranking');
      }
      seen.add(productId);
      return {
        productId,
        name: row.name,
        barcode,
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
