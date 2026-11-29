import mongoose from 'mongoose';

import {
  countCodePoints,
  isValidBarcode,
  normalizeBarcode,
  normalizeProductText
} from '../utils/productNormalize.js';

const { Schema } = mongoose;
const MAX_NAME_POINTS = 150;
const MAX_DESCRIPTION_POINTS = 500;
const MAX_COUNT = 999999999;

const safeInteger = {
  validator: Number.isSafeInteger,
  message: 'Debe ser un entero seguro'
};

const nullableSafeInteger = {
  /**
   * Acepta enteros seguros y también null o undefined.
   * Se usa en campos de precio opcionales donde "sin valor" es un estado válido.
   * @param {*} value Valor que Mongoose está validando.
   * @returns {boolean} true si el valor es entero seguro o está ausente.
   */
  validator(value) {
    return value === null || value === undefined || Number.isSafeInteger(value);
  },
  message: 'Debe ser un entero seguro o null'
};

const productSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      set: normalizeProductText,
      validate: {
        /**
         * Verifica que el nombre tenga entre 1 y 150 puntos de código Unicode.
         * Cuenta puntos de código para admitir caracteres compuestos sin error.
         * @param {string} value Nombre ya normalizado por el setter del path.
         * @returns {boolean} true si la longitud está dentro del rango permitido.
         */
        validator(value) {
          const length = countCodePoints(value);
          return length >= 1 && length <= MAX_NAME_POINTS;
        },
        message: `El nombre debe tener entre 1 y ${MAX_NAME_POINTS} puntos de código Unicode`
      }
    },
    description: {
      type: String,
      default: '',
      set: normalizeProductText,
      validate: [
        {
          /**
           * Comprueba que la descripción sea efectivamente una cadena de texto.
           * Es la primera de dos reglas; la segunda se ocupa de la longitud.
           * @param {*} value Valor que Mongoose está validando.
           * @returns {boolean} true si el valor es de tipo string.
           */
          validator(value) {
            return typeof value === 'string';
          },
          message: 'La descripción debe ser una cadena de texto'
        },
        {
          /**
           * Limita la descripción a 500 puntos de código Unicode.
           * Se aplica después de la comprobación de tipo, sobre la cadena ya normalizada.
           * @param {*} value Valor que Mongoose está validando.
           * @returns {boolean} true si es texto y no supera el máximo.
           */
          validator(value) {
            return typeof value === 'string' && countCodePoints(value) <= MAX_DESCRIPTION_POINTS;
          },
          message: `La descripción no puede superar ${MAX_DESCRIPTION_POINTS} puntos de código Unicode`
        }
      ]
    },
    // IMPORTANTE: `stock` no declara `min` a propósito: los movimientos de inventario
    // pueden dejar saldos negativos consentidos por ADR-036.
    // Sin esa holgura, Mongoose rechazaría ajustes que el negocio sí acepta.
    // ADR-036: el DTO de alta exige 0..999999999, pero el esquema persistido
    // no fija min para permitir saldos negativos de movimientos de 05.
    stock: { type: Number, required: true, default: 0, validate: safeInteger },
    // ADR-002 (parcial stock): revisión técnica para detectar variaciones de
    // stock confirmadas. No se expone, no se edita por endpoints comerciales y
    // no reemplaza a Product.version ni a la validez completa de preview de 06.
    stockRevision: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: safeInteger
    },
    minStock: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      max: MAX_COUNT,
      validate: safeInteger
    },
    // ADR-037: el código es opcional. El setter sigue normalizando antes de
    // validar; `null` representa la ausencia y la cadena vacía sigue inválida.
    barcode: {
      type: String,
      default: null,
      set: normalizeBarcode,
      validate: {
        /**
         * Acepta un código con formato válido o su ausencia explícita como null.
         * `null` representa "sin código" y la cadena vacía se considera inválida.
         * @param {*} value Valor normalizado por el setter de `barcode`.
         * @returns {boolean} true si es null o cumple el patrón de código.
         */
        validator(value) {
          return value === null || isValidBarcode(value);
        },
        message: 'El barcode debe tener 1..64 caracteres A-Z, 0-9, guion o guion bajo, o ser null'
      }
    },
    barcodeNormalized: { type: String, default: null },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', required: true, index: true },
    suppliers: [{ type: Schema.Types.ObjectId, ref: 'Supplier' }],
    primarySupplier: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null },
    pricingMode: { type: String, required: true, enum: ['CALCULATED', 'MANUAL'] },
    costPriceCents: {
      type: Number,
      default: null,
      min: 0,
      max: MAX_COUNT,
      validate: nullableSafeInteger
    },
    profitPercentage: { type: Number, default: null, min: 0, max: 1000 },
    profitPercentageScaled: { type: Number, default: undefined, validate: nullableSafeInteger },
    salePriceCents: {
      type: Number,
      required: true,
      min: 0,
      max: MAX_COUNT,
      validate: safeInteger
    },
    isActive: { type: Boolean, required: true, default: true },
    version: { type: Number, required: true, default: 1, min: 1, validate: safeInteger },
    // D1 (06-ventas): revisión técnica de precio, separada de `version` y de
    // `stockRevision`. Incrementa una vez por cambio efectivo de salePriceCents.
    priceRevision: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: safeInteger
    },
    pendingOrderGuardRevision: { type: Number, required: true, default: 0, validate: safeInteger }
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      /**
       * Arma el JSON del producto sin campos derivados ni de control interno.
       * Oculta el código normalizado, las revisiones de stock y precio y la
       * guarda de pedidos pendientes, que son detalles del motor.
       * @param {import('mongoose').Document} doc Documento original de Mongoose.
       * @param {Object} ret Representación plana que se va a serializar.
       * @returns {Object} La representación pública del producto.
       */
      transform(doc, ret) {
        ret.id = doc._id.toString();
        delete ret._id;
        delete ret.__v;
        delete ret.barcodeNormalized;
        delete ret.profitPercentageScaled;
        delete ret.pendingOrderGuardRevision;
        delete ret.stockRevision;
        delete ret.priceRevision;
        return ret;
      }
    }
  }
);

// ADR-037: la unicidad solo alcanza a los códigos informados. El índice lleva
// nombre explícito para que la migración pueda distinguirlo del índice global
// de ADR-030 sin `syncIndexes` ni borrados automáticos.
productSchema.index(
  { barcodeNormalized: 1 },
  {
    name: 'barcodeNormalized_partial_unique',
    unique: true,
    partialFilterExpression: { barcodeNormalized: { $type: 'string' } }
  }
);
productSchema.index({ isActive: 1, name: 1 });

// El campo derivado se recalcula en cada guardado de documento. Los servicios
// además lo envían explícitamente en findByIdAndUpdate, igual que en 03.
/**
 * Deriva `barcodeNormalized` desde `barcode` antes de validar el documento.
 * Guardar la forma normalizada permite buscar con un índice simple, y asignar
 * null cuando no hay código evita competir en el índice parcial único.
 * @returns {void} No devuelve valor; actualiza el documento mediante `this`.
 */
productSchema.pre('validate', function deriveBarcodeNormalized() {
  this.barcodeNormalized = typeof this.barcode === 'string'
    ? normalizeBarcode(this.barcode)
    : null;
});

export const ProductModel = mongoose.models.Product || mongoose.model('Product', productSchema);
