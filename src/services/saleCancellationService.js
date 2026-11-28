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

function sessionize(query, session) {
  if (session && typeof query?.session === 'function') {
    return query.session(session);
  }
  return query;
}

function readField(document, name) {
  if (document && typeof document.get === 'function') {
    return document.get(name);
  }
  return document?.[name];
}

function toBody(document) {
  const value = typeof document?.toJSON === 'function' ? document.toJSON() : document;
  return JSON.parse(JSON.stringify(value));
}

function internal(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

function hasLabel(error, label) {
  return (
    (Array.isArray(error?.errorLabels) && error.errorLabels.includes(label)) ||
    (typeof error?.hasErrorLabel === 'function' && error.hasErrorLabel(label))
  );
}

export function createSaleCancellationService({
  SaleModel,
  inventoryService,
  connection,
  now = Date.now
} = {}) {
  if (!SaleModel || !inventoryService || !connection) {
    throw new TypeError('createSaleCancellationService requiere SaleModel, inventoryService y connection');
  }

  function normalizeIds({ saleId, userId }) {
    const details = [];
    const validSaleId = validateObjectId(saleId, 'saleId', details);
    const validUserId = validateObjectId(userId, 'userId', details);
    if (details.length > 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Datos inválidos', details);
    }
    return { validSaleId, validUserId };
  }

  function assertPermission(sale, { userId, role }) {
    const sellerId = readField(sale, 'sellerId');
    if (role !== 'admin' && String(sellerId ?? '').toLowerCase() !== userId.toLowerCase()) {
      throw forbidden('No puede cancelar la venta de otro vendedor');
    }
  }

  async function readSale(saleId, session) {
    return sessionize(SaleModel.findOne({ _id: saleId }), session);
  }

  async function getById({ saleId, userId, role } = {}) {
    const { validSaleId, validUserId } = normalizeIds({ saleId, userId });
    const sale = await readSale(validSaleId);
    if (!sale) throw notFound('Venta no encontrada');
    assertPermission(sale, { userId: validUserId, role });
    return toBody(sale);
  }

  async function cancel({ saleId, reason, userId, role, requestId } = {}) {
    const { validSaleId, validUserId } = normalizeIds({ saleId, userId });
    if (typeof reason !== 'string' || reason.trim().length === 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Datos inválidos', [
        { field: 'reason', message: 'El motivo es obligatorio' }
      ]);
    }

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
