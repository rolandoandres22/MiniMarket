import { fieldError, validationError } from './httpError.js';
import { MAX_MONEY_CENTS } from './productPricing.js';
import { expandDecimalExponential } from './productPercentage.js';

// IMPORTANTE: todos los importes son centavos enteros y la aritmética usa BigInt.
// El único redondeo es half-up (`+5000n`) del descuento porcentual.
// Así el total no cambia por artefactos del punto flotante entre reintentos.
/**
 * Calculadora monetaria de ventas (I1.10/I1.11, diseño §6).
 * Toda la aritmética intermedia es BigInt; el único half-up es el `+5000n`
 * del descuento porcentual. Las funciones son puras: acumulan detalles y
 * devuelven `undefined` cuando alguna entrada o importe intermedio es inválido.
 */

export const MAX_SALE_MONEY_CENTS = MAX_MONEY_CENTS;
export const MAX_SALE_QUANTITY = 999999999;
export const SALES_DISCOUNT_TYPES = Object.freeze(['fixed', 'percentage']);

/**
 * Comprueba que un valor sea un entero seguro dentro de un rango cerrado.
 *
 * @param {*} value - Valor que se quiere comprobar.
 * @param {number} min - Límite inferior inclusive.
 * @param {number} max - Límite superior inclusive.
 * @returns {boolean} true si el valor cumple ambos límites.
 */
function isSafeBetween(value, min, max) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

/**
 * Convierte un porcentaje de descuento 0..100 con hasta dos decimales a
 * centésimas de punto porcentual (`P = value × 100`) sin punto flotante.
 *
 * @param {*} value - Porcentaje entre 0 y 100 con hasta dos decimales.
 * @param {Array} [details=[]] - Arreglo donde se acumulan los errores de campo.
 * @param {string} [field='discount.value'] - Nombre del campo informado.
 * @returns {number|undefined} Centésimas del porcentaje o undefined si es inválido.
 */
export function parseSalesDiscountPercentage(value, details = [], field = 'discount.value') {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    details.push(fieldError(field, 'El porcentaje de descuento debe ser un número JSON finito'));
    return undefined;
  }

  const decimal = expandDecimalExponential(value);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(decimal);
  if (!match) {
    details.push(fieldError(field, 'El porcentaje de descuento no tiene una representación decimal válida'));
    return undefined;
  }

  const fraction = match[2] || '';
  if (fraction.length > 2) {
    details.push(fieldError(field, 'El descuento admite como máximo dos decimales'));
    return undefined;
  }

  const centiseconds = BigInt(match[1]) * 100n + BigInt((fraction + '00').slice(0, 2));
  if (centiseconds > 10000n) {
    details.push(fieldError(field, 'El descuento porcentual debe estar entre 0 y 100'));
    return undefined;
  }

  return Number(centiseconds);
}

/**
 * Calcula subtotales, descuento y total. Valida cada importe intermedio antes
 * de convertirlo a Number: un descuento grande no puede ocultar un subtotal
 * fuera de rango (R06-S03).
 *
 * @param {Array} items - Renglones con quantity y unitPriceCents.
 * @param {Object} discount - Descuento de tipo fixed o percentage.
 * @param {Array} [details=[]] - Arreglo donde se acumulan errores por campo.
 * @returns {Object|undefined} Importes calculados en centavos o undefined si hay errores.
 */
export function calculateSaleTotals({ items, discount }, details = []) {
  if (!Array.isArray(items) || items.length === 0) {
    details.push(fieldError('items', 'La venta debe tener al menos un renglón'));
    return undefined;
  }

  const normalizedItems = [];
  let subtotalTotal = 0n;

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const prefix = `items[${index}]`;

    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      details.push(fieldError(prefix, 'El renglón debe ser un objeto'));
      continue;
    }

    const quantityOk = isSafeBetween(item.quantity, 1, MAX_SALE_QUANTITY);
    if (!quantityOk) {
      details.push(
        fieldError(`${prefix}.quantity`, `Debe ser un entero seguro entre 1 y ${MAX_SALE_QUANTITY}`)
      );
    }

    const priceOk = isSafeBetween(item.unitPriceCents, 0, MAX_SALE_MONEY_CENTS);
    if (!priceOk) {
      details.push(
        fieldError(
          `${prefix}.unitPriceCents`,
          `Debe ser un entero seguro entre 0 y ${MAX_SALE_MONEY_CENTS}`
        )
      );
    }

    if (!quantityOk || !priceOk) {
      continue;
    }

    const subtotal = BigInt(item.unitPriceCents) * BigInt(item.quantity);
    if (subtotal > BigInt(MAX_SALE_MONEY_CENTS)) {
      details.push(
        fieldError(
          `${prefix}.subtotalCents`,
          `El subtotal del renglón supera ${MAX_SALE_MONEY_CENTS} centavos`
        )
      );
      continue;
    }

    subtotalTotal += subtotal;
    if (subtotalTotal > BigInt(MAX_SALE_MONEY_CENTS)) {
      details.push(
        fieldError(
          'subtotalTotalCents',
          `El subtotal total supera ${MAX_SALE_MONEY_CENTS} centavos`
        )
      );
      continue;
    }

    normalizedItems.push({ ...item, subtotalCents: Number(subtotal) });
  }

  if (!discount || typeof discount !== 'object' || Array.isArray(discount)) {
    details.push(fieldError('discount', 'El descuento debe ser un objeto'));
    return undefined;
  }

  if (!SALES_DISCOUNT_TYPES.includes(discount.type)) {
    details.push(fieldError('discount.type', 'Tipo de descuento no válido'));
    return undefined;
  }

  let amount;
  if (discount.type === 'fixed') {
    if (!isSafeBetween(discount.value, 0, MAX_SALE_MONEY_CENTS)) {
      details.push(
        fieldError(
          'discount.value',
          `El descuento fijo debe ser un entero seguro entre 0 y ${MAX_SALE_MONEY_CENTS}`
        )
      );
      return undefined;
    }
    amount = BigInt(discount.value);
  } else {
    const centiseconds = parseSalesDiscountPercentage(discount.value, details);
    if (centiseconds === undefined) {
      return undefined;
    }
    amount = (subtotalTotal * BigInt(centiseconds) + 5000n) / 10000n;
  }

  if (amount > BigInt(MAX_SALE_MONEY_CENTS)) {
    details.push(fieldError('discount', 'El monto de descuento supera el límite permitido'));
    return undefined;
  }

  if (amount > subtotalTotal) {
    details.push(fieldError('discount', 'El descuento no puede superar el subtotal total'));
    return undefined;
  }

  const total = subtotalTotal - amount;
  if (total > BigInt(MAX_SALE_MONEY_CENTS)) {
    details.push(fieldError('totalCents', 'El total supera el límite permitido'));
    return undefined;
  }

  if (details.length > 0) {
    return undefined;
  }

  return {
    items: normalizedItems,
    subtotalTotalCents: Number(subtotalTotal),
    discount: { type: discount.type, value: discount.value, amountCents: Number(amount) },
    totalCents: Number(total)
  };
}

/**
 * Variante lanzadora, con el sobre uniforme de ADR-008.
 *
 * @param {Object} dto - Datos de la venta con items y discount.
 * @returns {Object} Importes calculados en centavos.
 * @throws {HttpError} Error 400 si los datos o los importes son inválidos.
 */
export function calculateSaleTotalsOrThrow(dto) {
  const details = [];
  const result = calculateSaleTotals(dto, details);
  if (details.length > 0) {
    throw validationError(details);
  }
  return result;
}
