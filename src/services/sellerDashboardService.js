import mongoose from 'mongoose';

import { HttpError } from '../utils/httpError.js';
import { PUBLIC_PROJECTION, toPublicSale } from './saleListingService.js';

export const BUSINESS_TIME_ZONE = 'America/Argentina/Buenos_Aires';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const RECENT_LIMIT = 5;
const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});

/**
 * Construye el error interno (500) para datos de identidad o agregación inválidos.
 *
 * @param {string} message - Descripción del dato inválido.
 * @returns {HttpError} Error `INTERNAL_ERROR` listo para lanzarse.
 */
function internal(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

/**
 * ADR-038: `find()` castea strings a ObjectId por el esquema, pero una
 * agregación recibe el filtro crudo. Sin esta conversión `$match` compara un
 * string contra BSON ObjectId y no devuelve ninguna venta.
 *
 * @param {string} userId - Identificador del vendedor autenticado.
 * @returns {mongoose.Types.ObjectId} Identificador BSON listo para el `$match`.
 * @throws {HttpError} 500 si `userId` no es un ObjectId válido.
 */
function sellerObjectId(userId) {
  if (
    typeof userId !== 'string' ||
    !OBJECT_ID_PATTERN.test(userId) ||
    !mongoose.Types.ObjectId.isValid(userId)
  ) {
    throw internal('Identidad del vendedor no disponible');
  }
  return new mongoose.Types.ObjectId(userId);
}

/**
 * Descompone un instante en componentes de fecha y hora del formateador del
 * negocio, descartando los separadores literales.
 *
 * @param {number|Date} instant - Instante a descomponer.
 * @returns {object} Componentes numéricos (`year`, `month`, `day`, `hour`, etc.).
 */
function localParts(instant) {
  const parts = {};
  for (const part of formatter.formatToParts(new Date(instant))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return parts;
}

/**
 * Calcula el inicio del día local del negocio para un instante dado, usando el
 * desplazamiento horario que se deriva de los componentes de `Intl`.
 *
 * @param {number} instant - Instante en milisegundos desde el epoch.
 * @returns {number} Marca UTC del inicio del día local, en milisegundos.
 */
function startOfBusinessDay(instant) {
  const parts = localParts(instant);
  const utcGuess = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );
  const offset = utcGuess - Math.floor(instant / 1000) * 1000;
  return Date.UTC(parts.year, parts.month - 1, parts.day) - offset;
}

/**
 * Devuelve `[from, to)` para el día actual del negocio. El offset se deriva
 * de Intl en lugar de fijarse a mano; se usa el mediodía del día siguiente
 * para calcular `to` y no depender de cuánto dure un cambio de horario.
 *
 * @param {Date|number} [now] - Instante de referencia; por defecto, el momento actual.
 * @returns {{from: Date, to: Date, timezone: string}} Límites UTC del día y zona horaria aplicada.
 * @throws {HttpError} 500 si el instante o los límites calculados son inválidos.
 */
export function resolveArgentinaDay(now = new Date()) {
  const instant = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(instant)) {
    throw internal('Fecha actual inválida');
  }

  const from = startOfBusinessDay(instant);
  // 36 h desde el inicio local caen en el mediodía local del día siguiente.
  const to = startOfBusinessDay(from + DAY_MS + 12 * HOUR_MS);

  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from >= to) {
    throw internal('Límites del día inválidos');
  }

  return { from: new Date(from), to: new Date(to), timezone: BUSINESS_TIME_ZONE };
}

/**
 * Verifica que un valor agregado del Dashboard sea un entero no negativo.
 *
 * @param {*} value - Valor devuelto por la agregación.
 * @param {string} field - Campo de origen, usado en el mensaje de error.
 * @returns {number} El valor validado.
 * @throws {HttpError} 500 si no es entero seguro o es negativo.
 */
function nonNegativeInteger(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw internal(`Dato agregado inválido: ${field}`);
  }
  return value;
}

/**
 * Interpreta la faceta `summary` del Dashboard: sin ventas devuelve ceros y
 * con una sola fila valida sus importes.
 *
 * @param {Array} facet - Resultado de la faceta `summary`.
 * @returns {{salesCount: number, revenueCents: number}} Totales del día del vendedor.
 * @throws {HttpError} 500 si la faceta tiene una forma inesperada.
 */
function readSummary(facet) {
  if (!Array.isArray(facet)) {
    throw internal('Resumen del Dashboard inválido');
  }
  if (facet.length === 0) {
    return { salesCount: 0, revenueCents: 0 };
  }
  if (facet.length !== 1 || !facet[0] || typeof facet[0] !== 'object') {
    throw internal('Resumen del Dashboard inválido');
  }

  return {
    salesCount: nonNegativeInteger(facet[0].salesCount, 'salesCount'),
    revenueCents: nonNegativeInteger(facet[0].revenueCents, 'revenueCents')
  };
}

/**
 * Arma el servicio del Dashboard con el modelo de ventas inyectado, verificando
 * que pueda ejecutar agregaciones.
 *
 * @param {object} options - Dependencias del servicio.
 * @param {*} options.SaleModel - Modelo de ventas con soporte de `aggregate`.
 * @returns {{mine: Function}} Servicio listo para consultar el Dashboard.
 * @throws {TypeError} si falta `SaleModel.aggregate`.
 */
export function createSellerDashboardService({ SaleModel } = {}) {
  if (!SaleModel || typeof SaleModel.aggregate !== 'function') {
    throw new TypeError('createSellerDashboardService requiere SaleModel.aggregate');
  }

  /**
   * Obtiene el resumen del día del negocio para el vendedor autenticado y sus
   * ventas más recientes, devueltas en formato público.
   *
   * @param {object} [options] - Datos de la consulta.
   * @param {string} options.userId - Identificador del vendedor.
   * @param {Date|number} [options.now] - Instante de referencia para el día del negocio.
   * @returns {Promise<{summary: object, items: Array}>} Resumen diario y ventas recientes del vendedor.
   * @throws {HttpError} 500 si la identidad, la fecha o el resultado de la agregación son inválidos.
   */
  async function mine({ userId, now = new Date() } = {}) {
    const sellerId = sellerObjectId(userId);
    const { from, to, timezone } = resolveArgentinaDay(now);
    const pipeline = [
      { $match: { sellerId } },
      {
        $facet: {
          summary: [
            {
              $match: {
                status: 'confirmed',
                createdAt: { $gte: from, $lt: to }
              }
            },
            {
              $group: {
                _id: null,
                salesCount: { $sum: 1 },
                revenueCents: { $sum: '$totalCents' }
              }
            },
            { $project: { _id: 0, salesCount: 1, revenueCents: 1 } }
          ],
          items: [
            { $sort: { createdAt: -1, _id: -1 } },
            { $limit: RECENT_LIMIT },
            { $project: PUBLIC_PROJECTION }
          ]
        }
      }
    ];

    const rows = await SaleModel.aggregate(pipeline);
    if (!Array.isArray(rows) || rows.length > 1) {
      throw internal('Resultado del Dashboard inválido');
    }
    const facet = rows[0] ?? {};
    const items = facet.items;
    if (!Array.isArray(items)) {
      throw internal('Listado del Dashboard inválido');
    }

    return {
      summary: {
        ...readSummary(facet.summary),
        from: from.toISOString(),
        to: to.toISOString(),
        timezone
      },
      items: items.map(toPublicSale)
    };
  }

  return { mine };
}
