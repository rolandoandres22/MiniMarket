import mongoose from 'mongoose';

const { Schema } = mongoose;

const idempotencyRecordSchema = new Schema(
  {
    scope: {
      type: String,
      required: true
    },
    key: {
      type: String,
      required: true
    },
    requestFingerprint: {
      type: String,
      required: true
    },
    fingerprintVersion: {
      type: String,
      required: true
    },
    // Referencia/datos para reproducir el resultado confirmado (Incremento 2
    // persistirá el resultado dentro de la transacción). Se mantienen flexibles
    // para no inventar estados ajenos al algoritmo transaccional aprobado.
    resultRef: {
      type: Schema.Types.Mixed,
      default: undefined
    },
    resultStatus: {
      type: Number,
      default: undefined
    },
    resultBody: {
      type: Schema.Types.Mixed,
      default: undefined
    },
    createdAt: {
      type: Date,
      required: true,
      default: Date.now
    }
  },
  {
    // Sin TTL ni expiración automática (ADR-003). Solo createdAt explícito.
    timestamps: false,
    toJSON: {
      virtuals: true,
      transform(doc, ret) {
        ret.id = doc._id.toString();
        delete ret._id;
        delete ret.__v;
        return ret;
      }
    }
  }
);

idempotencyRecordSchema.index({ scope: 1, key: 1 }, { unique: true });

export const IdempotencyRecordModel =
  mongoose.models.IdempotencyRecord || mongoose.model('IdempotencyRecord', idempotencyRecordSchema);
