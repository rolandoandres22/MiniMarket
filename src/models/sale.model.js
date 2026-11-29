import mongoose from 'mongoose';

const { Schema } = mongoose;
const MAX_COUNT = 999999999;

const safeInteger = {
  validator: Number.isSafeInteger,
  message: 'Debe ser un entero seguro'
};

const positiveCount = {
  /**
   * Acepta cantidades enteras seguras entre 1 y el máximo admitido por el negocio.
   * Se usa tanto en los renglones de venta como en los deltas de cancelación.
   * @param {*} value Valor que Mongoose está validando.
   * @returns {boolean} true si la cantidad es un entero positivo permitido.
   */
  validator(value) {
    return Number.isSafeInteger(value) && value >= 1 && value <= MAX_COUNT;
  },
  message: `Debe ser un entero seguro entre 1 y ${MAX_COUNT}`
};

/**
 * Define un path monetario como entero en centavos dentro del rango permitido.
 * Centralizar la definición evita repetir la misma regla en totales y subtotales.
 * @returns {Object} Configuración de campo lista para Mongoose.
 */
function moneyCents() {
  return {
    type: Number,
    required: true,
    min: 0,
    max: MAX_COUNT,
    validate: safeInteger
  };
}

// IMPORTANTE: renglones, descuento y snapshot del negocio se copian al vender en
// lugar de referenciar el catálogo, para que cambios futuros no alteren la venta
// histórica. `acceptedNegativeStock` deja constancia de los saldos negativos.
/** Renglón embebido: snapshot de producto, sin referencia mutable al catálogo. */
const saleItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    name: { type: String, required: true },
    // ADR-037: snapshot histórico; los productos sin código se venden con
    // `barcode: null`. Los strings ya persistidos se conservan sin normalizar.
    barcode: { type: String, default: null },
    quantity: { type: Number, required: true, validate: positiveCount },
    unitPriceCents: moneyCents(),
    subtotalCents: moneyCents()
  },
  { _id: false }
);

const discountSchema = new Schema(
  {
    type: { type: String, required: true, enum: ['fixed', 'percentage'] },
    value: { type: Number, required: true, validate: Number.isFinite },
    amountCents: moneyCents()
  },
  { _id: false }
);

const businessSnapshotSchema = new Schema(
  {
    name: { type: String, required: true },
    address: { type: String, required: true },
    phone: { type: String, required: true },
    footer: { type: String, default: undefined }
  },
  { _id: false }
);

const cancellationDeltaSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    quantity: { type: Number, required: true, validate: positiveCount }
  },
  { _id: false }
);

const cancellationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, required: true, default: Date.now },
    reason: { type: String, required: true },
    deltas: { type: [cancellationDeltaSchema], required: true },
    requestId: { type: String, default: undefined }
  },
  { _id: false }
);

/** Auditoría técnica: se persiste, pero nunca se publica en JSON/OpenAPI. */
const confirmationSchema = new Schema(
  {
    previewFingerprint: { type: String, required: true },
    priceRevisions: { type: Schema.Types.Mixed, required: true },
    stockRevisions: { type: Schema.Types.Mixed, required: true },
    acceptedNegativeStock: { type: Boolean, required: true },
    deficitFinalAtPreview: { type: Number, required: true, min: 0, validate: safeInteger },
    incrementoDeficitAtPreview: { type: Number, required: true, min: 0, validate: safeInteger }
  },
  { _id: false }
);

const saleSchema = new Schema(
  {
    saleNumber: { type: String, required: true },
    sellerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    items: { type: [saleItemSchema], required: true },
    discount: { type: discountSchema, required: true },
    totalCents: moneyCents(),
    paymentMethod: {
      type: String,
      required: true,
      enum: ['cash', 'debit', 'credit', 'transfer']
    },
    status: {
      type: String,
      required: true,
      enum: ['confirmed', 'cancelled'],
      default: 'confirmed'
    },
    businessSnapshot: { type: businessSnapshotSchema, required: true },
    cancellation: { type: cancellationSchema, default: undefined },
    confirmation: { type: confirmationSchema, default: undefined }
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      /**
       * Genera el JSON de la venta sin `_id`, `__v` ni auditoría de confirmación.
       * `confirmation` guarda revisiones y huellas técnicas que no corresponden
       * al comprobante público de la operación.
       * @param {import('mongoose').Document} doc Documento original de Mongoose.
       * @param {Object} ret Representación plana que se va a serializar.
       * @returns {Object} La representación pública de la venta.
       */
      transform(doc, ret) {
        ret.id = doc._id.toString();
        delete ret._id;
        delete ret.__v;
        delete ret.confirmation;
        return ret;
      }
    }
  }
);

saleSchema.index({ saleNumber: 1 }, { unique: true });
saleSchema.index({ sellerId: 1, createdAt: -1 });
saleSchema.index({ createdAt: -1 });

export const SaleModel = mongoose.models.Sale || mongoose.model('Sale', saleSchema);
