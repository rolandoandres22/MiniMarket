import { HttpError, conflict, forbidden, notFound } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { validateObjectId } from '../validators/product.validator.js';

/**
 * Cancelación de ventas (I5). Comparte `withTransaction` sin modificarlo: la
 * transición condicional, la relectura y la compensación ocurren en la misma
 * sesión. Cada reintento vuelve a leer estado, permisos y deltas.
 */

const TRANSACTION_OPTIONS = { translateWriteConflict: true };
const ALREADY_CANCELLED = 'La venta ya fue cancelada';

/**
 * Vincula una consulta Mongoose a la sesión de la transacción cuando esta
 * existe, para que la lectura vea el estado coherente con la escritura.
 * @param {Query} query consulta a ajustar.
 * @param {object} [session] sesión Mongoose opcional.
 * @returns {Query} la consulta ya sesionada o la original si no hay sesión.
 */
function sessionize(query, session) {
  if (session && typeof query?.session === 'function') {
    return query.session(session);
  }
  return query;
}

/**
 * Lee un campo de un documento Mongoose mediante `get` o de un objeto plano,
 * para tratar por igual documentos completos y resultados ya serializados.
 * @param {object} document documento o objeto del que se lee el campo.
 * @param {string} name nombre del campo.
 * @returns {*} el valor del campo o `undefined` si no está.
 */
function readField(document, name) {
  if (document && typeof document.get === 'function') {
    return document.get(name);
  }
  return document?.[name];
}

/**
 * Convierte un documento de venta en un objeto JSON plano, sin métodos ni
 * referencias internas del modelo, para usarlo como cuerpo de respuesta.
 * @param {object} document venta obtenida del repositorio.
 * @returns {object} copia serializable de la venta.
 */
function toBody(document) {
  const value = typeof document?.toJSON === 'function' ? document.toJSON() : document;
  return JSON.parse(JSON.stringify(value));
}

/**
 * Crea un error HTTP 500 con código `INTERNAL_ERROR` para datos históricos
 * inválidos o resultados dudosos de la cancelación.
 * @param {string} message detalle del error interno.
 * @returns {HttpError} el error listo para propagar.
 */
function internal(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

/**
 * Reconoce una etiqueta de error de MongoDB en `errorLabels` o mediante
 * `hasErrorLabel`, para distinguir fallos dudosos de otros errores.
 * @param {Error} error error capturado durante la cancelación.
 * @param {string} label etiqueta buscada, por ejemplo `UnknownTransactionCommitResult`.
 * @returns {boolean} `true` si el error trae esa etiqueta.
 */
function hasLabel(error, label) {
  return (
    (Array.isArray(error?.errorLabels) && error.errorLabels.includes(label)) ||
    (typeof error?.hasErrorLabel === 'function' && error.hasErrorLabel(label))
  );
}

/**
 * Construye el servicio de cancelación con el modelo de ventas, el servicio de
 * inventario y la conexión; valida esas dependencias antes de exponerlo.
 * @param {object} [options] dependencias del servicio.
 * @param {object} options.SaleModel modelo donde se lee y actualiza la venta.
 * @param {object} options.inventoryService servicio que revierte las variaciones de stock.
 * @param {object} options.connection conexión usada para iniciar transacciones.
 * @param {Function|number} [options.now] reloj inyectado; por defecto `Date.now`.
 * @returns {{cancel: Function, getById: Function}} servicio con ambas operaciones.
 * @throws {TypeError} si falta algún modelo, servicio o la conexión.
 */
export function createSaleCancellationService({
  SaleModel,
  inventoryService,
  connection,
  now = Date.now
} = {}) {
  if (!SaleModel || !inventoryService || !connection) {
    throw new TypeError('createSaleCancellationService requiere SaleModel, inventoryService y connection');
  }

  /**
   * Valida los ObjectId de la venta y del usuario y acumula los errores de
   * campo antes de devolver los identificadores ya normalizados.
   * @param {object} options identificadores recibidos.
   * @param {string} options.saleId identificador de la venta.
   * @param {string} options.userId identificador del solicitante.
   * @returns {{validSaleId: string, validUserId: string}} ids validados.
   * @throws {HttpError} si alguno de los dos no es un ObjectId válido (400).
   */
  function normalizeIds({ saleId, userId }) {
    const details = [];
    const validSaleId = validateObjectId(saleId, 'saleId', details);
    const validUserId = validateObjectId(userId, 'userId', details);
    if (details.length > 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Datos inválidos', details);
    }
    return { validSaleId, validUserId };
  }

  /**
   * Comprueba que el rol `admin` pueda actuar sobre cualquier venta y que un
   * `seller` solo acceda a la suya, comparando ids en minúsculas.
   * @param {object} sale venta leída del repositorio.
   * @param {object} options identidad del solicitante.
   * @param {string} options.userId identificador validado del usuario.
   * @param {string} options.role rol `admin` o `seller`.
   * @returns {void}
   * @throws {HttpError} si un seller intenta actuar sobre venta ajena (403).
   */
  function assertPermission(sale, { userId, role }) {
    const sellerId = readField(sale, 'sellerId');
    if (role !== 'admin' && String(sellerId ?? '').toLowerCase() !== userId.toLowerCase()) {
      throw forbidden('No puede cancelar la venta de otro vendedor');
    }
  }

  /**
   * Busca una venta por id y, si se entrega una sesión, hace la lectura dentro
   * de la transacción para decidir con datos frescos.
   * @param {string} saleId identificador validado de la venta.
   * @param {object} [session] sesión Mongoose opcional.
   * @returns {Promise<object|null>} la venta o `null` si no existe.
   */
  async function readSale(saleId, session) {
    return sessionize(SaleModel.findOne({ _id: saleId }), session);
  }

  /**
   * Devuelve una venta en formato de respuesta, validando ids y permisos del
   * consultor antes de exponer el documento.
   * @param {object} [options] datos de la consulta.
   * @param {string} options.saleId identificador de la venta.
   * @param {string} options.userId identificador del consultor.
   * @param {string} options.role rol del consultor.
   * @returns {Promise<object>} la venta serializada.
   * @throws {HttpError} si los ids son inválidos (400), la venta no existe
   * (404) o el consultor no tiene permiso (403).
   */
  async function getById({ saleId, userId, role } = {}) {
    const { validSaleId, validUserId } = normalizeIds({ saleId, userId });
    const sale = await readSale(validSaleId);
    if (!sale) throw notFound('Venta no encontrada');
    assertPermission(sale, { userId: validUserId, role });
    return toBody(sale);
  }

  /**
   * Valida ids y motivo y ejecuta en una transacción la transición condicional
   * de la venta a `cancelled` junto con la devolución de stock; los reintentos
   * recalculan estado, permisos y deltas desde cero.
   * @param {object} [options] datos de la cancelación.
   * @param {string} options.saleId venta a cancelar.
   * @param {string} options.reason motivo obligatorio de la cancelación.
   * @param {string} options.userId usuario que cancela.
   * @param {string} options.role rol `admin` o `seller`.
   * @param {string} [options.requestId] identificador de la solicitud, si llegó.
   * @returns {Promise<object>} la venta cancelada ya serializada.
   * @throws {HttpError} si los datos son inválidos (400), no hay permiso (403),
   * la venta no existe (404), ya fue cancelada (409), el histórico es inválido
   * o el resultado de la cancelación no se pudo confirmar (500).
   */
  async function cancel({ saleId, reason, userId, role, requestId } = {}) {
    const { validSaleId, validUserId } = normalizeIds({ saleId, userId });
    if (typeof reason !== 'string' || reason.trim().length === 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Datos inválidos', [
        { field: 'reason', message: 'El motivo es obligatorio' }
      ]);
    }

    /**
     * Relee la venta en la sesión, comprueba permisos y estado, deriva los
     * deltas de los renglones históricos, marca la cancelación con condición
     * optimista y aplica la devolución de inventario en la misma transacción.
     * @param {object} session sesión Mongoose de la transacción.
     * @returns {Promise<object>} la venta cancelada en forma de cuerpo JSON.
     * @throws {HttpError} si no existe (404), no hay permiso (403), el estado
     * no es `confirmed` (409) o un renglón histórico es inválido (500).
     */
    const runInSession = async (session) => {
      // Lectura fresh en cada intento: estado, permisos y deltas se recalculan.
      const sale = await readSale(validSaleId, session);
      if (!sale) throw notFound('Venta no encontrada');
      assertPermission(sale, { userId: validUserId, role });

      if (readField(sale, 'status') !== 'confirmed') {
        throw conflict(ALREADY_CANCELLED);
      }

      // Se usan las cantidades históricas de Sale.items; nunca previousStock,
      // el catálogo vigente ni importes recalculados. Los ObjectId embebidos
      // se convierten a la representación canónica que espera el inventario.
      const deltas = (readField(sale, 'items') ?? []).map((item, index) => {
        const productId = String(readField(item, 'productId') ?? item?.productId ?? '').toLowerCase();
        const quantity = readField(item, 'quantity') ?? item?.quantity;
        if (!/^[0-9a-f]{24}$/.test(productId) || !Number.isSafeInteger(quantity) || quantity < 1) {
          throw internal(`Renglón histórico inválido en la venta: items[${index}]`);
        }
        return { productId, quantity };
      });

      const updated = await SaleModel.findOneAndUpdate(
        { _id: validSaleId, status: 'confirmed' },
        {
          $set: {
            status: 'cancelled',
            cancellation: {
              userId: validUserId,
              at: typeof now === 'function' ? now() : now,
              reason: reason.trim(),
              deltas,
              ...(requestId === undefined ? {} : { requestId: String(requestId) })
            }
          }
        },
        { new: true, session }
      );

      if (!updated) {
        // La condición no coincidió dentro de la transacción: se relee en la
        // misma sesión para distinguir venta inexistente de doble cancelación.
        const current = await readSale(validSaleId, session);
        if (!current) throw notFound('Venta no encontrada');
        throw conflict(ALREADY_CANCELLED);
      }

      // IMPORTANTE: la cancelación revierte el stock en la misma transacción que
      // marca la venta como cancelada; si el movimiento falla se aborta todo y
      // no queda una venta cancelada sin su devolución de inventario.
      await inventoryService.applyStockVariations({
        variations: deltas.map(({ productId, quantity }) => ({
          productId,
          quantityChange: quantity
        })),
        userId: validUserId,
        originRef: `sales.cancel:${validSaleId}`,
        movementType: 'saleCancellation',
        session
      });

      return toBody(updated);
    };

    // IMPORTANTE: los WriteConflict se reintentan dentro de withTransaction y
    // cada intento vuelve a leer estado, permisos y deltas de la venta; ante un
    // commit dudoso se indica cómo reconciliar, nunca se reenvía la cancelación.
    try {
      return await withTransaction(connection, runInSession, TRANSACTION_OPTIONS);
    } catch (error) {
      if (hasLabel(error, 'UnknownTransactionCommitResult')) {
        // No se reejecuta: el resultado puede estar confirmado aunque no sea
        // observable. El GET solo sirve para reconciliar, nunca como replay.
        throw new HttpError(
          500,
          'INTERNAL_ERROR',
          `No se pudo confirmar el estado de la cancelación. Consulte GET /api/sales/${validSaleId} para reconciliar la venta; no reenvíe esta cancelación`
        );
      }
      // WriteConflict se traduce dentro de withTransaction solo cuando está
      // identificado con certeza; cualquier otra falla conserva su código.
      throw error;
    }
  }

  return { cancel, getById };
}
