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
          validator(value) {
            return typeof value === 'string';
          },
          message: 'La descripción debe ser una cadena de texto'
        },
        {
          validator(value) {
            return typeof value === 'string' && countCodePoints(value) <= MAX_DESCRIPTION_POINTS;
          },
          message: `La descripción no puede superar ${MAX_DESCRIPTION_POINTS} puntos de código Unicode`
        }
      ]
    },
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
    // El setter normaliza antes de validar: se reutiliza isValidBarcode de
    // ADR-030 para no duplicar ni contradecir product.validator.js.
    barcode: {
      type: String,
      required: true,
      set: normalizeBarcode,
      validate: {
        validator: isValidBarcode,
        message: 'El barcode debe tener 1..64 caracteres A-Z, 0-9, guion o guion bajo'
      }
    },
    barcodeNormalized: { type: String, required: true },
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

productSchema.index({ barcodeNormalized: 1 }, { unique: true });
productSchema.index({ isActive: 1, name: 1 });

// El campo derivado se recalcula en cada guardado de documento. Los servicios
// además lo envían explícitamente en findByIdAndUpdate, igual que en 03.
productSchema.pre('validate', function deriveBarcodeNormalized() {
  if (typeof this.barcode === 'string') {
    this.barcodeNormalized = normalizeBarcode(this.barcode);
  }
});

export const ProductModel = mongoose.models.Product || mongoose.model('Product', productSchema);
