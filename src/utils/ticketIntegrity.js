import { HttpError, fieldError } from './httpError.js';
import {
  MAX_SALE_MONEY_CENTS,
  MAX_SALE_QUANTITY,
  SALES_DISCOUNT_TYPES,
  parseSalesDiscountPercentage
} from './salesMoney.js';

/**
 * Integridad de importes ya persistidos por 06 (corrección de I2).
 *
 * Las reglas son las mismas de `calculateSaleTotals`, pero no se recalcula
 * nada para sustituir valores históricos: solo se comprueba que lo almacenado
 * sea coherente. Un desajuste es un problema interno de datos, no una entrada
 * HTTP inválida, por eso el código es distinto de `VALIDATION_ERROR`.
 */
export class TicketDataIntegrityError extends HttpError {
  constructor(details) {
    super(500, 'TICKET_DATA_INTEGRITY_ERROR', 'Datos de venta inconsistentes', details);
    this.name = 'TicketDataIntegrityError';
  }
}

function isMoney(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_SALE_MONEY_CENTS;
}

function isQuantity(value) {
  return Number.isSafeInteger(value) && value >= 1 && value <= MAX_SALE_QUANTITY;
}

/**
 * @param {object} input valores ya validados como números finitos por el
 *   constructor de contenido.
 * @returns {{ items: object[], subtotalCents: number, discount: object, totalCents: number }}
 * @throws {TicketDataIntegrityError} si alguna invariante monetaria falla.
 */
export function checkTicketMoneyIntegrity({ items, discount, totalCents }) {
  const details = [];
  const add = (field, message) => details.push(fieldError(field, message));
  let subtotal = 0n;

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const prefix = `items[${index}]`;
    const quantityOk = isQuantity(item.quantity);
    const priceOk = isMoney(item.unitPriceCents);
    const subtotalOk = isMoney(item.subtotalCents);

    if (!quantityOk) {
      add(`${prefix}.quantity`, 'La cantidad persistida está fuera del rango permitido');
    }
    if (!priceOk) {
      add(`${prefix}.unitPriceCents`, 'El precio unitario persistido está fuera del rango permitido');
    }
    if (!subtotalOk) {
      add(`${prefix}.subtotalCents`, 'El subtotal persistido está fuera del rango permitido');
    }

    if (quantityOk && priceOk && subtotalOk) {
      const expected = BigInt(item.quantity) * BigInt(item.unitPriceCents);
      if (expected > BigInt(MAX_SALE_MONEY_CENTS)) {
        add(`${prefix}.subtotalCents`, 'El subtotal del renglón supera el límite permitido');
      } else if (BigInt(item.subtotalCents) !== expected) {
        add(
          `${prefix}.subtotalCents`,
          'La relación cantidad × precio no coincide con el subtotal persistido'
        );
      }
      subtotal += BigInt(item.subtotalCents);
    }
  }

  if (subtotal > BigInt(MAX_SALE_MONEY_CENTS)) {
    add('subtotalCents', 'La suma de subtotales supera el límite permitido');
  }

  const amountOk = isMoney(discount.amountCents);
  if (!SALES_DISCOUNT_TYPES.includes(discount.type)) {
    add('discount.type', 'El tipo de descuento persistido no es válido');
  }
  if (!amountOk) {
    add('discount.amountCents', 'El monto de descuento persistido está fuera del rango permitido');
  }

  let expectedAmount;
  if (discount.type === 'fixed') {
    if (!isMoney(discount.value)) {
      add('discount.value', 'El descuento fijo persistido está fuera del rango permitido');
    } else {
      expectedAmount = BigInt(discount.value);
    }
  } else if (discount.type === 'percentage') {
    const parseDetails = [];
    const centiseconds = parseSalesDiscountPercentage(discount.value, parseDetails);
    if (centiseconds === undefined) {
      add('discount.value', 'El porcentaje persistido no tiene una representación válida');
    } else {
      expectedAmount = (subtotal * BigInt(centiseconds) + 5000n) / 10000n;
    }
  }

  if (expectedAmount !== undefined && amountOk && expectedAmount !== BigInt(discount.amountCents)) {
    add('discount.amountCents', 'El monto no coincide con el descuento persistido');
  }
  if (amountOk && BigInt(discount.amountCents) > subtotal) {
    add('discount.amountCents', 'El descuento persistido supera el subtotal');
  }

  if (!isMoney(totalCents)) {
    add('totalCents', 'El total persistido está fuera del rango permitido');
  } else if (amountOk && BigInt(totalCents) !== subtotal - BigInt(discount.amountCents)) {
    add('totalCents', 'El total no coincide con el subtotal menos el descuento persistido');
  }

  if (details.length > 0) {
    throw new TicketDataIntegrityError(details);
  }

  return {
    items,
    subtotalCents: Number(subtotal),
    discount,
    totalCents
  };
}
