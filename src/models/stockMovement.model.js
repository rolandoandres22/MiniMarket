import mongoose from 'mongoose';

const { Schema } = mongoose;

const safeInteger = {
  validator: Number.isSafeInteger,
  message: 'Debe ser un entero seguro'
};

const stockMovementSchema = new Schema(
  {
    productId: {
      type: Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
      index: true
    },
    type: {
      type: String,
      required: true,
      // I4.13: tipos comerciales reservados. P5 agrega `purchaseOrderReceipt`
      // al final, sin migrar ni reinterpretar movimientos históricos.
      enum: ['entry', 'adjustment', 'sale', 'saleCancellation', 'purchaseOrderReceipt']
    },
    quantityChange: {
      type: Number,
      required: true,
      validate: safeInteger
    },
    previousStock: {
      type: Number,
      required: true,
      validate: safeInteger
    },
    newStock: {
      type: Number,
      required: true,
      validate: safeInteger
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    reason: {
      type: String,
      default: undefined
    },
    originRef: {
      type: String,
      required: true
    },
    timestamp: {
      type: Date,
      required: true,
      default: Date.now
    }
  },
  {
    // Historial append-only por contrato de API: no se exponen endpoints de
    // actualización/eliminación. Esto no constituye una garantía absoluta de
    // inmutabilidad a nivel motor MongoDB.
    timestamps: false,
    toJSON: {
      virtuals: true,
      /**
       * Serializa el movimiento con `id` público y sin metadatos internos.
       * Mantiene `previousStock` y `newStock` para que el historial sea auditable.
       * @param {import('mongoose').Document} doc Documento original de Mongoose.
       * @param {Object} ret Representación plana que se va a serializar.
       * @returns {Object} La representación plana del movimiento.
       */
      transform(doc, ret) {
        ret.id = doc._id.toString();
        delete ret._id;
        delete ret.__v;
        return ret;
      }
    }
  }
);

stockMovementSchema.index({ productId: 1, timestamp: -1, _id: -1 });

export const StockMovementModel =
  mongoose.models.StockMovement || mongoose.model('StockMovement', stockMovementSchema);
