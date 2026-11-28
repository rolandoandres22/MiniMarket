import mongoose from 'mongoose';

import { countCodePoints } from '../utils/productNormalize.js';

const { Schema } = mongoose;

const MAX_COUNT = 999999999;
const MAX_NOTE_POINTS = 500;
const MAX_IDEMPOTENCY_KEY = 255;
const STATUSES = ['draft', 'pending', 'received', 'cancelled'];
const CLOSURE_OUTCOMES = ['none', 'short', 'complete'];
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]+$/;

const safeInteger = {
  validator: Number.isSafeInteger,
  message: 'Debe ser un entero seguro'
};

function hasDuplicates(values) {
  const seen = new Set();
  for (const value of values) {
    if (value === null || value === undefined) continue;
    const key = String(value).toLowerCase();
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

const itemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    ordered: {
      type: Number,
      required: true,
      min: 1,
      max: MAX_COUNT,
      validate: safeInteger
    },
    received: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      max: MAX_COUNT,
      validate: safeInteger
    }
  },
  { _id: false }
);

const receiptLineSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      max: MAX_COUNT,
      validate: safeInteger
    }
  },
  { _id: false }
);

const receiptSchema = new Schema(
  {
    // Auditoría interna: se persiste para vincular la recepción con la clave
    // idempotente, pero no se expone en el DTO público.
    idempotencyKey: {
      type: String,
      required: true,
      minlength: 1,
      maxlength: MAX_IDEMPOTENCY_KEY,
      validate: {
        validator: (value) => IDEMPOTENCY_KEY_PATTERN.test(value),
        message: 'La clave de idempotencia contiene caracteres no permitidos'
      }
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdAt: { type: Date, required: true, default: Date.now },
    originRef: { type: String, required: true, minlength: 1, maxlength: 255 },
    note: {
      type: String,
      default: undefined,
      set(value) {
        return typeof value === 'string' ? value.trim() : value;
      },
      validate: {
        validator(value) {
          return value === undefined || countCodePoints(value) <= MAX_NOTE_POINTS;
        },
        message: `La nota no puede superar ${MAX_NOTE_POINTS} puntos de código Unicode`
      }
    },
    lines: {
      type: [receiptLineSchema],
      required: true,
      validate: [
        {
          validator: (value) => Array.isArray(value) && value.length > 0,
          message: 'La recepción debe tener al menos una línea'
        },
        {
          validator: (value) => !hasDuplicates(value.map((line) => line.productId)),
          message: 'No se permiten productos duplicados en una recepción'
        }
      ]
    }
  },
  { timestamps: false }
);

const purchaseOrderSchema = new Schema(
  {
    // Unicidad declarada como índice, no en el path, para no duplicarla.
    orderNumber: {
      type: Number,
      required: true,
      min: 1,
      validate: safeInteger
    },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', required: true },
    status: { type: String, required: true, enum: STATUSES, default: 'draft' },
    items: {
      type: [itemSchema],
      required: true,
      validate: [
        {
          validator: (value) => Array.isArray(value) && value.length > 0,
          message: 'El pedido debe tener al menos un producto'
        },
        {
          validator: (value) => !hasDuplicates(value.map((item) => item.productId)),
          message: 'No se permiten productos duplicados en el pedido'
        }
      ]
    },
    receipts: { type: [receiptSchema], default: [] },
    // No hay nota a nivel pedido: 04:12 no la incluye y el contrato de 08 solo
    // prevé `note` dentro de cada recepción (receiptSchema).
    closureReason: {
      type: String,
      default: undefined,
      set(value) {
        return typeof value === 'string' ? value.trim() : value;
      }
    },
    closureOutcome: { type: String, enum: CLOSURE_OUTCOMES, default: undefined },
    // Motivo opcional de cancelación: 04:22 solo exige motivo al cerrar, pero
    // se conserva si el administrador lo aporta junto con usuario y fecha.
    cancellationReason: {
      type: String,
      default: undefined,
      set(value) {
        return typeof value === 'string' ? value.trim() : value;
      },
      validate: {
        validator(value) {
          return value === undefined || countCodePoints(value) <= MAX_NOTE_POINTS;
        },
        message: `El motivo de cancelación no puede superar ${MAX_NOTE_POINTS} puntos de código Unicode`
      }
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: undefined },
    confirmedBy: { type: Schema.Types.ObjectId, ref: 'User', default: undefined },
    closedBy: { type: Schema.Types.ObjectId, ref: 'User', default: undefined },
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User', default: undefined },
    confirmedAt: { type: Date, default: undefined },
    closedAt: { type: Date, default: undefined },
    cancelledAt: { type: Date, default: undefined },
    // Revisión optimista propia del pedido; no es Product.version ni stockRevision.
    version: { type: Number, required: true, default: 1, min: 1, validate: safeInteger }
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform(doc, ret) {
        ret.id = doc._id.toString();
        delete ret._id;
        delete ret.__v;

        if (Array.isArray(ret.items)) {
          ret.items = ret.items.map((item) => {
            const plain = { ...item };
            delete plain._id;
            delete plain.__v;
            // `pending` es derivado: nunca se persiste.
            plain.pending = Math.max(0, plain.ordered - plain.received);
            return plain;
          });
        }

        if (Array.isArray(ret.receipts)) {
          ret.receipts = ret.receipts.map((receipt) => {
            const plain = { ...receipt };
            delete plain.idempotencyKey;
            if (Array.isArray(plain.lines)) {
              plain.lines = plain.lines.map((line) => {
                const clean = { ...line };
                delete clean._id;
                delete clean.__v;
                return clean;
              });
            }
            return plain;
          });
        }

        return ret;
      }
    }
  }
);

// El cierre administrativo es la única operación que puede fijar motivo y
// resultado. Los estados no terminales no deben exponerlos como datos persistidos.
purchaseOrderSchema.pre('validate', function validateClosureFields() {
  if (this.status !== 'cancelled' && this.cancellationReason !== undefined) {
    this.invalidate('cancellationReason', 'El motivo de cancelación solo corresponde al estado cancelled');
  }

  if (this.status === 'received') {
    if (typeof this.closureReason !== 'string' || countCodePoints(this.closureReason) < 1) {
      this.invalidate('closureReason', 'El cierre requiere un motivo no vacío');
    }
    if (!CLOSURE_OUTCOMES.includes(this.closureOutcome)) {
      this.invalidate('closureOutcome', 'El cierre requiere un resultado válido');
    }
    return;
  }

  if (this.closureReason !== undefined) {
    this.invalidate('closureReason', 'El motivo solo corresponde al cierre');
  }
  if (this.closureOutcome !== undefined) {
    this.invalidate('closureOutcome', 'El resultado solo corresponde al cierre');
  }
});

purchaseOrderSchema.index({ orderNumber: 1 }, { unique: true });
purchaseOrderSchema.index({ supplierId: 1, status: 1 });
purchaseOrderSchema.index({ status: 1, createdAt: -1 });
purchaseOrderSchema.index({ 'items.productId': 1, status: 1 });

export const PURCHASE_ORDER_STATUSES = Object.freeze([...STATUSES]);
export const PURCHASE_ORDER_CLOSURE_OUTCOMES = Object.freeze([...CLOSURE_OUTCOMES]);

export const PurchaseOrderModel =
  mongoose.models.PurchaseOrder || mongoose.model('PurchaseOrder', purchaseOrderSchema);
